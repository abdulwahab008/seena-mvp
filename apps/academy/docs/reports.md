# Reports: what can be built, what is hidden on screen, what is recorded

## The report builder

Reports → Report builder. Pick a set of data, tick columns, add filters, group if you want totals,
preview, save. A saved report can be shared; it runs for each person with their own campus access
and their own column rights.

| Set of data | One row is | Offered to |
| --- | --- | --- |
| Student Enrolment | a student in a class for a school year | owner, super admin, principal, vice principal, admissions officer, accountant, exam controller |
| Student Balances | the same, with the money: charged, paid and credited, balance due, unpaid challans, oldest unpaid due date | owner, super admin, principal, accountant |
| Fee Ledger | one entry on a student's fee account | owner, super admin, principal, accountant |
| Exam Results | one subject result of a student in a term | owner, super admin, principal, vice principal, exam controller |

**Who owes what, by class** is one click: the "Quick start" button at the top of the builder
fills the form (enrolled students with a balance due: GR number, name, class, section, balance,
oldest unpaid due date) and runs the preview. Group by Class with "Sum of Balance due" for the
total per class.

The balance in Student Balances is the figure the student profile and the fee screens show:
ledger debits less credits, leaving out entries of deleted challans. A student in credit shows a
negative balance; a student with no entries shows zero.

## Personal data is hidden on screen

A preview, or a saved report opened on screen, shows `••••` in place of the values of
personal-data columns: CNIC, B-Form number, phone, address, email, date of birth (the patterns in
the table `report_pii_column`). Above the table the screen says which columns were hidden. An
empty cell stays empty, so a missing phone number can still be seen. Filters and sorting work on
hidden columns as before. A count of a hidden column is a number and is shown; a minimum or
maximum is a value and is hidden.

The values leave the system through the **export** only (the saved report's page → Export to
Excel or PDF). An export of personal data asks for a reason of at least 20 characters and is
written to the report audit: who, when, which report, which filters, the reason. Owners read it
under Reports → Export Audit.

## The admission register download

Students → Admission register → Download CSV asks for a reason (20+ characters). The file is sent
only after the download has been written to the report audit; a plain link to the file answers
"not allowed" and sends nothing. The register on screen, and printing it, are unchanged.

## For developers

- A new set of data: a view `v_ds_<name>` created `with (security_invoker = true)` that exposes
  `tenant_id` and `campus_id`, plus a row in `report_dataset` with the columns and the roles.
  Row rules of the tables behind the view decide whose rows appear.
- `app.fn_report_mask_preview(jsonb)` does the hiding. It is applied in `fn_preview_report` and
  `fn_run_saved_report`; the export path (`fn_report_execute` with a scope) does not go through it.
- A view read with the caller's rights cannot see deleted challans (the fee-data rules hide
  them), so `v_ds_student_balance` asks `app.fn_challan_is_deleted(uuid)`, which answers only
  that question.
- Every new download of personal data should call `recordReportRun` (`lib/reports/audit.ts`)
  before sending the file, as the admission register does.
