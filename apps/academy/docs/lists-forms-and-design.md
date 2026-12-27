# Lists, forms and the look of a screen

The house rules for building a screen, and the shared pieces that carry them. They came out of
audit step 2.21 (findings UX-07, UX-08 and UX-09). `lib/design-rules.test.ts` reads every screen
and fails when one of the cleaned-out patterns comes back; the app has no lint step, so that test
is the lint rule.

## Lists

### A filter applies as it is changed

Put `<AutoSubmit />` inside every filter bar:

```tsx
<form method="get" className="flex flex-wrap items-end gap-3">
  <select name="class" defaultValue={sp.class ?? ''}>…</select>
  <button type="submit">Show</button>
  <AutoSubmit />
</form>
```

- A **choice** applies at once: a dropdown, a tick box, a radio button, a date.
- **Typed text** waits for Enter or the button, so a half-typed name fetches nothing.
- The page is not reloaded. The list is fetched again and swapped in, so what is typed in the
  other fields, the scroll position and the keyboard focus are kept.
- The button stays. It is what Enter presses, and what works without scripts.
- A field that means nothing on its own opts out with `data-no-auto-submit` (the "Search by"
  dropdown on Students: it only matters once there is something to search for).
- A `<form method="get">` that is really an action (printing admit cards, copying appraisal
  criteria) does not get it. Those two are named in the guard test; a new one must be added
  there on purpose.

The component is `components/ui/auto-submit.tsx`; the rule for which fields apply is
`shouldApplyOnChange` in `lib/list-controls.ts`.

### A heading sorts the list

The order lives in the address: `?sort=name` is A to Z, `?sort=-name` is Z to A. So it survives
a reload, a filter change and a shared link.

```tsx
const SORT_COLUMNS = { gr: 'gr_number', name: 'name_en' } as const;
const DEFAULT_SORT = { key: 'gr', dir: 'asc' } as const;

const sort = parseSort(sp.sort, ['gr', 'name'], DEFAULT_SORT);
query.order(SORT_COLUMNS[sort.key], { ascending: sort.dir === 'asc' }).order('gr_number');

const sortHref = (order: string) => listHref('/students', sp, { sort: order, page: undefined });
<SortableHead label="Name" column="name" sort={sort} href={sortHref} />
```

- `parseSort` accepts only the columns the page lists. A hand-typed `?sort=-cnic` falls back to
  the usual order, so the address can never order by a column the page did not mean to expose.
- Always add a second, unique order (the GR number, the row id). Without it two rows with the
  same name can swap places between page one and page two.
- A new order goes back to page one (`page: undefined`).
- Carry the order through the filter bar with a hidden field, or a filter change loses it:
  `{sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}`.
- Amounts and day counts start largest first: `firstDir="desc"`.
- In a table built from plain `<th>` cells, use `<SortLink>` inside the cell and
  `aria-sort={ariaSort(sort, 'name')}` on it.

A list read in full (a register the page adds up, or works out columns for) is sorted in hand
with `sortRows`, which needs no query change and can sort a worked-out column too:

```tsx
const shown = sortRows(rows, sort, { name: (r) => r.name, due: (r) => r.ordered - r.received });
```

Text sorts as people read it (case ignored, "Class 2" before "Class 10"), an empty value goes
last either way, and ties keep the order the rows came in. A list held in the browser (search
results fetched after the page opened, as in the staff directory) uses `<SortButtonHead>`
(`components/ui/sort-button-head.tsx`), which sorts in place so the search is kept.

Sortable today: Students (name, father name, GR number), Fee defaulters (GR, student,
outstanding, oldest due, days), Challans on `/fees/challans` (newest, challan number, month,
due date, amount, status), the report audit trail (when, report, rows), Alumni (name, GR
number), the asset register (tag, name, cost, accumulated, net book value, status), stock items
in each store (code, item, on hand, reorder level, price), the supplier report (supplier,
orders, open, ordered, received, still to arrive, last order), the family list (family number,
family name, number of students), transport allocations (student, route, stop, from, until),
the withdrawal register (left on, student, class, joined), open library loans (issued, due),
the staff directory (name, role, department) and expense vouchers (newest, oldest, amount,
payee). A list drawn as cards, not a table, puts the `<SortLink>`s in a "Sort by" row above the
cards (`challan-list.tsx`), or a "Sort by" choice in its filter bar (expense vouchers).

