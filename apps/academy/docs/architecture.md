# How Academy is put together

A map for someone new to the code: what the parts are, how one request travels through them, and
where each kind of change belongs. The notes beside this one go into one area each; the
[README](../README.md) lists them.

## The one idea to hold on to

**The database decides who may see and do what. The app is a thin layer over it.**

Every table has row-level security switched on. Almost every write goes through a database
function that checks the caller's school, campus and role again before it changes anything. The
app's pages and forms call those tables and functions with the signed-in person's own token, so a
mistake in a page cannot show one school another school's data: the database would refuse.

The consequence for you: a rule that matters (who may approve, what may be deleted, what a parent
may read) is written in SQL and tested in SQL. A check that exists only in a page or a menu is a
convenience for the user, not a protection.

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Gate | `middleware.ts` | Runs on every request. Sends a visitor without a session to `/login` unless the path is on the public list, forces a password change when the account is flagged, sets the content security policy |
| Staff screens | `app/(app)/` | One folder per module. `layout.tsx` loads the person, their school, campuses, modules and menu |
| Family screens | `app/portal/`, `app/student/` | Parents and students, on a phone, in English or Urdu |
| Platform screens | `app/platform/` | The team that runs the service: all schools, registrations, feature switches |
| Public pages | `app/apply`, `app/verify`, `app/register-school`, sign-in and password pages | No session |
| Route handlers | `app/api/` | PDFs and file downloads, provider webhooks, background workers, the health check |
| Database | `supabase/migrations/` | Tables, row rules, functions, triggers, scheduled jobs. Schema `public` is what the API exposes; schema `app` holds helpers that are not callable from outside |
| Sign-in | Supabase Auth | Passwords, phone codes, invitations, two-step sign-in. A database hook writes the person's school, campuses and role into their token |
| Files | Supabase Storage | Private buckets; the app hands out short-lived signed links after the database has agreed the person may read the row the file belongs to |

## One page load

1. `middleware.ts` checks the session.
2. `app/(app)/layout.tsx` reads who the person is and what their school has switched on, and builds
   the menu from `lib/navigation.ts`.
3. The page is a server component. It reads through `supabaseServer()` (`lib/supabase/server.ts`),
   which carries the person's token, so the row rules apply to every read. A read that fails
   because the database is unreachable throws, instead of showing an empty list
   (`lib/supabase/strict-reads.ts`).
4. A form posts to a server action in the page's `actions.ts`. The usual shape: validate the input
   with zod, call one database function, turn the function's error code into a sentence with
   `mapRpcError` (`lib/rpc-action.ts`), refresh the page.

## One school cannot see another

At sign-in the database hook stamps the token with the person's school (`tenant_id`), campuses and
role. Those come from the tables `app_user` and `user_campus`, never from anything the person can
edit. Row rules and functions read them with three helpers, which you will see everywhere in the
SQL:

- `app.auth_tenant_id()`: the caller's school
- `app.auth_campus_ids()`: the campuses they may work in
- `app.auth_role()`: their role

Changing someone's role or campuses makes their old token stale, so the change takes effect at
their next request.

## Three ways in from outside

| Way in | Who calls it | What protects it |
| --- | --- | --- |
| The database's own API (PostgREST) | The app, and anyone who copies the public key out of the browser | Row rules and the checks inside each function. Treat every table and every `public` function as reachable from the internet |
| Server actions | The app's own forms | The session, zod, then the database's rules |
| Route handlers | Browsers, payment and message providers, schedulers | The session; or a signature (webhooks); or a shared secret in a header (workers) |

The first row is the one people forget. [security-guard.md](security-guard.md) lists the rules
every new table and function must follow, and a database test fails when one does not.
[webhooks.md](webhooks.md) lists every route a provider or a device calls with no session, the key
each one checks, and the rules a new one must follow.

## The service key

`supabaseServiceRole()` bypasses every row rule. It is for the few jobs that cannot run as the
person: creating a login, signing a storage link, webhooks, background workers. Before it touches
anything, the code must already have proved the request is allowed, normally by reading the row
with the person's own client first. Do not reach for it to get around a rule that is in your way;
change the rule, in a migration, with a test.

## Background work

Messages, exports, digests, retention and the other queues are drained by routes under
`app/api/internal/`. The database's scheduler calls them every minute or two with a shared secret;
the hosting platform calls them once a day as a fallback (`vercel.json`).
[background-jobs.md](background-jobs.md) has the list and what to set up on a new project.
Failures are logged and can raise an alert ([monitoring.md](monitoring.md)).

## Where a change goes

| You want to | Put it |
| --- | --- |
| Change who may do something | A migration (the function or row rule) and a database test. Then the menu (`lib/navigation.ts`) so people are only shown what will work ([roles.md](roles.md)) |
| Add a column, table or function | A migration that follows [migrations.md](migrations.md), then `pnpm db:types` |
| Add a business rule | The database function that does the write, with a database test |
| Add a screen | A folder under the module in `app/(app)/`, an entry in `lib/navigation.ts`, the shared list and form parts ([lists-forms-and-design.md](lists-forms-and-design.md)) |
| Print something | A route under `app/api/` that calls `renderPdf` (`lib/pdf/render.ts`), added to `pdf-routes.mjs` ([pdf.md](pdf.md)) |
| Send a message | The messaging queue, never a provider directly ([messaging.md](messaging.md)) |
| Switch a module on or off for a school | Nothing to build: [modules.md](modules.md) |

## Three kinds of test

| Kind | Where | Use it for |
| --- | --- | --- |
| Database (pgTAP) | `supabase/tests/database/` | Every access rule and every money rule. A security fix always gets one that performs the attack and expects a refusal |
| Unit (Vitest) | Next to the code, `*.test.ts` | Pure logic: parsing, formatting, menu rules, validation |
| Browser (Playwright) | `e2e/` | A whole task, as a person would do it |

## Money, time and names

- Money is stored as whole paisa in integer columns. Convert at the edge (`toPaisa`, `pkr`,
  `lib/format-money.ts`); never do arithmetic on rupees with decimals.
- The school's day is Pakistan time. In SQL use `app.fn_karachi_today()`, in TypeScript the helpers
  in `lib/dates.ts`; never the server's date.
- Error codes raised by database functions are stable upper-case words (`REQUISITION_NOT_PENDING`).
  Screens map them to sentences; tests match on them.
