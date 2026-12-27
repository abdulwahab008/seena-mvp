-- Backup channel when a send fails outright (the rest of audit finding COMM-03).
--
-- What was wrong
--   A school's backup channels ("WhatsApp first, then SMS") were used only when a delivery receipt
--   came back saying the message had not arrived. When the send itself failed (the gateway refused
--   it, the provider did not answer after three tries, or the school has no provider for that
--   channel at all) the message simply ended as "failed". The clearest case: a fee slip or a
--   certificate link queued for WhatsApp, in a school with no WhatsApp provider, was never sent by
--   SMS although the school's chain says SMS comes next.
--
-- What this file does
--   Adds one function the message worker calls when it gives up on a channel. It moves the message
--   to the next channel of the school's chain that
--     * has not been tried for this message,
--     * the worker can actually send on for this school (the worker passes that list in, because
--       the keys of the email and SMS providers are not all in the database),
--     * the recipient has an address for (a phone number, or an email address), and
--     * the recipient has not opted out of (an opted-out channel is written to the attempt list as
--       skipped, as the receipt path already does).
--   The message goes back in the queue on that channel; quiet hours and opt-outs are applied again
--   when it is claimed. When no channel is left the message stays "failed" with its own reason.
--   Calling it for a message that is not "failed" does nothing, so a repeated call is harmless.
--
--   Only the worker (the service key) may call it.

set lock_timeout = '5s';

create function public.fall_back_after_failed_send(p_message_id uuid, p_available public.comm_channel[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg public.message;
  v_chain public.comm_channel[];
  v_tried public.comm_channel[];
  v_ch public.comm_channel;
  v_from uuid;
  v_no int;
begin
  select * into v_msg from public.message m where m.id = p_message_id for update;
  if not found then
    return jsonb_build_object('fell_back', false, 'reason', 'not_found');
  end if;
  if v_msg.status <> 'failed' then
    return jsonb_build_object('fell_back', false, 'reason', 'not_failed');
  end if;

  select c.ordered_channels into v_chain from public.get_channel_chain(v_msg.tenant_id, v_msg.message_class) c;

  select coalesce(array_agg(distinct a.channel), '{}'::public.comm_channel[]) into v_tried
    from public.message_attempt a
   where a.message_id = p_message_id;
  v_tried := v_tried || v_msg.channel;

  foreach v_ch in array coalesce(v_chain, '{}'::public.comm_channel[])
  loop
    continue when v_ch = any (v_tried);
    continue when not (v_ch = any (coalesce(p_available, '{}'::public.comm_channel[])));
    continue when v_ch in ('sms', 'whatsapp') and nullif(btrim(v_msg.recipient_phone), '') is null;
    continue when v_ch = 'email' and nullif(btrim(v_msg.recipient_email), '') is null;

    if app.fn_message_opted_out(v_msg.tenant_id, v_ch, v_msg.recipient_phone, v_msg.recipient_email, v_msg.message_class) then
      select coalesce(max(a.attempt_number), 0) + 1 into v_no from public.message_attempt a where a.message_id = p_message_id;
      insert into public.message_attempt (message_id, attempt_number, channel, status, skip_reason, completed_at)
      values (p_message_id, v_no, v_ch, 'skipped', 'opted_out', clock_timestamp());
      v_tried := v_tried || v_ch;
      continue;
    end if;

    select a.id into v_from
      from public.message_attempt a
     where a.message_id = p_message_id and a.status = 'failed'
     order by a.attempt_number desc
     limit 1;

    update public.message m
       set channel = v_ch,
           status = 'queued',
           claimed_at = null,
           claimed_by = null,
           metadata = coalesce(m.metadata, '{}'::jsonb) || jsonb_build_object(
             'fell_back_from', v_msg.channel,
             'fell_back_at', clock_timestamp(),
             'fell_back_after_attempt', v_from),
           updated_at = clock_timestamp()
     where m.id = p_message_id;

    return jsonb_build_object('fell_back', true, 'channel', v_ch, 'from', v_msg.channel);
  end loop;

  return jsonb_build_object('fell_back', false, 'reason', 'no_channel_left');
end;
$$;

revoke execute on function public.fall_back_after_failed_send(uuid, public.comm_channel[]) from public, anon, authenticated;
grant execute on function public.fall_back_after_failed_send(uuid, public.comm_channel[]) to service_role;
