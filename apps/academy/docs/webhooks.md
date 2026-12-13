# Webhooks and public endpoints

Requests that arrive with no signed-in person: a payment gateway, an SMS company, WhatsApp, a bus
tracker, a fingerprint device, an exam-paper worker, a parent filling in the admission form.
Every route under `/api/webhooks/` is reachable without a session (`middleware.ts`,
`PUBLIC_PREFIXES`), so each one must prove the caller by itself.

Two rules hold for all of them:

1. **The key that checks out decides which school the request is for.** Nothing the caller writes
   in the address or the body does. A school id in the address may only choose *which* key to try.
2. **A missing key refuses everything.** No route falls back to a default key or to "no key set,
   so let it through".

## The routes

| Route | Who calls it | How it proves itself | Where the key lives |
| --- | --- | --- | --- |
| `POST /api/webhooks/payments/<gateway>` | JazzCash, EasyPaisa, 1LINK | `x-signature`: HMAC-SHA256 of the body | A server variable named by the school, `PAY_SECRET_…` |
| `POST /api/webhooks/comm/sms?tenant_id=<school>` | The school's own SMS company | `x-comm-signature`: HMAC-SHA256 of the body, or the key itself in `x-receipt-key` | The school's receipt key, in the database vault |
| `POST /api/webhooks/comm/sms` | An SMS provider the platform runs | `x-comm-signature` | `COMM_WEBHOOK_SECRET` |
| `GET /api/webhooks/comm/whatsapp` | Meta, once, when the address is entered | `hub.verify_token` | `WHATSAPP_VERIFY_TOKEN` |
| `POST /api/webhooks/comm/whatsapp` | Meta (WhatsApp Cloud API) | `x-hub-signature-256` | `WHATSAPP_APP_SECRET` |
| `POST /api/webhooks/transport/gps` | A tracker, or the vendor's cloud | `x-device-key` | A device key made on Transport → Live tracking (only its hash is stored) |
| `POST /api/webhooks/biometric` | The agent beside a fingerprint device | `x-device-serial` + `x-signature` | The device's key, shown once when it is registered |
| `POST /api/webhooks/exam-paper` | An outside exam-paper worker | `x-seena-signature` | `EXAM_PAPER_CALLBACK_SECRET` |
| `POST /api/public-enquiry/<school code>` | The public admission form | Nothing: it is public, and rate limited | — |
| `GET /verify/<code>` | Anyone who scans a certificate's QR | The code itself (random, 16+ characters) | — |

## Payments

The owner types the **name** of the server variable that holds the gateway's signing key on
Fees → Online payments; the key itself is set on the server. Only a name that starts with
`PAY_SECRET_` is accepted, on the form, in the database and by the code that reads the variable
(`lib/payments/secret.ts`). Any variable name used to be accepted, which let an owner point at a
variable whose value is public and so make "paid" notices for that school forgeable. A gateway saved
before this rule under another name stops working until it is saved again; the Online payments
page says so on the gateway's row.

A notice is acted on once per school, gateway and transaction id. What comes back:

| Answer | Meaning |
| --- | --- |
| `200 ok` | Posted (or a failed payment recorded). |
| `200 duplicate` | This school already has this transaction id. Nothing changed. |
| `401` | The signature did not check out. The raw body is kept for review. |
| `422` | Signed correctly, says "paid", but carries no usable amount. Nothing is posted, the accountant gets an alert on the Online payments page, and the gateway can send the notice again with the amount under the same transaction id. |
| `429` | Too many bad signatures for this gateway in the last minute. |

There is no check on the age of a notice. A replayed notice is stopped by the once-only rule, not
by a clock.

## SMS delivery receipts

A school that uses its own SMS company makes a **receipt key** on Communication → SMS provider.
The page shows the key once, with the address to give the company. A receipt signed with that key
reaches that school's messages only; a reference that belongs to another school's message matches
nothing and is set aside in the school's own "not delivered" list.

