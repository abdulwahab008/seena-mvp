# Seena Academy — audit fix tracker

**Goal:** close every finding in [`ACADEMY_AUDIT.md`](ACADEMY_AUDIT.md), in the order of its roadmap (section 14), with a test for each fix.

Work happens on branch `claude/friendly-cray-1b94g8`. Each fix is a small commit: a migration and/or code change plus a test that fails before the fix and passes after it.

## Rules for every fix

1. Read the real callers first (pages, server actions, other SQL functions, existing tests) so a legitimate flow is not broken.
2. Database changes go in a new migration that sorts after the newest existing file. Never edit an old migration.
3. Every security fix gets a pgTAP test that performs the attack and expects it to fail.
4. Run the type check, the unit tests and the database tests before pushing.
5. Update the status in this file in the same commit as the fix.

## Status key

| Status | Meaning |
| --- | --- |
| Open | Not started |
| Fixed | Change made, test added, verified on the local stack |
| Partial | Part of the finding is fixed; the rest is described in the notes |
| Needs owner | Cannot be fixed in code alone: needs a decision, an account setting or a paid service |

## Progress

| | Critical | High | Medium | Low | Total |
| --- | --- | --- | --- | --- | --- |
| Findings | 4 | 41 | 66 | 28 | 139 |
| Fixed | 3 | 31 | 19 | 7 | 60 |
| Partial | 0 | 6 | 6 | 0 | 12 |
| Needs owner | 1 | 1 | 1 | 0 | 3 |
| Open | 0 | 3 | 40 | 21 | 64 |

## Phase 0: stop-ship fixes

### Step 0.1: Circulars, tax slabs, report views, template publishing

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | SEC-01 | Critical | Any user of another school, including a parent, can fetch a school's parents' names and phone numbers through the circular-audience function | Fixed | Audience function now refuses anyone but the circular's own school staff (and campus). Migration `20270105010000`, test `audit_circular_tax_template_views`. |
| 5 | SEC-02 (COMM-01) | High | Circular audience and attachment rows of any school can be read, deleted and inserted by another school's staff | Fixed | Audience and attachment policies follow the parent circular; the open read policy is gone. Same migration and test. |
| 2 | SEC-03 (FIN-01) | Critical | Income-tax slabs are one global table that any school's owner can rewrite for everyone | Fixed | Slab tables are read-only for every signed-in user; new tax years go in by migration or service role. Same migration and test. |
| 47 | SEC-08 | Medium | Anyone can publish any school's draft message template | Fixed | Publish needs the school's own owner, super admin or principal; signed-out grant removed; render and validate refuse other schools. Same migration and test. |
| 52 | SEC-14 (COMM-07) | Medium | Four messaging report views are readable without login | Fixed | The four views run with the reader's rights and are closed to signed-out callers. Same migration and test. |
| 111 | SEC-10 (PORTAL-06) | Low | Circular read receipts can be forged | Fixed | A receipt is written only by the guardian, or by the office of the same school. Same migration and test. |

### Step 0.2: Money controls: wallet top-up, free ledger posting, payroll tables

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 6 | SEC-04 (AUTH-04) | High | Any staff role can add unlimited SMS credit to the school wallet | Fixed | Only the owner or super admin of the school can top up; other staff are refused and the form is hidden for them. If credit is to be sold by the platform, top-up should later move to the platform side. Migration `20270105020000`, test `audit_money_controls`. |
| 7 | SEC-05 (FIN-03) | High | An accountant alone can clear dues with no money, reason or approver; "adjustment" payments mark challans paid | Fixed | Hand-written ledger entries: the accountant can only add charges; every credit, refund, concession or write-off needs the owner and a 15-character reason. "Adjustment" payments are owner-only with a reason and are gone from the counters. Same migration and test. Follow-up in step 1.9: the adjustment guard called a function the service key may not run, so any payment row written with the service key was refused (no page does this, but two browser tests seed payments that way). Fixed in migration `20270105070000`, test `audit_payment_guard_backend`. Follow-up in step 1.10: one browser test (`result-withheld-on-fee-default`) paid by having the accountant write a credit straight onto the ledger, which this fix now refuses on purpose; the test pays through `record_payment` like the cash counter does. |
| 9 | FIN-02 | High | Payroll runs and lines are directly writable by accountant and HR manager, bypassing owner approval and lock | Fixed | Payroll run tables are written only by the payroll functions; loans and recoveries can be added but not edited or deleted. Same migration and test. |

