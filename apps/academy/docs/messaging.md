# Messaging: what happens when a message is sent

Every SMS, WhatsApp message and email the app sends is a row in the `message` table (the
Outbox). A worker sends what is queued: the scheduler calls it every minute, and the "Send
queued messages now" button on the Outbox calls the same worker.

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

`MESSAGE_TRANSPORT=dev` and `DIGEST_TRANSPORT=dev` swap in a development transport that
accepts everything and sends nothing. They are for local work and tests, and both are refused
on the live site.

## Not done yet

- Falling back to the next channel when a send fails outright. The fallback chain is applied
  only when a delivery receipt reports a failure.
- Stopping non-urgent messages when the prepaid balance is empty (see above).
