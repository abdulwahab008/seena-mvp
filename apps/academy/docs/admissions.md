# Admissions: who can finish one, how one ends, and what the Walk-in Desk records

Written with audit step 1.18 (findings ACAD-06, ACAD-13, ACAD-14). The rules below are enforced in
the database (`supabase/migrations/20270106020000_audit_admissions.sql`); the screens only show them.

## Who can do what

| Action | Owner | Principal | Admissions officer | Accountant |
| --- | --- | --- | --- | --- |
| Record an enquiry, submit an application, issue an offer, record the family's answer | yes | yes | yes | no |
| Admit at the Walk-in Desk | yes | yes | yes | no |
| Record the admission fee | yes | **yes (new)** | yes | yes |
| Enrol from an accepted offer | yes | **yes (new)** | yes | yes |
| Reject or withdraw an application | yes | yes | yes | no |
| Waive the admission fee | yes | yes | no | no |
| Reconcile a cheque or bank transfer against the statement | yes | no | no | yes |

Before this step a principal could open the Walk-in Desk and fill in the whole form, and the
admission then failed at the last step, because the function that creates the student did not list
the principal. The same refusal met a principal who pressed **Enrol** on an accepted offer.

Everyone except the owner is limited to the campuses they are assigned to.

## How an application ends

An application now has two more endings, both with a reason that is kept on the application
(`close_reason`, `closed_at`, `closed_by`) and shown under it in the applications list.

| Ending | Whose decision | When it is offered | Button |
| --- | --- | --- | --- |
| `rejected` | the school | until an offer is made (submitted, under review, absent from test) | **Reject** |
| `withdrawn` | the family | until the child is enrolled (also after an offer is made or accepted) | **Withdraw** |

Once an offer is out, the school no longer rejects: the family's answer is recorded on the offer
(Accept / Decline), or the application is withdrawn.

Closing an application also releases what it was holding:

- an offer that is open or accepted is closed, so its seat is free again and the next family on the
  waitlist is promoted automatically;
- the applicant's own place on the waitlist is given up (and if they had already been promoted, the
  seat they were holding goes to the next in the queue);
- an interview still to come is cancelled, and a test seat not yet sat is given up. Interviews and
  tests that already happened stay on record.

A rejected or withdrawn application no longer blocks the family from applying again in the same
session. A closed application cannot be given an offer.

### An admission fee that was already received

Withdrawing does **not** reverse an admission fee that was already paid. The payment stays in the
accounts as received, the person withdrawing is told the amount, and the withdrawn application keeps
showing it ("PKR 5,000 admission fee was received before the withdrawal"). Whether the school keeps
or returns that money is the school's decision; there is no admission-fee refund screen yet, so a
refund is paid and recorded outside admissions (for example as an expense voucher).

An enrolled child is not withdrawn here: use the withdrawal on the student's profile.

## What the Walk-in Desk records

The desk used to write every required document down as "verified" although nobody had been asked
to look at one, and it left the student's father's name empty.

- **Documents seen at the desk.** The form lists the documents this class asks for, with nothing
  ticked. A document the officer ticks is recorded as verified by that officer. A required document
  left unticked is recorded as *promised* by a date (14 days ahead unless changed, 30 at most) and a
  follow-up call is put in the diary for that date. An optional document left unticked is not
  recorded at all. The success message repeats what is still to bring and by when.
- **Who the adult is.** "This person is the child's: Father / Mother / …". When it is the father,
  the parent name is also the student's father's name. For anyone else the form asks for the
  father's name. The guardian is linked with that relationship instead of a guess.
- The same two questions are on the **Enrol** row of an accepted offer in the applications list.

Classes with no document checklist configured show no documents section and record nothing.

## How long an offer stays open

An offer is issued for 1 to 90 days. Its expiry can be moved later, to a date in the future and at
most 180 days away. Issuing and extending are limited to the campus the application belongs to: an
admissions officer or principal of another campus is refused; the owner can act anywhere.

## For developers

- `public.reject_application(application_id, reason)` and
  `public.withdraw_application(application_id, reason)` both return
  `{ status, offer_closed, fee_received_paisa }`. They share `app.fn_close_application`, which is
  not callable directly.
- `fn_enrol_from_offer` and `fn_quick_admission` take a new last argument
  `p_guardian_relationship`; `fn_quick_admission` also takes `p_documents_seen` (array of document
  types) and `p_documents_due` (date). All are optional, so older calls keep working; a call that
  says nothing about documents gets the required ones recorded as promised, never as verified.
- The screens decide which buttons to show with `canRejectApplication` / `canWithdrawApplication`
  in `lib/admissions/labels.ts`, which mirror the database rule and are unit-tested against it.
- Tests: `supabase/tests/database/audit_admissions.test.sql` (54 checks) and
  `e2e/admissions-principal-reject-withdraw.spec.ts`.
