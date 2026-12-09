# Seena Academy — Full Application Audit

Audit date: 9 December 2026 · Code audited: `main` at `a42e687` · Scope: `apps/academy` (with a short review of the legacy Seena Exams app in section 13)

This is the Markdown copy of the audit report. Progress on fixing the findings is tracked in [`ACADEMY_AUDIT_FIXES.md`](ACADEMY_AUDIT_FIXES.md). The older root [`AUDIT.md`](AUDIT.md) describes only the legacy Seena Exams app.

## 1. Executive summary

### Verdict

Seena Academy is a very large school ERP (337 pages, 566 tables) built on an unusually disciplined database core. **It is not yet safe to run several schools on it in production.** The audit found 138 issues: 4 critical, 41 high, 65 medium and 28 low. Twenty-one of them were reproduced by attacking a running copy of the app with two test schools.

The good news is that none of the serious problems is a design mistake. The design is right; a number of later features were added without the checks the core has. Most of the critical and high security items are a single migration each, and the first phase of the roadmap is about one week of work.

The four things that matter most:

1. **One school can reach another school's data in a few specific places.** As a parent of school B, I retrieved the names and mobile numbers of school A's parents. As the owner of school B, I changed the income-tax table that every school's payroll uses.
2. **One accountant can make dues disappear.** I cleared a student's balance with no payment, no reason and no approver, and marked a challan paid with no cash and no receipt. Payroll approval can be bypassed the same way.
3. **Background work does not run as the code assumes.** SMS leaves once a day, 100 messages at a time, for all schools together. Late fees are never posted. About 40 scheduled database jobs probably do not exist in production.
4. **The first year-end will break student records.** Promotion leaves every student with two active enrolments.

For everyday users the cost is different: too many clicks and too little feedback. A principal's menu has 185 items. The attendance register, cash counter and mark entry each ask for steps the system already knows. Nothing ever says "loading", "that failed" or "you don't have access".

### Scorecard

| Area | Rating | In one line |
| --- | --- | --- |
| Database design and data rules | **Strong** | Row rules on every table, integer-paisa ledger, real constraints, 8,278 database assertions |
| Separation between schools | **Good core, holes at the edge** | Core tables resisted every attack; a handful of newer tables and functions did not |
| Separation between families | **Good** | A parent could not see another child's data; a few smaller leaks |
| Sign-in and accounts | **Weak** | No two-factor, lockout can be bypassed, 6-character passwords accepted, open sign-up in local settings |
| Finance controls | **Weak** | Accountant can post free ledger credits; payroll approval bypass; shared tax table |
| Business-logic correctness | **Mixed** | Many careful rules; real defects in promotion, arrears, late fees, payroll, leave, results |
| Background jobs and messaging | **Poor** | Once-a-day sending, stuck messages, opt-outs ignored, jobs that may not exist |
| APIs and webhooks | **Fair** | Secrets handled well and fail closed; provider formats untested; some shared secrets |
| Visual design | **Good** | Clean, modern, consistent tokens; drift in payroll and communication screens |
| Navigation and clicks | **Weak** | 22 sections, nothing remembered, daily screens waste 2 to 5 clicks each |
| Feedback to the user | **Poor** | No loading, error or no-access screens anywhere |
| Performance | **Good locally, at risk live** | 186 ms median here; 18 to 29 back-end calls per page will hurt over a real network |
| Urdu and accessibility | **Poor** | Urdu on 8 parent pages only; labels and table semantics missing |
| Automated tests | **Strong, with one blind spot** | Large, behavioural suites; they rarely test "what can the wrong school do?" |
| CI, release and operations | **Weak** | No error tracking, no health check, no staging, framework behind on security fixes |
| Documentation | **Poor** | None for this product |

### Fix these ten first

| # | What | Why | Ids |
| --- | --- | --- | --- |
| 1 | Close the cross-school leaks in circulars | Parents' names and phones of any school are exposed to users of other schools | SEC-01, SEC-02 |
| 2 | Make the tax table read-only | Any owner can change every school's payroll tax | SEC-03 |
| 3 | Take free ledger posting, wallet top-up and direct payroll writes away from staff roles | Single-person fraud routes | SEC-05, SEC-04, FIN-02 |
| 4 | Upgrade Next.js | The sign-in gate can be bypassed on this version; 4 critical advisories | SEC-06 |
| 5 | Give background work a real scheduler | Absence alerts, reminders, late fees, exports all depend on it | PLAT-01, API-02 |
| 6 | Fix promotion before any school's year end | Two active enrolments per student | ACAD-01 |
| 7 | Make messaging honest | Opt-outs ignored, messages stuck, digests "sent" by a stub | COMM-03, API-03, API-01 |
| 8 | Fix fee and payroll arithmetic | Inflated amounts due, no late fees, double leave deductions, no "paid" state | FIN-04, FIN-08, HR-05, FIN-07 |
| 9 | Add loading, error and no-access screens, plus an error tracker | Users and the team are both blind when something fails | ARCH-03, REL-01 |
| 10 | Cut the per-page set-up cost | 18 to 29 back-end calls per page | ARCH-01 |

### What is already strong

- Every one of 566 tables has row-level security, and the core tables held against cross-school and cross-family attacks.
- Money is integer paisa in an append-only ledger; cash collection and payment webhooks are exactly-once.
- Double booking of beds, bus seats, vehicles and library copies is prevented by database constraints, not by hope.
- Secrets are compared safely and every webhook and worker refuses when its secret is missing.
- 927 page loads across three roles produced no crash and no script error.
- The attendance register, mark grid and library desk are well-designed working tools.

### Biggest click savings

| Change | Saving | Effort |
| --- | --- | --- |
| Cash counter driven by scanner and Enter key, receipt prints itself | 4 clicks per payment, about 400 a day per cashier | 1 to 2 days |
| Register opens already loaded | 3 clicks to 1, every teacher, every morning | 1 to 2 days |
| Mark entry from "My papers" cards | 6 clicks to 1 per paper | 1 to 2 days |
| One Approvals inbox | 2 to 4 clicks to 1 per decision, and nothing is missed | 1 to 3 weeks |
| Menu rebuilt around daily work | Class teacher 55 items to about 15; principal 185 to about 70 | 2 to 3 weeks |
| Parent portal home screen | Fee due, attendance and notices with no taps | about a week |

### How to read the rest

| If you want | Go to |
| --- | --- |
| What was tested and how far to trust each finding | Section 2 |
| The whole product on one page, with each process step by step | Section 3 |
| How the system is built and where the design strains | Section 4 |
| Every security test, pass and fail | Section 5 |
| Database, APIs and jobs | Sections 6 and 7 |
| What works and what is broken, feature by feature | Section 8 |
| Screens, usability and the click-reduction plan | Sections 9 and 10 |
| Speed, scale, reliability, privacy | Section 11 |
| Tests, CI, operations | Section 12 |
| The old exam-paper app | Section 13 |
| What to do, in order | Section 14 |
| The full list of 138 findings | Section 15 |

Everything here was done on a private local copy. Nothing on your hosted site or database was touched, so anything that depends on hosted settings (auth configuration, scheduled jobs, regions, gateways) is marked as needing a check there.

## 2. Scope and method

### What was audited

The repository holds two separate products. This audit is about the second one; the first gets its own short section (13).

| Product | Where | State |
| --- | --- | --- |
| Seena Exams (legacy) | `apps/web`, `apps/worker`, `packages/shared` | Older exam-paper generator. All root documents (`README`, `DEPLOY`, `AUDIT.md`) describe only this app. |
| **Seena Academy** (screens say "Classora") | `apps/academy` | Multi-school, multi-campus school ERP for Pakistan. About 246,000 lines of TypeScript, 206,000 lines of SQL, 337 pages, 501 database migrations. This is the live product and the subject of this report. |

### How it was tested

Everything ran on a private copy inside a sandbox: a local Supabase stack (Postgres 17) with all 501 migrations applied, and a production build of the app. I created two test schools, "Al-Noor Model School" (60 students, 14 staff logins covering every staff role, 2 parents) and "Beacon Grammar School" (6 students, an owner, 2 parents), so that school-to-school and family-to-family isolation could be attacked for real. **No hosted Supabase or Vercel project was touched.**

| Activity | What was done | Result |
| --- | --- | --- |
| Type check | `tsc` on the Academy app | Pass (69 s) |
| Unit tests | Vitest, 94 files | 1,118 pass, 2 skipped (19 s) |
| Production build | `next build` | Pass (2 min 37 s), 394 routes |
| Database tests | pgTAP, 397 files, 8,278 assertions | 393 files pass, **4 files fail** (details in section 8) |
| Browser crawl | Every one of the 309 parameter-free pages opened in Chromium as owner, class teacher and accountant | Status, redirects, console errors, timing and accessibility basics recorded |
| Back-end call count | Calls to the Supabase gateway counted per page load | 18 to 29 calls per page |
| Attack probes | 4 scripts acting as 8 different users of both schools, as a self-registered outsider, and with no login | 14 weaknesses reproduced, 10 protections confirmed |
| Database inspection | About 80 read-only catalog queries (policies, grants, functions, indexes, triggers) | Used to confirm or reject every major claim |
| Dependency scan | `pnpm audit --prod` | 6 critical, 39 high advisories in the workspace |
| Screens | Desktop (1366 px) and phone (390 px) screenshots for owner, accountant, class teacher and parent | Used for the UI/UX section |
| Source review | Eight parallel module reviews: sign-in and access, API routes, finance, academics, portals and messaging, HR and campus operations, front end, performance and operations | 150+ findings, each with file and line |

### Evidence labels

Every finding in this report carries one of three labels, so you know how much weight to give it.

- **Reproduced**: I performed the action on the running app or database and saw the result.
- **Confirmed in database**: the live schema (policy, grant, function body, index) shows it, but the full scenario was not played end to end.
- **Read in code**: found by reading source. Very likely true, but write a failing test before fixing.

### Limits you should know about

- The eight module reviews were cut short by a usage limit and asked to wrap up early. Each one lists what it could not reach; those gaps are carried into the relevant sections.
- The 326-file Playwright end-to-end suite was **not** run (it needs about 45 minutes). The crawl and probes above are my own.
- The database tests ran on the database that already held my two test schools, not on a freshly reset one. One of the four failures is structural and certainly real; the other three could be affected by that.
- The 28 pages that need an id in the URL were only partly visited. Exams, payroll, library, hostel, transport and stores were not exercised with realistic data.
- Nothing about the hosted environment could be seen: Vercel plan and region pairing, Supabase Auth settings, whether `pg_cron` is on, backups, real SMS and payment gateways. Findings that depend on those say so.
- No load test was run. Performance numbers are from one user on a local machine.

### Severity scale

| Level | Meaning |
| --- | --- |
| Critical | Data of one school reachable or changeable from another, money or records silently wrong for everyone, or a core process that does not run. Fix before any more schools go live. |
| High | Serious within one school: fraud route, privacy breach, lost work, or a broken daily process. |
| Medium | Real defect with a workaround, or a weakness that needs a second condition to hurt. |
| Low | Hardening, polish, or debt. |

## 3. Product map, A to Z

### Modules and pages

The sidebar is defined in one file (`lib/navigation.ts`): 22 sections in 7 groups, about 190 menu items, many with tab strips. Page counts below are approximate (grouped by folder name).

| Group | Module | Pages | What it covers |
| --- | --- | --- | --- |
| Overview | Dashboard, Today, KPIs, Tasks, Setup | 11 | Owner and role dashboards, onboarding checklist, drill-downs |
| Teaching | Academic setup | 19 | Sessions, classes and sections, subjects, rooms, school timings, timetable, substitutions, rollover |
| Teaching | Homework, lesson plans, syllabus | 4 | Classwork set by teachers and seen by parents |
| Students | Admissions | 10 | Enquiries, follow-ups, applications, tests, interviews, offers, walk-in desk, public apply form |
| Students | Students | 19 | List, profile, guardians and families, documents, ID cards, transfers, import, merge, registers |
| Students | Attendance | 10 | Daily and period registers, corrections, student leave, staff attendance, alerts, reports |
| Students | Certificates and transcripts | 11 | Templates, issue, register, verification by QR |
| Exams | Examinations and Results | 33 | Terms, papers, datesheet, seating, invigilation, mark entry, moderation, approvals, results, report cards, AI paper generation |
| Finance | Fees | 24 | Heads, structures, concessions, challans, cash counter, reminders, defaulters, settlements, bank and gateway reconciliation |
| Finance | Accounts, Expenses | 8 | General ledger, vouchers, budgets |
| Finance | Payroll | 11 | Salary structures, loans, runs, payslips, statutory reports |
| People | Staff and HR | 33 | Directory, logins, leave, appraisals, training, grievances, recruitment, exit |
| People | Communication | 16 | SMS, WhatsApp, email, templates, segments, campaigns, circulars, outbox, wallet |
| Campus | Transport, Hostel, Library, Stores and Assets | 49 | Routes and GPS, rooms and mess, circulation and fines, stock, purchasing, counter sales |
| Administration | Reports, Compliance, Settings | 15 | Report builder, exports, audit trail, census, roles, modules, data export |
| Portals | Parent portal | 25 | Attendance, fees and online payment, homework, results, timetable, circulars, leave, tickets, transport |
| Portals | Student portal | 9 | Timetable, homework, results |
| Platform | Platform console | 3 | School registration requests, provisioning, suspension |

### Roles

Seventeen roles exist: super admin, owner, principal, vice principal, admissions officer, accountant, exam controller, head of department, class teacher, subject teacher, HR manager, librarian, transport manager, receptionist, nurse, parent and student. The menu is filtered by role, but that is presentation only; the real rules live in the database (section 5).

### Building blocks

