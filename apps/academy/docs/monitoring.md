# Knowing when something is wrong

Three things tell you the app has a problem: a health address an uptime monitor can watch, a
server log that records every failure with its cause, and an optional alert posted to a chat
channel.

## 1. The health address

`GET /api/health` needs no sign-in and no secret. Point any uptime monitor at it.

| Answer | Meaning |
| --- | --- |
| `200` `{"status":"ok"}` | The app is running and the database answered. |
| `200` `{"status":"degraded"}` | The database answered, but a background job is not registered, is paused, or failed its last run. |
| `503` `{"status":"down"}` | The database did not answer within 3 seconds. |

The body also has `database` (`ok` or `down`), `backgroundJobs` (`ok`, `failing` or `unknown`),
`release` (the first 7 characters of the deployed commit) and `time`.

To be told about a failing background job, set the monitor to look for the text `"status":"ok"`
rather than only the `200`.

Which job is failing, and why, is on `GET /api/internal/health/schedules` with the header
`x-worker-secret: <EXPORT_WORKER_SECRET>` (see `background-jobs.md`). That report is not public.

## 2. The server log

Every failure is one JSON line. On Vercel they are under the project's **Logs** tab; search for
the `event` name. Vercel keeps logs for a short time only, so add a log drain if you want history.

| `event` | Written when |
| --- | --- |
| `request_failed` | A page, a route or a server action threw. `reference` is the number the user saw on the error screen ("Reference: 3991491555"), so a screenshot from a school leads straight to this line. One failed page can write two lines with two references (the frame and the page inside it each report); search for the number on the user's screen. |
| `backend_read_failed` | A page asked the database for something and got no usable answer (no reply, a time-out, or a query that no longer fits the tables). |
| `read_cut_off_at_row_limit` | A list came back with exactly the most rows the database API returns for one request (1,000) although the screen had asked for all of it, so the screen is showing only part of the list. `resource` is the table or function, `select` the columns asked for. The same read is reported at most once every ten minutes. See `long-lists.md` for what to change. |
| `unexpected_error` | An action failed with a database error the screen has no sentence for, so the user saw "Something went wrong". `message` is the original error; `source` is the screen. |
| `api_request_failed` | An API route answered 500, 502 or 503. `message` is the cause; the user only saw a short sentence. |
| `job_failed` | A background job stopped. The job answers 500, so the scheduler and the host's cron log show it as failed too. |
| `job_items_failed` | A background job finished but could not process some items. They are retried on the next run. |
| `jobs_unhealthy` | The 15-minute job check found background jobs that are not registered, are paused, or failed their last run. |
| `audit_chain_broken` | The same check found a school whose audit log failed its nightly integrity check: a row was changed or is missing. See `audit-log.md`, "When the check fails". |
| `audit_chain_waiting` | The same check found audit rows that have waited more than half an hour to be linked into their school's chain: the linking job is not running. |
| `health_database_down` | The health address could not reach the database. |
| `alert_not_delivered` | An alert could not be posted to the webhook. |

Phone numbers, CNICs, e-mail addresses and sign-in tokens are replaced with `[number]`, `[email]`
and `[token]` in the `message` before it is written. Query strings are never written, and the
secret part of an invite, activation, share or calendar link is written as `[token]`. Record ids
are kept, because they are how you find the row a message is about. Request headers and cookies are
never written.

## 3. Alerts (optional)

Set two environment variables on the web app and redeploy:

```
ALERT_WEBHOOK_URL=<an incoming-webhook address from Slack, Discord, Teams or Google Chat>
ALERT_WEBHOOK_FORMAT=slack      # or: discord, json
```

An alert is posted for `request_failed`, `unexpected_error`, `read_cut_off_at_row_limit`,
`api_request_failed` and `job_failed`,
and when the 15-minute job check finds a background job that is not registered, is paused, or
failed its last run (`jobs_unhealthy`), a broken audit log (`audit_chain_broken`) or audit rows
that are not being linked (`audit_chain_waiting`).
The same fault is announced at most once every ten minutes, and no more than twenty alerts go out
in any ten minutes, so an outage does not flood the channel. With `ALERT_WEBHOOK_URL` unset nothing
is posted; the log lines are still written.

## What this does not do

- It does not keep a history of errors or group them. For that, send the log to a log service, or
  add an error tracker such as Sentry; `instrumentation.ts` is where it would be plugged in.
- The 15-minute job check is itself started by the database scheduler (`worker_health_watch`).
  If the scheduler is off or the app address is not stored (`background-jobs.md`), it never runs;
  the health address then says `degraded`, which is why the uptime monitor should watch for it.