Finding a row by a student's name on a list of something else (a challan, a receipt): filter
through the link with `!inner` and `.or(…, { referencedTable: 'student' })`, not by first
collecting student ids, which needs a cap and silently misses the rest when a common name
matches more. Put only letters, digits, spaces and `. ' -` into the filter, inside double
quotes, so nothing typed can change what the filter says.

### One pager

A list is read a page at a time with `readPage()` (`lib/supabase/read-page.ts`) and shown with
`<Pager>`:

```tsx
const { rows, window } = await readPage(
  (from, to) => supabase.from('staff_exit').select('id, ...', { count: 'exact' }).order('initiated_at', { ascending: false }).order('id').range(from, to),
  sp.page,
);
<Pager window={window} what="exits" hrefFor={(p) => listHref('/staff/exits', sp, { page: p > 1 ? String(p) : undefined })} />
```

It writes "Showing 51–100 of 640 exits · page 2 of 13" and shows Previous and Next only when
there is somewhere to go. Fifty rows to a page; a printed report can ask for more (the library
reports take 200). A page number past the end, from a link kept after rows were removed, shows
the last page rather than an empty one. End the order on a unique column (`.order('id')`) so a
row cannot appear on two pages.

- Keep the other filters in the page links: `listHref(path, sp, { page })` carries every other
  setting in the address, and a filter bar's own form leaves `page` out, so changing a filter
  starts again at page 1.
- Two lists on one screen each get their own setting (`?tpage=` and `?cpage=` on Tasks and
  contacts, `?ppage=` and `?dpage=` on Fee commitments).
- A queue someone works through is read in full and shown first, and only the rest is paged:
  claims waiting for the office, transfers waiting for a decision, notes waiting for approval,
  write-offs waiting for the owner. So is anything a box or a picker is built from (your own
  appraisals, the ones you rate, open exits for the department queue, students a certificate can
  be issued to).
- Counts and totals are asked of the database (`{ count: 'exact', head: true }`, or a light
  `allRows()` read of the amounts), never added up from the rows on the page: the tiles on Fee
  commitments, the tabs on Complaints, the trigger log's counts, verification scans by result.
- A list whose rows are chosen after reading (an entry replaced by a later one drops out) is
  read in full and cut with `pageOf()`: open disciplinary matters.
- Filtering a list in the browser over the rows on the page is not filtering the list: the
  staff leave roster's status and search moved into the address (`?tab=roster&rstatus=&rq=`).

### No list is cut at a fixed number

At the audit 42 pages read "the latest 200" (or 100, 300, 500) and said so in a note under the
list; some of them also counted or filtered those rows, so a count or a queue was short without
saying. Every one of them now pages, or reads in full where the list must be complete, and the
note is gone. `lib/design-rules.test.ts` fails, naming the file and line, on a `.limit(n)` of 100
or more anywhere in the app's code.

A short "latest few" panel (`.limit(30)`: the last exports, the reminders sent, the closed
warnings) says so once it is full, with `<LatestOnly shown={rows.length} limit={30} what="reminders" />`
under it: "The latest 30 reminders are shown; older ones are not listed here." In the parent
portal pass the sentence in the parent's language (`label={t(lang, 'list.latestOnly', { n: '30' })}`).
A count shown beside such a panel is asked of the database (`{ count: 'exact' }` on the same
read), never the number of rows read: tiles and tabs on the opt-out, receipts, wallet and segment
screens, open payment alerts, settlement exceptions, failed sign-up attempts and admissions today
used to stop at the number read. The same test fails on a `.limit(n)` under 100 in a file that
does not draw `<LatestOnly>`, unless a comment just above the read says `Lookup` (a type-ahead, a
single row by key), `Preview` (a dashboard card that links to the full list or counts it) or names
`<LatestOnly>` (the line is drawn by the component the rows are handed to).