| Layer | Count | Notes |
| --- | --- | --- |
| Pages (`page.tsx`) | 337 | All server-rendered; 309 need no id in the URL |
| Layouts | 6 | Staff shell, parent portal, student portal, platform, auth |
| Server-action files | 243 | Each form posts to one of these |
| Client components | 341 files | 65% of all TSX lines |
| Shared UI components | 30 | Buttons, inputs, tables, modal, date picker, page header |
| API route handlers | 55 | PDFs, downloads, webhooks, workers |
| Database tables / functions | 566 / about 2,090 | Business rules are mostly in SQL functions |

### Core processes, end to end

Each flow lists the screens and the database functions that do the work. Where a step is broken or risky, the finding id is in brackets.

**1. A new school goes live**

1. Public form `/register-school` files a request (`submit_school_registration`).
2. A platform admin approves it in `/platform`; `provision_tenant` creates the school, a MAIN campus, an April to March session, default roles, class levels, message templates and the owner's invitation.
3. The owner accepts the invite and lands on `/onboarding`: a 7-step checklist (campus, branding, session, classes, fee heads, staff, first student) plus an 11-item readiness list.
4. Real minimum to admit a student: campus, session, one section, and an open cash-counter shift for cash. Real minimum for a teacher to mark attendance: a class-teacher assignment, which is on neither checklist.

**2. Enquiry to admitted student**

1. `/apply/<school>` or the Enquiries desk creates an enquiry; follow-ups and reminders run from there.
2. Application, optional entry test and interview, document checklist.
3. Offer, acceptance, admission fee paid or waived, then `fn_enrol_from_offer` creates the student, GR number, guardian link, enrolment and fee plan in one transaction.
4. Shortcut: the Walk-in Desk does all of this from one form (`fn_quick_admission`). \[ACAD-06: fails for a principal. ACAD-14: marks documents "verified" that nobody saw.\]

**3. Daily attendance**

1. Class teacher opens Attendance, Daily Register; section and date are pre-filled; presses Load register.
2. Everyone starts as present; one tap per exception; Save register (`save_attendance_register`). Works offline with a safe retry.
3. After the lock window, changes need a correction request and approval per student. \[ACAD-08\]
4. Absentee alerts are queued as SMS. \[COMM-04: they wait for the next once-a-day run.\]

**4. Monthly fee cycle**

1. Fee heads, class fee structure, concessions.
2. `generate_challans` for a campus and month writes challans and ledger charges.
3. Collection at the cash counter (`collect_cash_payment`), online (`create_payment_intent` then a signed gateway callback), or by bank-statement matching.
4. Receipt, shift close with denomination count and countersign, daily cash book.
5. Reminders, defaulter list, settlements and write-offs. \[FIN-03, FIN-04, FIN-05, FIN-08\]

**5. Exam cycle**

1. Terms, papers and components, datesheet, seating and invigilation.
2. Mark entry grid with autosave; moderation; approval locks marks.
3. Results compute automatically when a section's last paper is approved; report cards are rendered to PDF; parents see results in the portal. \[ACAD-03, ACAD-04, ACAD-05\]

**6. Timetable** School timings, periods per subject, teacher assignment, draft version, auto-fill, manual moves with clash checks, validate, publish. Substitutions are suggested when a teacher is on leave.

**7. Payroll** Salary structures and loans, `generate_payroll_run`, submit, owner approval, lock, payslips. \[FIN-02: approval can be bypassed. FIN-07: there is no way to mark a run paid.\]

**8. Hiring and leave** Add Staff modal, login by invitation or printed slip, contract and salary, teaching assignment. Leave: apply, approval chain, ledger debit, attendance marked on leave. \[HR-04, HR-05, HR-10\]

**9. Parent journey** Office invite by SMS or self-claim (school code + GR number + last 6 CNIC digits), phone OTP, then the portal: 19 links in one scrolling row, child switched per page. \[PORTAL-01, PORTAL-05\]

**10. Outbound messages** Any feature inserts a row into `message`; a worker claims 100 at a time and sends through the school's SMS gateway or Resend; delivery receipts come back by webhook. \[COMM-03, COMM-04, COMM-05\]

**11. Year end** Annual results, promotion decisions, copy structure to the new session, promote students in batches of 200, switch the current session. These five steps live in four different menus. \[ACAD-01, ACAD-11\]

## 4. Architecture

**System architecture: every request passes one gate, then the database decides what each user may see.**

```mermaid
flowchart TB
  staff["School staff<br/>desktop, 15 roles"]
  family["Parents, students<br/>phone, English or Urdu"]
  public["Public visitors<br/>apply form, verify"]
  machines["Machines<br/>payments, GPS, punches"]

  subgraph app["Next.js 15 app on Vercel (Tokyo region)"]
    mw["Middleware gate<br/>session check per hit"]
    pages["Server pages<br/>337 pages, all dynamic"]
    actions["Server actions<br/>validate, then call DB"]
    routes["Route handlers<br/>55: PDFs, files, hooks"]
    cron["Daily cron<br/>7 jobs, once per day"]
    pdf["PDF renderer<br/>headless Chromium"]
    workers["Background workers<br/>messages, exports, digests, exam papers"]
  end

  subgraph supabase["Supabase"]
    auth["Auth<br/>password, phone OTP, invites<br/>hook stamps school and role"]
    rest["REST API<br/>every table and function<br/>reachable with the public key"]
    db[("Postgres database<br/>566 tables, row rules on all<br/>ACCESS IS DECIDED HERE")]
    storage["File storage<br/>private buckets, signed links<br/>PDFs, photos, documents"]
  end

  subgraph outside["Outside services"]
    msg["SMS and email<br/>school gateway, Resend"]
    pay["Payment gateways<br/>signed callbacks"]
    ai["AI paper writer<br/>OpenRouter, optional"]
  end

  staff --> app
  family --> app
  public --> app
  machines --> app
  app -- "with the user's own token" --> supabase
  app -- "API keys" --> outside
  rest --> db
  auth --> db
```

The Postgres database box is the important one: the app is deliberately thin, and almost every business rule and every access decision is written in SQL inside the database.

### How one page load works

1. `middleware.ts` runs on every request. Paths not on a short public list need a signed-in user; otherwise the user is sent to `/login`. It also forces a password change when the account is flagged, and marks every signed-in page `no-store`.
2. The staff layout (`app/(app)/layout.tsx`) loads the user, their school, campuses, branding, notification count and enabled features, one query after another.
3. The page itself is a server component. It reads tables through the Supabase client **using the visitor's own token**, so the database's row rules apply to every read.
4. Forms post to a server action. The usual shape is: validate with zod, call one database function, map the error code to a message, refresh the page.
5. A small number of places use the all-powerful service key (about 62 call sites): creating logins, signing storage links, webhooks and workers.

### How multi-school separation works

At sign-in, a database hook writes the user's school, campuses and role into the login token. These come only from tables, never from anything the user can edit. Every one of the 566 tables has row-level security turned on, and the policies compare each row's `tenant_id` and `campus_id` with the token. Writes mostly go through about 1,500 `SECURITY DEFINER` functions that re-check role, school and campus. Role or campus changes bump a version number that invalidates old tokens.

### What is good about this design

- **One place decides access.** Because rules live in the database, a bug in a page usually cannot leak another school's data. My cross-school probes on the core tables (students, guardians, challans, users) all failed, as they should.
- **Writes are funnelled.** 1,040 function calls against only 81 direct table writes in the whole app.
- **Server-first.** All 337 pages render on the server; no page is a client-only shell.
- **Code and schema agree.** All 954 function names and 435 table names used in TypeScript exist in the live schema.
- **Thoughtful details.** Idempotent cash collection, exactly-once payment webhooks, hash-chained audit log, tamper check on issued PDFs, offline-safe attendance.

### Architecture-level problems

| Id | Severity | Problem | Evidence | Direction |
| --- | --- | --- | --- | --- |
| ARCH-01 | High | **Every page repeats the same set-up work, in sequence, with no caching.** | Measured: 18 to 29 back-end calls per page; `/students` made 29, of which 17 were the same "who is this user" call. The layout makes about 12 sequential calls before the page starts. React `cache()` is used nowhere. | One cached `getSessionContext()` per request; one bootstrap function for the layout; run the rest in parallel. Target: 3 to 5 calls. |
| ARCH-02 | High | **Background work has no reliable engine.** | Vercel cron runs 7 jobs once a day each. About 40 database jobs are registered only if `pg_cron` existed when the migration ran (it does not locally, and a migration comment says it did not on the hosted project). Other work is started by fire-and-forget requests. | One scheduler that runs every 1 to 5 minutes and drains queues; an idempotent "ensure schedules" step; health check that lists jobs. |
| ARCH-03 | High | **No loading, error or not-found screens anywhere.** | 0 `loading.tsx`, 0 `error.tsx`, 0 `not-found.tsx`, 0 `<Suspense>`. Pages read `data` 970 times and check `error` 30 times, so a failed query looks like "no records". | Add the three files at each shell; a shared helper that throws on query error. |
| ARCH-04 | Medium | **Three different layers each think they do access control, and they disagree.** | Menu filtering (presentation), page guards (63 pages return 404, 8 redirect, 156 have none) and database rules. Measured: a class teacher can open 193 of 249 staff pages by typing the URL, including the payroll-run page with its Generate button. Data is protected by the database, but the user sees an empty or broken screen instead of "no access". | One role matrix that drives menu, page guard and function checks; one "No access" component. |
| ARCH-05 | Medium | **Module switches and custom roles are mostly cosmetic.** | Only 4 tables enforce a module flag; turning Transport off hides the menu but every screen and function still works. Custom roles check 2 permissions; everything else tests the built-in role name. | Enforce flags per module in the database, or remove the screens until they work. |
| ARCH-06 | Medium | **PDFs are rendered by launching a browser inside the web request.** | 19 call sites; each launches its own Chromium; the 66 MB browser archive is bundled into every function; batch challans render up to 400 pages in one request. | Send all PDFs through the queued worker; bundle Chromium only for PDF routes. |
| ARCH-07 | Medium | **Some multi-step saves are done from TypeScript, not in one transaction.** | Circular create (4 writes), staff import (4 steps per row), templates, logins. A failure half-way leaves partial data. | One database function per user action. |
| ARCH-08 | Medium | **The app is hosted in Tokyo for users in Pakistan.** | `vercel.json` region `hnd1`. With 12 or more sequential calls per page, distance to the database matters; the database region is not in the repo. | Put app and database in the same region, as close to Pakistan as the provider allows (Mumbai or Singapore). |
| ARCH-09 | Low | **Client code is heavy.** | 65% of TSX lines are client components; twelve client files exceed 780 lines; 89 client files import a 3,600-line validation module; nothing is lazy-loaded. Largest route sends 279 kB of first-load JavaScript. | Split the validation file by module; lazy-load desks and grids. |
| ARCH-10 | Low | **Two products share one repository and the documentation describes only the old one.** | The root README, deploy guide and status file never mention Academy. Code cites `docs/rls.md`, `docs/data-model.md` and 276 requirement ids that are not in the repo. | Write an Academy README and architecture note; archive the legacy app (section 13). |

## 5. Security

### Verdict

The core design is sound and better than most products at this stage: every table has row rules, the big tables resisted every cross-school attack I tried, and secrets and webhooks fail closed. The problems are at the edges. A handful of newer tables and functions were written without the tenant check, the finance tables trust the accountant too much, sign-in protection can be walked around, and the framework version has a known gate-bypass that I reproduced on this build.

### What held up under attack (reproduced)

| Test | Result |
| --- | --- |
| Owner of school B reads students, guardians, challans, users of school A | Nothing returned; filtering by A's id returns an empty list |
| Parent reads another family's child, challan or balance | Nothing returned; balance of another child is 0 |
| Parent or other school updates a challan | Blocked |
| Librarian updates a student record | Blocked |
| Any signed-in user reads the `staff` table directly | "Permission denied"; identity columns are revoked |
| Other school publishes or exports school A's circular | `FORBIDDEN` |
| Class teacher posts a fee ledger entry or tops up another school's wallet | `FORBIDDEN` |
| Owner changes another school's modules | `FORBIDDEN` (needs the super admin role, see AUTH-14) |
| No login: `/dashboard`, any `/api/...` | Redirect to login, or 401 |
| No secret: cron routes, worker routes, payment, SMS, GPS and biometric webhooks | All 401 |

Also confirmed in the database: all 1,545 `SECURITY DEFINER` functions pin their `search_path`; 84 of 90 views run with the caller's rights; storage has 58 policies and every bucket is private; login tokens last 15 minutes.

### Weaknesses I reproduced

