# Attendance: school days, the register, and the percentage

## What counts as a school day

One definition is used everywhere (the register, the monthly summary, the shortage warning, the
report card, the unmarked-register check, the principal's Today screen, and staff leave counts):

> A school day is a weekday the campus works on, that is not a holiday.

- **The campus's week** is the "School days" setting under Academic Setup, Bell Templates. A new
  campus works Monday to Saturday.
- **Holidays** are the holidays on the school calendar (Calendar, an event of type "Holiday" that
  is not cancelled), for the whole school or for that campus. The older holiday list is still read
  too, so nothing entered there is lost.

In the database this is `app.fn_is_school_day(tenant, campus, date)`. Nothing else should decide
what a school day is; `working_days_between` and `is_working_day` both call it.

On a day the campus is closed, the principal's Today screen (Dashboard, Today) says so, with the
holiday's name or that it is not a school day, and lists no section as not having marked
attendance: there is no register to take. In the database this is the `closed_reason` column of
`v_principal_today` (from `app.fn_campus_closed_reason`), and `fn_unmarked_sections` returns
nothing for a closed day.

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

## Times on the school calendar

A date and time typed on the Calendar screen is Pakistan time, and that is how it is saved and
shown. A holiday's days are Pakistan days: a holiday entered for the 25th is a holiday on the 25th
only, whatever time of day the form recorded.

- The form ticks "All day" by default and then asks for dates only. Clear the box to give a start
  and end time.
- The save action turns the typed value into the exact moment with `pkDateTimeInputToIso`
  (`lib/dates.ts`); the change form shows a saved moment with `toPkDateTimeInput`. Do not send what
  a date-and-time field holds to the database as it is: the database reads a time with no zone as
  UTC, which is five hours off.
- In SQL, an event's day is `(starts_at at time zone 'Asia/Karachi')::date`. The one function that
  decides holidays (`app.resolve_attendance_holiday_unscoped`) reads it that way.
- The calendar file parents subscribe to on their phones (`lib/comm/calendar-feed.ts`) gives an
  all-day event its Pakistan date and a timed event its exact moment.

Events saved before this rule were stored five hours late (the typed time was saved as UTC). The
migration `20270121010000_audit_calendar_times.sql` moves them once. It has to go out together
with the app change: an event saved by the old app after the migration has run is five hours off
and has to be saved again.

### Checking the move before and after it runs

Before deploying, see what the migration will do (read only; it changes nothing):

```sql
select e.id, e.title,
       e.starts_at at time zone 'Asia/Karachi'                                      as shown_today,
       ((e.starts_at at time zone 'UTC') at time zone 'Asia/Karachi') at time zone 'Asia/Karachi' as shown_after
  from public.campus_event e
 order by e.starts_at desc
 limit 50;
```

`shown_today` is the time every screen shows now (five hours late); `shown_after` is the time
that was typed, which is what the screens show once the migration has run.

The migration keeps each row's old and new times in `app.calendar_time_fix_backup` and never
moves a row that is already in it. To put the old times back on every row that nobody has changed
since (run it together with the old app, or the times are off by five hours the other way):

```sql
update public.campus_event e
   set starts_at = b.old_starts_at, ends_at = b.old_ends_at
  from app.calendar_time_fix_backup b
 where b.table_name = 'campus_event' and b.row_id = e.id
   and e.starts_at is not distinct from b.new_starts_at and e.ends_at is not distinct from b.new_ends_at;

update public.campus_event_override o
   set starts_at = b.old_starts_at, ends_at = b.old_ends_at
  from app.calendar_time_fix_backup b
 where b.table_name = 'campus_event_override' and b.row_id = o.id
   and o.starts_at is not distinct from b.new_starts_at and o.ends_at is not distinct from b.new_ends_at;
```

Once the school has checked its calendar, the backup can go: `drop table app.calendar_time_fix_backup;`.
