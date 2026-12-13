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
2. `app/(app)/layout.tsx` draws the frame around every staff page: the menu (from
   `lib/navigation.ts`), the header, the campus picker, the bell and the approvals badge.
   Everything it needs comes from one database call, `app_frame()`, made by `loadFrame()` in
   `lib/frame.ts`: who the person is, their campuses, the school's name and logo, unread
   notifications, the modules that are switched on, their staff record and their inbox.
3. The page is a server component. It reads through `supabaseServer()` (`lib/supabase/server.ts`),
   which carries the person's token, so the row rules apply to every read. A read that fails
   because the database is unreachable throws, instead of showing an empty list
   (`lib/supabase/strict-reads.ts`).
4. A form posts to a server action in the page's `actions.ts`. The usual shape: validate the input
   with zod, call one database function, turn the function's error code into a sentence with
   `mapRpcError` (`lib/rpc-action.ts`), and call `revalidatePath` for the page, which sends the
   fresh page back with the action's own answer.

**A page inside the frame does not ask again.** The frame's answer is kept for the length of one
page render, so a page that needs the signed-in person's role, name or school, or the list of
active campuses, takes them from `frameRole()`, `frameActor()` and `frameCampuses()` in
`lib/frame.ts` and makes no extra call. A test (`lib/frame-usage.test.ts`) fails if a page under
`app/(app)` reads them from `app_user` or `campus` itself. Two limits:

- This is for `page.tsx` files under `app/(app)` only. A server action or a route handler has no
  frame; it reads what it needs directly (`getCurrentActor()` in `lib/hr/current-role.ts`).
- `app_frame()` runs with the caller's own rights, so it returns exactly what the row rules allow
  and nothing of another school. Three parts of it may fail without taking the page down (modules,
  inbox, hostel warden check); each reports its failure under its own key.

Adding something to the frame means adding it to `app_frame()` in a new migration, to
`parseFrame()` in `lib/frame.ts`, and to the test `supabase/tests/database/audit_page_frame.test.sql`.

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

## One save, one call; one list, one read

**A save that writes more than one row is one database function**, so it happens completely or not
at all. A server action does not make a second write after a first has succeeded: if the second
fails, the first stays, and the person is shown an error for something that is half done.
`create_circular` (the circular, its attachments and its audience), `create_message_template`
(the template and its first version), `add_message_template_version` (takes the next version
number under a lock) and `register_staff_with_pay` (one imported row: the staff record, the salary
and the contract) are the models.

Where a save needs something outside the database, do the outside step, then the database call,
and undo the outside step when the call fails:

- A sign-in account: `lib/staff-login.ts` creates the account, links it, and deletes the account
  again if the link is refused.
- A file: reserve the row first and remove it if the upload fails (`app/(app)/branding/actions.ts`),
  or, where the file is uploaded before its record, hand the file back when the save fails with
  `discardUnusedUpload` (`lib/uploads/discard.ts`). The database queues the deletion only for a
  file the caller uploaded themselves, in their own school's folder, that no record refers to; a
  new upload-first form has to be added to `public.discard_unused_upload` by bucket and column.

Setup screens that save a list of independent items (rooms, sections, streams, class subjects,
timetable teachers) still make one call per item. Each item is complete by itself, so a failure
part-way leaves the earlier items saved and correct; it does not leave a half-written record.

**A save refreshes its own page, once.** When a server action calls `revalidatePath` for the page
the form is on, the action's answer already carries the freshly rendered page. The form must not
call `router.refresh()` after it: that is a second trip to the server for the page it has just been
given. The shared forms (`components/action-form.tsx`, `SpecForm` in `components/spec-form.tsx`)
do not refresh, so every action they are given has to revalidate the page they sit on;
`components/action-form.test.ts` fails when one does not. Call `router.refresh()` only where no
action ran (a timer, a "check again" button) or where the action cannot know which page is open.

**An error the code does not recognise is logged, not swallowed.** A module's own error mapper
turns the codes it knows into sentences and ends with `unexpected(message, 'module/screen',
'fallback sentence')` (`lib/observability/unexpected.ts`). The person sees the fallback sentence;
the real message goes to the log and the operator alert, and "this module is switched off" is
explained instead of being shown as a failure.