| Id | Severity | What I did | What happened | Fix |
| --- | --- | --- | --- | --- |
| SEC-01 | **Critical** | As the owner of school B, and again as a *parent* of school B, called `get_circular_targeted_guardians` with a circular id from school A. | Received school A's parents: ids, names and mobile numbers. The function runs with full rights and never checks who is calling. Circular ids are discoverable because `circular_audience` is readable by everyone (SEC-02). | Check the caller's school and role inside the function; derive the school from the circular. |
| SEC-02 | **High** | As owner of school B, read, deleted and inserted rows in `circular_audience` for school A's circular. | All three worked. The table has no `tenant_id`; its policies are "any staff of any school" for writes and `true` for reads. `circular_attachment` has the same policy (confirmed in database), which also lets one school attach and download another school's files. | Scope both tables through their circular's school and campus; drop `using (true)`. |
| SEC-03 | **Critical** | As owner of school B, updated a row in `tax_slab`. | The change was visible to school A at once. Income-tax slabs are one global table with no school column, writable by any owner. One school can change the tax withheld from every school's staff. (I restored the value.) | Make the table read-only for users; maintain slabs by migration. |
| SEC-04 | **High** | As a class teacher, then as a librarian, called `top_up_comm_wallet` for my own school with Rs 1,000,000. | Balance went from 0 to Rs 2,000,000. Any staff role can mint prepaid SMS credit. The same weak check guards `apply_receipt` and `resubscribe_recipient`. | Top-ups only from a verified payment or the platform; owner-only for the rest. |
| SEC-05 | **High** | As accountant, called `post_ledger_entry` with type write-off, credit Rs 8,500. Then `record_payment` with mode "adjustment". | Balance fell from Rs 8,500 to 0 with no reason, no approver. The second call marked a challan **paid** with no cash, no shift and no receipt. This is a collect-and-conceal route for a single dishonest cashier. | Remove free-form ledger posting; require the approved write-off and concession paths; drop "adjustment" from the counter. |
| SEC-06 | **High** | Sent the header `x-middleware-subrequest` with unauthenticated requests to `/api/challans/batch/pdf` and `/api/id-cards`. | The sign-in gate was skipped: both handlers ran (400 validation errors instead of 401). This is the published Next.js middleware bypass; the app runs 15.1.12 and the fix is in 15.2.3. Vercel's own platform blocks this header, so the hosted site is probably protected, but any other hosting is not, and the gate should not depend on the host. | Upgrade Next.js to 15.5.28 or later. Until then, never rely on the middleware alone inside a route. |
| SEC-07 | **Medium** | With no login, called `generate_guardian_ics_token` with a parent's id, then opened `/api/calendar/feed/<token>`. | Token issued; feed returned 200. Tokens are stored as plain text in a column named `token_hash` and never expire. Exposure is campus events only. | Derive the guardian from the session; store a hash; add expiry. |
| SEC-08 | **Medium** | With no login, called `publish_template_version` on school A's draft message template. | Published. Anyone can push an unreviewed template live for any school. | Add role and school checks; revoke from anonymous. |
| SEC-09 | **Medium** | With no login, inserted a row in `inbound_sms` with school A's id, a parent's phone and the text STOP. | An opt-out row was created for that parent. Today the sender ignores opt-outs (COMM-03), so the effect is hidden; once that is fixed, an outsider can silence fee and absence SMS for chosen parents. | Accept inbound SMS only from a signed webhook with the service key. |
| SEC-10 | **Low** | As owner of school B, called `mark_circular_read` for a parent of school A. | A read receipt was forged. "Parent has read the notice" is not evidence. | Derive the guardian from the session. |
| SEC-11 | **Medium** | Sent 12 wrong passwords straight to the auth API, then the right one. | Signed in; the lockout ledger never noticed. The 10-failures lockout exists only inside the app's own login form. | Move lockout into auth hooks; add CAPTCHA; per-IP counters. |
| SEC-12 | **Medium** | As a librarian, called `change_student_password` with `abcdef`. | Accepted, and I could sign in with it. Any account can set a 6-character password and skip the 10-character policy, and no current password is asked. | Restrict to student accounts; enforce the policy; require the old password. |
| SEC-13 | **Medium** | Registered a brand-new account directly at the auth API with the public key. | A session was issued (local settings allow open sign-up without confirmation). That stranger could read `tax_slab` and `circular_audience` and call functions granted to "authenticated". If hosted settings match, "signed in" is not a trust boundary. | Disable public sign-up; accounts are created only by invite. |
| SEC-14 | **Medium** | With no login, read `v_campaign_delivery_stats`, `v_monthly_comm_spend` and `comm_cost_ledger` through the REST API. | HTTP 200. Four messaging report views run with owner rights and are granted to anonymous, so every school's campaign volumes and spend are readable. | `security_invoker = true`; revoke anonymous; add a CI check on views. |

### Weaknesses confirmed in the database or read in code

| Id | Severity | Finding | Evidence |
| --- | --- | --- | --- |
| FIN-02 | High | Accountant or HR manager can edit payroll lines and set a run to "locked" directly, bypassing owner approval. | Policies `payroll_run_write` and `payroll_run_line_write` allow all writes for those roles (confirmed in database). Not exercised: no payroll data was seeded. |
| AUTH-01 | High | The guardian-invite preview returns the parent's full phone number to anyone holding the link, and activation checks only that the phone matches, not that it was verified by OTP. | Function is anonymous-callable and returns `phone_e164` (confirmed in database). Account take-over depends on hosted SMS settings (not verifiable). |
| PORTAL-01 | High | A parent the office blocked from a child can unblock himself through "Link a child". | One `portal_access` flag is used for both "not yet linked" and "blocked" (read in code). Serious in custody disputes. |
| HR-02 | High | Principals can read salaries, bank details, loans and CNICs through the audit log. | Audit triggers exist on those tables; the redaction list covers only 5 other tables (confirmed in database). |
| AUTH-14 | High | A school-level "Super Admin" can change the plan and modules of any school. | `set_tenant_feature` and `set_tenant_plan` check only the role name, not the platform-admin table (confirmed in database). The role is offered in the staff role list. |
| ACAD-02 | High | Exam mark sheets for a whole class can be fetched by any campus user. | `fn_mark_entry_sheet` checks school and campus, not role or assignment (read in code; my test had no exam data). |
| PORTAL-02 | Medium | A parent can read the other parent's CNIC, phones and email; any staff role (I tested a librarian) can read every guardian's phone and CNIC. | Reproduced for staff; parent case confirmed in database. |
| PORTAL-03 | Medium | Support tickets can be resolved, reopened or replied to by anyone who knows the ticket id, two of them without login. | Functions are anonymous-callable with no ownership check (confirmed in database). |
| AUTH-05 | Medium | Test simulators (fake delivery receipts, forced opt-outs) are live server actions in production; the flag only hides their buttons. | Read in code. |
| AUTH-06 | Medium | No two-factor sign-in for anyone, including owners, accountants and platform admins. | `config.toml`; no enrol code in the app. |
| AUTH-07 | Medium | Forced password change is enforced on pages only; API routes and the database accept the temporary password indefinitely. | Read in code. |
| API-05 | Medium | School-written certificate HTML is rendered by a headless browser with JavaScript and network on. | Read in code. Allows reading internal addresses into a PDF. |
| API-06 | Medium | The SMS gateway address is only checked for `https://`; redirects are followed and the reply is echoed back. | Read in code. |
| API-08 | Medium | The payment-webhook signing key is "whichever server variable the owner names". | Read in code. Naming a public variable makes "paid" callbacks forgeable inside that school. |
| API-09 | Medium | The public enquiry and certificate-check rate limits trust a caller-supplied value. | Both functions are anonymous-callable with a `p_ip_hash` argument (confirmed in database). |
| API-10 | Medium | The public branding route will serve a school's signature and stamp images to anyone with the id. | Route is public (reproduced: 404 for a random id, no login asked); no type filter (read in code). |
| API-12 | Medium | SMS, WhatsApp and GPS webhooks use one shared secret and take the school id from an unsigned query string. | Read in code. |
| PLAT-04 | Medium | No security headers: no CSP, HSTS, frame or referrer policy; `X-Powered-By` is sent. | Reproduced in the crawl. |
| SEC-15 | Low | The anonymous database role holds table grants on about 524 tables and can execute 30 privileged functions. Row rules are the only barrier. | Confirmed in database. Revoke by default; grant per need. |
| SEC-16 | Low | The project's own boundary test fails: `campus_class_level` is not classified for parent and student access. | Reproduced (pgTAP `portal_roles_boundary`). |

Smaller items (login messages that reveal whether a username exists, census file path not prefix-checked, uploads written before the permission check, HR manager can pre-set a login role of owner) are in the register in section 15.

### The pattern behind most of these

Nearly every hole has the same shape: a `SECURITY DEFINER` function or a policy that was written for a feature after the core, and that takes an id from the caller without asking "does this id belong to the caller's school, and is this role allowed?". The fix is therefore systematic, not one-by-one:

1. Add one shared guard, for example `app.fn_assert_tenant_row(table, id)` plus `app.fn_assert_role(...)`, and call it first in every definer function.
2. Add a pgTAP test that fails the build when a public function is executable by `anon`, or by `authenticated` without a guard call, unless it is on an explicit allow-list.
3. Add the same kind of test for tables: every table must have a `tenant_id` or be on a named global list that is read-only.
4. Revoke default grants from `anon`.

### Fix order

| When | Items |
| --- | --- |
| Today | SEC-01, SEC-02, SEC-03, SEC-04, SEC-08, SEC-09, SEC-14 (each is a one-migration fix); disable open sign-up (SEC-13) |
| This week | SEC-05 and FIN-02 (finance controls); SEC-06 (upgrade Next.js); AUTH-01; PORTAL-01; HR-02 |
| This month | Two-factor for money and admin roles; lockout in auth hooks; the systematic guard and its tests; security headers |

## 6. Database

### Size and shape (from the live catalog, all 501 migrations applied)

| Item | Count |
| --- | --- |
| Tables / views / materialised views | 566 / 90 / 6 |
| Columns | 6,923 |
| Enum types | 173 |
| Foreign keys / check constraints | 1,860 / 1,015 |
| Indexes | 1,832 |
| Triggers | 560 (audit trigger on 275 tables) |
| Row-security policies | 1,429 on tables, 58 on storage |
| Functions | about 2,090, of which 1,545 run with elevated rights |
| Storage buckets | 33, all private |
| Extensions | `pgcrypto`, `citext`, `pg_trgm`, `btree_gist`, `pg_net`, `pg_graphql`, `vault` (no `pg_cron` locally) |
| Time zone | `Asia/Karachi` |

### What is done well

- **Row security on every table**, with a consistent pattern: a permissive read policy, a restrictive tenant policy, and separate restrictive policies that block parent and student roles from writing.
- **Policies are written for speed.** 2,882 of 2,903 helper calls are wrapped so they run once per query instead of once per row.
- **Money is integer paisa** with a direction column, in an append-only ledger that triggers protect from update and delete.
- **Real constraints, not just code.** Exclusion constraints stop double bed allocation, double transport seats and overlapping vehicle, driver and route assignments. A partial unique index stops double book issue. Stock cannot go negative.
- **Gapless numbering** with row-locked counters for challans, receipts and journals.
- **Hash-chained audit log** and append-only report audit.
- **Sensitive columns are column-revoked** (staff CNIC, date of birth, passport; student first passwords).

### Findings

| Id | Severity | Finding | Evidence | Fix |
| --- | --- | --- | --- | --- |
| DB-01 | High | **The audit trigger makes every write in a school wait in one queue.** For each changed row it takes a per-school lock, reads the last hash across all partitions, and stores full before and after JSON. | Confirmed in database: `tg_audit_row` takes `pg_advisory_xact_lock`; attached to 275 tables. A bulk challan run, import or promotion will block the attendance register and the cash counter until it commits. Not load-tested. | Write audit rows without the lock and build the hash chain in a background step; use statement-level triggers for bulk functions; store changed columns only. |
| DB-02 | High | **Partitions will run out.** GPS pings have 16 daily partitions (the last is 23 Dec 2026) and no default partition; the audit log has 3 monthly partitions and a default. Nothing visible creates new ones. | Confirmed in database. GPS inserts will fail about two weeks after deploy unless a job that only exists with `pg_cron` runs. Audit rows will pile into the default partition. | Add a default partition for pings now; schedule partition creation; alert when fewer than N remain. |
| DB-03 | High | **About 40 scheduled database jobs may not exist in production.** They are created inside `if pg_cron is installed` blocks at migration time. | 40 of 42 `cron.schedule` calls are guarded; a later migration states the extension was absent on the hosted project and re-registers only one job. Affects late fees, reminders, defaulter refresh, intent expiry, purges, ticket escalation. | One idempotent `ensure_schedules()` function, called by a migration and checked by a health endpoint. |
| DB-04 | High | **Lists and totals silently stop at 1,000 rows.** The API caps results at 1,000; 833 of 1,334 reads set no limit or range. | Read in code: dashboard "attendance today" is computed in TypeScript from an uncapped read, so above 1,000 students the percentage is wrong; a month of staff attendance for 40 staff already exceeds the cap; section strengths and "unplaced students" under-count. | Do totals in SQL; paginate lists on the server; add a lint rule that a list read must set a range. |
| DB-05 | Medium | **924 of 1,860 foreign keys have no supporting index.** | Confirmed in database. Examples: `fee_challan.student_id`, `attendance_day.section_id`, `subject_result.subject_id`, `timetable_slot.section_id`. Also `guardian.auth_user_id` has no index although 46 policies filter on it on every parent request. | Index the ones on hot paths and on cascading deletes first (477 cascade or set null). |
| DB-06 | Medium | **Migration files are dated in the future.** | File names run to January 2027; on one real day, 20 migrations were added with names spread over three weeks. A migration created with the real date will sort before them and be refused or applied out of order. | Real UTC timestamps from now on, plus a CI check (monotonic, not in the future). |
| DB-07 | Medium | **Migrations are not written for a live, large database.** | 0 of 1,097 indexes use `CONCURRENTLY`; 53 `add column ... not null`; 47 `add constraint` with no `NOT VALID`; one file sets `lock_timeout`. No down migrations, no staging project. | Expand-then-contract rule, `lock_timeout` preamble, a staging branch. |
| DB-08 | Medium | **Some tables have no school column.** | `circular_audience` and `circular_attachment` (SEC-02), `tax_slab` (SEC-03). | Every table gets `tenant_id` or goes on a named read-only global list, enforced by a test. |
| DB-09 | Medium | **A promoted student has two active enrolments.** | Confirmed in database: `execute_rollover_batch` never closes last year's row; only withdrawal and TC change enrolment status (ACAD-01). | Close the source enrolment in the same function; add a partial unique index on (student, active). |
| DB-10 | Medium | **Challan numbers are not unique inside a school.** | Confirmed in database: the counter is per campus and session, and the index on `(tenant_id, challan_no)` is not unique. Two campuses of one school will issue the same number (FIN-05). | Prefix with campus and session; add a unique index. |
| DB-11 | Medium | **Audit coverage is uneven.** | 271 of 546 tables have no audit trigger, including `user_campus`, `role_permission`, tenant feature overrides, retention policy and the leave ledger. Meanwhile audited pay and bank tables are not redacted (HR-02). | Audit access-control and configuration tables; redact pay, bank and identity columns. |
| DB-12 | Medium | **The nightly retention purge has no hold, approval or opt-in.** | Confirmed in database: none of the purge functions reference `purge_hold`; old fee-ledger rows of still-enrolled students are candidates (HR-03). | Per-school opt-in, owner-approved manifest, honour holds, exclude active students. |
| DB-13 | Low | 9 policies call the tenant helper once per row instead of once per query; 60 policies call a function with row arguments per row. | Confirmed in database (9). Tables: staff attendance, staff documents, remarks, curriculum stages. | Wrap in `(select ...)`. |
| DB-14 | Low | 22 duplicate index groups; 6 views without `security_invoker` (4 of them readable by anonymous, SEC-14). | Confirmed in database. | Drop duplicates; fix the views. |
| DB-15 | Low | `config.toml` points at `supabase/seed.sql`, which does not exist. | Confirmed. A new developer cannot get demo data. | Add a seed that builds one demo school. |
| DB-16 | Low | The typed client is bypassed 139 times with `as any` and 71 times with a `loose()` helper; the generated types file is 55,651 lines. | Read in code. 26 of the casts are in payroll actions. | Regenerate types in CI and fail on drift; remove casts in money code first. |

