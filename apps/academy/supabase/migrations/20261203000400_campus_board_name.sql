-- A campus names its actual board (BISE Rawalpindi, BISE Lahore, Wafaq-ul-Madaris ...), not
-- only the board family. The family (public.board) still drives grading and forms through
-- app.fn_campus_board(); the board's own code and name sit beside it in campus_setting under
-- 'board_name', written together with the family so the two never disagree.

create or replace function public.set_campus_board_name(
  p_campus_id  uuid,
  p_board      public.board,
  p_board_code text,
  p_board_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(p_board_code), '') = '' or length(p_board_code) > 40
     or coalesce(btrim(p_board_name), '') = '' or length(p_board_name) > 120 then
    raise exception 'BOARD_NAME_INVALID' using errcode = '22023';
  end if;

  -- Same permission and campus checks, and the same write of the family.
  perform public.set_campus_board(p_campus_id, p_board);

  insert into public.campus_setting (campus_id, key, value)
  values (p_campus_id, 'board_name', jsonb_build_object('code', btrim(p_board_code), 'name', btrim(p_board_name)))
  on conflict (campus_id, key) do update set value = excluded.value;
end;
$$;

revoke execute on function public.set_campus_board_name(uuid, public.board, text, text) from public, anon;
grant execute on function public.set_campus_board_name(uuid, public.board, text, text) to authenticated;