The company either signs the body (`x-comm-signature`) or, if it cannot sign, sends the key itself
in `x-receipt-key`. The body may be JSON or a form. The message is named by `provider_ref`,
`message_id`, `id`, `sms_id`, `sid`, `msgid`, `msg_id` or `messageId`; the state by `status`,
`event` or `delivery_status`, in plain words or in the networks' own codes (`DELIVRD`, `UNDELIV`,
`EXPIRED`, `REJECTD`, `ACCEPTD`).

Replacing the key stops the old one at once. Switching the gateway off stops the key too.

A receipt signed with the platform's key (`COMM_WEBHOOK_SECRET`) names no school: it is matched to
the message it is about, and one that matches nothing is answered and dropped. A `tenant_id` in the
address is ignored for it.

Not every SMS company can report delivery. Without receipts a message stays "sent"; nothing else
depends on them.

## WhatsApp

Set `WHATSAPP_APP_SECRET` (the Meta app's secret) and `WHATSAPP_VERIFY_TOKEN` (any long value of
your own), then enter `https://<site>/api/webhooks/comm/whatsapp` and the same token in the Meta
app's webhook settings. Meta checks the address with a `GET`; the route answers with the challenge
only when the token matches.

One notice from Meta can carry several delivery statuses; each is applied to its message. A notice
with no status in it (an incoming message, for one) is answered `200` and nothing is done, because
any other answer makes Meta send it again for days.

The message worker does not send WhatsApp messages yet ([messaging.md](messaging.md)), and report
digests sent through WhatsApp keep their own delivery record, so today a receipt from Meta has no
message to report on. The route has been tried only against notices built to Meta's documented
shape, not against Meta itself.

## GPS

One way in: a device key made on Transport → Live tracking, sent as `x-device-key`. A vendor's
cloud that forwards batches for a school uses that school's key like a tracker does. The older
shared key (`TRANSPORT_GPS_WEBHOOK_SECRET`, with the school named in the address) is gone; remove
the variable from the server if it is set.

While a school is suspended or closed its key opens nothing: the answer is `401`, the same as
for a wrong key. The key works again, unchanged, when the school is active.

A batch is judged one position at a time. A position with a vehicle id that is not an id, an
unknown registration, a missing time or impossible coordinates is counted under `rejected`; the
rest of the batch is stored and the answer is still `200` with the three counts. (A malformed
vehicle id used to fail the whole batch with `500`, and a tracker that retries would send the
same batch for ever.)

## Fingerprint devices

A device serial is unique within a school, not across schools: cheap devices ship with repeated
serials. The route uses the serial to narrow the search and accepts the device whose own key
signed the body. An unknown serial and a wrong signature get the same `401`.

A correctly signed batch from a device of a suspended or closed school gets `403` with
"This school is not active." and nothing is stored. Most devices keep their punches and send
them again; once the school is active the same device and key work as before.

## Exam papers

An outside worker posts a finished paper to `/api/webhooks/exam-paper`, signed with
`EXAM_PAPER_CALLBACK_SECRET` (header `x-seena-signature`). The app sends this address to the worker with every job. A repeat
delivery stores nothing new.

## The public admission form and the certificate check

Both are backed by a database function that counts a rate limit on the caller's address. Those
functions are run by the server only (`service_role`); they are closed to the public key, because
a direct caller could send a new made-up address each time and never meet the limit. The server
takes the address from the request (`lib/request-ip.ts`) and stores only a hash of it.

The admission form's limits, per hour: 5 from one phone number, 20 from one address, and 100 for
one school from anywhere. A request with no usable address shares one bucket with every other
such request.

## Adding a route

- Put it under `/api/webhooks/`; anywhere else the sign-in gate answers `401` before your code
  runs. `lib/exams/paper-worker.test.ts` shows how to pin a route's address to the open prefixes.
- Read the raw body once, cap its size, verify, and only then parse.
- Compare signatures in constant time (`lib/comm-webhook-verifier.ts`).
- Take the school from the key, never from the request.
- If the server calls an address a school typed in, use `publicFetch` (`lib/net/public-request.ts`)
  so the address cannot lead inside the network.
- When the server calls itself, use `ownOrigin` (`lib/own-origin.ts`), never the request's `Host`.
- Give it a browser/API test that sends an unsigned request, a wrongly signed one, and a signed
  one for another school.
