# The parent portal: phone first, and in Urdu

How the parent portal (`/portal`) is put together, and the rules a new portal page has to
follow. This came out of audit step 2.22 (findings UX-11 and UX-06). Two tests hold the rules in
place: `lib/portal/pages.test.ts` and `lib/i18n/messages.test.ts`.

## What a parent sees

### A home screen

Signing in, activating an account and opening `/portal` all land on `/portal/home`. It shows:

- a card for each child in school now, with the class;
- a large tile for every page, with a picture and one line saying what is inside, in four
  groups (Every day, Exams and studies, From the school, Requests and help).

The address a parent is sent to is `PORTAL_HOME` in `lib/portal/pages.ts`. Use that constant,
not the text.

### A menu that fits a phone

On a phone the menu is Home, four main pages (Attendance, Fees, Homework, Results), the page
being looked at if it is another one, and **More**, which opens the home screen at the tiles.
On a wider screen every page is listed. Each link is at least 40 pixels tall.

### One list of pages

`PORTAL_PAGES` in `lib/portal/pages.ts` is the only list. The menu and the home screen are both
drawn from it.

**To add a portal page:**

1. Create `app/portal/<name>/page.tsx`.
2. Add a row to `PORTAL_PAGES`: its address, a name key (`nav.<name>`), a hint key
   (`home.hint.<name>`) and a group. Mark it `primary` only if it should replace one of the
   four in the phone menu (the test allows four at most).
3. Add both keys to `en` and `ur` in `lib/i18n/messages.ts`.
4. Add a picture for it to `ICONS` in `app/portal/home/page.tsx` (it gets a plain grid icon
   without one).

The test fails if a page folder is not in the list, if a key is missing in either language, or
if a group is left empty.

### The child a parent chose stays chosen

A parent with two children picks one on any page; the next page opens on the same child.

- The pick is kept in a cookie, `portal_child`, holding the student's id, for the portal only.
- A page decides with `pickChildFromAddress` (`lib/portal/children.ts`): the child its address
  names, else the one chosen last, else the first.
- The cookie is a display preference, not a permission. Both it and the address are only ever
  matched against the list of children the database returned for this parent, so neither can
  open somebody else's child. Anything that is not a plain id is ignored.

**One name in every address.** A portal link names the child as `?child=<student id>`, on every
page, and is built with `childHref('/portal/fees', studentId, { month })`. Pages used to name the
child three ways (the enrolment on attendance, fees, results and the date sheet; the section on
the timetable and homework; the student elsewhere). Those older names are still read, so a
bookmark or a link in an old message opens the right child, but the portal no longer writes them.

**On a page that shows one child at a time:**

```tsx
const child = pickChildFromAddress(
  children,
  params,                                              // { child?, enrolment?, section? }
  { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId },  // the older names this page once used
  await rememberedChildId(),                           // lib/portal/children-server.ts
);
…
<Link href={childHref('/portal/attendance', c.studentId, { month })}>…</Link>
<RememberChild studentId={child?.studentId} />         // components/portal/remember-child.tsx
```

The one address that still names an enrolment is the homework hand-in
(`/portal/homework/submit?homework=…&enrolment=…`). There the enrolment is not "which child am I
looking at" but part of what is being handed in, and the same screen serves the student portal.

### When there is no child to show

`<NoChild />` (`app/portal/no-child.tsx`) tells three cases apart:

| The parent has | They are told |
| --- | --- |
| no linked child | "No child is linked to this account yet", with a button to link one |
| a child who has left, passed out or transferred | "No longer enrolled at the school: (name)", and to ask the office for certificates, past results or dues |
| a child on the roll but not in a class this session | "Not placed in a class yet: (name)", and that the pages fill in once the school places them |

### Adding the app to the phone's home screen

`app/manifest.ts` gives the app a name, colours and icons, so a phone browser offers "Add to
Home screen" and the app then opens full screen from its own icon.

- The icons are in `public/icons/` (192 and 512 pixels, and a full-bleed one that Android cuts
  to its own shape). `app/apple-icon.png` is the iPhone's.
- It opens on `/dashboard`, which already sends each kind of user to their own place.
- `/manifest.webmanifest` is in the public list in `middleware.ts`: a browser asks for it
  without the session cookie. It holds nothing private.
