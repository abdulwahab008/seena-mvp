# Payroll and leave: the rules the numbers follow

## What a payroll run pays

A run is for one campus and one month. Each employee's line is built from their salary structure
(the basic pay) and the school's salary components that are in effect in that month
(`salary_component.effective_from` on or before the month's last day).

The standard components (basic, house rent, medical, conveyance, dearness, EOBI employee and
employer) are added the first time a campus generates payroll. They start in 2000, so they apply
to whatever month is being paid. A component a person adds or edits keeps the start date they
give it: use that to bring in a new allowance from a given month.

## Deductions, in order

1. Attendance: absences, unpaid leave, and lates converted to absences.
2. Income tax withheld.
3. Other deductions.
4. Loan and advance recovery.

Loan recovery comes last and takes only what the pay can bear: the month's instalment, or the
loan's outstanding balance, or what is left of the pay after the first three deductions and the
campus's take-home floor (`net_pay_floor_pct`, where one is set), whichever is smallest. An
employee with several loans has the oldest served first.

What is recovered is exactly what is written on the loan. When the pay could not cover the whole
instalment, the recovery row says so ("part of the instalment: the month's pay did not cover all
of it"), the rest stays owed, and the next run tries again. A loan never shrinks by money nobody
received.

## Staff loans and advances: asked for, then approved

A loan or salary advance entered by the accountant or the HR manager (Payroll, Loans, "Request
Loan / Advance") is a request. It shows as "Waiting for the owner", and until the owner decides:

- nothing is posted to the accounts,
- payroll recovers nothing for it,
- no repayment can be recorded against it.

The owner approves or rejects it on the same screen or from the approvals inbox. Approval names
the owner as approver, dates the payout no earlier than the day of approval, and is what posts
the loan to the accounts (advances to staff against cash). A rejection needs a reason, which
stays on the loan. A loan the owner enters is approved at once. Nobody approves a loan they
entered themselves.

HR and the accountant can enter loans only for staff of their own campus. Loans and repayments
are written only by the database functions (`request_staff_loan`, `decide_staff_loan`,
`record_loan_payoff`, payroll and the final settlement); the tables take no rows from the screen.

A lump-sum repayment locks the loan while it is recorded, so two at the same moment are taken
one after the other, and the total repaid can never be more than was lent (`LOAN_OVERPAID`),
whichever path writes it.

## Amounts typed into payroll forms

Amounts in salary components, salary structures, loans, budgets and the walk-in admission fee
are read as rupees and paisa digit by digit (`lib/money.ts`): "45000" and "45000.50" are
accepted, "45,000" is accepted, and anything else ("12abc", "1e5", three decimals, a negative
sign) is refused with a message instead of being read as some other number.

## Unpaid leave across two months

Unpaid leave is deducted in the month its days fall in. Leave from the 28th to the 3rd costs the
first month its working days up to the month end and the second month the rest. A half day counts
as a half day in the month it was taken.

## From draft to paid

    draft  →  pending approval  →  approved and locked  →  paid

A locked run cannot be edited. Once the salaries have left the bank or the cash box, the owner or
accountant marks the run paid on Payroll, Runs: the date the money went out (not in the future,
not before the month the run is for) and, if there is one, the bank batch or cheque number.

For a school that keeps accounts in the app, locking a run posts the salary expense against
salaries payable, and marking it paid clears salaries payable against the bank, dated the day the
money went out. A run can be marked paid once.

## The leave year: what staff are given, what carries over

The leave year is the calendar year, in Pakistan time.

- **Each night at 00:20** a job (`leave_year_and_accrual`, see `background-jobs.md`) gives every
  working employee the year's days of each yearly leave type they are eligible for. On 1 January
  that is everyone; on other nights it is whoever joined or became eligible since the last run.
  A monthly leave type gets a twelfth of its yearly days for each month so far.
- **Each of these is written once.** The entry carries the year or month it is for
  (`leave_ledger.period_key`), and the database refuses a second one.
- **On 1 January last year closes.** What was unused on 31 December lapses, except the days the
  leave type lets a person carry over (Leave → Leave types & quotas → Edit → "Unused days carried
  into next year"). Empty or 0 means none. With a limit of 5, someone with 8 days left starts the
  year with 5 plus the new year's days.
- **Leave asked for last year that starts this year** counts against this year, whether it was
  approved in December or is still waiting.
- **Leave types with no automatic grant** (Maternity, Hajj) are given by hand when needed and do
  not lapse.
- **Someone who has left** is not touched: their days stand for the final settlement.
- **A suspended or closed school** is skipped until it is active again.

Nothing in the leave ledger is ever changed or removed; the database refuses it for everyone.
When a leave type's days are changed with "Apply to this year" ticked, each person who already
has this year's grant gets a new entry for the difference (plus or minus). Unticked, the change
starts with next year's grant.

The first run after this was introduced treats the first grant each person received in a year as
that year's grant, so nobody is given the current year twice. From the next 1 January, balances
that had piled up over several years lapse down to the carry-over limit. **Set the limits you
want before then.**

## Cancelling approved leave

- The employee can cancel their own approved leave until the day before it starts.
- Once it has started, only HR, the principal or the owner can cancel it (Leave, Staff Leave
  Roster). This is for leave that was approved but not taken.
- Cancelling gives the days back to the balance and removes the "on leave" marks the approval
  wrote on the staff register for those dates, so the days can be marked again as worked or
  absent. Marks entered by hand or by the biometric device are left alone.