## 7. APIs, webhooks and scheduled jobs

### The app has three API surfaces

| Surface | Size | Who calls it | How it is protected |
| --- | --- | --- | --- |
| **Database REST API** (PostgREST) | Every table and about 2,000 functions | The app, and anyone on the internet holding the public key that ships in the browser | Row rules and checks inside each function. **This is the real attack surface**; most findings in section 5 were made here, not through the app. |
| **Server actions** | 243 files, about 1,040 function calls | The app's own forms | Session cookie, zod validation, then the database's rules |
| **Route handlers** | 55 | Browsers (PDF and file downloads), providers (webhooks), schedulers (workers) | Session gate, shared secrets or HMAC signatures |

### Route handlers by kind

| Kind | Count | Examples | Protection | Verdict |
| --- | --- | --- | --- | --- |
| Signed-in downloads and PDFs | 31 | Challan PDF, report card, payslip, admit cards, ID cards, exports | Session; the row is read under the user's own rights before the service key touches storage; short signed links | Sound |
| Public by design | 6 | Enquiry form, certificate verify, certificate share link, calendar feed, branding asset, sign-out | Random tokens or none | Mostly sound; see API-09, API-10, SEC-07 |
| Provider webhooks | 6 | Payments, SMS receipts, WhatsApp receipts, biometric punches, bus GPS, exam-paper callback | HMAC signatures; all fail closed when the secret is missing | Mixed; see API-04, API-08, API-12 |
| Internal workers | 9 | Messages, digests, exports, purges, retention, exam papers, admissions reminders | Constant-time secret in a header, never in the URL | Protection is good; scheduling is not |
| CSV templates | 3 | Import templates | Session | Sound |

### What each endpoint answered with no credentials (reproduced)

| Request | Answer |
| --- | --- |
| `GET /api/internal/messages`, `POST /api/internal/exports/run` | 401 unauthorized |
| `POST /api/webhooks/payments/jazzcash` | 401 invalid signature |
| `POST /api/webhooks/comm/sms` | 401 missing HMAC signature |
| `POST /api/webhooks/biometric`, `POST /api/webhooks/transport/gps` | 401 |
| `GET /api/calendar/feed/<bad token>` | 401 |
| `GET /api/challans/batch/pdf` | 401 authentication required |
| `POST /api/exam-paper/callback` | 401 authentication required, **from the sign-in gate, before the signature is even checked** (API-04) |
| `GET /api/branding-asset/<random id>` | 404 asset not found, so the route is public (API-10) |
| `GET /api/health` | 401; there is no health endpoint |

### Scheduled jobs (from `vercel.json`)

| Time (Pakistan) | Job | Note |
| --- | --- | --- |
| 08:45 | Exam-paper dispatch | 3 jobs per run |
| 09:00 | Admissions reminders |  |
| 09:15 | **Outbound messages** | 100 messages per run, **once a day** |
| 18:00 | Digests |  |
| 02:00 | Export purge |  |
| 02:30 | Storage purge |  |
| 03:30 | Retention |  |
| never | Report exports, whole-school data export, exam-paper requests | No schedule at all; started only by a fire-and-forget request |

### Findings

| Id | Severity | Finding | Evidence | Fix |
| --- | --- | --- | --- | --- |
| API-02 | **High** | **SMS and email leave once a day, 100 at a time, for all schools together.** The code comment says "called by the scheduler every minute"; no such scheduler exists. Only 3 features nudge the worker themselves. | Confirmed: `vercel.json` schedule `15 4 * * *`; batch size 100. An absence alert queued at 09:20 is delivered at 09:15 the next day. A 1,000-parent broadcast takes ten days. | A 1 to 5 minute scheduler; loop until the queue is empty; nudge after every enqueue. |
| API-03 | **High** | **Messages can be stuck forever in "claimed".** The Outbox "Claim and dispatch" button claims 25 messages and sends nothing. A slow gateway does the same to the rest of a batch, because sending has no timeout. | Confirmed in database: only three functions mention the `claimed` state and none returns stale claims to the queue. | Lease with expiry and a reaper; remove or rewire the button; 10-second send timeout; process per school. |
| COMM-03 | **High** | **Opt-outs, quiet hours, wallet charging and fallback channels are never applied when sending.** | Confirmed in database: `apply_dispatch_suppression`, `is_suppressed` and `debit_comm_wallet` have no caller except a preview function. A parent who replied STOP still gets SMS; the prepaid balance never falls. | Apply suppression, quiet hours and debit inside the claim step. |
| API-01 | **High** | **Email and SMS digests are marked "sent" without being sent.** The only transport is a development stub that returns success. | Read in code (`lib/digests/transport.ts`). Owners see delivered digests nobody received. | Refuse the stub in production; wire real transports. |
| API-11 | Medium | **One of the two exam-paper pipelines returns placeholder questions in production.** | Read in code: `getPaperGenerator()` always returns the development generator. | Fail the request when no real generator is configured. |
| API-04 | Medium | **The exam-paper callback cannot be reached by the outside worker.** It is not on the public list, so the sign-in gate answers 401 first. | Reproduced. The existing end-to-end test passes for the wrong reason. | Move it under `/api/webhooks/`. |
| API-07 | Medium | Exports and paper requests rely on an un-awaited request to the app's own address, built from the incoming `Host` header, with the worker secret attached. | Read in code. Jobs can sit queued forever; behind some proxies the secret could be sent to an attacker-chosen host. | Schedule both routes; use `after()`; build the address from configuration. |
| API-08 | Medium | Payment webhook: the signing key is any server variable the owner names; the transaction id is unique per gateway, not per school; a "success" without an amount is swallowed with no alert; there is no timestamp check. | Read in code. | Keys in the vault under a fixed prefix; key idempotency on school + gateway + id; alert and retry on bad amounts. |
| API-12 | Medium | Receipt webhooks: one global secret, school id from the query string, receipts matched on a loosely stored provider reference. The WhatsApp route does not handle Meta's real payload shape or its verification handshake. | Read in code. Real WhatsApp receipts would be rejected. | Per-provider secrets; a real Meta adapter. |
| API-14 | Medium | **Failures are invisible.** No route logs an error, there is no error tracker, and one job returns 200 even when its database call fails. | Read in code. | Error tracker, structured logs, alert on cron failure. |
| API-15 | Low | PDF cost: a new browser per render, no pool; payslip generation re-renders every line on each call; ID cards inline up to 500 photos with no time limit set. | Read in code. | Queue PDFs; set `maxDuration`. |
| API-16 | Low | A malformed vehicle id aborts a whole GPS batch; the export CSV guard lets `-1+HYPERLINK(...)` through; the gate does not cover paths ending in an image extension. | Read in code. | Small fixes. |

### Not verifiable from here

Whether real JazzCash, Easypaisa, 1LINK, Meta and SMS-aggregator callbacks match what these handlers expect. The handlers use this app's own JSON shape with an `x-signature` header. Treat every gateway integration as untested until a sandbox transaction from each provider has gone through.

## 8. Functional test results

### Automated suites

| Suite | Size | Result |
| --- | --- | --- |
| Type check | whole Academy app | Pass |
| Unit tests (Vitest) | 94 files, 1,120 tests | 1,118 pass, 2 skipped (they need Chromium and an Urdu font that the sandbox lacks) |
| Production build | 394 routes | Pass |
| Database tests (pgTAP) | 397 files, 8,278 assertions | 393 files pass, 4 fail |
| End-to-end (Playwright) | 326 files, 396 tests | **Not run** in this audit |

### The four failing database tests

| Test file | What failed | Reading |
| --- | --- | --- |
| `portal_roles_boundary` | "Every table that is not on the portal list refuses parent and student roles": `campus_class_level` is unclassified. | Real. A table was added without deciding whether parents may see it. |
| `certificate_digital_signature` | "A Principal still runs their campus's logo": `create_branding_asset` answers `FORBIDDEN`. | Likely real: a later migration tightened the function and the principal lost a right the requirement says they keep. |
| `invigilation_duty_roster` | 5 assertions: a teacher is not blocked from invigilating her own subject, a manual add is not refused, and a duty on a leave date is not replaced. | Needs a look on a clean database. If real, the invigilation rules are not enforced. |
| `withdrawal_settlement` | Stopped after 22 of 26 assertions. | The script died part-way; needs a look. |

These ran on a database that already held my two test schools, so re-run them after `supabase db reset` before treating the last three as certain. Either way, **the main branch should not have a red database suite**; CI is supposed to stop that.

### Page crawl: every page, three roles

| Role | Pages opened | Rendered | Redirected | 404 | Script errors |
| --- | --- | --- | --- | --- | --- |
| Owner | 309 | 277 | 30 (portal pages and 3 alias routes) | 2 | 0 |
| Accountant | 309 | 257 | 33 | 20 | 0 |
| Class teacher | 309 | 224 | 57 | 29 | 0 |

- No page crashed and no JavaScript exception was thrown in 927 page loads. That is a good result for an app this size.
- For the owner, the only 404s were `/platform` (correct, it is for platform admins) and `/academic-setup/class-reports/class-list`, which returns a 404 instead of a section picker when opened without `?section=`.
- **Access denial behaves in three different ways.** Looking only at the 249 staff-app pages: a class teacher was shown 193 of them in place, redirected silently from 30, and given a raw "404 This page could not be found" on 27. The menu shows that teacher about 74 destinations, so roughly 120 pages open by URL that the menu hides. The database still protects the data, so they mostly render empty, but the user gets no explanation. Example: `/payroll/runs` shows a class teacher the title "Monthly Payroll Runs & Approvals", an empty table and a **Generate Payroll Run** button.

### Use cases I walked through on the running app

| Use case | Role | Result |
| --- | --- | --- |
| Sign in and land on a home page | Owner, accountant, teacher, parent | Works. Staff land on Dashboard; the parent lands on Homework because the portal has no home page. |
| Dashboard shows live figures | Owner | Works: 60 active students, Rs 5.10 lakh billed, receivable shown. "Families: 0" although 60 guardians exist, because families are linked only by father's CNIC. |
| Create classes, sections, fee structure, students with guardians | Owner (through the same database functions the screens use) | Works. Good guards: publishing a fee structure is refused until every class has a tuition line; a student cannot be saved unless one guardian receives fee notices. |
| Generate a month of challans | Owner | Works: 60 challans of Rs 8,500 each. |
| Mark today's register | Owner | Works. Section and date are pre-filled, but the list appears only after pressing **Load register**. All 25 students default to Present; one tap per exception. |
| Mark register as a class teacher | Class teacher | Blocked: "no section assigned". Assigning a class teacher requires a *staff record*; having a user account with the class-teacher role is not enough, and nothing in onboarding says so. |
| Take a cash payment | Accountant | **Dead end.** "No counter is set up for your campus yet. Ask the Principal to add one." There is no link to the set-up screen, and the challan look-up box is still shown underneath. |
| Enter exam marks | Owner | Correctly blocked with a helpful message and link: an exam term must be active first. |
| Parent checks dues on a phone | Parent | Works: outstanding Rs 8,500, challan card, PDF download. |
| Parent or other school tries to see someone else's data | Parent, owner of school B | Refused on all core tables (section 5). |
| Public endpoints without credentials | Nobody | All refuse (section 7). |

### Functional defects found in the business logic

These come from reading the database functions, checked against the live schema where marked. None was played end to end with real data, so add a failing test first.

