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

## Known gap

A payment is settled only against challans of the enrolment it was recorded on. Money paid
this year for last year's dues lowers what the student owes (the ledger is one account across
promotions) but last year's challan itself stays marked unpaid. The amount asked for is right;
the status of the old challan is not.
