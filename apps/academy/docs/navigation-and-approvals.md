# The menu, the approvals inbox and the dashboards

Audit step 2.19 (findings UX-02 and UX-04). This note says what changed, where the code is, and what was left for a product decision.

## The menu remembers

For each signed-in person, on each device, the sidebar now keeps:

- **The sections they opened.** A section opened by hand stays open while they move around, and is still open after a reload. It used to close on every navigation. The section of the current page opens by itself as before.
- **Pinned pages.** Every page in an open section has a pin button (it appears on hover; it is always shown on a phone). Pinned pages are listed at the top of the menu under "Pinned". Up to 8.
- **Recent pages.** A "Recent" row at the top lists the last 6 menu pages they opened, newest first, without the current page and without pinned pages. It is closed until they open it.

This is stored in the browser's local storage under `classora.nav.v1.<user id>`, so two people who share an office computer do not see each other's pins. Nothing is stored on the server, and it does not follow a person to another device.

It is presentation only. A pinned or recent page that is no longer in the person's menu (their role changed, or the school switched a module off) is simply not shown.

| What | Where |
| --- | --- |
| Rules (limits, order, what is kept) and their tests | `lib/nav-memory.ts`, `lib/nav-memory.test.ts` |
| Reading and writing local storage, shared by the fixed sidebar and the phone drawer | `lib/use-nav-memory.ts` |
| The sidebar | `app/(app)/sidebar.tsx` |

## A teacher's menu

A class teacher or subject teacher is no longer shown:

- **Mark Review** (moderation, mark approval, emergency unlocks). Each of those pages opens with "this is the exam office's" for a teacher. The item is now shown only to the roles those pages accept. A vice principal, who may raise an unlock but not moderate or approve, sees the item open on the unlocks page.
- **Consent.** The page shows nothing to roles outside its own list; the menu now uses the same list.
- **Rooms, Subjects, School Timings, Subjects & Periods and Exam Terms.** These are set-up lists that a teacher can only read. The Timetable item now opens on the timetable itself for them.

The pages still exist at their addresses and are still protected by their own checks; only the links were removed. `lib/navigation.test.ts` checks that the menu's role lists match the lists the pages use.

Measured sidebar items: class teacher 55 before, 51 after (including the new inbox link); subject teacher 54 before, 49 after.

**Not done, on purpose.** The audit also proposed regrouping the menu from 22 sections to 9, moving set-up pages away from daily pages, and merging pages that do the same thing (three "subjects" pages, four ways to add a student). That is a product decision about the whole information architecture, in a file the team changes almost daily, so it was not attempted here. Pins and remembered sections take most of the daily cost away in the meantime.

## The approvals inbox

`/approvals` lists every queue where a request waits for the signed-in person's decision, with how many are waiting and since when the oldest has waited. The header shows the total on every page, and the dashboard has a tile for it.

The numbers come from one database function, `public.approvals_inbox()` (first written in migration `20270107010000_audit_approvals_inbox.sql`; its current text is in `20270116010000_audit_money_approvals.sql`):

- It only reads, and it runs with the caller's own rights, so row-level security applies exactly as on each queue's own screen.
- For each queue it repeats the rule of the function that takes the decision: the roles allowed, the campus, "not your own request", and for stepped queues whose turn it is. A number in the inbox is something the person can act on.
- A queue the person's role never decides is not returned at all. Someone to whom nothing is routed sees no inbox link in the header.

Queues covered: staff leave, student leave, attendance corrections, cover to review, bonafide certificates, parent portal claims, campus transfers, transport requests, hostel mess-off, fee concessions, fee amount changes, bad-debt write-offs (owner), withdrawal settlements, deposit refunds, expense vouchers, petty cash top-ups, purchase requisitions, payroll runs, staff loans and advances (owner), mark unlocks, result re-checks, notes for parents, staff qualifications.

The decision is still taken on the queue's own screen, one click from the inbox. Fee concessions have no list screen of their own, so the inbox lists the waiting ones and each row opens the student.

**To add a queue:** add a block to `approvals_inbox()` that mirrors the deciding function, add an entry with the same key to `APPROVAL_QUEUES` in `lib/approvals.ts`, and add a case to `supabase/tests/database/audit_approvals_inbox.test.sql`.

