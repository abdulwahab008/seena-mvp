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

## When a student leaves: withdrawal and the Transfer Certificate

A student leaves the roll in one of two ways, and either order works.

**Certificate first.** `issue_transfer_certificate()` on an enrolled student sets that enrolment to `transferred` from the leaving date. A promoted student has a second active enrolment (last year's row, or next year's made ahead of the switch); the certificate closes those too (`left`), as a withdrawal does. Before this they stayed active, so the student reappeared on a class list as soon as the certificate was issued.

**Withdrawal first.** Students, Withdraw sets every active enrolment to `left`. The certificate can still be issued afterwards, from the student's own page or from Certificates, Issue, where withdrawn students without a certificate are listed after the enrolled ones. It is issued on the class the student left from and carries the leaving date of the withdrawal; the screen shows that date and does not ask for another. The withdrawal itself is not changed. The dues gate, the role and campus checks, the serial register and the one-original rule are the same as for an enrolled student.

Which row a withdrawn student "left from" is answered in one place, `app.fn_withdrawn_enrolment_id(student)`: the `left` row whose school year holds the leaving date, else the latest year. A row made ahead for next year and never attended is therefore not it. `enrolment.is_withdrawn_from` is the same answer as a list filter, the counterpart of `is_current`.

**Cancelling or voiding a certificate** puts back what issuing it changed (`app.fn_undo_transfer_certificate`): a student who was enrolled is enrolled again, with the other rows the certificate closed; a student who was withdrawn before the certificate, or has been withdrawn since, stays withdrawn.

Migration `20270122030000_audit_tc_after_withdrawal.sql`, tests `supabase/tests/database/audit_tc_after_withdrawal.test.sql` and `e2e/transfer-certificate-issuance.spec.ts`.
