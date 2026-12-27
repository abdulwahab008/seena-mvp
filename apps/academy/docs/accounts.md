# Accounts

The Accounts module is a double-entry general ledger. Nobody types fees or salaries into it: the
records the school already keeps post their own entries. This note says which records post, how to
see that none were left out, who closes a year, and how stock is costed.

## What posts on its own

| Record | When | Entry |
| --- | --- | --- |
| Fee payment | When it is recorded (not for an "adjustment", which is not money) | Cash or Bank against the income account of each fee head; anything paid ahead goes to Paid in advance |
| Admission fee | When it is received | Cash or Bank against admission fee income |
| Library fines | When a borrower settles them | Cash against Other income (4900) |
| Shop sale | When it is paid in cash | Cash against shop sales |
| Expense voucher | When it is paid | The expense head's account against Cash or Bank |
| Petty cash | Each entry | The expense account against Cash |
| Payroll | When the run is locked, and again when it is paid | Salaries against Payables, then Payables against Bank |
| Staff loan or advance | When it is approved and paid out | Advances to staff against Cash or Bank |
| Loan repayment outside payroll | When it is received | Cash or Bank against Advances to staff |
| Fixed assets | Purchase, improvement, depreciation, disposal | The asset accounts |

A posting needs its accounts. When an account it uses is missing or switched off, or when the
school had not set up its chart of accounts yet, the record is saved and **nothing is posted**. The
fee office does not see an error, because taking a payment must never fail over a bookkeeping
setting. That is why the comparison below exists.

A fee payment that is taken back has its entry reversed line for line. A payment taken back before
it ever reached the accounts is left out of them for good: posting it afterwards would show money
that was never kept.

## Records compared with the accounts

**Accounts → Year end** lists every kind of record above with four figures: how many there are,
their amount, how many have no entry in the accounts, and since when. It also counts fee payments
that were taken back while their entry in the accounts was not.

- Every figure in "Not in the accounts" should be zero.
- **Post past records** posts whatever is missing. It never posts a record twice.
- A record that stays on the list after that cannot be posted as things stand. Nearly always the
  account it posts to is switched off: check **Chart of accounts** and **Posting accounts**.

The accountant, the principal and the owner can read the comparison
(`ledger_reconciliation(p_through)`). It only reads; it changes nothing.

## Closing a year

Closing moves the year's surplus into Retained earnings and locks every date up to the year end.
A locked year cannot be reopened.

- **Only the owner closes a year.** The accountant keeps the books and prepares the close; the
  person who keeps the books does not also lock them.
- The close first posts any record that is missing, then compares again.
- If records up to the year end are still missing, the close is refused. The owner can tick
  "Close the year without these records" to go ahead; the closing entry then says how many
  records were left out, so the decision is on the books.
- A year can be closed only after its last day has passed.

Function: `close_financial_year(p_year_end, p_accept_unposted)`. Errors: `FORBIDDEN` (not the
owner), `UNPOSTED_ITEMS` (records missing and not accepted), `PERIOD_LOCKED` (already closed
through that date), `DATE_INVALID` (the year has not ended).

## Library fines

Settling a borrower's fines is one event. All the nightly fine rows it clears carry one
`settlement_id`, and that settlement:

- is posted to the accounts once (Cash against Other income), dated the cash-book day it was taken;
- is counted in the shift of the cashier who took it, when that person has a shift open, so the
  drawer count at the end of the shift includes it (the shift panel shows the part that is fines);
- is counted in the day's cash book, as before.

When whoever settles the fine has no shift open (the owner at their desk, say) it belongs to no
shift, and still reaches the cash book and the accounts.

The receipt number that can be typed on the fines screen is a reference and nothing more. A
settled fine is counted as cash of its own, whether or not a number was given, exactly as the cash
book has always counted it. So a fine must not also be taken inside a fee receipt: that money
would be counted twice.

## What stock costs

Each item carries a **moving average cost** (`inv_item.avg_cost_paisa`).

- A purchase with a price moves the average: (stock on hand × old average + quantity bought ×
  price) ÷ new stock on hand. With nothing on hand, the purchase price becomes the cost.
- Goods received without a price, transfers between stores, issues, sales and returns do not move
  the average. Each of those movements is stamped with the average at that moment.
- **Profit on a sale uses the cost stamped on the day it was sold.** A later purchase at a
  different price changes the cost of what is still on the shelf, not the profit already reported.

Before this, the cost was the average of everything ever bought, so last term's profit changed
every time a new purchase was entered.

### Known gap

Receiving goods posts nothing to the accounts. The books are kept on a cash basis: a purchase
reaches the accounts when its expense voucher is paid, as an expense, not as stock. Carrying stock
as an asset (and cost of goods sold at the time of sale) is a change of accounting policy for the
school's accountant to decide, not something the software should switch on by itself. The stock
value on the inventory screens is correct; it is the balance sheet that does not show it.
