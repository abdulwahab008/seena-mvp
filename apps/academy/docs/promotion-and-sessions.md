# Promotion and school years

## A promotion run starts from the recorded decisions

When a promotion run is started (Students, Promotion), each student's proposed action comes from
the promotion decision recorded after the final exam:

| The decision says | The run proposes |
|---|---|
| Promoted (or promoted on condition) | Promote to the next class, or pass out from the last class |
| Detained | Repeat the same class next year |
| Still pending | Held, with "Promotion decision is still pending" |
| Nothing recorded | Promote, as before (a school that does not record decisions is not blocked) |

Changing a detained or pending student to "promote" or "pass out" by hand is refused; the decision
has to be changed first, where it was made, so the record and the promotion agree.

## Held is not the same as failed

After a run, the summary counts two things separately:

- **Held**: the school chose to hold the student, or a rule held them (unpaid dues, pending
  decision). Nothing went wrong.
- **Not moved**: the move was attempted and failed (for example the target section is full). These
  need someone to look at them. The exceptions list says what happened for each student.

Earlier runs had both in one figure; the past failures were moved to the new count when this
change was installed.

## Switching the current school year

"Make current" on School Years first checks what would be left behind. It asks before switching
when any of these is true:

- active students are still in the current year and not yet in the new one;
- a promotion run from the current year is still in progress;
- the new year has no sections while the current one has.

The warning names the figures. "Switch anyway" goes ahead; "Not now" changes nothing. With none of
these, the switch happens straight away as before.

A principal can switch the year of their own campus only. A year that belongs to the whole school
(no campus) can be made current by the owner.

Two school years of the same campus may overlap by up to 90 days. This is deliberate: the new
year's admissions and fee setup start before the old year's results are closed.

Database functions: `session_switch_check(session)` and `set_current_session(session, confirm)`.

## Roll numbers

Roll numbers are whole numbers from 1 to 9999. A principal sets them in their own campus, a class
teacher in their own section, the owner anywhere.