**A page reads a list once**, never once per row. Use `.in('id', ids)`, a function that takes an
array (`billable_mess_days_many`, `custom_role_holder_counts`, `portal_challan_payloads`,
`user_accounts_in_scope`, `mark_circulars_read`), or `createSignedUrls` for a set of files. The
array functions cap what one call may ask for and leave out an id the caller may not see, instead
of failing the whole call. Background workers that take one job at a time and reads that page
through a long table (`lib/supabase/all-rows.ts`) are loops on purpose.

## What the browser downloads

Every page shares about 100 kB of compressed JavaScript (React, Next.js, the shell). What a page
adds on top is kept small by two rules, each held by a test:

- **Form rules are one file per module**: `lib/validation/fees.ts`, `exams.ts`, `admissions.ts`
  and so on, with the few rules that more than one module uses in `common.ts`. A screen downloads
  only the files its own forms import. A rules file imports `./common` and nothing else from the
  folder, and there is no file that re-exports everything (`lib/validation/structure.test.ts`).
  Put a new rule in the file of the module that uses it; move it to `common.ts` the day a second
  module needs it.
- **The Supabase browser client is loaded after the page is showing.** It is about 62 kB
  compressed and no screen needs it to draw: it is used for live updates and for uploads from the
  browser. Client components call `loadSupabaseBrowser()` (`lib/supabase/client-lazy.ts`) inside
  an effect or a click handler and never import `lib/supabase/client` directly
  (`lib/supabase/client-lazy.test.ts`).

The main part of a screen (a desk, a grid) is not loaded lazily: it is what the person came for,
and fetching it separately would only add a round trip. Load on demand what is not needed to draw
the page.

To see what a page costs, run `pnpm build` and read the "First Load JS" column. In December 2026
the largest page was 200 kB, nine pages in ten were at or under 166 kB, and the middle page was
128 kB.

## Screens anyone can use

A teacher on a phone, an accountant who never touches the mouse and a parent using a screen reader all use the same screens. Six rules keep that true. The first five are checked by reading the source (`components/accessibility.test.ts`), so a new screen that forgets one fails the unit tests; the browser side is checked in `e2e/accessibility-basics.spec.ts`.

| Rule | How a screen meets it |
| --- | --- |
| Every form field has a name a screen reader can say | `<Label htmlFor>` with a matching `id`, a `<label>` wrapped round the field, or `aria-label` when the screen shows no label (a search box, a cell in a grid). For the shared dropdown the `id` or `aria-label` goes on `<SelectTrigger>` |
| No button is only an icon | `aria-label="what it does"` on the button, `aria-hidden` on the icon |
| Every header cell says what it heads | `<TableHead>` does it (`scope="col"`); a plain `<th>` writes `scope="col"` or `scope="row"` |
| Every page names itself in the browser tab | `export const metadata = { title: 'Fee defaulters' }` in `page.tsx`; the layout adds "· Classora". Parent-portal pages use `export const generateMetadata = portalTitle('nav.fees')` so the title follows the parent's language |
| The keyboard can skip the menu | Each shell (staff, parent portal, student portal, platform) starts with `<SkipLink />` and marks its `<main id={MAIN_CONTENT_ID} tabIndex={-1}>` (`components/skip-link.tsx`) |
| A fingertip can hit it | On touch screens every button, field and menu link is at least 44 px tall. This is one rule in `app/globals.css` (`@media (pointer: coarse)`), not a class on each control. A control that must stay small opts out with `data-compact` |

Each sign-in page has one `<h1>` and one `<main>` (`components/auth-shell.tsx`). Text colours come from the 600 to 800 shades on a white page; the paler 200 to 400 shades are for dark panels only.

## What is kept on the device

Two screens keep working without a connection: the attendance register
(`lib/offline-queue.ts`) and the bus boarding sheet (`lib/transport/boarding-queue.ts`). What is
marked offline is stored in the browser and sent when the connection returns, with a key that
makes a repeated send harmless.

- **The queue belongs to the person, not the device.** The screens open it with
  `storeFor(window.localStorage, userId)`, so a register one teacher marked on a staff-room computer
  is not uploaded under the next person who signs in there. It waits, and uploads when its owner
  signs in on that device again. The register screen tells the person at the device how many
  registers are waiting for someone else (`waitingForOthers`).