**Not in the inbox:** mark approval (signing off a section's marks is not a request someone raised; it has its own screen), staff final settlements and appraisals (drafts and disputes, not requests), and exit clearance items.

## Dashboards lead to the work

- A figure on the dashboard is a link to the screen behind it, when that screen is in the person's menu (`Stat` in `components/ui/page-header.tsx` takes an `href`).
- A fee promise due today opens the student, found by GR number.
- Quick actions put each role's own daily work first (the list used to be the same for everyone).
- On the leadership "Today" page, a section that has not marked attendance opens its register with the section already chosen, and an absent student opens the student list at that student.

One access rule changed with this: the two "Today" lists refused an owner whose sign-in carried no campus (an owner created after their campus is not linked to it), while the figures above the lists loaded. The owner and the super admin are now let in by role for any campus of their own school, as everywhere else. Principals and vice principals are still held to their own campuses.

## Screens that open with the work already chosen

A daily screen reads what a link names, so the page that knows the class, the person or the day can hand it over. Anything a link names that is not the person's to use (another campus's class, somebody who is not on the staff, a date that is not a date) is ignored and the screen opens as it would with no link.

| Screen | Link | Who links to it |
| --- | --- | --- |
| Attendance register | `/attendance/register?section=…&date=…` | teacher dashboard, leadership "Today" |
| Mark entry | `/exams/marks?section=…&subject=…` (and `term=…`) | teacher dashboard |
| Cash counter | `/fees/counter?challan=…` | search results |
| Homework | `/homework?section=…&subject=…` | teacher dashboard ("set homework") |
| Challan generator | `/fees/challans?class=…&section=…` | class fee report ("challans") |
| Defaulters | `/fees/defaulters?class=…&bucket=…` | class fee report ("who owes") |
| Staff leave | `/leave?staff=…&from=…&to=…` | staff page ("Record leave") |
| Transfer certificate | `/certificates/issue?student=…` | student page |
| Character certificate | `/certificates/issue/character?student=…` | student page |

`staff=` on the leave form is honoured only for the roles who may apply for a colleague (owner, principal, HR manager); for anyone else only the dates are used. The leave form also has **Today** and **Tomorrow** buttons, and choosing a From date fills To when To is empty or earlier.

### Mark entry: own papers first

A paper is one subject of one section. `app/(app)/exams/marks/page.tsx` reads the papers allocated to the person signed in (`section_subject_teacher`, current allocations of this campus and school year) and the grid uses them three ways:

- the Section and Subject pickers list them first, under "Your sections" and "Your subjects";
- on a device that has never opened a sheet for the term, the first own paper is open on arrival (a link, then the sheet opened last, still come first);
- **Next: …** opens the paper after the one on screen. What was typed is saved first, and the button does nothing but warn if a mark could not be saved. For a person's own papers it walks them in picker order, across sections. For anybody else (the exam office, a class teacher) it is the next subject of the same section. After the last one there is no button.

The order is worked out in `lib/exams/mark-papers.ts` (`ownPapersInOrder`, `nextPaper`, tested in `mark-papers.test.ts`). This is a convenience only: who may type marks is still decided by `fn_mark_entry_sheet()` and `fn_upsert_marks()`.

### Cash counter: the slip without another press

The counter is worked from the keyboard: Enter looks the challan up, Enter takes the payment, Enter fetches the receipt, and the cursor is back in the challan box. The first time a receipt is fetched it is the original; every time after that it is marked DUPLICATE. For that reason the screen does not fetch it by itself unless the cashier asks.

The tick box **Print the slip as soon as the payment is taken (on this device)** under the Collect button asks for exactly that. With it on, taking a payment fetches the receipt (as the original) and opens the browser's print window for the 80 mm slip, with no second press. The choice is kept in the browser of that desk (`localStorage`, key `academy.counter.autoPrint`), because it is about the printer on the desk and not about the person. A payment that turns out to have been taken already (the same press sent twice) is only shown again and is not printed by itself. Covered by `e2e/cash-counter-receipt.spec.ts`.
