# Roles: who can open what

A member of staff has **one role**. The owner or a principal chooses it when they invite the
person (from the User accounts page, or from the person's staff record) and can change it on the
User accounts page. The Roles page shows, for the school's own menu, what each role opens and how
many people hold it.

Three things decide what a person can do, in this order:

1. **The database.** Every table has row rules and every action is a database function that
   checks the caller's role and campus. This is the control; it holds whatever a screen shows.
2. **The page.** Fourteen areas that belong to a fixed set of roles (payroll, accounts, expenses,
   users, roles, branding, school years, consent, school settings and so on, listed in
   `lib/auth/module-access.ts`) show a "You don't have access to this page" screen instead of
   the page, and so does Fees, by its own finer rule (`lib/auth/fee-access.ts`). The page is not
   drawn, so none of its reads are made. Nobody is sent to the dashboard without a word.
   The areas several kinds of staff share (students, staff, exams, attendance) and the ones a
   notice or the approvals inbox opens for people outside the menu's list (export files under
   Reports, a library title, a hostel gate pass) are not closed this way on purpose: their pages
   keep their own checks. Before adding an area to the list, look for every link, notice and
   approvals queue that leads into it.
3. **The menu** (`lib/navigation.ts`). It leaves out pages that would only refuse the person. It
   is presentation: hiding a page from the menu protects nothing by itself.

The rule for the menu is that it follows the database. `lib/navigation.test.ts` has a block of
tests that fail if the menu offers a hostel, library or stores page to a role the database
refuses, or hides one from a role it lets in.

## The two roles added in December 2026

### Storekeeper

For the person who runs the school shop and the stores. At their own campus a storekeeper can:

- add and change items, open stores, take stock in, record stock takes and receive goods against
  a purchase order;
- move stock between two stores of their campus;
- sell at the counter, take returns, record what a student's package includes, and reprint a
  receipt;
- raise a purchase requisition and see purchase orders and goods receipts.

A storekeeper cannot approve a requisition, turn it into a purchase order, change the return
window, see the profit report or the shop dashboard, or open fees, payroll or accounts.

### Hostel Warden

For a full-time warden. At their own campus a hostel warden can see blocks and beds, give and end
bed allocations, keep the mess menu and mess-off, mark roll call, issue and close gate passes, log
visitors and open the hostel reports.

A hostel warden cannot create or change blocks and rooms (leadership does that) and cannot see or
change hostel fees.

A teacher who is **named as the warden of a block** keeps their own role and is also shown the
hostel pages. That is how a part-time warden works; nothing needs to be set on their login.

## What changed in the menu for existing roles

| Role | Before | Now | Why |
|---|---|---|---|
| Vice principal | Saw every Library page | Sees Library → Stock Audit only | The database lets a vice principal read the shelves and nothing else in the library; every other page refused them. |
| Accountant | Saw every Hostel page | Sees Hostel → Fees only | The database lets the accountant work with hostel fees, not run the hostel. |
| Receptionist | Did not see Hostel → Visitors | Sees it | The database already let the receptionist log visitors. |
| Admissions officer | Did not see Counter Sales | Sees it | The database already let them sell uniforms and books. |
| Librarian | Did not see the stores pages | Sees stores, requisitions, purchase orders and stock movements | The database already let the librarian keep stock. |
| Principal, vice principal | Saw every stock and counter form, and each one failed | See the same pages without the forms, with a line saying who does that work | The database lets them read the stores, not post to them. |

Each line either removes pages on which the database refused the person's work, or shows a page
that already worked for them. The pages themselves are unchanged and still open by their address.

## Custom roles

Earlier versions had a screen for making a custom role from a list of permissions. Those
permissions were never checked anywhere except two (managing roles and exporting the school's
data), so a custom role changed nothing for the person who held it. The screen no longer offers
to create or edit them. A school that made some still sees them at the bottom of the Roles page
and can remove them; removing one that people hold first asks to take it off them.

The database functions behind custom roles are unchanged, so nothing is lost if they are given
real meaning later.

## Adding a role

1. Add the value to the `app_role` type in a migration of its own (a new value cannot be used in
   the migration that adds it).
2. In a second migration, add the role's row to `public.role` (the template row and one per
   school) and add the role to the row rules and functions it should pass.
3. Add it to `lib/staff-roles.ts` (so it can be given), to the words in `lib/staff-import.ts` (so
   a staff sheet can name it), and to the role lists in `lib/navigation.ts`.
4. Add a database test in `supabase/tests/database/` that signs in as the role, at its own campus
   and at another, and a case in `lib/navigation.test.ts`.

`supabase/migrations/20270112020000_audit_new_roles_enum.sql` and
`20270112030000_audit_storekeeper_and_warden.sql` are the worked example.