### Step 0.3: Anonymous and self-service access

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 46 | SEC-07 (API-13) | Medium | Calendar token can be minted for any guardian without login; stored in plain text | Fixed | A calendar link can be created only by the parent it belongs to or by that school's owner/principal; signed-out access removed. Only the SHA-256 of a link is stored, existing links were converted, and links now expire after one year. Migration `20270105030000`, test `audit_anonymous_access` (12 checks). |
| 48 | SEC-09 (AUTH-02, COMM-06) | Medium | Anyone can forge an SMS opt-out for any parent | Fixed | The signed-out role can no longer insert inbound SMS; only the school's own leadership can use the "simulate a reply" tool, for their own school. A real provider webhook must use the service key. Test `audit_anonymous_access`. |
| 51 | SEC-13 (AUTH-10) | Medium | Open self-registration gives strangers a signed-in session | Needs owner | Repo side done and verified locally: public sign-up is off in `supabase/config.toml`, strangers are refused (`signup_disabled`), and the guardian activation page now creates the invited login itself with the service key (browser tests for invite, claim and OTP login pass). **Owner action:** in the hosted Supabase project switch off Authentication > Sign In / Providers > "Allow new users to sign up" after this code is deployed. |
| 54 | PORTAL-03 | Medium | Tickets can be resolved, reopened or replied to by anyone with the id | Fixed | Reply, resolve and reopen now check who the caller is to the ticket (campus staff, or the family that raised it); signed-out access removed; only staff resolve and write internal notes; a parent's message no longer counts as the first staff reply. Test `audit_anonymous_access` (17 checks). |
| 50 | SEC-12 | Medium | Any account can set a 6-character password without the old one | Fixed | Only a student login can use it, the new password must be 10+ characters and different from the school-issued one, and a later change needs the current password. Form and action updated. Test `audit_anonymous_access` (8 checks). |
| 113 | SEC-16 | Low | `campus_class_level` not classified for portal roles (the project's own test fails) | Fixed | `campus_class_level` and `staff_department` now refuse the parent and student roles; the project's own `portal_roles_boundary` test passes again. |

### Step 0.4: Next.js upgrade

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 8 | SEC-06 (PLAT-02) | High | Known Next.js sign-in-gate bypass works on this build; framework is behind on 4 critical advisories | Fixed | Next.js upgraded 15.1.12 to 15.5.29. Before: a forged `x-middleware-subrequest` header skipped the sign-in gate on 4 of 5 probed routes. After: all 5 answer 401 or redirect to login. Advisories reaching Academy fell from 4 critical / 22 high to 0 critical / 10 high, none in Next.js itself (the 10 are in build tooling, `ws` under the Supabase client, and `zod` 3). Type check, 1,125 unit tests and the production build pass; a 57-test browser sample gives the same result as before the upgrade (50 pass; 7 PDF/realtime tests cannot run in the sandbox on either version). Still to do under this finding: turn on Dependabot or Renovate for the repository. Follow-up found during step 0.6: from 15.5 the framework keeps only the first 10 MB of a request body that passes the middleware, which silently broke uploads at the app's own 10 MB limit (leave attachments). `middlewareClientMaxBodySize` is now 12 MB, equal to the server-action limit; the `portal-leave-application` browser test passes again. |

### Step 0.5: Scheduling and background work

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 4 | PLAT-01 (DB-03, FIN-12) | Critical | Scheduled work probably does not run in production; SMS leaves once a day | Needs owner | Repo side done and tested: all 41 jobs that earlier migrations registered only "if pg_cron is installed", plus 5 new ones, are now rows in `app.scheduled_job`; `app.ensure_schedules()` makes pg_cron match the list (idempotent; registers, updates, removes, never duplicates) and the migration calls it; `app.schedule_health()` and `GET /api/internal/health/schedules` report any job that is missing or failed. Migration `20270105040000`, test `audit_schedules` (46 checks). **Owner action (once, in production):** make sure `pg_cron` and `pg_net` are on, deploy, then run `select public.configure_worker_endpoint(site address, worker secret)`. Steps and the list of jobs that will start doing visible things (fee reminders, monthly transport/hostel fees, library fines, purges) are in `apps/academy/docs/background-jobs.md`. |
| 28 | API-02 (COMM-04) | High | Outbound messages run once a day, 100 per run, for all schools | Needs owner | The worker now keeps sending, batch after batch, until the queue is empty or 90 seconds have passed (it used to send one batch of 100 per call). Verified on the running app: 130 queued messages went out in one call. The once-a-minute trigger is the `worker_messages` job, which starts working after the one-time setup under PLAT-01; the daily hosting cron stays as a fallback. |
| 29 | API-03 (COMM-05) | High | Messages can be stuck in "claimed" forever | Fixed | A claim older than 10 minutes is given up and the message goes back to the queue (`release_stale_message_claims`, run by every worker call and every 5 minutes); after five give-ups it is marked failed. Each send has a 10-second limit, so one slow gateway no longer strands the rest of the batch. The Outbox button that claimed 25 messages and sent nothing now runs the real worker and says what was sent ("Send queued messages now"). Unit tests in `lib/comm/dispatch.test.ts`, pgTAP in `audit_schedules`, browser test `communication-outbox-e2e`. |
| 35 | DB-02 | High | GPS and audit partitions run out; no default partition for GPS | Fixed | Correction to the audit: GPS pings would not have failed. The ingest function creates the day partition it needs before every insert, so the missing default partition was not a failure waiting to happen. What was real: nothing created partitions ahead of time. Now `transport_partition_create_ahead` and a new monthly `audit_partition_create_ahead` are on the job list, and the audit log has its next two months already. |
| 39 | REL-03 (API-07) | High | Background nudges are fire-and-forget; exports and paper requests have no schedule | Fixed | Nudges are sent with `after()`, so the platform keeps the request alive until the nudge has gone out instead of dropping an un-awaited fetch. Exports and exam-paper requests now also have a schedule (`worker_exports`, `worker_exam_papers`, every 2 minutes) once the PLAT-01 setup is done. |

### Step 0.6: One current enrolment after promotion

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 3 | ACAD-01 (DB-09) | Critical | Promotion leaves last year's enrolment active: two active enrolments per student, broken profiles, double counts | Fixed | Fixed, but not the way the audit suggested. Last year's enrolment stays active on purpose: closing it would end each promoted student's bus seat and hostel bed (the status triggers do that) and empty last year's rosters. Instead the database now names ONE current enrolment per student (`app.fn_current_enrolment_id`: the active enrolment in the session in force, otherwise in the latest session) and pages filter with `is_current`. Before the school switches session that is this year's class; after the switch it is next year's. 16 database routines and 32 pages use the rule: profile, student list, dashboards, strength, class and fee reports, parent and student portals, ID cards, certificates, no-dues, settlements, transfers, class and whole-school message lists, sponsorship, coaching, library and shop charges, teacher access, bus and hostel allocation. Section lists show this year's sections (the enrol and transfer pickers also offer a year that has not started, named). Switching session moves running bus and hostel allocations onto the new enrolment so their fees go on this year's ledger; nothing is ended. "Admitted this month" no longer counts promotions as admissions. No "one active row per student" index was added: one row per student per session is already unique, and that index would forbid promotion itself. Tests: `audit_current_enrolment` (38 checks: a real promotion, checked before and after the switch) and browser test `promotion-current-enrolment` (fails with the rule switched off, passes with it on). Left as they were, by decision: the family fee counter and family payment still include an earlier year while it has a balance; student-login creation; the leaving-certificate candidate list. |

### Step 0.7: Database test suite green

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 100 | TEST-02 | Medium | Database test suite is red on 4 files | Fixed | All 403 files, 8,531 tests pass on a freshly built database. None of the last three failures was a product defect; each was a test that had gone stale or depended on the calendar. `certificate_digital_signature`: still expected a principal to upload a logo, which the team removed on purpose in `20261204000700_branding_owner_only.sql`; the check now expects the refusal. `withdrawal_settlement`: students were enrolled "today" but left on the 6th and 12th of the month, so it only passed in the first six days of a month; the joining date is now pinned to the 1st. `invigilation_duty_roster`: the teacher started "90 days ago" while the papers are fixed in September 2026, so it broke for good on 8 December 2026; the start date is now fixed. (`portal_roles_boundary`, the fourth file, was fixed in step 0.3.) Still open, not part of this finding: about four files count rows across every school and fail if browser tests have left data in the same database; they pass on a clean one, which is how CI runs them. |

## Phase 1: make daily work safe and fast

### Step 1.8: Five quickest click wins

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 42 | UX-03 | High | The busiest screens ask for avoidable clicks and accept no context | Partial | Done: the register loads itself, accepts a link naming the section and date, and keeps Save pinned to the bottom; mark entry reopens the sheet used last and accepts a link naming the section and subject; the cash counter is keyboard-only (scan or type, Enter looks up, Enter collects, Enter prints, cursor returns to the challan box) and accepts a link naming the challan; the teacher dashboard opens the register and each mark sheet directly. Not done: the receipt still needs one Enter to print (printing by itself would mark the first copy as a duplicate on the next press, so it needs a product decision), mark entry does not yet list the teacher's own papers first or offer Next subject, and the other daily screens (homework, challans, defaulters, leave, certificates) still cannot be opened pre-filled. Tests `e2e/quick-paths.spec.ts`, two added to `e2e/teacher-mark-entry.spec.ts`. |
| 135 | UX-12 | Low | Search results stop one step short of the record | Fixed | A staff result opens that person's page; a challan result opens the cash counter with the challan looked up (for owner and accountant; other roles keep the challan list); arrow keys reach page results; the hint shows Ctrl K off a Mac. Migration `20270105060000`, tests `audit_search_links` and `e2e/quick-paths.spec.ts`. |

### Step 1.9: Loading, error, not-found and no-access screens; set-up dead ends

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 33 | ARCH-03 (UX-01) | High | No loading, error or not-found screens; failed queries look like empty data | Fixed | Every area (staff, parent portal, student portal and the site root) now has an error screen with a reference number and a working "Try again", and a not-found screen with a way back. A read the database could not answer (no reply, time-out, broken query) now stops the page and shows the error screen instead of drawing "No students"; ordinary refusals and "not found" answers still reach the page as before. Reads give up after 20 seconds instead of hanging, and a read that gets a gateway 502/504 is tried once more; so is a database function called while a page is rendering that gets a 502 (added in step 1.10 after the full browser run showed a dropped gateway connection putting up the error screen). A thin progress bar at the top shows that a click was received; per-page loading skeletons were tried and removed because they turn redirects and 404s into 200 responses. The stricter reads exposed one page that had never worked: the audit-trail list on Communication > Segments asked for a column that does not exist; fixed. Tests: `lib/supabase/strict-reads.test.ts`, `lib/supabase/backend-fetch.test.ts`, `e2e/status-screens.spec.ts`, one new case in `e2e/dynamic-audience-segments-e2e.spec.ts`. Verified by stopping the local database API: the Students page showed the error screen after 20 seconds and recovered with "Try again". |
| 44 | UX-05 | High | Dead ends at set-up (cash counter, class-teacher assignment) | Fixed | The cash counter with no counter set up now says so, names who can add one and links to the place on the same page; the register with no class assigned says who assigns it, and an administrator with no sections gets a button to Classes & Sections. The set-up guide already lists the three steps that cause these dead ends. No "notify the principal" button was built. Test: `e2e/status-screens.spec.ts`. |
| 91 | ARCH-04 | Medium | Three access layers disagree; 193 of 249 staff pages open for a class teacher by URL | Partial | Done: one shared "You do not have access to this page" screen, and 10 areas (payroll, accounts, expenses, users, roles, feature flags, impersonation, audit export, compliance, onboarding; 27 pages) now refuse the wrong role at the door from one table of allowed roles. A unit test fails if the menu shows a role a page that the gate would refuse, or if a listed area loses its gate. Campuses was gated at first and then reopened in step 1.10: the full browser run showed that every member of staff is meant to open it to see the campus they were given. Left: the other areas still rely on their own page checks plus the database rules, and Fees still redirects to the dashboard without a message because existing tests depend on it. Tests: `lib/auth/module-access.test.ts`, `e2e/status-screens.spec.ts`. |

### Step 1.10: Error tracking, health endpoint, alerts

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 38 | REL-01 (API-14) | High | No error tracking, logging, health check or alerts | Fixed | Every failure now leaves one structured line in the server log, with its cause: pages and requests that throw (`instrumentation.ts`; the line carries the same reference number the error screen shows), failed reads, API routes that answer 500/502/503 (32 places), background jobs, and the 73 places that turned an unknown database error into "Something went wrong" and threw the original away. Phone numbers, CNICs, e-mails, tokens and query strings are kept out of the log. `GET /api/health` is a public address for an uptime monitor (ok, degraded when a background job is not running, 503 when the database does not answer). With `ALERT_WEBHOOK_URL` set, failures are also posted to a chat channel, at most once per fault per ten minutes; a new 15-minute job has the app check the job list and alert when a job is not running. The purge job that answered 200 after a failed database call now answers 500. How to use it: `apps/academy/docs/monitoring.md`. Migration `20270105080000`, tests `lib/observability/observability.test.ts`, `audit_monitoring`, `e2e/health-check.spec.ts`. Owner: point an uptime monitor at `/api/health` and set `ALERT_WEBHOOK_URL`; an error tracker with history (for example Sentry) is still a choice to make. |

### Step 1.11: Cache the session context per request

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 32 | ARCH-01 (PERF-02) | High | 18 to 29 sequential back-end calls per page; nothing cached | Partial | The repeated sign-in checks are gone; the 3-to-5-call target is not reached. Measured on the built app, the 17 identical "who is this user" calls on `/students` were the sign-in check in `middleware.ts` running once for every link the page fetched ahead of time (15 links, each a full request). Links in the signed-in areas now use `components/app-link.tsx`, which does not fetch ahead; a guard test keeps new pages on it. A click is as fast as before (124 ms against 135 ms, median of 5 clicks on 4 links). The frame around every page now makes its reads together in two rounds instead of about ten one after another, the school logo link is reused for 45 minutes, and an identical read within one page is made once (`lib/supabase/request-memo.ts`, which also restores what the framework stopped doing when reads got a time limit in step 1.9). Back-end calls per page view, before and after: `/students` 31 to 15, `/attendance/register` 28 to 18, `/staff` 26 to 17, `/exams/marks` 21 to 12, `/fees/counter` 21 to 16, owner dashboard 45 to 37, teacher homework 27 to 14. Still to do: one database function that returns the whole frame in one call (about 8 fewer calls a page), and the pages that look up the user and the campus again with their own column lists (1 to 3 calls a page). |

### Step 1.12: Messaging correctness

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 30 | COMM-03 | High | Opt-outs, quiet hours, wallet debit and fallback are never applied at send time | Partial | Opt-outs, quiet hours and the prepaid balance are now applied when a message is actually sent, in the database, at the two points every message passes (`claim_message_batch`, `record_message_attempt`). A message to a number or address that opted out is cancelled with the reason, and a STOP reply now matches however the gateway writes the number. A reminder or campaign message that falls due in quiet hours is held to the end of the window (a window inside one day used to be held a day too long). An accepted SMS is costed from the rate card and taken from the prepaid balance, and every attempt records the channel it really went out on. The Outbox says why a message did not go. Messages queued without a class are labelled from their template. The rules are written down in `docs/messaging.md`. Tests: `audit_message_rules` (49 checks), `e2e/message-rules.spec.ts`. Not done: falling back to the next channel when a send fails outright. Needs the owner: sending is never stopped by an empty balance (the cost is recorded as pending), because stopping absence alerts for a school that bought no credit would be worse; say if non-urgent messages should stop at zero. Found on the way: the message worker has no WhatsApp provider, so WhatsApp messages from the outbox (fee slips, certificate links) fail with "no provider". |
| 31 | API-01 | High | Digests are marked sent by a development stub | Fixed | Report digests go to real providers: email through the mail service, SMS through the school own gateway, WhatsApp as before. A channel with no provider fails with that reason, and the Digests screen shows it. The development stub runs only when `DIGEST_TRANSPORT=dev` asks for it and is refused on the live site (the same now holds for `MESSAGE_TRANSPORT=dev`). Tests: `lib/digests/process.test.ts`, `e2e/report-digests.spec.ts`. |
| 15 | COMM-02 | High | Any staff role can queue arbitrary SMS to any number and read the whole outbox, including activation links | Fixed | Only the roles that run communication (leadership, admissions officer, receptionist) can read, add or change outbox rows and batches; send attempts follow the same rule. A teacher, accountant or librarian sees nothing and cannot queue an SMS, including through the claim function, which handed back whole messages. The compose action says so in a sentence, and the dashboard shows its message count only to those roles. Two team tests that read the outbox as a teacher and as a librarian now read it from outside that session. Left as it is: the communication roles can still read an invitation link in a message (step 1.16 adds a second proof, so the link alone will not open the account), and the functions that apply a delivery receipt or resolve an attempt still accept any staff role of the school (they return no message text; step 2.23). |

### Step 1.13: Fee correctness

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 16 | FIN-04 | High | A challan's amount due includes a frozen copy of older arrears, inflating what the counter and gateway ask for | Fixed | What a family owes on a challan is now worked out from the ledger on the day it is asked for, not from the arrears frozen on the paper when it was printed. The counter, the parent portal, the online payment amount, fee slips and reminders all use that figure; the counter shows the printed total beside it and, when the two differ, says what the difference is. Reports that add challans up (class report, ageing, dashboard, outstanding drill-down, clearance, transfer certificate) count each challan's own amount, so an unpaid month is no longer counted again on every later challan that carried it. The printed amount (`net_paisa`) keeps its meaning, and bank reconciliation still matches the printed amount because that is what the bank collected. Written down in `docs/fees.md`. Tests: `audit_fee_rules` (78 checks), `e2e/fee-rules.spec.ts`; one team browser test that inserted a challan with no ledger charge now posts the charge too. Found on the way, not fixed: a payment is settled only against challans of the enrolment it was recorded on, so money paid this year for last year's dues lowers what is owed but leaves last year's challan marked unpaid. |
| 17 | FIN-05 (DB-10) | High | Challan numbers repeat across campuses of one school | Fixed | Each campus and session of a school now has its own 4-digit series inside the 12-digit challan number (`challan_series`), and a unique index refuses a duplicate. Numbers that were already issued twice are kept as they are and flagged (`number_is_shared`); typed at the counter while both challans are open, such a number no longer picks one of the two but asks the cashier to find the student by name. The team test whose fixture relied on two campuses issuing the same number now puts its two challans in the flagged state. New numbers start with the series, so they look different from old ones; the length and check digit are unchanged. |
| 20 | FIN-08 | High | Late fees are never posted | Fixed | Late fees are now charged. A nightly job (`fees_apply_late_fee`) adds the fee to each overdue challan as its own line, and it is also added at the moment a payment is recorded or an online payment is started, so the amount asked for and the amount charged agree. A challan is paid when its charges and its late fee are both in; money goes to the charges first. A percentage fee is worked out on the charges only, so it does not grow on itself. Rules that already existed were given a cut-over date of the deploy day, so the first run does not charge months of late fees in one night; the Late fee rules screen shows the date. Two team tests that expected the late fee to disappear once the principal was paid now pay it. Needs the owner: say if older overdue challans should be charged too (one line of SQL in `docs/fees.md`). On a database without pg_cron the nightly job does not run by itself (see step 0.5). |
| 74 | FIN-09 | Medium | Payment reversal touches only the ledger | Fixed | Reversing a payment now undoes all of it in one step (`reverse_payment`; owner only, with a reason; the Reverse payment button on the student page, or reversing its ledger entry): the ledger, what the payment had settled on the challans (they go back to unpaid or part paid), the receipt (cancelled, cannot be reprinted) and the accounts voucher. The payment stays in the list, struck through, with who reversed it, when and why. Reporting follows the rule the team's cash book already keeps: the day the money was taken is not rewritten and the reversal counts against the day it was made (dashboard, monthly collection, class report, collection export). A cash payment reversed before its shift is closed is no longer expected in the drawer; a shift already counted keeps its figures. A reversed payment is not offered as an advance, at the counter or on the parent portal. |
| 77 | FIN-13 | Medium | Challans cannot be generated or printed by class; batch fails above 400 | Fixed | The Challans screen takes a class and, optionally, a section; Generate, Dry run and Print all work on that choice. A month with more than 400 challans no longer fails: the print link leads back to the screen with one link per class, or per section where a class alone is over the limit, and a month with nothing to print says so on the screen. Tests: `lib/challan/print-plan.test.ts`, `e2e/fee-rules.spec.ts`. Not checked here: the printed pages themselves, because this test environment has no PDF renderer; the request for a class or section file was checked up to the point the renderer is called. |

### Step 1.14: Payroll and leave correctness

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 18 | FIN-06 | High | Loan recovery is not capped by pay while net pay is floored at zero | Fixed | Loan and advance recovery now takes only what the month's pay can bear: the instalment, the loan's outstanding balance, or what is left of the pay after attendance, tax and other deductions and the campus's take-home floor, whichever is smallest; an employee's oldest loan is served first. What is written on the loan is exactly what was deducted. The rest stays owed and the next run tries again, and the recovery row says when only part of an instalment was taken. Written down in `docs/payroll.md`. Tests: `audit_payroll_leave` (39 checks), `e2e/payroll-leave-rules.spec.ts`. Found on the way and fixed: the standard salary components (basic, house rent, medical, conveyance, EOBI) were dated to the day they were first added, so a run for an earlier month, such as last month's payroll generated on the 2nd, had gross pay 0 for everyone. They now apply to any month, and standard components already in a school whose start date nobody chose are moved back. Two team database tests and two team browser tests added component rows by hand to get round this; they now check what the run itself produces. |
| 19 | FIN-07 | High | No way to mark a payroll run paid | Fixed | A locked run can be marked paid from Payroll, Runs by the owner or the accountant: the date the salaries went out and, optionally, the bank batch or cheque number. The run then shows "Paid on" with the date and reference. For a school that keeps accounts in the app, salaries payable are cleared against the bank on that date (the accounts code for a paid run already existed; nothing could reach it). A run cannot be marked paid twice, with a future date, or with a date before the month it is for. Tests: `audit_payroll_leave`, `e2e/payroll-leave-rules.spec.ts`. |
| 21 | HR-04 | High | Approved leave can be self-cancelled after it was taken | Fixed | An employee can cancel their own approved leave only until the day before it starts. After that the screen says to ask HR and the database refuses. HR, the principal or the owner can still cancel it from the Staff Leave Roster (for leave approved but not taken), and cancelling now also removes the "on leave" marks the approval wrote on the staff register for those dates; marks entered by hand or by the biometric device are left alone. The team browser test in which a teacher cancelled leave that had already started now has the owner cancel it. Tests: `audit_payroll_leave`, `e2e/payroll-leave-rules.spec.ts`, `e2e/substitute-teacher-assignment.spec.ts`. The roster's Cancel button now asks first and says what cancelling does (it used to act at once). |
| 22 | HR-05 | High | Unpaid leave spanning two months is deducted in full twice | Fixed | Unpaid leave is deducted in the month its days fall in: each payroll run counts only the working days of the leave that lie inside its own month, so leave from the 28th to the 3rd is no longer deducted in full twice. Tests: `audit_payroll_leave`. |

### Step 1.15: Exam safety

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 24 | ACAD-03 | High | Paper set-up can be changed or deleted after marks are entered or approved | Fixed | Step 1.15. A paper cannot be changed once any section is approved; a part with marks cannot be removed; a maximum cannot go below a mark already entered; a paper with marks or attendance cannot be deleted. `20270105120000_audit_exam_rules.sql`. |
| 25 | ACAD-04 | High | No "release results" step; parents see results section by section as marks are approved | Fixed | Step 1.15. New release step on Exams, Results: parents and students see results, positions, report cards and result messages only after the school releases them, per section or all at once; a release can be taken back. Existing results are recorded as released on deploy. |
| 26 | ACAD-05 | High | Mark grid can silently lose typed marks on a dropped connection | Fixed | Step 1.15. The mark grid keeps unsaved marks, shows how many are waiting, retries by itself, and warns before leaving the sheet or closing the tab. |
| 14 | ACAD-02 | High | Whole-class mark sheets readable by any campus user | Fixed | Step 1.15. The mark sheet function now shows marks only to those the marks table allows (exam office, the subject teacher). Others get the student list with blank cells. `docs/exams.md`. |

### Step 1.16: Family privacy

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 11 | PORTAL-01 | High | A parent blocked by the office can re-link the child himself | Fixed | Step 1.16. "Blocked by the office" is now its own fact (`student_guardian.portal_blocked_at`). While it stands, "Add another child", the signed-out claim page and invite activation all leave the child hidden, and the medical record is refused. Only the office lifts it. Existing switched-off links are treated as blocked when the audit log shows staff switched them off. `20270105130000_audit_family_privacy.sql`, `docs/family-privacy.md`. |
| 10 | AUTH-01 | High | Guardian invite preview reveals the full phone; activation does not prove the phone was verified | Fixed | Step 1.16. The invite preview shows the phone with its middle hidden for every invite; the full number is read by the server only. Activation needs a session opened by one-time code and a right code recorded by the server for this invite in the last 15 minutes. Signed-out and signed-in callers can no longer record code attempts. Checked against the local auth service (a code session is marked `otp`, a password session is not). `docs/family-privacy.md`. |
| 53 | PORTAL-02 | Medium | Guardian CNIC and phones readable by the other parent and by every staff role | Fixed | Step 1.16. A parent reads only their own guardian record. Librarian and HR manager read none. The CNIC columns of `guardian` and `family_group` are no longer selectable; leadership, admissions officer and receptionist read them through functions, campus by campus. Student list, family list, search box and report builder follow. Not done: a principal of one campus can still see a guardian CNIC of another campus in the audit log (see DB-11). `docs/family-privacy.md`. |
| 12 | HR-02 | High | Audit log shows salaries, bank details, loans and CNICs to principals | Fixed | Step 1.16. Audit-log rows of salary, bank, loan, payroll and settlement tables (14 tables, listed in `audit_owner_only_table`) are readable by the owner and support only; a principal still reads the rest. Staff CNICs in the log were already readable by the same principals through the staff record, so they are unchanged. `docs/family-privacy.md`. |

### Step 1.17: 1,000-row limits

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 36 | DB-04 (REL-02) | High | Lists and totals silently stop at 1,000 rows | Fixed | The API returns 1,000 rows for one request and does not say when it stops. Fixed in three parts. (1) Totals are counted by the database: the dashboard attendance figure and the Outbox figures (the Outbox "Delivered" count froze at 1,000). (2) Lists that must be complete are read a page at a time (`lib/supabase/all-rows.ts`, new `allRowsFor` for long id lists): section strengths and "unplaced" students, the monthly staff attendance and leave reports, admissions (applications, offers, documents, enquiries, interviews, test sittings), student pickers (tickets, notes, hifz), the admission register and its CSV, the Users list (it was sorted students first, so the accounts cut off were the staff), message segments, the audit-trail export (the file held 1,000 rows while the record said all had left), timetable clash data, exam re-checks, seating and behaviour, curriculum reports, library (stock audit, fines, dashboard, reports), shop stock and sales, assets, transport, homework, parent meetings, deposits, withdrawals, recycle bin, vaccinations, import reports, certificate register. Three reads asked for 5,000 to 20,000 rows in one request and got 1,000 (library stock audit, shop sales report, syllabus variance). Parents were also listed in five staff pickers (interview panel, petty-cash custodian, maintenance owner, ticket assignee, qualifications); those now list staff only. (3) Every other read on the server is watched: an answer of exactly the cap to a request with no limit is logged as `read_cut_off_at_row_limit` and sent to the alert channel (`lib/supabase/backend-fetch.ts`), so a list that outgrows one request is no longer silent. No database change. Tests: `e2e/lists-past-1000-rows.spec.ts` (1,080 marks, 1,205 copies, 1,150 messages), unit tests for the helpers and the detector. Notes: `docs/long-lists.md`. Not done, on purpose: no lint rule (the app has no ESLint config; the run-time check stands in for it); about 740 other reads have no limit and were left as they are because they are small by nature (one section, one student, set-up tables) and are now watched; long lists still load in full rather than page by page on screen, which is a speed matter for very large schools, not a correctness one. |

### Step 1.18: Admissions

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 27 | ACAD-06 | High | A principal cannot complete a walk-in admission or enrol from an offer | Fixed | Step 1.18. The principal is added to fn_enrol_from_offer and record_admission_fee_payment, so a walk-in admission by a principal no longer fails at the last step and a principal can take the fee and press Enrol on an accepted offer. Reconciling a cheque stays with the owner and accountant. Proved by pgTAP (principal walk-in, fee, enrol; teacher still refused) and a browser test where a principal admits a walk-in child. See apps/academy/docs/admissions.md. |
| 72 | ACAD-13 | Medium | Applications cannot be rejected or withdrawn | Fixed | Step 1.18. New status withdrawn, new functions reject_application and withdraw_application with a required reason kept on the application (who, when, why). Reject is offered until an offer is made, withdraw until enrolment. Closing releases the offer's seat (the waitlist is promoted), the waitlist place, a coming interview and an unsat test seat. A rejected or withdrawn application no longer blocks re-applying and cannot be given an offer. Reject and Withdraw buttons with a reason on the applications list. Left for the owner: an admission fee already received is not reversed by a withdrawal; the amount is shown and there is no admission-fee refund screen yet. |
| 73 | ACAD-14 | Medium | Walk-in admission records unverified documents as verified; no father's name | Fixed | Step 1.18. The Walk-in Desk lists the class's documents with nothing ticked: a ticked one is recorded as verified, a required one left unticked as promised by a date (14 days by default, 30 at most) with a follow-up call in the diary, an optional one not at all. The form asks who the adult is (father, mother, ...) and, unless it is the father, the father's name; the guardian is linked with that relationship and the student has a father's name. The same two questions are on the Enrol row of an accepted offer. Not changed: a zero-fee walk-in is still recorded as a waiver approved by whoever is at the desk. |

## Phase 2: structure

### Step 2.19: Navigation and dashboards

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 41 | UX-02 | High | The menu does not fit the product: 185 items for a principal, nothing remembered | Partial | Step 2.19. Done: a section opened by hand stays open and is remembered; pages can be pinned (up to 8) and the last 6 opened are listed under Recent, per person per device; class and subject teachers no longer see Mark Review, Consent, Rooms, Subjects, School Timings, Subjects & Periods or Exam Terms (51 and 49 sidebar items, from 55 and 54). Not done: regrouping the menu from 22 sections to 9, separating set-up pages from daily ones, and merging duplicate pages. That is a product decision in a file the team changes almost daily. See apps/academy/docs/navigation-and-approvals.md. |
| 43 | UX-04 | High | Dashboards do not lead to the work; approvals scattered over 20 screens | Fixed | Step 2.19 (teacher dashboard rows in step 1.8). New Approvals Inbox at /approvals counts 21 queues for the signed-in person, with the total in the header on every page and a tile on the dashboard; counts follow the same role, campus, not-your-own and whose-turn rules as the deciding functions. Dashboard figures, fee promises due today, unmarked sections and absentees are links; quick actions put each role’s daily work first. The decision itself is still taken on each queue’s own screen, one click from the inbox. Also: an owner whose sign-in carries no campus can now open the Today lists. |

### Step 2.21: Lists, forms, design consistency

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 104 | UX-07 | Medium | Lists cannot be sorted or paged; filters need an extra click | Partial | Step 2.21. Done: all 55 filter bars apply a choice as it is made (dropdown, tick box, date) without a press on Show, with no page reload, so typed text and scroll position are kept; typed text still waits for Enter. Students and Fee defaulters sort by column heading with the order in the address (only columns the page lists are accepted). One shared pager with a 'Showing 51-100 of 640' line on those two lists. Eight capped lists now say when they are cut short. Left: sorting on the other lists (the recipe is in docs/lists-forms-and-design.md); about 40 more pages read a fixed number of rows without saying so; the Students page weight was not re-measured. |
| 105 | UX-08 | Medium | Four form patterns; weak validation; date picker; no type-ahead | Partial | Step 2.21. Done: every dialog asks 'Close without saving?' before an outside click or Escape discards what was typed (the corner button and Cancel still close at once); 27 long dropdowns of staff or students get a type-to-find box (name, class or GR number); the date field reads '10 Dec 2026', accepts 10/12/2026 typed by hand (the team had added this), opens with the down arrow and closes with Escape; the challan billing month starts on this month. Left: one form pattern with a message under each field; the 17-field Add Staff dialog; 10 dropdowns of people built on the Radix select; 7 forms that ask for a typed GR number. |
| 106 | UX-09 | Medium | Design drift between modules | Partial | Step 2.21. Done: the 9 browser alert boxes in Communication are toasts; money is written by one formatter (formatPkr) on about 35 screens, which also removes 57 number formats that followed the device's settings and could differ between server and browser; 27 brighter blue buttons use the brand colour; a guard test (lib/design-rules.test.ts) fails if any of these come back, in place of a lint rule the app has no runner for. Left: Payroll and Communication still use about 1,000 raw palette classes for text, borders and chips; pages that bypass the shared Table and Select components; the dark-mode classes stay because the team's Tailwind config keeps them on purpose. |

### Step 2.22: Parent portal and Urdu

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 45 | UX-06 | High | No Urdu or right-to-left in the staff app; portal Urdu on 8 of 25 pages | Partial | Step 2.22. Done in the parent portal: every page now reads the parent's language (all 25 plus the new home screen, up from 8; 301 strings added in English and Urdu, 461 in all, each with an Urdu text); Noto Nastaliq Urdu is served by the app instead of depending on the phone; names, amounts and dates inside Urdu keep the app's typeface and Latin figures; a date after an Urdu label is no longer rearranged by the browser; month and day names are Urdu; spacing uses start and end instead of left and right; tests fail if a new portal page skips the language, a string has no Urdu, or a left/right class comes back. Left: the staff app and student pages are still English only with no right-to-left layout (the ten busiest staff screens were not translated); refusal messages from the server, browser-tab titles and text stored in English (subject names, withheld-result reasons) stay English; the left/right classes outside the portal were not converted. See docs/parent-portal.md. |
| 108 | UX-11 (PORTAL-05) | Medium | Parent portal is hard to use on a small phone | Partial | Step 2.22. Done: the portal opens on a home screen with a card per child and a large tile for each of the 19 pages; on a phone the menu is Home, four main pages and More in place of 19 small pills in a sideways-scrolling row, and each link is at least 40px tall; the chosen child is remembered across the ten pages that show one child (kept as a display preference only, always matched against the parent's own children); a parent whose child has left is told so, and a child not yet placed in a class is told apart from both; an app manifest and icons let a phone add the app to its home screen. Left: nothing works without a connection (no offline copy of any page); pages still name the child three ways in their addresses, behind the one shared memory. Also fixed here though not in the audit: the parent's challan slip printed a made-up bank name and account number when the school had set none; it now shows only the school's own details or says to ask the office. See docs/parent-portal.md. |

### Step 2.23: Systematic security guard and grants

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 112 | SEC-15 | Low | Anonymous role holds grants on about 524 tables and 30 privileged functions | Fixed | Step 2.23: the visitor (anon) role holds no table or sequence rights and can run only 13 listed functions; new tables are closed by default; six messaging policies moved from "everyone" to signed-in users. A guard test (audit_security_guard.test.sql) fails if a new function is open to visitors or a full-rights function has no caller check. See docs/security-guard.md. |
| 13 | AUTH-14 (HR-01) | High | A school-level super admin can change plan and modules of any school | Fixed | Step 2.23: plan and modules can be changed only by the platform team (platform_admin table), from Platform, school card, Plan and modules. A school sees its modules read-only; its own Super Admin is refused at the database. |
| 114 | AUTH-09 | Low | HR manager can pre-set a staff login role of owner | Fixed | Step 2.23: noting a role on a staff record is checked like giving it: HR cannot note Principal, Owner or Super Admin (register, role change, bulk role, import). Forms offer only allowed roles. Existing Owner or Super Admin notes on records with no login were cleared. |
| 57 | AUTH-07 | Medium | Forced password change enforced on pages only | Fixed | Step 2.23: on a temporary password the middleware refuses API routes (403) and server actions, and the database treats the session as belonging to no school, so direct requests get nothing. Students: the portal lookup returns nothing until the password is changed. |
| 55 | AUTH-05 | Medium | Test simulators are live in production | Fixed | Step 2.23: simulated receipts, inbound WhatsApp messages and template status need a database switch only the service key can turn on (off by default) as well as ACADEMY_TEST_TOOLS=1; the server actions also refuse outside a test server. |

### Step 2.24: Two-factor, lockout in auth, security headers

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 56 | AUTH-06 | Medium | No two-factor sign-in; password policy is length only | Fixed | Step 2.24: any staff account can add an authenticator app from Profile (two-step sign-in). A school owner can require it for owner, principal, accountant, HR manager and super admin on the Users page; the platform team can require it for platform admins (set_platform_two_step). Until the code is typed, the session is answered by the database as a stranger and by API routes with 403. Lost phone: "Reset two-step" on the Users page (audited). It is optional until an owner switches the rule on. Passwords stay at 10+ characters plus a banned list; leaked-password protection is a Supabase dashboard option. See docs/sign-in-security.md. |
| 49 | SEC-11 (AUTH-03) | Medium | Login lockout is bypassed by calling the auth API directly | Partial | Step 2.24: the lockout count is now kept by the sign-in service itself (hook_password_verification_attempt, hook_mfa_verification_attempt), so guesses sent straight to it lock the account; verified on the local stack (e2e/sign-in-lockout-direct.spec.ts). Owner action: on the hosted project these two hooks must be switched on in the dashboard (Authentication, Hooks) and Supabase offers them only on Team and Enterprise plans. On Free or Pro the gap stays open; the alternative there is Supabase CAPTCHA protection, which is not built into the sign-in forms yet. |
| 64 | PLAT-04 | Medium | No security headers | Fixed | Step 2.24: every response carries nosniff, referrer policy, frame denial, HSTS and a permissions policy (next.config.mjs); every page carries a per-request content security policy with a one-time script value (middleware.ts, lib/security-headers.ts). Sign-out now redirects to a same-site relative address. Every page is now built per request. See docs/sign-in-security.md. |

### Step 2.25: PDF pipeline

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 37 | PERF-03 (ARCH-06) | High | PDFs rendered by a browser inside the request; Urdu PDF font missing | Partial | Step 2.25: the Urdu font is now in the repository (assets/fonts, 527 KB, open licence) and is used before any system font. The PDF browser is shipped only with the routes that print: 27 of 404 route bundles instead of all (pdf-routes.mjs, checked by lib/pdf/routes.test.ts against the real import graph). Every printing route has a time limit (60 s single, 300 s batch) and every render has its own clock, so a stuck page is abandoned instead of holding the request. One browser is kept and shared, at most 2 prints at a time (ACADEMY_PDF_CONCURRENCY). Not done: batches (a section of challans, ID cards, admit cards, report cards) are still printed while the person waits, bounded by the existing caps and the 300 s limit; only printable reports go through the background queue. Moving the other batches to the queue changes how staff receive the file (a download that arrives later), so it is left as a product decision. See docs/pdf.md. |
| 127 | API-15 | Low | PDF cost: no browser pool, re-rendering, missing time limits | Fixed | Step 2.25: one shared browser instead of a new one per document (lib/pdf/render.ts), with a limit on parallel prints, a time limit per document and one automatic retry if the browser died. Payslips are no longer printed again when nothing changed: each stored slip remembers what it was built from (payslip.source_sha256), "Generate payslips" on a finished run prints 0, and a download serves the stored file after checking it against the ledger hash. ID cards, admit cards and the other batch routes have time limits. Tests: lib/pdf/render-browser.test.ts (real browser), lib/payroll/payslip-store.test.ts, e2e/payslip-pdf.spec.ts. |
| 137 | PLAT-06 | Low | PDF browser packages pinned and untested as a pair | Fixed | Step 2.25: `pnpm run test:pdf-production` prints PDFs with the exact production pair (playwright-core 1.62.0 and @sparticuz/chromium 152.0.0), including Urdu with the bundled font, 8 documents through one browser, and the script and network blocks. It passes here. A CI step runs it on every push (.github/workflows/ci.yml); that workflow change could not be run from this session, so its first run on GitHub is the confirmation. Upgrade steps are in docs/pdf.md. The test also found that the production browser dies when a browser context is closed, which shaped the shared-browser design. |
| 139 | FIN-17 (new) | Medium | "Export defaulters" and the collection dashboard's monthly export are queued and then always fail | Fixed | Found while testing step 2.25 (not in the original audit of 138). Fees > Defaulters "Export" and the collection dashboard "Export to Excel" showed "Export queued", then the worker failed the job three times with DATASET_NOT_IMPLEMENTED and the person was told the export could not be generated: a later database change had replaced the by-name lookup of export builders with a fixed list that left both out. Restored the by-name lookup (20270110010000_audit_export_dispatch.sql), so a new dataset cannot be forgotten there again. Also fixed: a failing job was retried at once and used all three claims of a worker run, making every newer export wait; jobs with fewer attempts are now claimed first. Tests: audit_export_dispatch.test.sql (17), and both browser specs now wait for the worker to finish the file. |

### Step 2.26: Audit trigger and audit coverage

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 34 | DB-01 (PERF-01) | High | Audit trigger makes every write in a school wait in one queue | Open |  |
| 96 | DB-11 | Medium | Audit coverage uneven: 271 tables unaudited, pay data unredacted | Open |  |

### Step 2.27: Module switches and custom roles

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 80 | HR-06 (ARCH-05) | Medium | Module switches hide menus but enforce almost nothing | Open |  |
| 81 | HR-07 | Medium | Custom roles do nothing and cannot be assigned | Open |  |
| 86 | HR-15 | Medium | Menu and function roles disagree; no storekeeper or warden role | Open |  |

### Step 2.28: Staging, migrations, documentation, legacy app

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 40 | PLAT-03 (DB-06, DB-07) | High | Future-dated migrations, no staging, no safe-migration rules | Open |  |
| 98 | PLAT-05 | Medium | No backup, rollback or staging procedure | Open |  |
| 130 | ARCH-10 | Low | Two products in one repository; no Academy documentation | Open |  |
| 103 | TEST-05 | Medium | Legacy app fails type check with 439 errors and is not in CI | Open |  |
| 99 | TEST-01 | Medium | CI is one serial job near its time limit; retries hide flaky tests | Open |  |
| 101 | TEST-03 | Medium | No lint step or lint configuration | Open |  |
| 102 | TEST-04 | Medium | No dependency, type-drift or migration checks in CI | Open |  |
| 133 | DB-15 | Low | `seed.sql` is referenced but missing | Open |  |

### Step 2.29: Webhook and integration hardening

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 58 | API-05 | Medium | School-written certificate HTML runs in a headless browser with scripts and network | Fixed | Done in step 2.25: every PDF is printed in a sealed page with scripts off, the network off and every request refused (lib/pdf/render.ts), and this is the only place a browser is started. A school-written template can no longer run script or pull an internal or outside address into a PDF; lib/pdf/render-browser.test.ts proves both with a real browser and a local server that counts requests. Behaviour change: a picture referenced by web address in a template no longer appears; logos, signatures and stamps were already embedded by the app. |
| 59 | API-06 | Medium | SMS gateway address allows requests to internal hosts | Open |  |
| 60 | API-08 (AUTH-08, FIN-16) | Medium | Payment webhook: owner-named signing key, global transaction ids, swallowed bad amounts | Open |  |
| 63 | API-12 (COMM-08, HR-09) | Medium | Receipt and GPS webhooks: one shared secret, school id unsigned; WhatsApp payload not handled | Open |  |
| 61 | API-09 (PORTAL-04) | Medium | Public enquiry and certificate-check rate limits can be bypassed | Open |  |
| 62 | API-10 | Medium | Public branding route serves signature and stamp images | Open |  |
| 89 | API-04 | Medium | Exam-paper callback is unreachable behind the sign-in gate | Open |  |
| 90 | API-11 | Medium | One exam-paper pipeline returns placeholder questions in production | Open |  |
| 124 | HR-21 | Low | Biometric device serials are unique globally, not per school | Open |  |

## Phase 3 and backlog

Everything not named in a roadmap step above. Worked through after Phases 0 to 2, highest severity first.

| # | Id | Sev. | Finding | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 23 | HR-03 (DB-12) | High | Retention purge has no hold, approval or opt-in | Open |  |
| 65 | HR-08 | Medium | Report previews and a CSV route export personal data without audit | Open |  |
| 66 | HR-11 | Medium | Grievance handlers can close complaints about themselves; table not audited | Open |  |
| 67 | ACAD-07 | Medium | Attendance percentage: fixed Sunday weekend, counts future days, two formulas | Open |  |
| 68 | ACAD-08 | Medium | A missed register cannot be back-filled; only class teacher, owner or principal can mark | Open |  |
| 69 | ACAD-09 | Medium | Attendance function accepts future dates and non-school days | Open |  |
| 70 | ACAD-10 | Medium | Approved student leave never reaches the register or SMS logic | Open |  |
| 71 | ACAD-11 | Medium | Promotion ignores promotion decisions; detained students become silent errors | Open |  |
| 75 | FIN-10 | Medium | Bad-debt write-off has no campus check and no second approver | Open |  |
| 76 | FIN-11 | Medium | General ledger drifts from the fee ledger; accountant alone closes the year | Open |  |
| 78 | FIN-14 | Medium | Staff loans are self-approved; payoff is racy | Open |  |
| 79 | FIN-17 | Medium | Back-dated payments alter closed days | Fixed | Found while testing step 2.25 (not in the original audit of 138). Fees > Defaulters "Export" and the collection dashboard "Export to Excel" showed "Export queued", then the worker failed the job three times with DATASET_NOT_IMPLEMENTED and the person was told the export could not be generated: a later database change had replaced the by-name lookup of export builders with a fixed list that left both out. Restored the by-name lookup (20270110010000_audit_export_dispatch.sql), so a new dataset cannot be forgotten there again. Also fixed: a failing job was retried at once and used all three claims of a worker run, making every newer export wait; jobs with fewer attempts are now claimed first. Tests: audit_export_dispatch.test.sql (17), and both browser specs now wait for the worker to finish the file. |
| 82 | HR-10 | Medium | HR manager's Add Staff fails when an email is entered | Open |  |
| 83 | HR-12 | Medium | Leave balances: no automatic grants, lifetime carry-forward, editable ledger | Open |  |
| 84 | HR-13 | Medium | Staff exit does not check library loans or timetable | Open |  |
| 85 | HR-14 | Medium | Library fines are a separate, unreconciled cash record | Open |  |
| 87 | HR-16 | Medium | "Export school data" is incomplete and not restorable | Open |  |
| 88 | HR-17 | Medium | Suspending a school does not stop its background processing | Open |  |
| 92 | ARCH-07 (REL-04) | Medium | Multi-step saves from TypeScript can half-apply | Open |  |
| 93 | ARCH-08 | Medium | App hosted in Tokyo for users in Pakistan | Open |  |
| 94 | DB-05 (PERF-04) | Medium | 924 foreign keys without an index; none on `guardian.auth_user_id` | Open |  |
| 95 | DB-08 | Medium | Some tables have no school column | Open |  |
| 97 | PERF-05 | Medium | Query-in-a-loop on a dozen pages and actions | Open |  |
| 107 | UX-10 | Medium | Accessibility gaps | Open |  |
| 109 | FE-03 | Medium | Offline cover is narrow; offline queue shared per device | Open |  |
| 110 | FE-04 | Medium | Pages refresh twice after saves; 39 separate error mappers | Open |  |
| 115 | AUTH-11 | Low | Census file path is not prefix-checked | Open |  |
| 116 | AUTH-12 | Low | Two uploads are written before the permission check | Open |  |
| 117 | AUTH-13 | Low | Login messages reveal whether a username exists; GR login is not school-scoped | Open |  |
| 118 | ACAD-15 | Low | Sessions can overlap; no pre-check before switching session | Open |  |
| 119 | ACAD-16 | Low | Small scope gaps: roll numbers, correction approval, offer expiry date | Open |  |
| 120 | FIN-18 | Low | Concession approval has no requester-is-not-approver rule | Open |  |
| 121 | FIN-19 | Low | Money parsed with floating point in payroll and expense actions | Open |  |
| 122 | HR-18 | Low | Transport seats counted only on the start date | Open |  |
| 123 | HR-19 | Low | Stock valuation uses a lifetime average; receipts post nothing to the ledger | Open |  |
| 125 | HR-22 | Low | "Teachable subjects" in Add Staff is never saved | Open |  |
| 126 | HR-23 | Low | No report has student, class and balance together | Open |  |
| 128 | API-16 | Low | Small API items: GPS batch abort, CSV formula guard, gate matcher | Open |  |
| 129 | ARCH-09 | Low | Heavy client code; nothing lazy-loaded | Open |  |
| 131 | DB-13 | Low | 9 policies evaluate the tenant helper per row | Open |  |
| 132 | DB-14 | Low | 22 duplicate index groups; 6 views without invoker rights | Open |  |
| 134 | DB-16 | Low | Typed client bypassed 210 times | Open |  |
| 136 | UX-13 | Low | Product name and internal wording inconsistent | Open |  |
| 138 | PORTAL-08 | Low | Claim and token hardening: device lock by cookie, family lock-out, non-Pakistan numbers refused | Open |  |