| Id | Severity | Module | Defect | Evidence |
| --- | --- | --- | --- | --- |
| ACAD-01 | **Critical** | Year end | After promotion every student has two active enrolments. The profile page then finds "more than one" and shows no class, no fees and an Enrol button; strength counts double; last year's sections still appear in the register. | Confirmed in database |
| FIN-04 | High | Fees | A challan's "amount due" includes a frozen copy of earlier arrears. Three unpaid months of Rs 5,000 show as 5,000 + 10,000 + 15,000. After February is paid, March still asks for Rs 10,000 at the counter and online. | Read in code |
| FIN-08 | High | Fees | Late fees are never posted. The job that would do it is not scheduled, and no function writes a late-fee line. Parents see a late fee on the portal that the counter does not charge. | Confirmed in database |
| FIN-07 | High | Payroll | No screen or function marks a payroll run as paid, so salaries payable never clears in the accounts. | Confirmed in database |
| FIN-06 | High | Payroll | A loan instalment larger than net pay is recorded as fully recovered while pay is floored at zero; the school loses the difference. | Read in code |
| HR-05 | High | Payroll | Unpaid leave that spans two months is deducted in full in both months. | Confirmed in database |
| HR-04 | High | Leave | Approved leave can be cancelled by the employee after it was taken, restoring the full balance; attendance stays "on leave". | Confirmed in database |
| ACAD-03 | High | Exams | A paper's maximum marks or components can be changed, or the paper deleted, after marks are entered and even after some sections are approved. Deleting cascades to every mark. | Confirmed in database |
| ACAD-04 | High | Exams | There is no "release results" step. Parents of one section see results the moment its last paper is approved, before positions, review or report cards. | Confirmed in database |
| ACAD-05 | High | Exams | The mark grid can silently lose typed marks if the connection drops during autosave: cells leave the queue before the save is confirmed and there is no retry. | Read in code |
| ACAD-06 | High | Admissions | A principal sees the Walk-in Desk but the admission fails at the last step: the inner function does not allow the principal role. | Confirmed in database |
| PORTAL-01 | High | Portal | A blocked parent can re-link the child himself. | Read in code |
| COMM-03, API-02, API-03 | High | Messaging | Opt-outs ignored; messages sent once a day; messages can stick forever (section 7). | Confirmed in database |
| API-01 | High | Reports | Digests marked sent without sending. | Read in code |
| ACAD-07 | Medium | Attendance | Monthly percentage assumes Sunday is the only day off, counts future days, and uses a different formula from the shortage warning. A Saturday-off campus loses about a sixth of everyone's percentage. | Confirmed in database |
| ACAD-08 | Medium | Attendance | A missed register cannot be back-filled by anyone, including the principal; the only route is one correction request and one approval per student. Vice principals and cover teachers cannot mark at all. | Read in code |
| ACAD-10 | Medium | Attendance | Approved student leave never reaches the register: the child shows as present, and if marked absent the parent gets an absence SMS. | Confirmed in database |
| ACAD-11 | Medium | Year end | Promotion ignores the recorded promotion decisions; detained students drop out as "held" errors on a finished run. | Read in code |
| ACAD-13 | Medium | Admissions | Applications can never be rejected or withdrawn; they stay "submitted" forever and block re-application. | Read in code |
| ACAD-14 | Medium | Admissions | Walk-in admission records mandatory documents as "verified" and omits the father's name. | Read in code |
| FIN-09 | Medium | Fees | Reversing a payment (a bounced cheque) changes only the ledger: the challan stays paid, the receipt stays valid, the accounts are not reversed. | Read in code |
| FIN-13 | Medium | Fees | Challans can be generated and batch-printed only for a whole campus; above 400 the PDF fails with "print by section", which the screen does not offer. | Read in code |
| HR-10 | Medium | Staff | An HR manager who types an email in Add Staff loses the whole form with a misleading error, because the invite step needs a higher role. | Read in code |
| HR-07 | Medium | Roles | Custom roles change nothing and cannot be assigned from the screen. | Read in code |
| HR-16 | Medium | Settings | "Export school data" produces ten tables of raw ids with no names and no HR, exam or attendance data. | Read in code |

The full list, including lower-severity items, is in section 15.

## 9. UI and UX audit

### Verdict

The screens look clean and modern, and a few of the daily tools (attendance register, mark grid, library desk) are genuinely well designed. The weakness is not the look; it is **scale and feedback**. The product has 337 pages behind a menu that shows a principal 185 items, the busiest screens ask for clicks they already know the answer to, and when something is slow, forbidden or broken the user is told nothing.

### What works well

- **A real design system underneath.** Semantic colour tokens, one focus ring, tabular numerals, a shared button, input, modal and table.
- **One definition of the menu** drives sidebar, breadcrumbs and tab strips; all 254 menu links point at a real page.
- **Global search** on Ctrl or Cmd + K, searching pages and records, respecting each user's access.
- **Menu search** in the sidebar, breadcrumbs on every page, tab strips that fold 95 pages behind 29 items.
- **Attendance register**: everyone present by default, one large tap per exception (44 px targets), works offline with a safe retry.
- **Mark grid**: batched autosave, Enter moves down the column, validation mirrors the database rule.
- **Library desk**: scan, Enter, scan, Enter; the borrower stays selected.
- **Helpful blocking messages** in places: mark entry explains that an exam term must be activated and links to it.
- **Phone safety net**: tables scroll inside themselves, the drawer menu is tidy, the parent fee page reads well at 390 px.

### Measured facts

| Measure | Value |
| --- | --- |
| Menu load: class teacher | 8 sections, 55 items, 74 destinations |
| Menu load: accountant | 12 sections, 77 items, 92 destinations |
| Menu load: principal | 22 sections, 185 items, 248 destinations |
| Distinct browser-tab titles across 277 pages | 23 (308 pages share "Classora — School management") |
| Pages with `loading`, `error` or `not-found` screens | 0 |
| Pages with a table / with paging / with sorting | 184 / 2 / 0 |
| Lists silently cut at a fixed limit | 87 |
| Filters that need a Search click / that apply on change | 55 / 1 |
| Person pickers that are a full drop-down list (no type-ahead) | 38 |
| Hand-written tables vs shared table component | 145 vs 87 |
| Hand-written drop-downs vs shared component | 326 vs 141 |
| Hand-written page headers vs shared header | 200 vs 90 |
| Inputs without a label (automated check) | 137 on 49 pages |
| Buttons without a readable name | 91 on 31 pages |
| Table header cells with a `scope` | 0 of 737 |
| Staff pages using translation | 0 of 289 |
| Parent-portal pages using translation | 8 of 25 |
| Heaviest forms | Hostel mess 47 inputs, Roles 35, Report builder 31 |
| Money shown as | "PKR", "Rs" or a bare number, from 23 different helpers |

### Findings

**UX-01 · High · The system never says "working", "failed" or "not allowed".** There is no loading indicator on navigation, so on a slow connection a click appears to do nothing and people click again. When a query fails, 970 of 1,000 reads ignore the error and the page shows "No students yet" as if the school were empty. When access is denied the user gets one of three behaviours: a raw English "404 This page could not be found", a silent jump to the dashboard, or a normal-looking page with no data and live buttons. *Fix:* add `loading.tsx`, `error.tsx` and `not-found.tsx` to the staff shell, the parent portal and the student portal (a skeleton component already exists and is used nowhere); one "You don't have access to this page" component; a thin progress bar at the top.

**UX-02 · High · The menu does not fit the product.** Sections are granted to roles wholesale, so a class teacher gets 21 Examinations and Results items including Seating Plans and Break-Glass Unlocks. Opened sections collapse again on every navigation. There are no favourites, no recent pages and no remembered state. Set-up screens used once a year sit beside screens used every morning ("Attendance Policy" is the first item under Attendance). The same idea lives in several places: three "subjects" pages, three teacher-assignment pages, four ways to add a student, year-end steps in four menus. *Fix:* see the navigation plan in section 10.

**UX-03 · High · The busiest screens ask for clicks they could skip, and none accepts context from a link.** The register knows the section and the date but still needs **Load register**. Mark entry forgets section and subject on every visit. The cash counter's challan box is not a form, so a barcode scanner's Enter key does nothing, and collecting, printing a receipt and printing a slip are three buttons. Eight daily screens cannot be opened pre-filled from another page. Details and click counts are in section 10.

**UX-04 · High · Dashboards show numbers but do not lead to the work.** KPI tiles are not links. The teacher's "today" lessons are plain text. The leadership "Today" view lists unmarked sections that cannot be clicked. Fee promises due today are plain list items. Quick links are one fixed list for everyone. A principal has approvals waiting in 20 different screens and no count of them anywhere.

**UX-05 · High · Dead ends at set-up.** Seen on the running app: the accountant's Cash Counter says "No counter is set up for your campus yet. Ask the Principal to add one", with no link, and still shows the challan box. A class teacher with no section assignment gets an empty register page. Nothing in onboarding mentions that a class teacher must be assigned before attendance can be marked, or that a login needs a staff record. *Fix:* every blocking state names the exact screen and offers a button to it (or a "notify the principal" action when the user lacks the right).

**UX-06 · High · Urdu stops at the portal door, and is incomplete inside it.** The staff app has no translation at all and the page is fixed to `lang="en"` with no right-to-left support. In the parent portal 17 of 25 pages are hard-coded English, including the landing page, shown inside a right-to-left layout when Urdu is chosen. The Urdu font is named but never loaded, so it depends on what the phone has. Layout classes are physical (left and right) 317 times against 11 logical ones. *Fix:* translate the menu and the ten busiest staff screens first; ship Noto Nastaliq with the app; convert spacing classes to logical ones with a codemod.

**UX-07 · Medium · Lists cannot be sorted or paged, and filters need an extra click.** Only Students and Defaulters have Previous and Next. 87 list pages stop at a fixed number with no "showing 100 of 640" line. No table can be sorted. 55 filter bars need a Search press after every change. The Students page sent 190 kB of HTML for 60 students. *Fix:* one shared list toolbar: filter on change, sort in the URL, pager, result count, clear.

**UX-08 · Medium · Forms are built four different ways and are hard to fill.** Errors often appear as a single line at the bottom or as a toast, one field at a time. The date picker shows and accepts only `2026-12-10`; it has no keyboard support and date-of-birth fields open on the current year. 38 forms make the user scroll a full list of staff or students, and 7 ask for a typed GR number. A modal closes on an outside click and discards what was typed. Add Staff has 17 fields in one modal. Billing month starts blank. *Fix:* one form pattern with inline field errors; a type-ahead person picker; accept `dd/mm/yyyy`; warn before discarding.

**UX-09 · Medium · Modules look like they came from different apps.** The shared components are bypassed often (see the table above). Payroll and Communication use their own colours and a brighter blue button; Communication calls the browser's own `alert()` box in at least 10 places; 498 dark-mode classes exist although nothing can turn dark mode on. Money is formatted three ways. *Fix:* a short "use these six components" rule, a lint rule against raw `<table>` and `<select>` in pages, and one money formatter.

**UX-10 · Medium · Accessibility gaps.** No skip link; no header-cell scope on any table; date-picker arrows have no label; the custom checkbox hides its focus ring; 49 status chips rely on colour alone; most controls are 32 to 36 px high where 44 px is the usual touch minimum; six sign-in pages have no main heading; almost every page has the same tab title.

**UX-11 · Medium · The parent portal is hard on a small phone.** There is no home screen: the portal opens on Homework. Navigation is one sideways-scrolling row of 19 small pills. The chosen child is not remembered between pages and is passed under two different names. A parent of a withdrawn child sees "No child is linked to this account yet". There is no app manifest, so it cannot be added to the home screen properly, and nothing works offline.

**UX-12 · Low · Search results stop one step short.** A staff hit opens the staff list, not the person. A challan hit opens the challan list, not the counter with that challan loaded. Arrow keys skip page results. The hint shows the Mac symbol on Windows.

**UX-13 · Low · Names and wording.** The screens say "Classora" 45 times and "Seena" 3 times; the repository, emails and student login addresses say Seena. Pick one. Several labels are internal language ("Break-Glass Unlocks", "Spec", "Fallback Chains").

### Work that can be lost

| Where | How |
| --- | --- |
| Mark grid | Connection drops during autosave; marks typed offline live only in memory; no warning on leaving the page |
| Any modal form | Click outside the modal |
| Shared computer | The offline attendance queue is per device, not per user; the next teacher's login uploads the previous teacher's register |

### Could not judge without more time

Colour contrast, print layouts, keyboard-only use of the timetable and promotion grids, how tables behave between 640 and 1024 px, and Urdu rendering on a phone without a Nastaliq font.

## 10. Click-reduction plan

### How clicks were counted

A "click" is one click or tap on a control, starting from the user's dashboard. Typing a value is listed separately. The register, cash counter and parent fee flows were walked on the running app; the others were counted from the screen code and should be confirmed with a stopwatch test on real users.

### Today against proposed, for the tasks done most often

| # | Task | Who and how often | Today | Proposed | How |
| --- | --- | --- | --- | --- | --- |
| 1 | Mark today's register | Class teacher, every morning | 3 clicks + exceptions (Mark attendance, Load register, Save); 4 through the menu | **1 + exceptions** | Open the register already loaded from the dashboard card; keep Save pinned to the bottom of the screen |
| 2 | Take a cash fee and give a receipt | Cashier, 50 to 200 times a day | Click the challan box, type or scan, **Look up**, **Collect**, **Print receipt**: 4 clicks per payment. A scanner's Enter key does nothing. | **0 clicks**: scan, Enter, Enter | Make the box a form with autofocus; Enter looks up, Enter collects, the receipt prints itself, focus returns to the box |
| 3 | Enter marks for one paper | Subject teacher, each exam | About 6 clicks before typing: Enter marks, term, section (from every section on campus), subject, Open | **1** | "My papers" cards on the dashboard, one per section and subject, showing progress and opening the sheet directly |
| 4 | Find a student and see what they owe | Office staff, all day | Ctrl+K, type, Enter, then read the profile. Or: Students, choose "search by", type, Search, open row (about 5) | **Shortcut + type**: the answer is in the result row | Show class and balance in search results and list rows; one smart box that recognises a GR number, phone or CNIC |
| 5 | Admit a walk-in child | Front desk, daily in season | One form with 8 required fields, about 6 clicks, plus a second screen later for the father's name and a third to open a cash shift | **1 screen, about 4 clicks** | Add father's name and relationship to the form; "Open shift" inline; after saving offer Print form, Add sibling, Send portal invite |
| 6 | Print this month's challans for one class | Accountant, monthly | Not possible by class. Whole campus only, and above 400 the PDF fails. One class means about 35 separate PDF links. | **2 choices + 1 click** | Class and section picker on the generator and on the batch PDF; "Generate and print" |
| 7 | Remind today's defaulters | Accountant, weekly | No send button exists. Only the automatic ladder, or per-row actions. | **2 clicks** | "Remind all 43 in this filter" on the defaulter list |
| 8 | Approve a request (leave, concession, attendance correction, voucher, settlement) | Principal, daily | Find the right one of 20 screens, then approve: 2 to 4 clicks each, and no count of what is waiting | **1 click each** | One Approvals inbox with a badge in the header and approve or reject in the row |
| 9 | Run monthly payroll and give payslips | Accountant and owner, monthly | About 7 clicks plus one PDF link per employee, per campus; no "mark paid" | **About 4** | Default campus and month; locking generates payslips; one merged PDF; Mark paid with date and bank reference |
| 10 | Add a teacher and give a login | HR, in season | Modal with 6 required fields, then a second screen for the login: about 9 clicks | **1 screen, about 5** | "Create login now" tick in the modal that shows the slip |
| 11 | Teacher applies for one day's leave | Teacher | Type, from, to, submit: about 4 | **2** | "Today" and "Tomorrow" chips; To defaults to From |
| 12 | Parent checks fee due, today's attendance, new notices | Parent, daily | 1 to 2 taps each, plus a sideways swipe to find the pill, plus choosing the child again on each page | **0 taps**: it is on the home screen | A portal home with one card per child |
| 13 | Class list with balances to Excel | Principal, monthly | Not possible in one step: request an export of challans, type a 20-character reason, wait, download, pivot in Excel | **2 clicks** | "Export to Excel" on the class fee report |
| 14 | Print report cards for a class | Exam controller, each term | 10 to 12 clicks over up to 3 screens | **3** | A Report Cards page: term defaulted, class picker, blockers listed with fix links, one Generate button, notification when ready |