A panel that someone works from is not a "latest few" panel. Settlements waiting for a decision
or a payout, open no-dues clearances, students still out on a gate pass, purchase orders waiting
for goods, open repairs, open cash counter shifts, live support consents and sessions, pending
concessions, open follow-up calls and free hostel beds are read in full and shown first; what is
finished is paged after them. Registers are paged: the journal in Accounts, the certificate
registers, homework, purchase requisitions, shop receipts. Where one tin, one job or one list is
looked up among "the latest N" of the whole school, it is read for itself instead: each petty cash
tin's own payments and its count waiting for sign-off, the papers of the question-paper jobs
listed, the retention list waiting for approval, the import run a link names, the person's own
report exports. A sale is returned from its own receipt page, so the return form on the sales page
can offer the latest 25 sales and say so.

A list that must be complete is not cut at all. What is owed and who is to be paid are read to
the end with `allRows()` ([long-lists.md](long-lists.md), which also covers the database's own
1,000-row cap): the shop's list of unpaid sales read the latest 500 sales and looked for unpaid
ones among them, so the oldest debt was the first to drop out of sight. It now reads them all.
So is a report that adds its rows up: the stock movement report's In and Out totals were sums
over the newest 500 movements, and it now reads the whole period it shows. A long list someone
browses (challans, the report audit trail, alumni, open library loans) is paged with `<Pager>`.

## Forms

### A dialog does not throw work away

`<Modal>` remembers whether anything was typed or chosen inside it since it opened. If so, a
click outside it or the Escape key shows "Close without saving?" with **Keep editing** and
**Discard changes** instead of closing. The corner button and a form's own Cancel are deliberate,
so they close at once, and so does a dialog nobody has typed in.

- Opt out with `guardUnsaved={false}` for a dialog whose fields are not work (a yes/no, a
  search). `ConfirmDialog` already does.
- Mark a field inside a guarded dialog as "not work" with `data-not-work` on it or a parent
  (the type-to-find box below does this).
- A dialog opened from inside another keeps its own count: what is chosen in the inner one does
  not make the outer one ask. A panel whose every change is saved as it is made (the class panel
  on Subjects & Periods) passes `guardUnsaved={false}`.

### A long dropdown of people gets a find box

Put `<SelectFinder />` directly **after** a `<select>` that lists staff or students:

```tsx
<select id="clearance-staff" …>{staff.map(…)}</select>
<SelectFinder />
```

With twelve entries or fewer it draws nothing. Past that, a small box appears under the
dropdown: type part of a name, a class or a GR number, and the matches appear as buttons. Enter
takes the first; a click takes any. The dropdown is then set as if it had been chosen by hand,
so the form library, validation and what the form sends are unchanged.

- It goes after the dropdown, not before. Inside a `<label>` the first field is the one the
  label names, and that must stay the dropdown.
- Matching is in `findOptions` (`lib/select-finder.ts`): every word typed must appear, in any
  order; names that start with it come first; accents are ignored.
- It works on a plain `<select>` only. For the styled dropdown, use the picker below.

### A styled dropdown of people: `<PersonPicker>`

Where a screen uses the styled dropdown (`<Select>` from `components/ui/select.tsx`) for a list
of people, use `<PersonPicker>` (`components/ui/person-picker.tsx`) instead. It looks and opens
the same, and the open list has a search box on top:

```tsx
<PersonPicker
  id="cert-issue-student"
  data-testid="cert-issue-student-trigger"
  value={enrolmentId}
  onValueChange={setEnrolmentId}
  placeholder="Choose a student"
  options={candidates.map((c) => ({ value: c.id, label: candidateLabel(c), testId: `cert-issue-student-${c.student?.gr_number}` }))}
/>
```

- Typing narrows the list with the same matching as the find box (name, GR number, class, in
  any order). The arrow keys move, Enter takes the entry, Escape closes without choosing. A
  letter typed on the closed dropdown opens it with that letter already in the box.
- An option is `{ value, label, hint?, testId?, disabled? }`. `label` is what is shown and
  searched; `hint` is extra text in the list only (the timetable shows "busy: 9-A" there).
- In a test, drive it as before: click the button (its `data-testid`), then the option (its
  `testId`, or by role `option` and its label). The search box is `<data-testid>-search`.
- Pass `name` when the value must go out in a plain form post; a hidden field carries it.
- Twelve dropdowns use it: the transfer and character certificate students, consent, the
  teacher for competency, teachable subjects, the class teacher and a timetable period, the
  timetable export, staff qualifications, staff leave, and the two support-access lists.
