# Export school data

Settings → Export school data gives the Owner (or a Super Admin) one ZIP file with the school's
records, and its uploaded files beside it in parts. It is the school's copy: nothing about its
data is locked in, and the archive loads back into a database (see "Loading an archive back").

## What is in the file

| Part | What it is |
| --- | --- |
| `readable/` | Fourteen files for people, with names in place of ids: students (class, section, guardian), guardians, daily attendance, challans, challan lines, payments, the fee ledger, exam marks, exam results, annual results, staff, staff attendance, payroll, staff leave. Money is in rupees. |
| `data/` | Every table that holds the school's records, one file per table, the rows exactly as stored. Money is in paisa. A table with no rows for the school has no file. |
| `README.txt` | How the files fit together, and what is left out and why. Written for whoever opens the archive. |
| `manifest.json` | Every file with its row count, the tables that were empty, and the tables that are never exported with the reason; every uploaded file with its part and SHA-256, and the files left out with the reason. |
| `data/auth_sign_in.csv` | Who signs in with what: each user's id with the email or phone they sign in with. No password, no key. It is what lets the people sign in again after a restore. |

Every file is UTF-8 CSV with a byte-order mark, so Excel shows Urdu correctly.

Every id in `data/` resolves inside the archive: if an exported table points to another table,
that table is exported too. The only exceptions are the application's own fixed lists
(permissions, plans, tax slabs), which are the same for every school.

A text value that a spreadsheet would run as a formula gets a leading apostrophe: anything that
starts with `=` or `@`, and anything that starts with `+` or `-` unless the whole value is one
plain number. `-12.50` and `+923001234567` are left alone; `-1+HYPERLINK(...)` is not.

## Uploaded files

Photographs, scanned documents and the PDFs the system made (certificates, report cards,
payslips, settlement letters, datesheets, papers) are downloaded from the same screen, in parts
of about 200 MB (`files-1.zip`, `files-2.zip`, ...; the size is `TENANT_EXPORT_PART_MB`). Each
part holds the files at `files/<store>/<path>`, exactly the path the record names: the
`photo_path` of a row in `data/student.csv` is the file `files/student-photos/<photo_path>` in one
of the parts. Each part also has `part.json`, the list of its files with their SHA-256.

Files are already compressed (JPEG, PNG, PDF), so the parts store them as they are. The records
archive and every part are separate downloads, so no single file of gigabytes is ever built.

A file is in the export when a record of the school names it, and only then. A row that names a
path in another school's folder does not bring that file in. A file that a record names but that
is not in storage is listed in `manifest.json` (`uploaded_files.not_included`, reason
`not_in_storage`), and so is one replaced while the export ran (`changed_during_export`). The
README lists both.

A large school's files take more than one run of the worker: it packs parts for two minutes,
puts the request back in the queue, and carries on from the last file on its next run (every two
minutes). The screen shows the export as running until the last part is done.

## What is not in the file

- **Secrets.** Passwords, device and gateway keys, private links, one-time codes. Two columns are
  also dropped from tables that are otherwise exported: a fingerprint device's key and a
  student's initial password.
- **Files the system can make again.** Exports (this one and the audit trail's), report and
  board exports, timetable exports, and the files of imports and their error lists
  (`tenant_export_bucket_exclusion`).
- **The audit trail.** It has its own export: Compliance → Audit trail export.
- **Grievances that name a person.** A staff grievance about the owner or the HR manager is
  hidden from that person in the app ([staff.md](staff.md)). The export is run by the owner, so
  those rows are left out of `data/staff_grievance.csv`; the other grievances are in it.
- **Technical tables.** Logs, background-job queues, in-app notices, and figures that are
  worked out from other records.

## Who can do it, and how long the file lasts

Only a role with "Export all school data" (Owner and Super Admin) can ask for an export or
download one. One export is built at a time per school. The download link works for 72 hours;
after that the file is deleted and a new export can be requested. Each finished export leaves
one permanent line in `tenant_export_audit`: who asked, the row count of every file, and the
SHA-256 of the archive.

The archive holds personal data, including medical notes, identity numbers, salaries and bank
details. The screen says so, and so does the README.

## Loading an archive back

There is no button for it: it is done by technical support, with
`scripts/restore-school-export.mjs` and `psql`, as the database owner. Download the records
archive and every part first.

1. **Check the download.**

   ```bash
   node scripts/restore-school-export.mjs verify records.zip files-*.zip
   ```

   Every part is there with the checksum the manifest gives, and every file in a part has the
   checksum its part lists. It changes nothing.

2. **Load the records** into a database that has every migration applied and does not have the
   school. The load refuses a database that has it.

   ```bash
   node scripts/restore-school-export.mjs load records.zip > load.sql
   psql "$DATABASE_URL" -f load.sql
   ```

   It is one transaction. Triggers are off for its session (`session_replication_role =
   replica`), so the rows go in as they were, ids included, in any order, and nothing is
   recalculated or audited twice. At the end it counts the rows loaded from every file against
   the manifest, and stops (nothing is kept) if one differs.

3. **Make the sign-ins again.**

   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore-school-export.mjs people records.zip
   ```

   Each person gets a sign-in under the same user id, with the email or phone in
   `data/auth_sign_in.csv`. There is no password: each person sets one with "Forgot password". A
   person who is already there is left as they are.

4. **Put the files back.**

   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore-school-export.mjs files files-*.zip
   ```

   Each file goes back to its store at its path, after its checksum is checked.

To prove an archive is complete without changing anything, run `check` on the database it was
made from. In one transaction it takes the school's rows out of every exported table, loads the
archive in their place, compares every table with what was there (the export's own request and
audit rows aside), and rolls back:

```bash
node scripts/restore-school-export.mjs check records.zip > check.sql
psql "$DATABASE_URL" -f check.sql
```

It lists the tables that differ (none is the result to want), then the count of tables that
are identical out of the tables in the archive.

The loading functions are in the `app` schema (`app.export_restore_*`) and only the database
owner can run them. Values in `data/` are read back exactly: an empty text is `""` and no value
is an empty cell, arrays and JSON are JSON, and the apostrophe the export put before a formula
is taken off again.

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
the API does not serve; only the export functions read them. Uploaded files are packed first
(`lib/tenant-export/files.ts`), from `tenant_export_files`, a page of 1,000 at a time in path
order; each finished part is recorded in `data_export_file_part`, so a run that stops carries on
after the last part.

## For developers: a new store of files, or a new column that names one

`audit_export_uploaded_files.test.sql` fails when a storage bucket is on neither of two lists,
and when an exported column whose name ends in `path` names no exported file.

- **The files are the school's → add a file source.** One row of `tenant_export_file_source`
  per column that names a file:

  ```sql
  insert into public.tenant_export_file_source (bucket, table_key, path_expr)
  values ('my-files', 'my_table', 't.file_path');
  ```

  `path_expr` is an expression on alias `t` (a row of the source table). `path_check` says
  which paths belong to the school; by default the first folder of the path must be the
  school's id. A store that keeps files under another folder (a staff member's id, a bank
  account's id) says so in its own `path_check`.

- **They can be made again → say so.** Add the bucket to `tenant_export_bucket_exclusion` with
  the reason `own_export` or `queue`.

Six columns are known to name no file to export, each for its reason in the test: two that no
screen writes (the logo and letterhead come from `branding_asset`), two documents no screen
uploads, the export's own file, and the files the retention purge has already deleted.