For a cashier taking 100 payments a day, item 2 alone removes about 400 clicks a day. For a school with 30 class teachers, item 1 removes about 60 clicks every morning and, more importantly, the moment of doubt after opening a page that looks empty.

### The fifteen changes, ranked by clicks saved times frequency, divided by effort

Effort: S = a day or two, M = about a week, L = several weeks.

| Rank | Change | Where in the code | Saves | Effort |
| --- | --- | --- | --- | --- |
| 1 | Register loads itself; accepts `?section=&date=`; sticky Save | `attendance/register/page.tsx`, `register-form.tsx` | 1 to 2 of 3 to 4, daily, every class teacher | S |
| 2 | Keyboard-only cash counter with auto-print; accepts `?challan=` | `fees/counter/counter-view.tsx`, `thermal-receipt.tsx` | 4 per payment | S |
| 3 | Search results open the record itself (staff profile, counter with challan loaded); arrow keys work on all results; show the right shortcut key | search migration, `global-search.tsx` | 2 to 3 per look-up | S to M |
| 4 | Mark entry keeps section and subject in the URL, opens automatically, lists the teacher's own papers first, adds "Next subject" | `exams/marks/page.tsx`, `mark-grid.tsx` | 4 to 5 per sheet | S |
| 5 | Teacher dashboard rows become buttons that open the task pre-filled | `dashboard/teacher-dashboard.tsx` | 3 to 5 per task | S |
| 6 | Sidebar: pinned and recent pages, sections stay open, roles set per item instead of per section | `sidebar.tsx`, `lib/navigation.ts` | 1 per navigation; teacher menu 55 items to about 15 | M |
| 7 | One Approvals inbox with counts and approve in the row | 20 queue screens, `components/decide-buttons.tsx` | 2 to 4 per decision | M to L |
| 8 | Quick actions on the student profile and on each list row: Collect fee, Issue certificate, Record leave, Message guardian | `students/[id]/page.tsx`, `student-list.tsx` | 3 to 6 per cross-module task | M |
| 9 | One shared list toolbar: filter on change, debounced search, sort, pager, clear | 55 filter forms | 1 per filter change | M |
| 10 | Type-ahead person picker replacing 38 full-list drop-downs and 7 typed GR fields | new shared component | 3 to 6 per form | M |
| 11 | Remember each user's last section, term and class | `lib/campus-context.ts` pattern | 2 per visit | S to M |
| 12 | Dates: accept `dd/mm/yyyy`, show "10 Dec 2026", sensible year for date of birth; default billing month and due date | `components/ui/date-picker.tsx`, `challan-generator.tsx` | 2 to 4 per date | S |
| 13 | Role home pages: accountant sees the open shift and clickable promises due; leadership lands on Today with unmarked sections linking to the register | `dashboard/page.tsx`, `today/page.tsx` | 2 to 3 per task | M |
| 14 | Parent portal home with per-child cards and a 4-item bottom bar; one remembered child | `portal/layout.tsx`, `portal-nav.tsx` | 2 to 4 taps per visit | M |
| 15 | Undo instead of "Are you sure?" for reversible actions; keep type-to-confirm for irreversible ones | `components/spec-form.tsx`, `use-confirm.tsx` | 1 per action | S to M |

The first five are each a day or two of work and touch the three screens used most. Do them first.

### Navigation: from 22 sections to 9

| Proposed section | Who sees it | What goes in |
| --- | --- | --- |
| **My Day** | Teachers | Today's register, my timetable, my papers, homework due, my leave |
| **Attendance** | Teachers, office | Register (daily and period tabs), leave requests, corrections, alerts, reports |
| **Timetable** | Coordinators | View and edit, substitutions, free teachers and rooms, print |
| **Classwork** | Teachers | Homework, lesson plans, syllabus, quizzes |
| **Admissions** | Front office | Pipeline (enquiries, follow-ups), Applications (documents, tests, interviews, offers), Admit walk-in |
| **Students** | Office | All students, families, documents, ID cards, transfers, certificates and transcripts, tools (import, merge, recycle bin) |
| **Exams** | Exam office, teachers | Plan (terms, papers, schedule) · Marks (entry, review) · Results (results, report cards, lists, re-checks) |
| **Money** | Accounts | Fees, cash counter, accounts, expenses, payroll, with set-up items under one "Fee set-up" entry |
| **School set-up** | Owner, principal | Everything used once: campuses, sessions, classes, subjects, rooms, timings, policies, roles, modules, in the order a new school needs them, plus a **Year End** wizard with its five steps in one place |

HR, Communication, Transport, Hostel, Library and Stores stay as modules but collapse internally: Staff 17 items to 5, Transport 10 to 4, Hostel 8 to 3, Library 10 to 4, Stores 12 to 4. Modules a school does not use (hostel, transport, stores, recruitment, appraisals, report builder and others) should be **off by default** and switched on per school, with the switch enforced in the database.

Expected menu size after the change: class teacher about 15 items (from 55), accountant about 30 (from 77), principal about 70 (from 185).

### Six rules that keep clicks down from now on

1. **If the system knows it, do not ask.** One section assigned means that section is selected; today means today.
2. **Every number and every row is a link** to the task, already filled in.
3. **Desks are keyboard-first.** Enter submits, focus returns to the first box, printing is automatic.
4. **Remember the last choice** per user: term, class, campus, child.
5. **One inbox** for everything that waits for a decision.
6. **Finish in place.** After a save, offer the next likely action on the same screen instead of sending the user back to a list.

## 11. Non-functional qualities

### Scorecard

| Quality | Rating | Why |
| --- | --- | --- |
| Performance (one user, small data) | Good | Local server response: median 186 ms, 95th percentile 327 ms, slowest page 441 ms |
| Performance (real distance, real data) | At risk | 18 to 29 sequential back-end calls per page; app hosted in Tokyo; nothing cached |
| Scalability | At risk | 1,000-row cap, unpaged lists, per-school audit lock, PDFs rendered in the request |
| Reliability of background work | Poor | Once-a-day schedule, jobs that may not exist, stuck messages, no retries |
| Observability | Poor | No error tracker, no health check, almost no logging |
| Data integrity | Mixed | Excellent ledger and constraints; several logic gaps (section 8) |
| Accessibility | Fair | Good focus ring and targets on key screens; labels, table semantics and titles missing |
| Localisation | Poor | Urdu on 8 parent pages only; no right-to-left support in the staff app |
| Offline and bad networks | Fair | Three screens queue offline; no app shell; marks can be lost |
| Maintainability | Fair | Strict types and disciplined patterns; very large files, duplicated helpers, no documentation |
| Privacy and compliance | Mixed | Strong column protection and audit design; over-broad reads, unaudited exports, risky purge |

### Performance

**Measured on the local production build (one user, 60 students):**

| Measure | Value |
| --- | --- |
| Server response, 277 pages | median 186 ms, 75th 238, 90th 302, 95th 327, max 441 (`/academic-setup/timetable-export`) |
| Full page load | median 237 ms, 95th 410 ms |
| Back-end calls per page | Dashboard 21, Students 29, Cash counter 19, Register 21, Mark entry 18, Challans 20 |
| ...of which the same "who is the user" call | 9, 17, 6, 11, 9, 6 |
| Shared JavaScript on first load | 106 kB |
| Heaviest pages | Timetable 279 kB, Enquiries 273 kB |
| Largest HTML | Students list 190 kB for 60 students |
| Build | 2 min 37 s; 388 of 394 routes dynamic |

**What this means.** On one machine everything is fast because each back-end call takes a few milliseconds. In production each call crosses a network. With the app in Tokyo and users in Pakistan, and 20-odd calls made one after another, the same page could take well over a second before it starts to draw; how much depends on where the database is hosted, which the repository does not say. Three screens also re-run the whole page every 4 seconds while waiting for an export.

| Id | Severity | Finding | Fix |
| --- | --- | --- | --- |
| PERF-02 | High | About 12 sequential calls in the layout before any page starts; pages then repeat user and school look-ups; no request cache. 132 pages make 5 or more sequential calls and 60 of those run nothing in parallel. | Cache the session context per request; one bootstrap function; parallelise. Cache branding, features and campus list per school for minutes. |
| PERF-01 | High | The audit trigger serialises all writes in a school (DB-01). | See section 6. |
| PERF-03 | High | Chromium PDF rendering in the request path; 66 MB bundled into every function; 7 PDF routes have no time limit set; a batch of 400 challans is one request. The Urdu font needed for PDFs is not in the repository, so Urdu documents will fail or print wrongly on the host. | Queue PDFs; bundle Chromium only where needed; commit the font. |
| PERF-05 | Medium | Query-in-a-loop patterns on 12 or more pages and actions (strength report, merge, report builder, portal circulars, hostel visitors, bulk password reset). | One set-returning function per page. |
| PERF-04 | Medium | Missing indexes on hot foreign keys and on `guardian.auth_user_id` (DB-05). | See section 6. |

### Scalability: what breaks first as schools grow

| At about | What breaks | Finding |
| --- | --- | --- |
| 40 staff | Monthly staff attendance report is cut at 1,000 rows | DB-04 |
| 200 applications | Admission checklists show "incomplete" at random (document rows pass 1,000) | DB-04 |
| 400 challans in a month | Batch challan PDF refuses to print | FIN-13 |
| 1,000 students | Dashboard attendance percentage is wrong; student pickers are incomplete; section strengths under-count | DB-04 |
| 1,000 queued SMS | Ten days to send | API-02 |
| Two campuses | Duplicate challan numbers | DB-10 |
| Any bulk run during school hours | Attendance and cash counter wait behind it | DB-01 |
| First year end | Every promoted student shows two enrolments | ACAD-01 |

No test seeds more than a few dozen rows, so none of this is caught today.

### Reliability and operations

| Id | Severity | Finding |
| --- | --- | --- |
| PLAT-01 | **Critical** | Scheduled work probably does not run in production (DB-03, API-02): no late fees, reminders, defaulter refresh, payment-intent expiry, mark re-lock, ticket escalation or partition creation, and SMS at 100 a day. |
| REL-01 | High | No error tracking, no `instrumentation.ts`, no health route, no error pages. 6 of 245 server-action files log anything. Unknown database errors become "Something went wrong" (72 places) and the original message is thrown away. |
| REL-03 | High | Background nudges are un-awaited requests with no sweeper; if one is lost the job waits until someone else triggers another. |
| REL-04 | Medium | Multi-step saves from TypeScript can half-apply (ARCH-07); upload-then-register flows leave orphan files. |
| HR-17 | Medium | Suspending a school stops its users signing in but not its background processing: fines accrue, purges run, device data is accepted. |
| PLAT-05 | Medium | No backup, restore or rollback procedure is written anywhere; no staging environment; no preview deployments. |

### Accessibility, localisation, offline

Covered in section 9 (UX-06, UX-10, UX-11). In numbers: 137 unlabeled inputs, 91 unnamed buttons, 0 of 737 header cells with scope, 0 of 289 staff pages translated, 3 screens that work offline.

### Maintainability

- **Strong:** `strict` TypeScript with zero `@ts-ignore`; one write pattern (validate, one function, map error, refresh); behavioural tests rather than snapshots.
- **Weak:** largest files are 3,600 lines (validation), 1,215 and 1,109 lines (communication desks). 39 local error-mapping functions against 2 shared ones. Money and date helpers defined more than once. 529 database functions are never called from the app (some are triggers or jobs; not triaged). No ESLint configuration exists, so `next lint` and 74 `eslint-disable` comments do nothing.
- **Documentation:** none for Academy. No README, architecture note, runbook or decision record; the requirement ids the code cites 3,372 times are not in the repository.

### Privacy and compliance

| Id | Severity | Finding |
| --- | --- | --- |
| HR-02 | High | Audit log exposes pay, bank and identity data to principals. |
| HR-03 | High | Nightly purge with no legal hold, approval or opt-in; fee history of enrolled students is a candidate. |
| HR-08 | Medium | Report preview returns up to 1,000 rows of guardian CNIC, phone and date of birth with no reason asked and no audit row; the CSV download route is also unaudited. |
| PORTAL-02 | Medium | Parents and all staff roles can read more guardian data than they need. |
| HR-11 | Medium | A grievance against the HR manager or owner is readable and closable by that person; the table is not audited. |
| HR-16 | Medium | The school's own data export is incomplete and not restorable. |
| SEC-07 | Medium | Calendar tokens stored in plain text with no expiry. |

## 12. Testing, CI and operations

### What exists

| Asset | Size | Quality |
| --- | --- | --- |
| Database tests (pgTAP) | 397 files, 8,278 assertions | Strong. They test behaviour and role denial, not just that tables exist. |
| End-to-end tests (Playwright) | 326 files, 396 tests, 4,236 assertions | Strong in depth: each test builds its own school. 282 files are one long scenario each. |
| Unit tests (Vitest) | 94 files, 1,118 tests | Good for pure logic (grading, validation, dates). |
| CI | One GitHub Actions job: type check, unit, database, end-to-end with 2 workers, 45-minute limit | Academy only |

For a product at this stage that is an unusually large safety net, and it is the main reason the core held up under attack.

