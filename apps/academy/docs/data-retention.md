# Data retention: what is purged, and who decides

Old personal data of students who left can be removed after set periods. Nothing is removed
unless **all** of these are true:

1. The school has turned purging **on** (Settings → Data retention). It is off for every school
   until an Owner or Super Admin turns it on.
2. A **list** of what is due has been prepared, and an Owner or Super Admin has **approved** it.
3. The item is **still due** on the night it is carried out.
4. The school is **active** (not suspended or closed).

Migration: `20270114010000_audit_retention_controls.sql`. Tests:
`supabase/tests/database/audit_retention_controls.test.sql`,
`supabase/tests/database/student_data_retention_purge.test.sql`,
`e2e/student-data-retention.spec.ts`.

## What can be removed

| Kind | Default period | What happens |
| --- | --- | --- |
| Student identifiers (B-Form number, photo) | 5 years after the student left | Cleared |
| Student name and GR number | 10 years after the student left | Replaced by a one-way pseudonym. Never for a student named on an issued certificate |
| Guardian contact details (CNIC, phones, email) | 5 years after **every** linked child left | Cleared |
| Fee history | 7 years after the end of the year of its **newest** entry | Deleted |

A Super Admin can change the periods for the school (1 to 50 years).

Fee history has two extra rules:

- It is removed only for a student who has **left**. A child who is still enrolled keeps every
  entry, however old.
- It goes **in one piece**. The whole ledger of a student is removed together, once its newest
  entry is past the period. Deleting a 2019 charge a year before the 2020 payment that settled it
  would leave a balance that was never real.

## The steps, for a school

1. **Dry run** (any time, purging on or off): lists what would go and what would be kept, and
   changes nothing.
2. **Turn purging on.**
3. On the **1st of each month** the nightly job prepares a list if anything is due, and tells the
   Owner and Super Admin. A list can also be prepared by hand: **Prepare a list for approval**.
4. **Read the list**: counts by kind of record, and every student by name with what would happen.
5. **Approve** (type `PURGE`) or **cancel** with a reason. A list nobody approves lapses after
   21 days.
6. The **next nightly job (03:30)** carries the approved list out, in batches. Until it runs, the
   list can still be stopped. What has been removed cannot be restored from the app.

One list can be open per school at a time. Turning purging off cancels the open list.

## Legal holds

A hold on a student keeps that student's identifiers, name, fee history and their guardians'
contact details out of every purge, until it is released. Place one for a dispute, a court order
or an inspection: Settings → Data retention → Legal holds (GR number and a reason). Releasing a
hold needs a note. Both are in the audit log.

A hold placed **after** a list was approved still works: every item is checked again when it is
carried out.

## What the list records

Every item ends in one of these states (`retention_purge_item.action_taken`):

| State | Meaning |
| --- | --- |
| `null_out`, `pseudonymise`, `delete` | Removed |
| `exempt` | Kept, with the reason: `legal_hold`, `issued_certificate_register`, `purge_hold` |
| `skipped` | Not removed: `no_longer_due` (the student came back, or a new fee entry was posted), `cancelled`, `lapsed`, or `error <code>` (the row could not be removed; it will be on the next list) |
| `dry_run` | Listed by a dry run; nothing was done |

## For whoever runs the platform

- The job is `retention-purge` on the job list ([background-jobs.md](background-jobs.md)). It
  visits only schools with purging on that are active. One school's failure does not stop the
  others; the message is kept on the run (`retention_purge_run.last_error`) and the run is tried
  again the next night.
- When this shipped, every run that was in progress was cancelled: none of them had been
  approved by anyone. No school has purging on until it turns it on.
- Photos are deleted from storage by the worker route (`/api/internal/retention/run`) from the
  paths recorded on the list.
- Take a backup you have restored at least once before a school approves its first list
  ([release.md](release.md)).
