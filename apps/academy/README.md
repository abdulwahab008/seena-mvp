# Seena Academy

School management for Pakistani schools, shown to schools under the name Classora: admissions,
students and families, attendance, fees and accounts, exams and report cards, timetable, homework,
staff, leave and payroll, library, stores, hostel, transport, messaging, and a portal for parents
and students in English and Urdu.

This folder is the whole product. The other apps in this repository (`apps/web`, `apps/worker`,
`packages/shared`) are an older, separate exam-paper generator; Academy imports nothing from them.

## What it is built with

| Part | Choice |
| --- | --- |
| Web app | Next.js 15 (App Router), React 19, TypeScript, Tailwind |
| Database, sign-in, files | Supabase: Postgres 17 with row-level security, Auth, Storage |
| PDFs | Headless Chromium (`playwright-core` with `@sparticuz/chromium`) |
| Hosting | Vercel for the app, a Supabase project for everything else |
| Tests | Vitest (unit), pgTAP (database), Playwright (browser) |

Most business rules and every access decision live in the database, in SQL. The app is a thin layer
over it. [docs/architecture.md](docs/architecture.md) explains how a request travels and where each
kind of code belongs; read it before changing anything.

## Run it on your machine

You need Node 22, pnpm, Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
(CI uses version 2.72.7; use the same one, so that a migration behaves for you as it does in CI).

```bash
pnpm install
```

From `apps/academy`:

```bash
pnpm db:start
```

That starts a local Supabase stack and applies every migration. Then write the local keys into
`.env.local` (they are fixed demo values that the Supabase CLI prints; they are not secrets):

```bash
supabase status -o env \
  | sed -e 's/^API_URL=/NEXT_PUBLIC_SUPABASE_URL=/' \
        -e 's/^ANON_KEY=/NEXT_PUBLIC_SUPABASE_ANON_KEY=/' \
        -e 's/^SERVICE_ROLE_KEY=/SUPABASE_SERVICE_ROLE_KEY=/' \
  > .env.local
```

`.env.example` lists the other settings (email, payment gateways, background-job secrets). None of
them is needed to open the app.

A new database has no school in it. Build the demo school:

```bash
pnpm db:seed:demo
```

It prints three sign-in emails (owner, principal, accountant) and their password. It only ever runs
against a local database.

```bash
pnpm dev
```

The app is at http://127.0.0.1:3011.

## Checks

Run these before you push. CI runs the same ones.

| Command | What it checks |
| --- | --- |
| `pnpm typecheck` | TypeScript |
| `pnpm lint` | ESLint. Errors fail; warnings are capped at the number in `package.json`, so the count can only go down |
| `pnpm test` | Unit tests |
| `pnpm db:test` | Database tests (pgTAP), against the local stack |
| `pnpm check:db-types` | `lib/database.types.ts` names the same tables, columns, foreign keys and functions as the local database |
| `pnpm check:migrations` | New migration files follow [docs/migrations.md](docs/migrations.md) |
| `pnpm check:deps` | No unreviewed high or critical advisory reaches this app ([docs/release.md](docs/release.md)) |
| `pnpm test:e2e` | Builds the app, then runs the browser tests |

The browser suite is large. To run one file: `pnpm exec playwright test e2e/<name>.spec.ts` (after
`pnpm build`). Keep to two workers on one machine (`--workers=2`); more than that makes sign-in
fail under load.

After a migration that changes tables or functions, bring the database types up to date and commit
the result: `pnpm db:types`. It changes only the entries that differ from the database and keeps
the rest of the file as it is. CI fails when the committed file is out of date.

## Where things are

```
app/(app)/        staff screens, one folder per module
app/portal/       parent portal          app/student/   student portal
app/platform/     the platform team's screens (all schools)
app/api/          PDFs and downloads, webhooks, background workers, health check
lib/              shared code; lib/supabase (database clients), lib/auth, lib/pdf, lib/navigation.ts
components/       shared interface parts
supabase/migrations/      the database, as an ordered list of SQL files
supabase/tests/database/  database tests
e2e/              browser tests
scripts/          migration check, demo school
docs/             how each area works (list below)
```

## Documentation

Start here:

- [docs/architecture.md](docs/architecture.md): how the app is put together and where code goes
- [docs/migrations.md](docs/migrations.md): the rules for changing the database
- [docs/database-shape.md](docs/database-shape.md): how policies, indexes and views are written, and the test that checks them
- [docs/release.md](docs/release.md): staging, the order of a release, backups, rolling back

One note per area:

- Access: [roles](docs/roles.md), [modules](docs/modules.md),
  [sign-in security](docs/sign-in-security.md), [security guard](docs/security-guard.md),
  [family privacy](docs/family-privacy.md), [audit log](docs/audit-log.md)
- School work: [admissions](docs/admissions.md), [attendance](docs/attendance.md),
  [promotion and school years](docs/promotion-and-sessions.md), [fees](docs/fees.md),
  [accounts](docs/accounts.md), [exams](docs/exams.md), [staff](docs/staff.md), [payroll and leave](docs/payroll.md),
  [transport](docs/transport.md), [reports](docs/reports.md), [parent portal](docs/parent-portal.md),
  [messaging](docs/messaging.md)
- Screens: [navigation and approvals](docs/navigation-and-approvals.md),
  [lists, forms and design](docs/lists-forms-and-design.md), [long lists](docs/long-lists.md)
- Running it: [background jobs](docs/background-jobs.md), [monitoring](docs/monitoring.md),
  [PDFs](docs/pdf.md), [webhooks and public endpoints](docs/webhooks.md)

The audit of 9 December 2026 and the state of each finding are at the top of the repository:
`ACADEMY_AUDIT.md` and `ACADEMY_AUDIT_FIXES.md`.