### Coverage by module

| Module | Pages | Verdict |
| --- | --- | --- |
| Fees, academic set-up, staff and HR, exams, students, sign-in and roles | 19 to 33 each | Strong: 28 to 66 test files each across the three suites |
| Communication, attendance, admissions, certificates, inventory, library, hostel, homework | 4 to 17 each | Adequate |
| Parent and student portal | 34 | **Thin for the most-used surface** (about 22 test files) |
| Payroll | 11 | **Thin for a money module** (about 18) |
| Accounts (general ledger), expenses | 8 | Thin |
| Transport, reports and dashboard, leave | 24 | Thin; nothing tests more than 1,000 rows or partition expiry |
| Scheduled jobs and workers | 9 routes | Secret checks tested; scheduling and real hosting untested |
| Legacy Seena Exams app | 145 files | No tests, not in CI |

Not tested anywhere: load or volume, upgrade of an existing database (only fresh resets), accessibility, performance budgets, PDF rendering with the production browser package.

### Why the tests missed what this audit found

The suites test what each feature *should* do for its intended roles. They rarely ask the opposite question for the newer features: what can a user of **another school**, or a role with **no business here**, do with this function? All fourteen reproduced weaknesses are of that kind. Two generic tests would have caught most of them:

1. For every function a signed-in or anonymous user can execute: call it as a user of a different school with ids from the first school, and expect refusal.
2. For every table: confirm it has a school column or is on a named read-only list, and that anonymous has no grant.

### CI and release gaps

| Id | Severity | Gap | Fix |
| --- | --- | --- | --- |
| TEST-01 | Medium | One serial job close to its 45-minute limit; end-to-end tests retry twice, which hides flaky tests; 565 "wait for network idle" calls and 136 extended time-outs. | Split into parallel jobs; shard end-to-end; report flaky tests instead of retrying silently. |
| TEST-02 | Medium | The database suite is currently red on 4 files (section 8), which means either CI is not required to pass or these crept in. | Make the checks required on the main branch. |
| TEST-03 | Medium | No lint step and no ESLint configuration at all. | Add a flat config and a lint job. |
| TEST-04 | Medium | No dependency audit, no check that generated database types are current, no migration checks. | `pnpm audit --prod --audit-level=high`; regenerate types and fail on a diff; migration name and safety lint. |
| TEST-05 | Medium | The legacy app does not type-check (439 errors) and nothing in CI builds it. | Archive it, or fix and include it (section 13). |
| PLAT-02 | **High** | **Next.js 15.1.12 is behind on security fixes.** The scan lists 4 critical and 22 high advisories reaching Academy, including the middleware bypass reproduced in section 5 and three remote-code-execution advisories in image optimisation fixed in 15.5.24 to 15.5.28. | Upgrade to 15.5.28 or later; add Dependabot or Renovate. |
| PLAT-03 | High | Migration and release process (DB-06, DB-07): future-dated file names, no staging, app and schema deployed separately with no ordering rule. | Real timestamps, staging branch, expand-then-contract. |
| PLAT-06 | Low | The browser packages used for PDFs are pinned and must be upgraded as a pair; CI uses a different browser, so the production pair is never tested. | One CI job that renders a PDF with the production packages. |

### Configuration and secrets

- Only 7 environment variables are validated at start-up. About a dozen others (worker secret, cron secret, webhook secrets, payment keys, transport settings) are read raw; a missing one silently disables a feature instead of failing the deploy.
- A scan of the visible history found no committed secrets, only placeholders. The history is a shallow copy of 115 commits, so older history is unchecked.
- `images.remotePatterns` allows any Supabase project's storage, not just this one.
- Test OTP numbers exist in the local auth configuration; make sure they are not in the hosted settings.

### A minimal operations kit (none of this exists today)

1. Error tracker wired through `instrumentation.ts`, with the user's school and role attached.
2. `/api/health` that checks the database, lists scheduled jobs and their last run, queue depths (messages, exports) and partitions remaining.
3. Alerts: a cron run failed, a queue is older than N minutes, a webhook is failing signatures.
4. A one-page runbook: deploy order, rollback, restore from backup, rotate a secret, suspend a school.
5. A staging project that every migration reaches before production.

## 13. The legacy Seena Exams app

### What it is

`apps/web`, `apps/worker` and `packages/shared` are an older, separate product: an AI exam-paper generator built on a different stack (Clerk for sign-in, Drizzle, Pinecone, OpenRouter, a BullMQ worker, PDFs with react-pdf). Every root document in the repository describes this app and none mentions Academy.

### How it relates to Academy

- **There is no code link.** Academy imports nothing from the legacy packages.
- Academy has its own exam-paper feature with two pipelines:
  - One always returns a development generator with placeholder questions, even in production (API-11).
  - The other tries an external worker (needs `EXAM_WORKER_URL` and a token; the matching worker does not exist in this repository, and its callback route is unreachable, API-04), then calls OpenRouter directly with no source retrieval, then falls back to a stub.
- The copyright guard the legacy app was built around is inert in Academy: the "verbatim ratio" it checks is hard-coded to 0.
- The environment variables these pipelines need are missing from `.env.example`.

### State of the legacy code

