# Staff: joining, leaving and grievances

How a staff record and a login relate, what is checked before someone leaves, and who can read a
grievance. Pay and leave are in [payroll.md](payroll.md); who may do what is in [roles.md](roles.md).

Migration: `20270117010000_audit_staff_exit_and_grievances.sql`. Test:
`supabase/tests/database/audit_staff_exit_and_grievances.test.sql`.

## A staff record and a login are two things

**Add Staff** creates the staff record: name, identity document, contract, department, and the
role their login will have one day. It does not need a login.

A login is handed out by the principal, the owner or the school's super admin
(`invite_user` decides, and nobody hands out a role above their own). So:

- When one of those three adds a staff member and types an email, the person is invited at once.
- When the HR manager adds a staff member, the form has no email box. It says that the principal
  or the owner gives the login from the person's row in the staff list.
- `register_staff_member` never fails over the login. If it is called with an email by someone
  who may not invite, the record is saved and the answer carries `login_skipped: true`.

What a teacher can teach (subject and class range) is recorded under **Academic Setup →
Teachable subjects**, once they have a login. Add Staff used to show subject chips that were never
saved; they are gone.

## Before someone leaves

An exit has a checklist: each department signs off its own item, or HR waives it with a reason.
On top of the checklist the exit screen shows, live, what the person still holds
(`staff_exit_checks(exit)`):

| Shown | Effect |
| --- | --- |
| Library books not returned, library fines owing | The library cannot mark **Library dues** cleared (`LIBRARY_NOT_CLEAR`). HR can still waive the item with a reason. A book borrowed after the sign-off stops the completion the same way. |
| Periods on the published timetable, sections they are class teacher of | The exit cannot be completed (`STILL_TEACHING`) until those are given to someone else. |

Two ways past the teaching check, both on purpose:

- A **termination** or a **death** takes effect at once; access is cut whatever the timetable says.
- The **owner** (or the school's super admin) can tick "Complete it anyway".

In both cases the exit keeps a flag (`teaching_left_assigned`) and the completed exit says that
the periods and classes still need someone.

All of this hangs on the person's login. Someone who never had a login cannot have borrowed a
book or been put on the timetable, so the list is empty for them.

## Grievances

Any member of staff can raise a grievance. It goes to the HR manager and the owner. Principals do
not see grievances, because a grievance may be about them.

A grievance may also be about the HR manager or the owner. The form asks: **"Is it about one of
the people who receive grievances?"** When one is chosen:

- that person cannot read it (row rule on `staff_grievance`), is not notified of it and cannot
  move or close it. To them it does not exist;
- the others who receive grievances get it, and the school's super admin is notified as well;
- if nobody else could receive it (a school where the owner is the only one), it is refused with
  a message saying so, instead of being stored where nobody will ever read it.

The audit log records that a grievance was raised, moved and closed, by whom and when. Its
subject, text and outcome are written as `[redacted]`, because the owner reads the audit log.

The school's data export leaves out grievances that name a person, for the same reason: the
export is run by the owner.