- Without a connection, only the pages the parent chose to keep open (next section).

### Pages kept on the phone for when there is no internet

At the foot of every portal page is a tick box: "Keep pages on this phone for when there is no
internet". It is off until the parent ticks it.

- Once ticked, each portal page the parent opens is kept on the phone, by a service worker
  (`public/portal-sw.js`, scope `/portal`). A page reached by tapping a link is drawn without a
  page load, so the page itself asks the worker to keep it (`components/portal/offline-copy.tsx`).
- With a connection the page always comes from the school; the kept copy is used only when the
  network cannot be reached. A line at the top then says there is no connection and the page may be
  out of date. A copy older than seven days is not shown, and a page never opened says plainly, in
  both languages, that it has not been kept yet.
- Only whole portal pages and the app's own code files are kept. Nothing from the staff app or the
  student pages, no form sent, no download, no other site.
- **The choice belongs to one parent on one phone.** It is stored with the parent's id. Another
  person signing in on the phone does not inherit it and nothing of theirs is kept; the worker is
  told who is signed in and deletes the kept pages when that changes.
- **Signing out deletes them.** The sign-in pages (`/login`, `/login/otp`) delete every kept page
  and the worker, so whoever signs in next sees nothing of the last parent's. Unticking the box
  does the same and forgets the choice; signing out keeps the choice, so the parent's next sign-in
  on that phone starts keeping pages again.
- `/portal-sw.js` is in the public list in `middleware.ts`: a browser checks it for a newer copy on
  its own. It holds nothing private.
- Covered by `e2e/portal-offline-copy.spec.ts`: the box off at first, pages kept from both kinds of
  visit, a kept page opened offline with the line at the top, an unkept page, signing out, a second
  parent on the same phone, and unticking.

## Urdu

### Every page reads the parent's language

```tsx
const lang = await getLang();              // lib/i18n/server.ts, asked once per page load
<h2>{t(lang, 'att.title')}</h2>            // lib/i18n/messages.ts
```

- English is the source and the fallback. A string with no Urdu shows in English, never as a
  key.