- A queue saved before queues had owners is given, once, to the first person who opens the screen.
- The mark grid does not queue offline. It keeps unsent marks in memory, retries, warns before the
  page is closed with marks unsent, and sends what it has when the tab is put away.
- The parent portal's pages can be kept on the parent's own phone, if the parent ticks the box at
  the foot of a portal page (`public/portal-sw.js`, a service worker scoped to `/portal`). The
  choice belongs to that parent on that phone, the copies are used only when the network cannot be
  reached, and the sign-in pages delete them ([parent-portal.md](parent-portal.md), Pages kept on
  the phone). The staff app and the student pages have no offline copy: a staff page that is not
  already open cannot be opened without a connection.

## Where a change goes

| You want to | Put it |
| --- | --- |
| Change who may do something | A migration (the function or row rule) and a database test. Then the menu (`lib/navigation.ts`) so people are only shown what will work ([roles.md](roles.md)) |
| Add a column, table or function | A migration that follows [migrations.md](migrations.md), then `pnpm db:types` |
| Add a business rule | The database function that does the write, with a database test |
| Add or change what a form accepts | The module's file in `lib/validation/` (see "What the browser downloads"). The database function still checks everything; the form rule only gives an earlier, friendlier message |
| Add a screen | A folder under the module in `app/(app)/`, an entry in `lib/navigation.ts`, the shared list and form parts ([lists-forms-and-design.md](lists-forms-and-design.md)), and the six rules in "Screens anyone can use" |
| Print something | A route under `app/api/` that calls `renderPdf` (`lib/pdf/render.ts`), added to `pdf-routes.mjs` ([pdf.md](pdf.md)) |
| Send a message | The messaging queue, never a provider directly ([messaging.md](messaging.md)) |
| Switch a module on or off for a school | Nothing to build: [modules.md](modules.md) |

## Three kinds of test

| Kind | Where | Use it for |
| --- | --- | --- |
| Database (pgTAP) | `supabase/tests/database/` | Every access rule and every money rule. A security fix always gets one that performs the attack and expects a refusal |
| Unit (Vitest) | Next to the code, `*.test.ts` | Pure logic: parsing, formatting, menu rules, validation |
| Browser (Playwright) | `e2e/` | A whole task, as a person would do it |

### Writing a browser test

- After `page.goto` or `page.reload`, call `pageReady(page)` (`e2e/support/ready.ts`). It returns
  once the page's HTML has fully arrived and React has taken over every control on it; before
  that, a click only does what the bare HTML does and a typed value can be wiped. It does not wait
  for pictures or background calls the test does not need.
- After a click that changes the page, wait for what the next step needs: `toHaveURL`,
  `expect(...).toBeVisible()`, `toHaveText`. Playwright already waits for each element it acts on.
- Never wait for the network to go quiet (`networkidle`). It waits for the wrong things, and after
  a click inside the app it does not wait at all: it only counts the first quiet moment of a page.
- Every test has the same time limit, 60 s (`playwright.config.ts`); the slowest takes about 20 s.
  Do not give a test its own. A wait for something slow (a PDF, an export) may be up to 45 s. The
  one exception is the test that times a 45,000-row export against its three-minute promise.
- `scripts/e2e-rules.test.ts` checks these three rules with the unit tests.

## Money, time and names

- Money is stored as whole paisa in integer columns. Convert at the edge (`toPaisa`, `pkr`,
  `lib/format-money.ts`); never do arithmetic on rupees with decimals.
- The school's day is Pakistan time. In SQL use `app.fn_karachi_today()`, in TypeScript the helpers
  in `lib/dates.ts`; never the server's date.
- A date and time typed into a form is Pakistan time too. Turn it into the exact moment with
  `pkDateTimeInputToIso` before it is saved, and fill a date-and-time field from a saved moment
  with `toPkDateTimeInput` ([attendance.md](attendance.md), "Times on the school calendar").
- The product's name is written once, in `lib/brand.ts` (`BRAND_NAME`, and `DEFAULT_SENDER_MASK`
  for the sender name on a message when a school has not set its own). Identifiers nobody reads
  (storage keys, cookie names, the database's setting names, the id inside a calendar file) still
  say "seena"; renaming those would sign people out or lose saved work, so they stay.
- Error codes raised by database functions are stable upper-case words (`REQUISITION_NOT_PENDING`).
  Screens map them to sentences; tests match on them.
