# Background jobs (Academy)

Late-fee reminders, defaulter lists, monthly transport and hostel fees, library fines, mark
re-locking, complaint escalation, purges, and the sending of SMS and email all happen in the
background. This page says how they are scheduled, what has to be set up once in production, and
how to check that they are running.

## How it works

- **One list.** Every job is a row in the table `app.scheduled_job`: its name, its schedule (UTC),
  the SQL it runs, what it is for, and whether it is switched on.
- **One function makes the database match the list.** `app.ensure_schedules()` registers every
  switched-on job with `pg_cron`, updates jobs whose schedule or command changed, and removes jobs
  that were switched off. It is safe to run any number of times. Every migration that adds a job
  ends by calling it.
- **The database asks the app to do queued work.** Three jobs (`worker_messages` every minute,
  `worker_exports` and `worker_exam_papers` every two minutes) call the app's worker endpoints
  through `pg_net`. A fourth, `worker_health_watch`, has the app check this list every 15
  minutes and raise an alert when a job is not running (`monitoring.md`). None of this depends
  on the hosting plan's cron, which runs once a day and stays as a fallback (`vercel.json`).
- **The audit log is linked and checked by two jobs.** `audit_chain_seal` (every minute) links
  new audit rows into each school's chain; `audit_chain_verify` (every ten minutes from midnight
  to 05:00 Pakistan time) checks the chains a slice at a time. See `audit-log.md`.
- **Stuck messages are released.** A message a worker claimed and never sent goes back to the queue
  after 10 minutes (`release_stale_message_claims`, every 5 minutes and at the start of each
  worker run). After five such give-ups it is marked failed.

On a developer machine and in CI `pg_cron` is off on purpose, so nothing fires during test runs.
`app.ensure_schedules()` then does nothing and says so.

## One-time setup in production

1. In the Supabase dashboard, **Database > Extensions**, make sure `pg_cron` and `pg_net` are on.
2. Deploy the migrations. The last statement of `20270105040000_audit_schedules.sql` registers
   every job on the list that is switched on. Jobs people would notice start switched off (see
   "Jobs that start switched off" below); switch those on when the school is ready.
3. Tell the database where the app is and what the worker secret is. Run this once in the SQL
   editor, with the site's real address and the value of the app's `EXPORT_WORKER_SECRET`
   environment variable:

   ```sql
   select public.configure_worker_endpoint('https://<site address>', '<EXPORT_WORKER_SECRET>');
   ```

   Both values are stored in Supabase Vault, not in a table. Until this has been run, the three
   worker jobs do nothing (they report "skipped").
4. Check the result:

   ```sql
   select * from app.ensure_schedules();   -- every row should say "unchanged"
   select * from app.schedule_health() where problem is not null;   -- should return no rows
   ```

### When Vercel stores a write-only worker secret

For the Classora production site, first check that the two worker settings are missing from
Vault, that the four schedules are registered, and that the queued work is safe to process.
The setup command can update existing values. It does not enable any additional jobs.

Run the following once as the Vercel Build Command for a redeploy of the current production
commit. Replace the three placeholders with the full Git SHA, a UTC ISO timestamp within the
next hour and the expected Supabase project reference. Restore the original Build Command
as soon as Vercel has started that build.

```sh
pnpm run build && node scripts/configure-workers.mjs <commit> <expiry> <project-ref>
```

The script requires a production build of `main`, checks the live app accepts the worker
secret and calls the existing Vault setup function. Both credentials stay in the build
environment until sent to their respective services. Never enter them in the command.
Look for `Worker setup: stored` in the build log, then confirm the four workers have returned
HTTP 200 and the strict health check succeeds. A skipped run does not write to Vault.

## Checking that it is running

- Use `GET /api/health?strict=1` for the release check and for monitors that only read the
  HTTP status. A 503 means the database or scheduler is unhealthy, or job health is unknown.
  The regular `/api/health` endpoint still returns 200 when the app is reachable with degraded
  background work. Its JSON includes `backgroundJobs`.