- A screen that runs in the browser gets `lang` handed to it from its page.
- A stored code (a status, a teacher's grade, a ticket category) is shown with
  `tCode(lang, 'att.status', code)`. A code the table does not know yet shows as readable
  English instead of a blank.
- A shared piece used by staff too (`SectionWeek`, `SubjectTrendChart`) takes its words as an
  optional `words` value and is English without it.
- The browser-tab title too: `export const generateMetadata = portalTitle('nav.fees');`
  (`lib/portal/page-title.ts`), on every portal and student page.

The tests fail if a key has no Urdu, if the two languages use different `{placeholders}`, or
if a portal page never asks for the language.

### What the server sends back is in the reader's language too

A portal or student server action asks for the language itself and words its answer from the
table, so a refusal (a challan already paid, details that match no child, a meeting slot just
taken, a closed quiz, a file of the wrong type) reaches an Urdu reader in Urdu:

```ts
const lang = await getLang();
if (error.message.includes('REQUEST_PENDING')) return { error: t(lang, 'transport.request.errPending') };
```

An action may instead answer with a message key the page words (leave does). A check shared
with the office and worded in English there (the hostel's dates) is reworded by the portal's
action. The ticket actions, shared with the staff ticket desk, map the database's refusal to a
sentence instead of showing its own wording; staff get the English one. `lib/portal/pages.test.ts`
fails if an action under `app/portal` or `app/student` never asks for the language or types an
English sentence into an answer.

### The student pages too

The student pages (`app/student`) work the same way. The student's choice is kept on their
portal account (`student_portal_account.preferred_language`, through the same
`get_preferred_language` / `set_preferred_language` calls), the frame sets `dir` and `lang` and
has the same language switch, and the menu, headings, tables, empty screens, the quiz, the live
class button and the first-sign-in password screen all come from the message table (`student.*`
keys, plus the shared `nav.*`, `att.*`, `timetable.*` and `hw.*` ones). The messages the
student's own server actions return (a quiz that is closed, a class that has not opened, a
password that is too short) are in the student's language too. The submit-homework screen is
the parent portal's, handed the student's language.

The tests fail if a student page never asks for the language, if the frame loses its direction
or switch, or if an English sentence is written straight into a student page
(`lib/portal/pages.test.ts`); `e2e/student-urdu.spec.ts` switches a student to Urdu and back.

### Figures stay as they are printed

Bank tellers read challan numbers and amounts off paper, so Urdu text keeps Latin figures.

- No string may contain Eastern Arabic digits (tested).
- Month and day names come from `localeFor(lang)`, which gives Urdu names with Latin figures.
- Money goes through `formatPkr`, the same in both languages.

### A value inside an Urdu sentence keeps its own direction

A browser lays out each group of figures right to left when they follow Urdu letters, so
`2026-12-10` would be shown as `10-12-2026`. Two things prevent that:

- `t()` wraps every value it puts into an Urdu sentence in invisible direction marks
  (`isolate`). Nothing to do when you use `{placeholders}`.
- A date or number written straight into the page beside an Urdu label gets `dir="ltr"`:

  ```tsx
  <span>{t(lang, 'fees.dueDate')}</span> <span dir="ltr">{challan.due_date}</span>
  ```

Text a person typed (a remark, a ticket message, an answer) gets `dir="auto"`, so it runs the
way it was written.

### Sides, not left and right

Every screen, staff ones included, uses `ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`,
`text-start`, `text-end`, `border-s`, `border-e`, `rounded-s` and `rounded-e`, never `ml-`, `mr-`,
`pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`, `border-l` or `border-r`, so spacing
lands on the correct side in both directions (tested in `lib/design-rules.test.ts` for all of
`app/` and `components/`). In a left-to-right page the two read the same, so the staff screens
look as they did. Two places stay physical on purpose: the search box centred with `left-1/2`
and `-translate-x-1/2`, and the phone menu drawer, whose slide-in animation is physical too. An
arrow that means "back" or "next" turns with `rtl:rotate-180`.

### The typeface

Urdu is set in Noto Nastaliq Urdu, served by the app (`app/layout.tsx`), so it no longer
depends on what the phone has installed. It is downloaded the first time a page shows Urdu.

The Urdu rule in `app/globals.css` asks for the app's own typeface first and the Urdu one
second. The Urdu font has English letters of its own, in a different design; asking for the
app's typeface first keeps names, amounts and dates looking as they do everywhere else, and
every Urdu letter still falls through to the Urdu font. The same rule gives Urdu lines more
height, because Nastaliq hangs well below the line.

## What is still English

- The staff app: no translation and no right-to-left layout. Its spacing is already by start and
  end (see "Sides, not left and right"), so a translated staff screen would mirror correctly;
  what is missing is the words and a language setting for staff.
- Text written by the school or stored in English: subject names, class names, circular and
  remark text (shown as written, Urdu first where the school wrote both), the reason a result
  is withheld.
- The "page not found" and "something went wrong" screens show both languages together.

## Claiming a child: the limits, and what to do when a family is locked out

A parent with no invitation can claim their child on `/guardian/claim` with the school code, the
child's GR number and the last six digits of their own CNIC. A code then goes to the phone number
the school holds; nobody can type a different number. Three limits stop guessing:

| Limit | Counts | Locks |
|---|---|---|
| This browser | 3 wrong tries in 10 minutes | that browser, for 30 minutes |
| This network | 20 wrong tries in an hour, whatever browser or cookie | that network, until the hour passes |
| This child | 10 wrong tries in an hour from the public page | the public page for that GR number, until the hour passes |

The network limit was added in January 2027: the browser limit is kept in a cookie, and throwing
the cookie away used to start the count again.

**A locked-out family is not stuck.** The child limit protects the family, but it also means a
stranger who knows the school code and a GR number can pause that child's sign-up. So:

- The page tells the parent to ask the office for an invitation link, which does not go through
  the public page and works straight away.
- Admissions → Parent portal claims shows "Sign-up paused right now" with the child's name and a
  link to the child, where the office sends the invitation.
- A parent who is already signed in and adds a brother or sister (Portal → Link a child) is held
  only by their own limit. Strangers' wrong tries do not block them, and their own typing
  mistakes no longer pause the public page for that child.

Migration `20270118030000_audit_claim_limits.sql`; `guardian_claim_paused()` is what the office
screen reads.

