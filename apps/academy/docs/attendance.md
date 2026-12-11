# Attendance: school days, the register, and the percentage

## What counts as a school day

One definition is used everywhere (the register, the monthly summary, the shortage warning, the
report card, the unmarked-register check, and staff leave counts):

> A school day is a weekday the campus works on, that is not a holiday.

- **The campus's week** is the "School days" setting under Academic Setup, Bell Templates. A new
  campus works Monday to Saturday.
- **Holidays** are the holidays on the school calendar (Calendar, an event of type "Holiday" that
  is not cancelled), for the whole school or for that campus. The older holiday list is still read
  too, so nothing entered there is lost.

In the database this is `app.fn_is_school_day(tenant, campus, date)`. Nothing else should decide
what a school day is; `working_days_between` and `is_working_day` both call it.

## When the register can be marked

The register for a section and a date is refused, with a plain message on the screen, when:

| The date is | The screen says |
|---|---|
| after today | This date has not come yet. |
| a weekly off day for the campus | This is not a school day for this campus. |
| a holiday | The holiday's name, and that the register is read-only. |
| outside the section's school year | This date is outside the section's school year. |

Otherwise it can be marked until it locks (the lock window is set under Attendance Policy).

**Who can mark:** the section's class teacher; the teacher covering for the class teacher that day
(a substitution on the timetable gives them the section in their own list, labelled "covering
today"); a vice principal or principal of that campus; the owner. A principal or vice principal of
another campus cannot.

## Approved leave

A student with approved leave for the day is labelled "On approved leave" on the register and
starts as **excused**, not present. The teacher can still tap them to present if the child came in.
An absent mark for a day covered by approved leave is stored as excused, and no absence message
goes to the family. When leave is approved after the register was taken, the absent marks inside
the leave are changed to excused there and then, and the change is in the attendance audit trail.

## A register nobody took

Once a day has locked, a section whose register was never taken (or was taken for only some of the
students) shows "N student(s) have no mark for this day" to the owner, the principal and the vice
principal of the campus. They can fill it in **once**, with a reason of at least ten characters:

- only the students with no mark are touched; existing marks are left alone and still need a
  correction request to change;
- each mark is recorded in the attendance audit trail as "Missed register filled in", with the
  reason and who did it;
- no absence message is sent for it. More generally, an absence message is only ever sent for
  today or yesterday; a mark entered for an older date changes the record and nothing else.

Database function: `backfill_attendance_register(section, date, exceptions, reason)`.

## Corrections

A correction request follows the same permission as marking, cannot be for a future date, and is
approved or rejected by a principal **of that campus** or the owner. Whoever asked for a
correction cannot approve it themselves; the owner is the one exception, because a small school
may have nobody else.

## The attendance percentage

There is one formula:

> attendance % = days attended ÷ days the register was taken, up to today

- "Days attended" uses the campus's own weights (Attendance Policy; by default present 1, late 1,
  half day 0.5, everything else 0).
- Days that have not come yet are never counted. A month that has not started shows no figures.
- A school day on which nobody took the register does not count against a student. It is shown
  instead: the monthly summary has "School days so far" and "Register taken" side by side, with
  "(N missing)" when they differ, so the gap is visible and can be filled in as above.

The monthly summary, the attendance shortage warning and the report card all use this. On the
report card the line reads days attended out of days the register was taken. Existing summaries
were recalculated when this change was installed.

## The unmarked-register check

The daily check that tells the office which sections have not marked does nothing on a day that is
not a school day for the campus.

## Staff leave

The number of working days in a staff leave request, and unpaid days in payroll, now follow the
same definition: the campus's own week and the holidays on the school calendar.

## Known gap

The school calendar stores the time typed for an event without a time zone and shows it in Pakistan
time, so a timed event is displayed five hours late. All-day holidays are read by their typed date
and are not affected. This is listed in `ACADEMY_AUDIT_FIXES.md` as CAL-01.
