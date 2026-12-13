# Release to production: what is waiting

> **NOT APPLIED. Nothing in this file has been applied to production.**
>
> As of 13 December 2026 the 97 database migrations, the app changes and the settings below exist
> only on the branch `claude/friendly-cray-1b94g8` and in the local test database used during
> development. No hosted Supabase project and no Vercel deployment was changed. The production
> database does not have these migrations yet, and the live app does not have this code.
>
> Do the steps below yourself (for example with Claude Code on your own computer, with the
> Supabase CLI signed in to your account). Tick each box as you go.

The general rules for a release are in `apps/academy/docs/release.md`. This file applies them to
this one release.

## Changed after the production review (13 December 2026)

A read-only review and dry run against production (nothing applied) found three things that were
not safe. All three are changed on the branch; fetch it again before you go on.

| Finding | What it was | What changed |
|---|---|---|
| Cross-school delete | Five database functions treat a signed-in account with **no school** as "the system" and sweep **every** school: `purge_soft_deleted_records` (hard-deletes deleted students and enrolments; the caller picks the age), `purge_import_staging`, `purge_timetable_exports`, `sweep_attendance_locks`, `fn_relock_expired_unlocks`. About 40 more skip their school check the same way. This is **already live on production** for any self-registered account, and the branch widened it: a temporary password, a pending second sign-in step and a suspended school also leave a session with no school. | New migration `20270122070000_audit_no_school_is_not_the_system.sql`: a signed-in session with no school gets a school id that no school has, so all of those functions match nothing or refuse. pg_cron, the SQL editor and the service key still cover every school. Finding SEC-17; test `audit_no_school_is_not_the_system` (26 checks). Do "Step 0" below today. |
| Calendar times | `20270121010000_audit_calendar_times.sql` moves every saved event five hours (it was stored five hours late, CAL-01), and the move could not be undone. | The move is unchanged (it is the fix), but it now first saves every row's old and new times in `app.calendar_time_fix_backup`, never moves a row twice, and can be previewed and undone with the SQL in `apps/academy/docs/attendance.md`, "Checking the move before and after it runs". |
| Jobs that charge, message or delete | `20270105040000_audit_schedules.sql` registered every job, so late fees, monthly transport and hostel fees, library fines, fee reminders and other notices, staff exits, purges and sweeps would all have started on the first night. | Such a job is now added **switched off**, unless pg_cron was already running a job of that name (then nothing changes for it). After the release you switch on the ones each school is ready for (Step 3b). |

## Step 0: do this on production today, before the release

This closes the cross-school delete on the live database now. The live app never calls these four
functions (only scheduled jobs do, and those run as the database itself), so nothing a person uses
changes. Run in the production project's SQL editor:

```sql
revoke execute on function public.purge_soft_deleted_records(integer) from public, anon, authenticated;
revoke execute on function public.purge_import_staging(integer) from public, anon, authenticated;
revoke execute on function public.purge_timetable_exports(integer) from public, anon, authenticated;
revoke execute on function public.sweep_attendance_locks() from public, anon, authenticated;
revoke execute on function public.expire_impersonation_sessions(timestamptz) from public, anon, authenticated;
```

`fn_relock_expired_unlocks` stays: the Exams > Unlocks screen calls it. Until the release, someone
with no school can only make it re-lock mark corrections early (no data is lost; a principal can
approve the correction again). The release fixes that too.

To see whether any account outside a school exists (read only):

```sql
select u.id, u.email, u.phone, u.created_at, u.last_sign_in_at
  from auth.users u
 where not exists (select 1 from public.app_user a where a.user_id = u.id)
   and not exists (select 1 from public.guardian g where g.auth_user_id = u.id)
   and not exists (select 1 from public.student_portal_account s where s.user_id = u.id)
   and not exists (select 1 from public.platform_admin p where p.user_id = u.id)
 order by u.created_at desc;
```

Parents who are part-way through activating their account can show up there; anything else is an
account nobody invited. Self-sign-up stays on until the new app is live (the old parent activation
page needs it); switch it off then (Step 5).


## What is waiting

