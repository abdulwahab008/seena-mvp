# Export school data

Settings → Export school data gives the Owner (or a Super Admin) one ZIP file with the school's
records. It is the school's copy: nothing about its data is locked in.

## What is in the file

| Part | What it is |
| --- | --- |
| `readable/` | Fourteen files for people, with names in place of ids: students (class, section, guardian), guardians, daily attendance, challans, challan lines, payments, the fee ledger, exam marks, exam results, annual results, staff, staff attendance, payroll, staff leave. Money is in rupees. |
| `data/` | Every table that holds the school's records, one file per table, the rows exactly as stored. Money is in paisa. A table with no rows for the school has no file. |
| `README.txt` | How the files fit together, and what is left out and why. Written for whoever opens the archive. |
| `manifest.json` | Every file with its row count, the tables that were empty, and the tables that are never exported with the reason. |

Every file is UTF-8 CSV with a byte-order mark, so Excel shows Urdu correctly.

Every id in `data/` resolves inside the archive: if an exported table points to another table,
that table is exported too. The only exceptions are the application's own fixed lists
(permissions, plans, tax slabs), which are the same for every school.

A text value that a spreadsheet would run as a formula gets a leading apostrophe: anything that
starts with `=` or `@`, and anything that starts with `+` or `-` unless the whole value is one
plain number. `-12.50` and `+923001234567` are left alone; `-1+HYPERLINK(...)` is not.

## What is not in the file

- **Uploaded files.** Photographs, scanned documents and generated PDFs are not in the archive.
  The rows that describe them are, with the stored path.
- **Secrets.** Sign-in details, device and gateway keys, private links, one-time codes. Two
  columns are also dropped from tables that are otherwise exported: a fingerprint device's key
  and a student's initial password.
- **The audit trail.** It has its own export: Compliance → Audit trail export.
- **Grievances that name a person.** A staff grievance about the owner or the HR manager is
  hidden from that person in the app ([staff.md](staff.md)). The export is run by the owner, so
  those rows are left out of `data/staff_grievance.csv`; the other grievances are in it.
- **Technical tables.** Logs, background-job queues, in-app notices, and figures that are
  worked out from other records.

There is no button that loads an archive back in. The `data/` folder is complete enough for a
database administrator to load into an empty copy of the system.

## Who can do it, and how long the file lasts

Only a role with "Export all school data" (Owner and Super Admin) can ask for an export or
download one. One export is built at a time per school. The download link works for 72 hours;
after that the file is deleted and a new export can be requested. Each finished export leaves
one permanent line in `tenant_export_audit`: who asked, the row count of every file, and the
SHA-256 of the archive.

The archive holds personal data, including medical notes, identity numbers, salaries and bank
details. The screen says so, and so does the README.

## For developers: a new table

Every table in `public` must be on one of two lists. `audit_school_export.test.sql` fails when
one is on neither.

- **It holds a school's records → export it.** Add a row to `tenant_export_source`:

  ```sql
  insert into public.tenant_export_source (table_key, file_name, source_table, order_by, key_column)
  values ('my_table', 'data/my_table.csv', 'public.my_table', 'id', 'id');
  ```

  `key_column` is the single-column primary key; leave it null for a composite key, and the
  table is read by offset in `order_by` order. A table with no `tenant_id` needs
  `tenant_filter`, a condition on alias `t` with `$1` as the school, for example
  `exists (select 1 from public.my_parent p0 where p0.id = t.parent_id and p0.tenant_id = $1)`.
  A column that must never leave the database goes in `omit_columns`.

- **It does not → say why.** Add a row to `tenant_export_exclusion` with one of the reasons
  `platform`, `secret`, `log`, `queue`, `notice`, `derived`, `own_export`.

The same test checks that an exported table points only to exported tables, and that no
exported column has a name that looks like a secret.

The worker (`lib/tenant-export/process.ts`) asks first which tables hold rows for the school,
reads only those, a page of 5,000 rows at a time after the last id read, and compresses each
page as it arrives. The readable files are views in the `app` schema (`app.export_*`), which
the API does not serve; only the export functions read them.