- Short fixed lists (a relationship, a decision, a guardian of one child) stay on `<Select>`.

### A GR number box says whose number it is: `<StudentGrInput>`

A form that asks staff for a student's GR number uses `<StudentGrInput>`
(`components/ui/student-gr-input.tsx`) in place of `<Input>`. It is still a text box with a
name, and the form still sends the GR number as typed, so the action does not change:

```tsx
<Label htmlFor="vx-gr">GR number</Label>
<StudentGrInput id="vx-gr" {...register('grNumber')} />
```

In a `<SpecForm>` give the field `type: 'student'`:
`{ name: 'grNumber', label: 'Student GR number', type: 'student' as const, required: true }`.

- A moment after typing stops, the line under the box names the student and class ("Zara Qamar ·
  Class 5 A", with "left" or another status when the student is not active), or says that no
  student has that GR number. It uses the rule every one of these actions uses: an exact GR
  number among students who are not deleted. So the line and the save agree.
- When the text is not anyone's GR number, students whose GR number starts with it or whose
  name contains it (from two letters) are listed under the box, up to eight. The arrows and Enter,
  or a click, put that student's GR number in the box. Enter there chooses instead of sending the
  form, because the text would only come back as "No student has that GR number". Escape closes
  the list, not the dialog around it.
- The lookup (`lib/students/gr-lookup-actions.ts`) reads with the signed-in person's own access,
  so it finds only students that person can already see. It is not for the parent forms (claim a
  child, link a child), where the GR number is proof and nothing may be named from it.
- In a test, fill the box by its label as before. The line is `<data-testid or id>-who` when a
  student is found and `-none` when not; a listed student is `-option-<GR number>`.
- 18 boxes use it: withdrawal settlement, no-dues clearance and deposit, sponsorship, board
  results, vaccinations, coaching enrolment, campus transfer, merge (both numbers), house move
  and house points, transport allocation and waiting list, hostel allocation and transfer, mess
  away periods and gate passes. The legal hold on Data retention keeps a plain box: it also accepts
  a deleted student, which this lookup does not show.
- Where a button sits at the bottom of the row beside such a box (`items-end`), give the
  button's cell `pb-5` (or the button `mb-5`) so it lines up with the box and not with the line
  under it.

### A message under the field that is wrong

When a form checks its fields before sending, every problem shows at once, each under its own
field, and the cursor goes to the first one. A toast is for the answer from the server, not for
"you forgot the CNIC". `components/ui/field-message.tsx` has the two pieces:

```tsx
<Input id="staff-cnic" value={cnic} onChange={…} {...fieldProps('staff-cnic', errors.cnic)} />
<FieldMessage forId="staff-cnic" message={errors.cnic} />
```

`fieldProps` sets `aria-invalid` and points `aria-describedby` at the message, so a screen
reader reads the message with the field. `<DatePicker>` takes both too. The message's id and
test id are `<field id>-error`. Clear a field's message when it is changed, and keep the others
until they are fixed. A react-hook-form form already has `formState.errors`; show them the same
way.

`<SpecForm>` and `<ActionForm>` do this on their own. A field marked `required` that is left
empty is named under it ("Vehicle is required.") before anything is sent. The server's checks
come back the same way: an action that validates with `parseValues()` (`lib/transport/rpc.ts`)
or answers a zod refusal with `invalid(error)` (`lib/rpc-action.ts`) returns `fieldErrors`,
one message per field name, and the form puts each under its field. A refusal from the
database ("That bed is already taken") and a message about a hidden field stay on the line
under the form. The message's test id is `<form test id>-<field name>-error`.

A form built on plain state (its fields in `useState`, its action called by hand) does the same
with `useFieldErrors()` (`components/ui/field-errors.tsx`):

```tsx
const fields = useFieldErrors();
const res = await saveVehicle({ registration_no: reg, capacity });
const rest = fields.take(res);   // each field's message goes under that field
if (rest) toast.error(rest);     // what is left is about the form as a whole

<FieldErrorsForm fields={fields} onSubmit={…}>      {/* or <FieldErrorsScope fields={fields}> around a div */}
  <Input name="registration_no" value={reg} onChange={…} />
  <Field><select name="vehicleId">…</select></Field>
</FieldErrorsForm>
```

Inside the scope the shared fields (`Input`, `Textarea`, `Select` with `name` on its root,
`DatePicker`, `DateTimePicker`, `PersonPicker`, `StudentGrInput`) show the message for their
`name` under themselves, set `aria-invalid` and `aria-describedby`, and drop the message once
they are changed; the cursor goes to the first field on screen with a message. `<Field>` does
the same for one native element; `<FieldError name forId />` with `fields.aria(name, id)` for
anything else (a group of tick boxes, a table of marks). A check the form makes before sending
goes the same way: `fields.take({ error: msg, fieldErrors: { reason: msg } })`. Outside a
scope the shared fields change nothing. The `name` is the key the action's check uses, so it
is the key of the object or FormData the form sends.

Every server action that checks with zod returns one message per field beside the first:
`return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) }`
(`lib/field-errors.ts`). The spread is on purpose: the action's own result type need not name
`fieldErrors`. An action that checks by hand collects every problem first and returns them all
(`quickAdmission`, `extendOffer`, `createExpenseHead`), rather than stopping at the first; a single hand check about one field returns
`onField(name, message)`.

The Add staff dialog works like this (`lib/staff-new-check.ts` holds its checks, with unit
tests), and it opens on the eleven fields that are needed: another name, a second phone, the
home address and an emergency contact are under "More details (optional)", folded away.

### Dates

`<DatePicker>` holds `2026-12-10`, which is what forms send and tests fill, and reads
"10 Dec 2026" on screen whenever nobody is typing in it. It accepts `10/12/2026`, `10-12-2026`
and `10.12.2026` typed by hand. The down arrow opens the calendar and Escape closes it without
closing the dialog around it. Inside a filter bar a picked or typed date applies itself.

### Defaults

Start a field on the value it will have nine times out of ten. The challan billing month starts
on this month (school time).

## The look

### Messages

Never `alert()`. Use `toast.success` / `toast.error` from `sonner` for the result of an action,
or an `<Alert>` on the page for something that should stay visible. To ask a question use
`useConfirm` or `ConfirmDialog`.

### Money

One formatter, `lib/format-money.ts`:

| Use | Function | Example |
| --- | --- | --- |
| An exact amount | `formatPkr(paisa)` | `PKR 12,500`, `PKR 12,500.50`, `PKR -500` |
| Every amount to the paisa (statements, the SMS wallet) | `formatPkr(paisa, { paisa: 'always' })` | `PKR 12,500.00` |
| Whole rupees only | `formatPkr(paisa, { paisa: 'never' })` | `PKR 12,501` |
| A column headed "PKR" | `formatRupees(paisa)` | `12,500` |
| A dashboard tile | `formatPkrCompact(paisa)` | `PKR 1.25 L`, `PKR 1.50 Cr` |

All take **paisa**. For a value held in rupees pass `rupees * 100`.

Do not call `.toLocaleString()` without a language. It follows the device, so the page the
server wrote and the page the browser redraws can disagree (a phone set to Indian English groups
`1,00,000`), and a printout must read the same whatever the phone is set to. For a plain count
write `.toLocaleString('en-PK')`.

### Colour

A main button is `<Button>`, which is the brand colour (`bg-primary`). Do not give a button its
own `bg-indigo-600` or `bg-blue-600`. Status colours come from the tokens (`success`, `warning`,
`destructive`, `info`), through `<Badge variant=…>` where one fits.

Use the tokens, not Tailwind's palette, for every colour:

| Instead of | Write |
| --- | --- |
| `text-slate-500`, `text-gray-600` | `text-muted-foreground` |
| `text-slate-900` | `text-foreground` |
| `border-slate-200`, `divide-gray-200` | `border-border`, `divide-border` |
| `bg-white` | `bg-card` |
| `bg-slate-50`, `bg-gray-100` | `bg-muted` |
| `text-emerald-700`, `bg-emerald-50`, `bg-emerald-600 text-white` | `text-success`, `bg-success-muted`, `bg-success text-success-foreground` |
| the same in rose/red, amber/orange, blue/sky, indigo/purple | `destructive`, `warning`, `info`, `primary` |
| `text-amber-800`, `text-amber-900` (the words in a warning box) | `text-foreground`, with the icon in `text-warning` |
| `focus:ring-indigo-500` | `focus:ring-ring` |

A token already has its dark-mode value, so no `dark:` colour is needed beside it. The warning
colour reads at about 3.8:1 on a light background, under the 4.5:1 that normal text needs, so
the words in a warning box are written in the text colour, as the shared `<Alert>` does.

The whole app was moved over by a script with the table above: about 1,800 classes (Payroll and
Communication first, then the 93 other files), compared page by page in screenshots before and
after. The guard test keeps it so. White stays only on the always-dark sidebar, black only on
the printed thermal receipt and the branding preview, and `bg-black/50` dims behind dialogs.

### Tables

Every list is built with `components/ui/table.tsx`: `Table`, `TableHeader`, `TableBody`,
`TableFooter`, `TableRow`, `TableHead`, `TableCell`. They set the spacing, the header row (small
capitals, muted), the row borders and the hover, so a screen adds only what is its own:
alignment, colours, widths, a highlight on a row. A row's own `align-top` is written
`[&>td]:align-top`, because the cell sets its own alignment. A full-width message cell
(`colSpan`) keeps its vertical padding. A row of buttons goes in a `div` inside the cell; a cell
that is itself `flex` stops behaving as a cell.

`<Table compact>` has tighter cells, for a dense list: a wide one (ten columns or more), so it
fits a laptop screen without scrolling sideways (the expense chart); a sheet with a row per
student (mark entry, remarks, positions, report cards, promotion), so a class fits on as few
screens as it did; or a small table repeated down a page (a result card per student, a grade
scale per board). On a phone every table's cells are 8px at the sides instead of 16px, so a
four-column list in the parent portal fits.

Ten files are not lists and keep their own markup: the timetable, the periods table, the seating
map, the weekly mess menu, the homework load calendar, the teacher's week, the section week, the
printed route sheet, the parent's challan slip and the small table under the subject trend
chart. At the audit 126 files built their own `<table>`; the move was checked page by page in
screenshots before and after, and for tables that scroll sideways at laptop and phone widths.

## What the guard test checks

`lib/design-rules.test.ts` fails, naming the file and line, on:

- a call to `alert(`;
- `.toLocaleString()` with no language;
- money built by hand (`PKR {(x / 100).toLocaleString(…)}`);
- a solid `bg-indigo-600` / `bg-blue-600` surface with white text;
- a `<form method="get">` without `<AutoSubmit />` that is not on the short list of exceptions;
- a `.limit(n)` of 100 or more anywhere under `app/`, `components/` or `lib/` (page it instead);
- a GR number box on a staff screen that is a plain `<Input>` or a `SpecForm` field without
  `type: 'student'`;
- a client screen on plain state with three or more fields that shows an error without
  `useFieldErrors()` (or react-hook-form, `SpecForm`, `ActionForm`), unless it is on the list of
  exceptions with its reason;
- a zod check in a server action that returns its first message without `withFieldErrors`;
- a raw palette colour (`text-emerald-700`, `bg-rose-50`...) anywhere in the app;
- a left or right class (`ml-`, `pr-`, `left-`, `text-right`, `border-l`...) instead of its start
  or end form (`ms-`, `pe-`, `start-`, `text-end`, `border-s`...), so a page shown right to left
  mirrors (see docs/parent-portal.md, "Sides, not left and right");
- a hand-built `<table>`, `<tr>` or `<td>` outside the ten files named under Tables.

## Not done yet

- Sorting is on fourteen lists (see "Sortable today"). Work queues and history lists keep
  their one order (oldest waiting first, newest first); any other register gets sorting by
  following the recipe above.
- Forms are still built four ways (react-hook-form, `SpecForm`, `ActionForm`, and plain state).
  All four put each message under its field. A screen with three or more fields on plain state
  that is not a form in that sense (a report's choices, a grid of marks, a page of one-field
  actions) keeps one message and is listed in the guard test with the reason.
- Actions whose checks are left to the database (message templates, segments, the outbox)
  answer with the database's refusal, which stays on the line under the form.

