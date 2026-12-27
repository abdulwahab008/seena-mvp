# Fees: what is owed, late fees, and taking a payment back

## The amount on a challan and the amount due today are two figures

A challan is a printed document. When it is issued, anything the student still owes from before
is frozen on it as arrears (`fee_challan.arrears_paisa`), and `net_paisa` is the challan's own
charges plus those arrears. That figure never changes, because the paper does not.

What the family has to pay today is worked out from the ledger each time it is asked for
(`app.fn_challan_due_now_raw`):

    everything the student owes on the ledger, across this enrolment and the ones it was promoted from
    - the challans issued after this one
    + late fee that is due but not yet added

So when an earlier month is paid after a later challan was printed with it as arrears, the
later challan asks only for its own amount. The counter, the parent portal, the online payment
amount, fee slips and reminders all use this figure. The counter shows the printed total next
to it and, when the two differ, says what the difference is.

Reports that add challans up (class report, ageing, dashboard, defaulters, clearance) use each
challan's own amount without its arrears, so an unpaid month is counted once and not again on
every later challan that carried it.

Bank reconciliation still matches a bank line against the printed amount, because that is what
the bank collected.

## Late fees

A late fee rule (Fees, Late fee rules) is per campus and session: flat, per day, or a
percentage of the challan's own charges, with grace days and an optional cap.

- A job runs every night (`fees_apply_late_fee`, 00:10 Pakistan time) and adds the late fee to
  each overdue challan. It is also added at the moment a payment is recorded or an online
  payment is started, so the amount asked for and the amount charged agree.
- The late fee is one line on the challan under the fee head `LATE_FEE`, and the challan's
  total grows by it. A challan is paid when its charges and its late fee are both paid. Money
  goes to the charges first and the late fee last, unless the school has put the late fee head
  in its own place in the allocation order.
- A percentage late fee is worked out on the charges only, never on an earlier late fee.
- Reversing a late-fee entry on the ledger removes it from the challan line too.

If late fees were ever posted before this change (the job existed but was not scheduled, so it
could only have been run by hand), challans that are still open got the late-fee line when the
change was deployed. Challans already marked paid were left as they were.

A rule can carry a cut-over date (`late_fee_rule.applies_to_due_from`): challans due before it
are not charged. Rules that existed when this was introduced were given the date of the
deploy, so that the first nightly run did not charge months of late fees at once. A new rule
has no cut-over date. To charge older overdue challans under an existing rule, clear the date:

    update public.late_fee_rule set applies_to_due_from = null where id = '<rule id>';

## Challan numbers

A challan number is 12 digits: a 4-digit series, a 7-digit running number and a check digit.
Each campus and session of a school has its own series (`challan_series`), so two campuses can
no longer issue the same number. A unique index refuses a duplicate.

Numbers that were already issued twice before this change are kept as they are and marked
(`fee_challan.number_is_shared`). At the counter, typing such a number while both challans are
still open gives a message asking the cashier to find the student by name instead of picking
one of the two.

## Generating and printing for one class or section

The Challans screen takes a class and, optionally, a section. Generate, Dry run and Print all
work on that choice. One PDF takes up to 400 challans. For a month with more, the print link
leads back to the screen with one link per class, or per section where a class alone is over
the limit.

## Taking a payment back

An owner reverses a payment from the student's page (Payments, "Reverse payment") with a
reason of at least 15 characters. Reversing the payment's entry on the ledger does the same
thing. In one step (`reverse_payment`):

- the ledger gets a reversing entry, so the student owes the amount again;
- what the payment had settled is released and the challans go back to unpaid or part paid
  (what it had settled is kept on the payment for the record);
- its receipt is cancelled and cannot be reprinted;
- the accounts voucher is reversed with every line turned round;
- the payment stays in the list, struck through, with who reversed it, when and why.

A reversed payment is not counted as money received on the dashboard, the daily collection,
the counter totals or the collection export, and it is not offered as an advance.

## The date a payment is booked on

A payment has one date, and it is the date the money is booked on in the ledger, the daily
collection and the cash book (`app.fn_money_date`, used by `record_payment`, by a hand-written
ledger entry, and by every reversal):

- With no date, or today's, it is today. If today's cash book is already closed for the campus,
  it is the next open day, the same rule counter sales and library fines follow. Nothing is ever
  added to a day that has been signed off.
- An earlier date is accepted only while that day is still open: a bank slip from three days ago
  keeps its date when the cash book has not been closed that far. A date in a closed cash-book
  day is refused (`DAY_CLOSED`), so is a date in a closed financial year (`PERIOD_LOCKED`) and a
  date that has not come (`VALUE_DATE_IN_FUTURE`).
- A line from a bank statement or a payment gateway carries the bank's own date. It is not
  refused: it is booked on the first day that is still open.
- A reversal made after the day was closed is dated on the next open day, so that day shows the
  money going back out.

The app's own screens send no date, so a cashier never chooses one. The rule matters for
integrations and for anyone calling the database functions directly.

## Writing off dues that will not be paid

Fees, Defaulters, "Write off" asks for an amount and a reason.

- The **owner's** write-off is applied at once: one `write_off` entry in the fee ledger, and the
  student's open promises to pay are cancelled.
- A **principal's** write-off is a request (`fee_bad_debt.status = 'pending'`). Nothing is
  posted. A principal can ask only for a student of their own campus, and one request per
  student can be waiting at a time.
- The owner decides it on Fees, Commitments (card "Write-offs waiting for the owner") or from
  the approvals inbox: approve, or reject with a reason. Approval checks again what is owed: if
  the family has paid in the meantime and less is owed than was asked for, it is refused and a
  new request for the smaller amount is needed.
- Nobody approves their own request, and the accountant has no part in it.

The bad-debt list and the dashboard figures count approved write-offs only.

## Fee concessions: who can approve

Each concession scheme names the role that approves its awards. Outside the owner, the person
who asked for an award cannot be the one who approves it (`CONCESSION_SELF_APPROVAL`). Changing
the value of an approved award sends it back for approval, and the person who changed it is
then the one asking. Rejecting your own request stays possible: that is how a mistake is
withdrawn. The owner, with nobody above them, can still approve their own.

## Known gap

A payment is settled only against challans of the enrolment it was recorded on. Money paid
this year for last year's dues lowers what the student owes (the ledger is one account across
promotions) but last year's challan itself stays marked unpaid. The amount asked for is right;
the status of the old challan is not.
