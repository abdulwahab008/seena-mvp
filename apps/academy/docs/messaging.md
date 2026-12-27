# Messaging: what happens when a message is sent

The ordinary Outbox sends SMS through a school's connected gateway and email through the
configured email service. The scheduler runs the sender every minute. The “Send queued
messages now” button runs the same worker. For a new message, choose a connected channel
and supply the corresponding phone number or email address.

WhatsApp templates for report digests have a separate delivery path. The ordinary worker
cannot send WhatsApp or push notifications. Historical entries can still show these channels.
Review existing backup lists and replace unsupported entries with connected channels.

Before enabling a channel, send a staging message to a controlled address. Match its provider
reference with the destination and the delivery event. Repeat with a failed send and a
duplicate callback. Verify quiet hours and opt-outs with a non-transactional template.

## The class of a message decides how it is treated

| Class | Examples | Opt-out (STOP) | Quiet hours |
| --- | --- | --- | --- |
| `transactional`, `emergency`, `fee`, `attendance` | absence alert, portal invitation, fee slip, gate-pass alarm | always sent | always sent |
| `reminder`, `marketing` | homework reminder, fee reminder, library overdue, campaign | not sent | held until the quiet window ends |
| `default` (not labelled) | quick SMS, results, messages typed in the Outbox | not sent | sent at once |

A message that is queued without a class is labelled from its template where the kind is
clear (`app.tg_message_class_from_template`). An unlabelled message is not held during quiet
hours on purpose: it is one a member of staff chose to send now.

Quiet hours are the school's own (Scheduled Sends screen), 21:00 to 08:00 Pakistan time when
the school has not set any.

## Where the rules are applied

In the database, at the point every message passes:

- `claim_message_batch()` hands messages to the worker. Before it does, a message to a number
  or address that opted out is cancelled with the reason, and a reminder that fell due inside
  quiet hours is moved to the end of the window. The Outbox shows both ("Not sent: this
  recipient opted out", "Held for quiet hours until ...").
- `record_message_attempt()` records what the provider answered. An accepted SMS or WhatsApp
  message gets one cost row, priced from the rate card in force, and the amount is taken from
  the school's prepaid balance.

Sending never waits on the balance. If the school has no balance, or too little, the message
still goes and its cost row is marked `pending` instead of `billed`. Whether an empty balance
should stop non-urgent messages is a business decision that has not been made.

Numbers are compared in one spelling, so a STOP reply recorded as `923001234567` matches a
message addressed to `+923001234567`.

## Who can open the Outbox

Leadership, the admissions officer and the receptionist: the roles with the Communication
menu. Only they can read, add or change rows in `message` and `message_batch`
(`app.fn_front_desk_staff()`). Other features queue their messages through their own database
functions, which check the role themselves (a teacher's homework reminder, the accountant's fee
slips).

## Providers

| Channel | Messages | Report digests |
| --- | --- | --- |
| SMS | the school's own gateway (SMS Gateway screen) | the same gateway |
| Email | Resend (`RESEND_API_KEY`) | Resend |
| WhatsApp | not sent by the message worker yet | Meta Cloud API, token in the database vault |

A channel with no provider set up fails with that reason, on the Outbox and on the Digests
screen. Nothing is marked sent without a provider.

## Backup channels

A school's backup channels (Communication, Backup channels) say in what order to try the channels
for each kind of message. With nothing set, the order is WhatsApp, then SMS. The order is used in
three situations, and in all three the next channel is one that has not been tried for that
message and that the recipient has not opted out of:

| When | What moves the message |
| --- | --- |
| A delivery receipt says the message did not arrive | `apply_receipt`, when the receipt comes in |
| No receipt came within the channel's waiting time | `escalate_timed_out_attempts`, on its schedule |
| The send itself failed for good: the gateway refused it, the provider did not answer after three tries, or the school has no provider for that channel | The message worker calls `fall_back_after_failed_send` as soon as it gives up |

For the third case the worker tells the database which channels this school can send on, because
the provider keys are not all in the database, and the database also passes over a channel the
recipient has no address for. So a fee slip queued for WhatsApp, in a school with an SMS gateway
and no WhatsApp provider, goes out as an SMS in the same run, and is costed as an SMS. A message
moved this way gets three tries on its new channel. When no channel is left the message stays
"failed" with the reason from its last try, and the Outbox shows every try in order.

A school that wants a message kind to stay on one channel sets a one-channel order for it on the
Backup channels screen.

`MESSAGE_TRANSPORT=dev` and `DIGEST_TRANSPORT=dev` swap in a development transport that
accepts everything and sends nothing. They are for local work and tests, and both are refused
on the live site.

## Not done yet

- Stopping non-urgent messages when the prepaid balance is empty (see above).