| Check | Result |
| --- | --- |
| Type check of `@seena/web` | **Fails with 439 errors**, caused by two copies of the same database library resolving against different React versions |
| Type check of shared and worker packages | Pass |
| Tests | None |
| CI | Not built, not tested |
| Framework versions | Next.js 15.1.4, React 19.0.0 (older and more exposed than Academy's) |
| The earlier `AUDIT.md` (82 findings) | 10 of 11 high items fixed, 1 partly; about 30 of 32 medium items still open. Roughly 65 to 70 of the 82 remain. |

### Recommendation

1. **Decide that Academy is the product** and say so in the root README.
2. **Harvest** the two things worth keeping from the legacy app into Academy: the paper-pattern specifications and the copyright guard (with a real measured ratio).
3. **Give Academy one honest paper pipeline**: either a real generator with retrieval, or the feature switched off. Never placeholder questions presented as a generated paper.
4. **Archive** `apps/web`, `apps/worker` and `packages/shared` on a branch or tag and remove them from the main line, together with the stale root documents, `turbo.json` entries and `infra` files. That removes 145 untested files, two extra framework versions from the lockfile and a failing type check.
5. If the legacy app must stay alive, it needs its own CI job, a framework upgrade and the remaining audit items; that is a separate project.

## 14. Prioritised roadmap

Effort: S = a day or two, M = about a week, L = several weeks, for one developer who knows the code.

### Phase 0: stop-ship fixes (this week)

Nothing here needs design work. Most items are one migration each.

| # | Do this | Findings closed | Effort |
| --- | --- | --- | --- |
| 1 | Add school and role checks to the circular functions and tables; make `tax_slab` read-only; fix the four report views; lock down `publish_template_version` | SEC-01, SEC-02, SEC-03, SEC-08, SEC-14 | S |
| 2 | Wallet top-up only by the platform; remove free ledger posting and the "adjustment" mode from the counter; make payroll tables read-only for users and write through functions | SEC-04, SEC-05, FIN-02 | S to M |
| 3 | Revoke anonymous access to inbound SMS, calendar-token minting and ticket functions; switch off public sign-up in the hosted auth settings | SEC-07, SEC-09, SEC-13, PORTAL-03 | S |
| 4 | Upgrade Next.js to 15.5.28 or later | SEC-06, PLAT-02 | S to M |
| 5 | Get scheduling working: a 1 to 5 minute trigger for the message worker that loops until empty; an idempotent `ensure_schedules()`; a default partition for GPS pings; schedule exports and paper requests | PLAT-01, API-02, DB-02, DB-03, REL-03 | M |
| 6 | Fix promotion so last year's enrolment is closed, before any school reaches year end | ACAD-01 | M |
| 7 | Make CI green and required on the main branch | TEST-02 | S |

### Phase 1: make daily work safe and fast (weeks 2 to 4)

| # | Do this | Findings closed | Effort |
| --- | --- | --- | --- |
| 8 | The five quickest click wins: self-loading register, keyboard cash counter, search that lands on the record, mark entry that remembers, teacher dashboard rows as buttons | UX-03, UX-12, part of UX-04 | 5 × S |
| 9 | Loading, error and not-found screens; one "No access" component; fix the set-up dead ends | UX-01, UX-05, ARCH-03, ARCH-04 | S to M |
| 10 | Error tracker, health endpoint, alerts on failed jobs | REL-01 | S |
| 11 | Cache the session context per request and parallelise the layout | ARCH-01, PERF-02 | M |
| 12 | Messaging correctness: apply opt-outs, quiet hours and wallet debit at send time; reclaim stuck messages; real digest transports | COMM-03, API-03, API-01 | M |
| 13 | Fee correctness: amount due from live balance, unique challan numbers, late-fee posting, payment void that reverses everything, class-level printing | FIN-04, FIN-05, FIN-08, FIN-09, FIN-13 | M to L |
| 14 | Payroll correctness: mark paid, cap loan recovery, pro-rate unpaid leave across months, leave cancel rules | FIN-06, FIN-07, HR-04, HR-05 | M |
| 15 | Exam safety: freeze paper set-up once marks exist, add "Release results", make the mark grid retry and warn | ACAD-03, ACAD-04, ACAD-05 | M |
| 16 | Family privacy: separate "blocked" from "not linked"; mask the phone in the invite preview and require OTP proof; narrow who can read guardian identity data; redact pay and bank data in the audit log | PORTAL-01, AUTH-01, PORTAL-02, HR-02 | M |
| 17 | Fix the named 1,000-row sites with SQL totals and paging | DB-04 | M |
| 18 | Principal can complete admissions; applications can be rejected; walk-in records the truth | ACAD-06, ACAD-13, ACAD-14 | S to M |

### Phase 2: structure (months 2 and 3)

| # | Do this | Findings closed | Effort |
| --- | --- | --- | --- |
| 19 | New navigation (22 sections to 9), pinned and recent pages, per-item roles, role home pages | UX-02, UX-04 | L |
| 20 | One Approvals inbox | Click change 7 | M to L |
| 21 | Shared list toolbar, type-ahead person picker, one form pattern, date-picker fixes | UX-07, UX-08, UX-09 | 3 × M |
| 22 | Parent portal home with per-child cards, bottom bar, full Urdu, installable app shell | UX-06, UX-11 | L |
| 23 | The systematic security guard: one shared check in every privileged function, a test that fails when a function or table lacks it, default grants revoked from anonymous | The whole class behind SEC-01 to SEC-14, SEC-15 | M to L |
| 24 | Two-factor sign-in for owners, accountants, HR and platform admins; lockout moved into auth hooks; security headers | AUTH-06, SEC-11, PLAT-04 | M |
| 25 | All PDFs through the queued worker; commit the Urdu font | PERF-03, ARCH-06 | M |
| 26 | Redesign the audit trigger so it does not queue every write | DB-01 | L |
| 27 | Module switches enforced in the database, modules off by default; custom roles either work or are removed | ARCH-05, HR-06, HR-07 | L |
| 28 | Staging project, migration rules, runbook, Academy README and architecture note; archive the legacy app | PLAT-03, PLAT-05, ARCH-10, TEST-05 | M |
| 29 | Webhook hardening: per-school secrets, payment keys in the vault, real WhatsApp adapter, safe PDF rendering of school-written HTML | API-05, API-06, API-08, API-12 | M |

### Phase 3: scale and polish (next quarter)

- Volume tests with 5,000 students and a year of data; index the hot foreign keys (DB-05).
- Accessibility pass on the twenty busiest screens (UX-10).
- Urdu for the staff menu and the ten busiest staff screens.
- A sandbox transaction through every payment and messaging provider before any school relies on it.
- Attendance rules: working days from the campus calendar, late register in one request, leave shown in the register (ACAD-07, ACAD-08, ACAD-10).
- General-ledger alignment with the fee ledger, year-end controls (FIN-11, FIN-17).
- Remaining medium and low items from section 15.

### How you will know it worked

| Measure | Today | Target |
| --- | --- | --- |
| Cross-school attack tests failing in CI | not tested | 0, on every build |
| Back-end calls per page | 18 to 29 | 5 or fewer |
| Clicks to mark a register | 3 | 1 |
| Mouse clicks per cash payment | 4 | 0 |
| Menu items for a class teacher | 55 | about 15 |
| Time from "absent" to the parent's SMS | up to 24 hours | under 5 minutes |
| Pages with loading and error states | 0 of 337 | all |
| Errors visible to the team | none | every server error, within a minute |
| CI time | about 45 minutes, serial | under 20 minutes, parallel |

## 15. Appendix: findings register

138 findings after merging duplicates reported by more than one review. Where two ids appear, the second is the same issue seen from another angle.

**Evidence key:** **R** = reproduced by attack or test run · **S** = seen or measured on the running app · **D** = confirmed in the live database, configuration or repository · **C** = read in code only.

### Critical (4)

| # | Id | Finding | Ev. | Section |
| --- | --- | --- | --- | --- |
| 1 | SEC-01 | Any user of another school, including a parent, can fetch a school's parents' names and phone numbers through the circular-audience function | R | 5 |
| 2 | SEC-03 (FIN-01) | Income-tax slabs are one global table that any school's owner can rewrite for everyone | R | 5 |
| 3 | ACAD-01 | Promotion leaves last year's enrolment active: two active enrolments per student, broken profiles, double counts | D | 8 |
| 4 | PLAT-01 (DB-03, FIN-12) | Scheduled work probably does not run in production; SMS leaves once a day | D | 7, 11 |

### High (41)

| # | Id | Finding | Ev. | Section |
| --- | --- | --- | --- | --- |
| 5 | SEC-02 (COMM-01) | Circular audience and attachment rows of any school can be read, deleted and inserted by another school's staff | R | 5 |
| 6 | SEC-04 (AUTH-04) | Any staff role can add unlimited SMS credit to the school wallet | R | 5 |
| 7 | SEC-05 (FIN-03) | An accountant alone can clear dues with no money, reason or approver; "adjustment" payments mark challans paid | R | 5 |
| 8 | SEC-06 (PLAT-02) | Known Next.js sign-in-gate bypass works on this build; framework is behind on 4 critical advisories | R | 5, 12 |
| 9 | FIN-02 | Payroll runs and lines are directly writable by accountant and HR manager, bypassing owner approval and lock | D | 5 |
| 10 | AUTH-01 | Guardian invite preview reveals the full phone; activation does not prove the phone was verified | D | 5 |
| 11 | PORTAL-01 | A parent blocked by the office can re-link the child himself | C | 5, 8 |
| 12 | HR-02 | Audit log shows salaries, bank details, loans and CNICs to principals | D | 5, 11 |
| 13 | AUTH-14 (HR-01) | A school-level super admin can change plan and modules of any school | D | 5 |
| 14 | ACAD-02 | Whole-class mark sheets readable by any campus user | C | 5 |
| 15 | COMM-02 | Any staff role can queue arbitrary SMS to any number and read the whole outbox, including activation links | C | 5 |
| 16 | FIN-04 | A challan's amount due includes a frozen copy of older arrears, inflating what the counter and gateway ask for | C | 8 |
| 17 | FIN-05 (DB-10) | Challan numbers repeat across campuses of one school | D | 6 |
| 18 | FIN-06 | Loan recovery is not capped by pay while net pay is floored at zero | C | 8 |
| 19 | FIN-07 | No way to mark a payroll run paid | D | 8 |
| 20 | FIN-08 | Late fees are never posted | D | 8 |
| 21 | HR-04 | Approved leave can be self-cancelled after it was taken | D | 8 |
| 22 | HR-05 | Unpaid leave spanning two months is deducted in full twice | D | 8 |
| 23 | HR-03 (DB-12) | Retention purge has no hold, approval or opt-in | D | 6, 11 |
| 24 | ACAD-03 | Paper set-up can be changed or deleted after marks are entered or approved | D | 8 |
| 25 | ACAD-04 | No "release results" step; parents see results section by section as marks are approved | D | 8 |
| 26 | ACAD-05 | Mark grid can silently lose typed marks on a dropped connection | C | 8, 9 |
| 27 | ACAD-06 | A principal cannot complete a walk-in admission or enrol from an offer | D | 8 |
| 28 | API-02 (COMM-04) | Outbound messages run once a day, 100 per run, for all schools | D | 7 |
| 29 | API-03 (COMM-05) | Messages can be stuck in "claimed" forever | D | 7 |
| 30 | COMM-03 | Opt-outs, quiet hours, wallet debit and fallback are never applied at send time | D | 7 |
| 31 | API-01 | Digests are marked sent by a development stub | C | 7 |
| 32 | ARCH-01 (PERF-02) | 18 to 29 sequential back-end calls per page; nothing cached | S | 4, 11 |
| 33 | ARCH-03 (UX-01) | No loading, error or not-found screens; failed queries look like empty data | S | 4, 9 |
| 34 | DB-01 (PERF-01) | Audit trigger makes every write in a school wait in one queue | D | 6 |
| 35 | DB-02 | GPS and audit partitions run out; no default partition for GPS | D | 6 |
| 36 | DB-04 (REL-02) | Lists and totals silently stop at 1,000 rows | C | 6, 11 |
| 37 | PERF-03 (ARCH-06) | PDFs rendered by a browser inside the request; Urdu PDF font missing | C | 4, 11 |
| 38 | REL-01 (API-14) | No error tracking, logging, health check or alerts | S | 11, 12 |
| 39 | REL-03 (API-07) | Background nudges are fire-and-forget; exports and paper requests have no schedule | C | 7, 11 |
| 40 | PLAT-03 (DB-06, DB-07) | Future-dated migrations, no staging, no safe-migration rules | D | 6, 12 |
| 41 | UX-02 | The menu does not fit the product: 185 items for a principal, nothing remembered | S | 9, 10 |
| 42 | UX-03 | The busiest screens ask for avoidable clicks and accept no context | S | 9, 10 |
| 43 | UX-04 | Dashboards do not lead to the work; approvals scattered over 20 screens | C | 9, 10 |
| 44 | UX-05 | Dead ends at set-up (cash counter, class-teacher assignment) | S | 8, 9 |
| 45 | UX-06 | No Urdu or right-to-left in the staff app; portal Urdu on 8 of 25 pages | S | 9 |

### Medium (65)

| # | Id | Finding | Ev. | Section |
| --- | --- | --- | --- | --- |
| 46 | SEC-07 (API-13) | Calendar token can be minted for any guardian without login; stored in plain text | R | 5 |
| 47 | SEC-08 | Anyone can publish any school's draft message template | R | 5 |
| 48 | SEC-09 (AUTH-02, COMM-06) | Anyone can forge an SMS opt-out for any parent | R | 5 |
| 49 | SEC-11 (AUTH-03) | Login lockout is bypassed by calling the auth API directly | R | 5 |
| 50 | SEC-12 | Any account can set a 6-character password without the old one | R | 5 |
| 51 | SEC-13 (AUTH-10) | Open self-registration gives strangers a signed-in session | R | 5 |
| 52 | SEC-14 (COMM-07) | Four messaging report views are readable without login | R | 5 |
| 53 | PORTAL-02 | Guardian CNIC and phones readable by the other parent and by every staff role | R | 5, 11 |
| 54 | PORTAL-03 | Tickets can be resolved, reopened or replied to by anyone with the id | D | 5 |
| 55 | AUTH-05 | Test simulators are live in production | C | 5 |
| 56 | AUTH-06 | No two-factor sign-in; password policy is length only | D | 5 |
| 57 | AUTH-07 | Forced password change enforced on pages only | C | 5 |
| 58 | API-05 | School-written certificate HTML runs in a headless browser with scripts and network | C | 5 |
| 59 | API-06 | SMS gateway address allows requests to internal hosts | C | 5 |
| 60 | API-08 (AUTH-08, FIN-16) | Payment webhook: owner-named signing key, global transaction ids, swallowed bad amounts | C | 5, 7 |
| 61 | API-09 (PORTAL-04) | Public enquiry and certificate-check rate limits can be bypassed | D | 5 |
| 62 | API-10 | Public branding route serves signature and stamp images | R | 5 |
| 63 | API-12 (COMM-08, HR-09) | Receipt and GPS webhooks: one shared secret, school id unsigned; WhatsApp payload not handled | C | 5, 7 |
| 64 | PLAT-04 | No security headers | R | 5 |
| 65 | HR-08 | Report previews and a CSV route export personal data without audit | D | 11 |
| 66 | HR-11 | Grievance handlers can close complaints about themselves; table not audited | D | 11 |
| 67 | ACAD-07 | Attendance percentage: fixed Sunday weekend, counts future days, two formulas | D | 8 |
| 68 | ACAD-08 | A missed register cannot be back-filled; only class teacher, owner or principal can mark | C | 8 |
| 69 | ACAD-09 | Attendance function accepts future dates and non-school days | C | 8 |
| 70 | ACAD-10 | Approved student leave never reaches the register or SMS logic | D | 8 |
| 71 | ACAD-11 | Promotion ignores promotion decisions; detained students become silent errors | C | 8 |
| 72 | ACAD-13 | Applications cannot be rejected or withdrawn | C | 8 |
| 73 | ACAD-14 | Walk-in admission records unverified documents as verified; no father's name | C | 8 |
| 74 | FIN-09 | Payment reversal touches only the ledger | C | 8 |
| 75 | FIN-10 | Bad-debt write-off has no campus check and no second approver | C | 8 |
| 76 | FIN-11 | General ledger drifts from the fee ledger; accountant alone closes the year | C | 14 |
| 77 | FIN-13 | Challans cannot be generated or printed by class; batch fails above 400 | C | 8, 10 |
| 78 | FIN-14 | Staff loans are self-approved; payoff is racy | C | 8 |
| 79 | FIN-17 | Back-dated payments alter closed days | C | 14 |
| 80 | HR-06 (ARCH-05) | Module switches hide menus but enforce almost nothing | D | 4 |
| 81 | HR-07 | Custom roles do nothing and cannot be assigned | C | 4, 8 |
| 82 | HR-10 | HR manager's Add Staff fails when an email is entered | C | 8 |
| 83 | HR-12 | Leave balances: no automatic grants, lifetime carry-forward, editable ledger | C | 8 |
| 84 | HR-13 | Staff exit does not check library loans or timetable | C | 8 |
| 85 | HR-14 | Library fines are a separate, unreconciled cash record | C | 8 |
| 86 | HR-15 | Menu and function roles disagree; no storekeeper or warden role | C | 9 |
| 87 | HR-16 | "Export school data" is incomplete and not restorable | C | 8, 11 |
| 88 | HR-17 | Suspending a school does not stop its background processing | C | 11 |
| 89 | API-04 | Exam-paper callback is unreachable behind the sign-in gate | R | 7 |
| 90 | API-11 | One exam-paper pipeline returns placeholder questions in production | C | 7, 13 |
| 91 | ARCH-04 | Three access layers disagree; 193 of 249 staff pages open for a class teacher by URL | S | 4, 8 |
| 92 | ARCH-07 (REL-04) | Multi-step saves from TypeScript can half-apply | C | 4 |
| 93 | ARCH-08 | App hosted in Tokyo for users in Pakistan | D | 4 |
| 94 | DB-05 (PERF-04) | 924 foreign keys without an index; none on `guardian.auth_user_id` | D | 6 |
| 95 | DB-08 | Some tables have no school column | D | 6 |
| 96 | DB-11 | Audit coverage uneven: 271 tables unaudited, pay data unredacted | D | 6 |
| 97 | PERF-05 | Query-in-a-loop on a dozen pages and actions | C | 11 |
| 98 | PLAT-05 | No backup, rollback or staging procedure | D | 11, 12 |
| 99 | TEST-01 | CI is one serial job near its time limit; retries hide flaky tests | C | 12 |
| 100 | TEST-02 | Database test suite is red on 4 files | R | 8, 12 |
| 101 | TEST-03 | No lint step or lint configuration | D | 12 |
| 102 | TEST-04 | No dependency, type-drift or migration checks in CI | D | 12 |
| 103 | TEST-05 | Legacy app fails type check with 439 errors and is not in CI | R | 12, 13 |
| 104 | UX-07 | Lists cannot be sorted or paged; filters need an extra click | S | 9 |
| 105 | UX-08 | Four form patterns; weak validation; date picker; no type-ahead | C | 9 |
| 106 | UX-09 | Design drift between modules | S | 9 |
| 107 | UX-10 | Accessibility gaps | S | 9 |
| 108 | UX-11 (PORTAL-05) | Parent portal is hard to use on a small phone | S | 9 |
| 109 | FE-03 | Offline cover is narrow; offline queue shared per device | C | 9 |
| 110 | FE-04 | Pages refresh twice after saves; 39 separate error mappers | C | 11 |

### Low (28)

| # | Id | Finding | Ev. | Section |
| --- | --- | --- | --- | --- |
| 111 | SEC-10 (PORTAL-06) | Circular read receipts can be forged | R | 5 |
| 112 | SEC-15 | Anonymous role holds grants on about 524 tables and 30 privileged functions | D | 5 |
| 113 | SEC-16 | `campus_class_level` not classified for portal roles (the project's own test fails) | R | 5, 8 |
| 114 | AUTH-09 | HR manager can pre-set a staff login role of owner | C | 5 |
| 115 | AUTH-11 | Census file path is not prefix-checked | C | 5 |
| 116 | AUTH-12 | Two uploads are written before the permission check | C | 5 |
| 117 | AUTH-13 | Login messages reveal whether a username exists; GR login is not school-scoped | C | 5 |
| 118 | ACAD-15 | Sessions can overlap; no pre-check before switching session | C | 8 |
| 119 | ACAD-16 | Small scope gaps: roll numbers, correction approval, offer expiry date | C | 8 |
| 120 | FIN-18 | Concession approval has no requester-is-not-approver rule | C | 8 |
| 121 | FIN-19 | Money parsed with floating point in payroll and expense actions | C | 8 |
| 122 | HR-18 | Transport seats counted only on the start date | C | 8 |
| 123 | HR-19 | Stock valuation uses a lifetime average; receipts post nothing to the ledger | C | 8 |
| 124 | HR-21 | Biometric device serials are unique globally, not per school | C | 5 |
| 125 | HR-22 | "Teachable subjects" in Add Staff is never saved | C | 9 |
| 126 | HR-23 | No report has student, class and balance together | D | 10 |
| 127 | API-15 | PDF cost: no browser pool, re-rendering, missing time limits | C | 7 |
| 128 | API-16 | Small API items: GPS batch abort, CSV formula guard, gate matcher | C | 7 |
| 129 | ARCH-09 | Heavy client code; nothing lazy-loaded | S | 4 |
| 130 | ARCH-10 | Two products in one repository; no Academy documentation | D | 4, 13 |
| 131 | DB-13 | 9 policies evaluate the tenant helper per row | D | 6 |
| 132 | DB-14 | 22 duplicate index groups; 6 views without invoker rights | D | 6 |
| 133 | DB-15 | `seed.sql` is referenced but missing | D | 6 |
| 134 | DB-16 | Typed client bypassed 210 times | C | 6 |
| 135 | UX-12 | Search results stop one step short of the record | C | 9 |
| 136 | UX-13 | Product name and internal wording inconsistent | S | 9 |
| 137 | PLAT-06 | PDF browser packages pinned and untested as a pair | C | 12 |
| 138 | PORTAL-08 | Claim and token hardening: device lock by cookie, family lock-out, non-Pakistan numbers refused | C | 5 |

### Counts

|  | Critical | High | Medium | Low | Total |
| --- | --- | --- | --- | --- | --- |
| Findings | 4 | 41 | 65 | 28 | 138 |

By evidence: 21 reproduced by attack or test run, 14 seen or measured on the running app, 42 confirmed in the live database or configuration, 61 read in code.