- Use `GET /api/internal/health/schedules` with the header `x-worker-secret: <EXPORT_WORKER_SECRET>`
  for a private list of problems. Keep the secret in the monitoring service. The app checks
  enabled jobs and the last run of the four workers above. Missing or disabled workers and
  workers that have missed three intervals fail the check. Allow an initial run of each worker
  after deployment, including the 15-minute health watch. The public probe caches job status for
  up to 60 seconds. Use the private report to see changes immediately.
- The service RPC `public.schedule_health()` checks HTTP results in addition to the registration
  checks in `app.schedule_health()`. A successful cron SELECT can still mean the app refused
  the request. The RPC requires HTTP 200 and a JSON content type from each worker. It reports a
  missing response after 120 seconds and uses the previous result while the next call is in flight.
  If no response has completed yet, the check remains unhealthy. The private dispatch table keeps
  only the path, request number and timestamp. Old entries are removed on subsequent calls.
  Check the worker secret on a 401 and verify that the preview allows scheduled requests to reach
  the app. Do not disable site-wide deployment protection to make a probe pass.
- Inspect the job registrations directly with `select * from app.schedule_health();`.
- A scheduled HTTP call can succeed at dispatch and fail at the destination. In staging,
  confirm a completed export and a delivered test message in the destination inbox before
  enabling a school. Check job history and delivery receipts after a retry.

## Chapter-based exam drafts

In production the syllabus writer requires both `OPENROUTER_API_KEY` and an explicit
`SYLLABUS_AI_MODEL` that supports JSON responses. Leave the model unset to keep it off.
Keep `ACADEMY_TEST_TOOLS` off outside the test environment. The worker sends chapter and
topic labels, book references and numbered slots to the selected provider. Review that
data flow before enabling it for schools.

Each topic gets a five-mark draft question. A selected chapter without topics gets one.
The writer uses metadata, so a teacher must verify accuracy and alignment with the textbook.
Test the complete workflow in staging with a small taught chapter. Check its source label,
topic, marks and saved paper, then retry a failed draft. The separate board-pattern
generator has its own configuration.

## Switching a job off or on

```sql
update app.scheduled_job set enabled = false where jobname = 'library_fine_accrual';
select * from app.ensure_schedules();
```

Set `enabled = true` and run `app.ensure_schedules()` again to switch it back on.

## Jobs that start switched off

A job that charges money, posts payments, sends notices, creates staff, student or attendance
records, or deletes records is added to the list **switched off**, so deploying the migrations
starts none of them. The one exception: a job that `pg_cron` was already running before the list
existed stays on, so nothing that runs today stops. The rule is `app.fn_job_starts_off()`.

See which jobs are off and what each does:

```sql
select jobname, schedule, effect, purpose from app.scheduled_job where not enabled order by effect, jobname;
```

Switch on the ones the school is ready for, one at a time or a few together, then register them:

```sql
update app.scheduled_job set enabled = true where jobname in ('fees_reminder_escalation', 'library_fine_accrual');
select * from app.ensure_schedules();
```