| What | Where it is now | Where it has to go |
|---|---|---|
| App code (the audit fixes) | branch `claude/friendly-cray-1b94g8`, not merged | `main`, then the Vercel production deployment |
| 97 database migrations (`20270105010000` to `20270122070000`, listed at the end) | `apps/academy/supabase/migrations/` on the branch | the production Supabase project |
| New settings | described below | the Supabase dashboard and the Vercel environment |

All of them were checked on the local stack, including the changes made after the production
review: the whole database test suite (446 files, 10,326 checks) on a freshly rebuilt database,
1,675 unit tests, the production build, and the browser tests (see `ACADEMY_AUDIT_FIXES.md` for
each fix). After the review, the browser tests for parent activation, temporary passwords, two-step
sign-in, school registration, onboarding, the platform console and support sessions were run again
(all pass).

## Before you start

- [ ] **Know which Supabase project is production.** `docs/release.md` leaves the project ref blank
  ("owner to fill in"). The connected Supabase account has a project called "Production"
  (currently paused); make sure that is Academy's database before you use it, and write its ref
  into the table at the top of `docs/release.md`.
- [ ] **Take a backup** (`docs/release.md`, "Backups"). Several migrations change existing rows
  (for example the calendar times move to Pakistan time, CAL-01; to see that move before it happens,
  run the preview query in `apps/academy/docs/attendance.md`, "Checking the move before and after it
  runs").
- [ ] **Staging first, if you have one.** Run Step 1 to Step 3 against staging, look at the preview
  deployment, then do the same on production.
- [ ] **Extensions.** Supabase dashboard, Database > Extensions: `pg_cron` and `pg_net` are on.
- [ ] **Supabase CLI installed and signed in** (`supabase login`).

## Step 1: see what production already has

Run in the production project's SQL editor:

```sql
select version, name
  from supabase_migrations.schema_migrations
 order by version desc
 limit 10;
```

- If the newest row is `20270107000100` (`fill_adds_missing_teachers`), production is level with
  `main` and needs exactly the 97 files listed at the end.
- If it is older, production is also missing migrations that are already on `main`; Step 2 applies
  those too, in order. Look at what they are before going on.
- If any of the 97 versions is already there, stop: something was applied by hand. Compare before
  pushing.

## Step 2: apply the migrations

From the repository, on the branch `claude/friendly-cray-1b94g8`:

```bash
cd apps/academy
```

```bash
supabase link --project-ref <production-ref>
```

```bash
supabase db push --include-all --dry-run
```

Read the list it prints: it should be the files Step 1 told you are missing, and nothing else.
Then:

```bash
supabase db push --include-all
```

Why `--include-all`: 15 of the new files are dated before the last two files `main` already
had (`20270106000100`, `20270107000100`), and without the flag the CLI refuses to apply a file that
sorts before one production has run. The order does not change the result: the two files on `main`
add one policy to two tables and replace one function, and none of the 15 touches those.

Why not paste the files into the SQL editor: 37 files build an index `concurrently`, which
cannot run inside a transaction, and 3 add a value to a type, which must be committed on
its own before it is used. The CLI runs each file on its own and records its version, so the next
release knows what has been applied. If a file fails half-way, see `docs/release.md`, "If a
migration fails half-way".

## Step 3: check the database

```sql
-- Every new migration is recorded (expect 97):
select count(*) from supabase_migrations.schema_migrations
 where version between '20270105010000' and '20270122070000';

-- Tell the scheduler where the app is and what the worker secret is (once; both go to Vault):
select public.configure_worker_endpoint('https://<site address>', '<EXPORT_WORKER_SECRET>');

-- Every scheduled job is registered (every row "unchanged") and none has a problem (no rows):
select * from app.ensure_schedules();
select * from app.schedule_health() where problem is not null;
```

Details of the scheduler: `apps/academy/docs/background-jobs.md`, "One-time setup in production".

### Step 3b: switch on the jobs the school is ready for

Jobs that charge money, post payments, send notices, create records or delete records start
switched off (unless pg_cron already ran them before). See which are off:

```sql
select jobname, schedule, effect, purpose from app.scheduled_job where not enabled order by effect, jobname;
```

Switch on the ones you want, then register them:

```sql
update app.scheduled_job set enabled = true where jobname in ('fees_reminder_escalation', 'library_fine_accrual');
select * from app.ensure_schedules();
```

What each one does: `apps/academy/docs/background-jobs.md`, "Jobs that start switched off".

### Step 3c: look at the calendar

The calendar move saved the old times. Check a few events on the Calendar screen; if something is
wrong, the undo SQL is in `apps/academy/docs/attendance.md`, "Checking the move before and after it
runs".


## Step 4: deploy the app

- [ ] Merge the branch into `main` (a pull request), after the migrations are on production: new
  code needs the new tables and columns, old code does not mind them.
- [ ] Vercel builds the production deployment from `main`. The daily jobs in `vercel.json` (one
  new: `/api/internal/audit/seal`) are picked up by that deployment.
- [ ] Do Step 2 and this step close together. One change needs both at once: a calendar event
  saved by the old app after the calendar migration has run is five hours off and has to be saved
  again (CAL-01).
- [ ] Run the smoke list in `docs/release.md`, plus: the principal's Today screen, the parent portal
  in Urdu, a data export with files, and the sign-in page.

## Step 5: settings

**Vercel, Production environment**

| Setting | What to do |
|---|---|
| `EXAM_PAPER_CALLBACK_SECRET` | New. At least 16 characters, if an outside worker writes exam papers; unset refuses every delivery. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | New. Set when WhatsApp Cloud API is connected; unset refuses Meta's notices. |
| `ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_FORMAT` | New, optional. Where failures are posted (Slack, Discord, Teams or any JSON address). |
| `API_MAX_ROWS` | New, optional. Only if the project's API "Max rows" is not 1000. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SITE_KEY` | New, optional (SEC-11). `turnstile` or `hcaptcha` and the site key, only together with CAPTCHA switched on in Supabase (below). |
| `EXPORT_WORKER_SECRET`, `CRON_SECRET` | Already there; check both are set (at least 16 characters). The worker secret must match what Step 3 stored. |
| `NEXT_PUBLIC_SITE_URL` | Set it if the app is not on Vercel. |
| `TRANSPORT_GPS_WEBHOOK_SECRET` | Remove it. A GPS vendor now needs a device key from the school. |
| `MESSAGE_TRANSPORT`, `DIGEST_TRANSPORT` | Never set on the live site (the app refuses them there). |

**Supabase dashboard**

- [ ] Authentication > Sign In / Providers: "Allow new users to sign up" **off**, once the new code is
  live (SEC-13).
- [ ] Authentication > Multi-Factor: authenticator app (TOTP) on (AUTH-06; on by default).
- [ ] Wrong-password lockout (SEC-11), one of:
  - on a Team or Enterprise plan: Authentication > Hooks, "Password verification attempt" to
    `public.hook_password_verification_attempt` and "MFA verification attempt" to
    `public.hook_mfa_verification_attempt`;
  - on Free or Pro: a Turnstile or hCaptcha account, Authentication > Attack Protection > CAPTCHA
    with its secret key, and the two `CAPTCHA_` settings above.
  Details: `apps/academy/docs/sign-in-security.md`.

**Other owner items** (from `ACADEMY_AUDIT_FIXES.md`)

- [ ] An uptime monitor on `/api/health`.
- [ ] The app's region next to the database's (`docs/release.md`, "Where the app runs", ARCH-08).
- [ ] If an outside export or paper worker is configured, give it the new callback address.

## If something goes wrong

See `docs/release.md`, "Going back".

- **The app:** Vercel, Deployments, the last good production deployment, Instant Rollback. The
  database stays as it is.
- **The database:** there are no "down" migrations. Undo a change with a new migration that reverses
  it. Restore the backup taken before Step 2 only if data was destroyed and cannot be rebuilt.
- **A migration fails half-way:** `docs/release.md`, "If a migration fails half-way".

## The 97 migrations

| # | File | Note |
|---|---|---|
| 1 | `20270105010000_audit_circular_tax_template_views.sql` | sorts before main's last two files |
| 2 | `20270105020000_audit_money_controls.sql` | sorts before main's last two files |
| 3 | `20270105030000_audit_anonymous_access.sql` | sorts before main's last two files |
| 4 | `20270105040000_audit_schedules.sql` | sorts before main's last two files |
| 5 | `20270105050000_audit_current_enrolment.sql` | sorts before main's last two files |
| 6 | `20270105060000_audit_search_opens_the_record.sql` | sorts before main's last two files |
| 7 | `20270105070000_audit_payment_guard_backend.sql` | sorts before main's last two files |
| 8 | `20270105080000_audit_monitoring.sql` | sorts before main's last two files |
| 9 | `20270105090000_audit_message_rules.sql` | sorts before main's last two files |
| 10 | `20270105100000_audit_fee_rules.sql` | sorts before main's last two files |
| 11 | `20270105110000_audit_payroll_leave.sql` | sorts before main's last two files |
| 12 | `20270105120000_audit_exam_rules.sql` | sorts before main's last two files |
| 13 | `20270105130000_audit_family_privacy.sql` | sorts before main's last two files |
| 14 | `20270106010000_audit_application_withdrawn_status.sql` | sorts before main's last two files |
| 15 | `20270106020000_audit_admissions.sql` | sorts before main's last two files |
| 16 | `20270107010000_audit_approvals_inbox.sql` | |
| 17 | `20270108010000_audit_security_guard.sql` | |
| 18 | `20270109010000_audit_sign_in_hardening.sql` | |
| 19 | `20270110010000_audit_export_dispatch.sql` | |
| 20 | `20270110020000_audit_payslip_source_hash.sql` | |
| 21 | `20270111010000_audit_chain_background_seal.sql` | |
| 22 | `20270111020000_audit_coverage_and_redaction.sql` | |
| 23 | `20270112010000_audit_module_switches.sql` | |
| 24 | `20270112020000_audit_new_roles_enum.sql` | |
| 25 | `20270112030000_audit_storekeeper_and_warden.sql` | |
| 26 | `20270113010000_audit_webhook_txn_index.sql` | |
| 27 | `20270113020000_audit_biometric_serial_index.sql` | |
| 28 | `20270113030000_audit_webhooks.sql` | |
| 29 | `20270113040000_audit_webhooks_validate.sql` | |
| 30 | `20270114010000_audit_retention_controls.sql` | |
| 31 | `20270114020000_audit_retention_open_run_index.sql` | |
| 32 | `20270114030000_audit_retention_controls_validate.sql` | |
| 33 | `20270114040000_audit_suspended_school_jobs.sql` | |
| 34 | `20270114050000_audit_school_export.sql` | |
| 35 | `20270115010000_audit_attendance_rules.sql` | |
| 36 | `20270115020000_audit_promotion_and_sessions.sql` | |
| 37 | `20270116010000_audit_money_approvals.sql` | |
| 38 | `20270116020000_audit_money_approvals_validate.sql` | |
| 39 | `20270116030000_audit_ledgers_agree.sql` | |
| 40 | `20270116040000_audit_library_fine_settlement_idx.sql` | |
| 41 | `20270116050000_audit_library_fine_session_idx.sql` | |
| 42 | `20270116060000_audit_ledgers_agree_validate.sql` | |
| 43 | `20270117010000_audit_staff_exit_and_grievances.sql` | |
| 44 | `20270117020000_audit_grievance_about_idx.sql` | |
| 45 | `20270117030000_audit_leave_lapse_entry.sql` | |
| 46 | `20270117031000_audit_leave_period_key.sql` | |
| 47 | `20270117040000_audit_leave_period_idx.sql` | |
| 48 | `20270117050000_audit_leave_year.sql` | |
| 49 | `20270117060000_audit_report_preview_privacy.sql` | |
| 50 | `20270117070000_audit_transport_seats_whole_period.sql` | |
| 51 | `20270117080000_audit_student_balance_report.sql` | |
| 52 | `20270118010000_audit_file_paths_and_gps.sql` | |
| 53 | `20270118020000_audit_sign_in_lookups.sql` | |
| 54 | `20270118030000_audit_claim_limits.sql` | |
| 55 | `20270118040000_audit_claim_network_idx.sql` | |
| 56 | `20270119010000_audit_policy_helpers_once.sql` | |
| 57 | `20270119020000_audit_duplicate_indexes_and_crew_views.sql` | |
| 58 | `20270119030100_audit_fk_idx_guardian_auth_user_id.sql` | |
| 59 | `20270119030200_audit_fk_idx_attendance_day_section_id.sql` | |
| 60 | `20270119030300_audit_fk_idx_enrolment_section_id.sql` | |
| 61 | `20270119030400_audit_fk_idx_enrolment_class_level_id.sql` | |
| 62 | `20270119030500_audit_fk_idx_enrolment_previous_enrolment_id.sql` | |
| 63 | `20270119030600_audit_fk_idx_subject_result_section_id.sql` | |
| 64 | `20270119030700_audit_fk_idx_subject_result_exam_subject_id.sql` | |
| 65 | `20270119030800_audit_fk_idx_annual_result_section_id.sql` | |
| 66 | `20270119030900_audit_fk_idx_report_card_section_id.sql` | |
| 67 | `20270119031000_audit_fk_idx_result_position_section_id.sql` | |
| 68 | `20270119031100_audit_fk_idx_mark_entry_audit_section_id.sql` | |
| 69 | `20270119031200_audit_fk_idx_mark_entry_audit_enrolment_id.sql` | |
| 70 | `20270119031300_audit_fk_idx_timetable_slot_section_id.sql` | |
| 71 | `20270119031400_audit_fk_idx_timetable_slot_timetable_version_id.sql` | |
| 72 | `20270119031500_audit_fk_idx_timetable_slot_staff_id.sql` | |
| 73 | `20270119031600_audit_fk_idx_section_membership_history_section_id.sql` | |
| 74 | `20270119031700_audit_fk_idx_fee_challan_enrolment_id.sql` | |
| 75 | `20270119031800_audit_fk_idx_fee_challan_student_id.sql` | |
| 76 | `20270119031900_audit_fk_idx_behaviour_rating_enrolment_id.sql` | |
| 77 | `20270119032000_audit_fk_idx_report_card_batch_item_enrolment_id.sql` | |
| 78 | `20270119032100_audit_fk_idx_session_rollover_decision_source_enrolment_id.sql` | |
| 79 | `20270119032200_audit_fk_idx_session_rollover_decision_new_enrolment_id.sql` | |
| 80 | `20270119032300_audit_fk_idx_session_rollover_decision_student_id.sql` | |
| 81 | `20270119032400_audit_fk_idx_gr_ledger_student_id.sql` | |
| 82 | `20270119032500_audit_fk_idx_live_class_attendance_student_id.sql` | |
| 83 | `20270119032600_audit_fk_idx_teacher_remark_notification_student_id.sql` | |
| 84 | `20270119032700_audit_fk_idx_homework_teacher_id.sql` | |
| 85 | `20270119032800_audit_fk_idx_appraisal_staff_id.sql` | |
| 86 | `20270119032900_audit_fk_idx_message_audience_snapshot_segment_id.sql` | |
| 87 | `20270120010000_audit_one_call_per_action.sql` | |
| 88 | `20270120020000_audit_discard_unused_upload.sql` | |
| 89 | `20270121010000_audit_calendar_times.sql` | |
| 90 | `20270121020000_audit_sample_portal_link.sql` | |
| 91 | `20270122010000_audit_message_fallback_on_failed_send.sql` | |
| 92 | `20270122020000_audit_page_frame.sql` | |
| 93 | `20270122030000_audit_tc_after_withdrawal.sql` | |
| 94 | `20270122040000_audit_staff_directory_all_staff.sql` | |
| 95 | `20270122050000_audit_export_uploaded_files.sql` | |
| 96 | `20270122060000_audit_today_closed_days.sql` | |
| 97 | `20270122070000_audit_no_school_is_not_the_system.sql` | added after the production review (SEC-17) |