| Job | When (Pakistan time) | What it does |
| --- | --- | --- |
| `fees_reminder_escalation` | daily 09:00 | Queues fee reminders to parents by the reminder rules |
| `fees_apply_late_fee` | daily 00:10 | Adds the late fee to overdue invoices by the fee rules |
| `digest_dispatcher` | every 5 minutes | Queues the digests that are due |
| `hostel_fee_monthly_post` | 2nd of the month 01:20 | Posts the monthly hostel fee to each boarder |
| `transport_fee_monthly_post` | 2nd of the month 01:15 | Posts the monthly transport fee to each rider |
| `library_fine_accrual` | daily 02:00 | Adds the daily fine on overdue library books |
| `library_reservation_expiry` | every 30 minutes | Lets an uncollected book hold lapse and tells the reader |
| `fees-retry-orphan-webhooks` | every 5 minutes | Posts gateway payments that arrived before their payment link was matched |
| `asset_depreciation_run` | 3rd of the month 01:30 | Posts the monthly depreciation of fixed assets |
| `contract-expiry-exit` | daily 04:00 | Starts the exit process for staff whose contract has ended |
| `leave_year_and_accrual` | daily 00:20 | Gives staff the year's leave and the monthly share; on 1 January lets last year's unused days lapse beyond each leave type's carry-over limit ([payroll.md](payroll.md)) |
| `student-account-sync` | daily 02:00 | Switches off the login of students who have left |
| `biometric-derive` | every 30 minutes | Writes staff attendance from biometric punches |
| `retention-purge` | daily 03:30 | Only for schools that turned purging on: carries out the purge lists an owner approved, and on the 1st prepares the next list for approval ([data-retention.md](data-retention.md)) |
| `homework_submission_sweep`, `orphan_attachment_sweep` | Sundays 04:00–04:30 | Delete week-old draft submissions and unused uploads |
| `hostel_visitor_retention_purge`, `transport_ping_purge` | daily 02:30–03:00 | Delete old visitor entries and bus location pings |
| every other job whose effect is `notify` | | Alerts and reminders (overdue gate passes, document expiry, reorder levels, and so on) |

The full list, with every job's purpose: `select jobname, schedule, effect, purpose from app.scheduled_job order by effect, jobname;`

## A suspended or closed school

When the platform suspends or closes a school (Platform console → the school → Status), the
jobs leave it alone until it is active again. Nothing has to be switched off by hand.

| Kind of job | What happens for a suspended or closed school |
| --- | --- |
| Charges | No library fines are added, no monthly hostel or transport fees are posted, no depreciation is booked. |
| Messages | Nothing is sent and nothing new is queued (fee reminders, digests). Messages waiting in the outbox are cancelled at the moment of the change, in both directions, so nothing stale goes out when the school returns. |
| Devices | Fingerprint devices get `403` and vehicle trackers get `401` ([webhooks.md](webhooks.md)). |
| Purges | Nothing of the school's is purged: retention lists, deleted records, hostel visitor logs. |
| Records and deadlines | No staff exit is started for an expired contract. No leave is given and none lapses. Complaints and show-cause notices are not marked late. |

Still done, on purpose: payment notices from a gateway are accepted (a parent's money has
moved, and the record of it must not be lost); delivery receipts are recorded; figures are
recomputed, links and payment attempts expire, and in-app alerts (a document about to expire,
stock running low) are raised, because they charge nobody and send nothing.

The days a school was not served are kept in `tenant_inactive_period`. Library fines are worked
out per day overdue and leave those days out: a book that could not be returned during a
three-week suspension does not come back with three weeks of fines.

Monthly hostel and transport fees are not posted for a month that passed while the school was
suspended, and the job does not go back for it once the school is active. Whether the school
is charged for that month is a decision for the school and the platform, not for a job.

A school that is still being set up is served like an active one. The rule is "not suspended
and not closed" (`app.fn_tenant_is_served`). A new job that charges, sends, purges or changes
records must carry it; `audit_suspended_school.test.sql` lists the functions that do.

## Adding a job in a migration

```sql
insert into app.scheduled_job (jobname, schedule, command, purpose, effect)
values ('my_job', '0 21 * * *', 'select public.my_function();', 'What it is for, in plain words', 'cleanup')
on conflict (jobname) do update
  set schedule = excluded.schedule, command = excluded.command, purpose = excluded.purpose, effect = excluded.effect;

select * from app.ensure_schedules();
```

Do not call `cron.schedule()` directly, and do not wrap it in "if pg_cron is installed": a job
registered that way is silently missing wherever the extension was switched on later.
