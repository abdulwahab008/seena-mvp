# Security guard: who can reach what, and how it stays that way

This page covers five rules that are enforced in the database (migration
`20270108010000_audit_security_guard.sql`) and tested on every run
(`supabase/tests/database/audit_security_guard.test.sql`).

## 1. Visitors who are not signed in

A visitor without a session (the `anon` role) holds no rights on any table or sequence, and can
run only this short list of functions:

| Function | Why a visitor needs it |
|---|---|
| `fn_public_school_info` | The public admissions form: a school's name and classes, by its code |
| `submit_school_registration` | The "register your school" form |
| `get_invitation_preview`, `get_guardian_invite_preview` | Opening an invite link before an account exists |
| `request_claim_manual_review` | "Claim your account" when the automatic check fails |
| `is_login_locked`, `is_otp_locked`, `issue_otp`, `classify_password_reset_token` | Signing in and resetting a password |
| `health_ping`, `normalize_pk_phone` | The uptime check and phone formatting; neither reads school data |

Two functions that serve signed-out visitors are **not** on this list: `submit_public_enquiry`
(the admissions form) and `verify_certificate` (the QR check). Each counts a rate limit on the
visitor's address, which it receives as an argument; a visitor who could call it directly would
choose that value. They are run by the server only, which reads the address from the request
([webhooks.md](webhooks.md)). A function whose limit rests on something the caller passes in
belongs behind the server, not on this list.

A table created by a later migration is closed to visitors automatically. A function is not:
Postgres lets everyone run a new function unless the migration says otherwise. So **every new
function must end with**

```sql
revoke execute on function public.my_function(...) from public, anon;
grant execute on function public.my_function(...) to authenticated, service_role;
```

If it does not, the guard test fails and names the function. To let visitors run a function on
purpose, add it to the list in the test and in the table above, with the reason.

## 2. Functions that run with full rights

A `security definer` function skips row security, so it must check who is calling. The guard
test reads every such function that a signed-in person can run and fails unless the function
(or a function it calls) reads the caller's school, role or user id. A short reviewed list in
the test names the exceptions (the visitor functions above, and pure calculations such as
`amount_in_words`).

**If the guard test names your function:** add the check (`app.auth_tenant_id()`,
`app.auth_role()`, `auth.uid()`), or, if it truly needs none, add it to the reviewed list in the
test with a one-line reason. Do not remove the test.

Three lookups that used to answer for any school now answer only for the caller's own:
`is_quiet_now`, `has_consent` and `fn_required_approver_role`. Background jobs (no school in the
session, service key) are unaffected.

## 3. Plan and modules belong to the platform team

A school's plan and its modules can be changed only by someone on the `platform_admin` table.
A role inside a school, including Super Admin, cannot.

- Platform team: **Platform → the school's card → Plan and modules**
  (`/platform/schools/<id>/modules`).
- School: **Settings → Modules** shows the same list, read-only.

`set_tenant_plan` and `set_tenant_feature` refuse everyone else with `FORBIDDEN`.

## 4. Who may choose which role

| The person choosing | May give a login with | May note on a record with no login yet |
|---|---|---|
| Super Admin | any staff role | any staff role |
| Owner | any except Super Admin | the same |
| Principal | any except Super Admin and Owner | the same |
| HR and other staff who register staff | none | any ordinary role; not Principal, Owner or Super Admin |

The role noted on a staff record becomes the role of the login when one is given, so noting a
role is checked the same way as giving it. The forms offer only what the table allows
(`lib/staff-roles.ts`); the database decides (`app.fn_can_grant_role`,
`app.fn_can_preset_login_role`). A refused choice answers "Your role cannot choose that role."

When this shipped, a note of Owner or Super Admin on a record with no login and no pending
invitation was cleared. Those records show "Role not set" until someone allowed chooses again.

## 5. A temporary password opens nothing

After a reset, or a first login from a slip, the account must choose its own password. Until it
does:

- every page goes to `/change-password`;
- every API route answers 403 "Choose your own password before doing anything else.";
- every server action is sent to `/change-password`;
- the database treats the session as belonging to no school: no rows, and every function that
  checks a role refuses. This holds even for a request sent straight to the database.

Signing out still works. So do the API routes that never use a session (the uptime check,
provider webhooks).

Students use their own flag (`student_portal_account.must_change_password`). While it is set the
student portal shows only the "choose a password" screen, without the student's name.

## 6. The simulators are test-only

The "pretend a parent replied", "pretend a receipt arrived" and "pretend the template was
approved" tools exist for the automated tests. They need two switches, and both are off on a
real server:

| Switch | Where | Who can turn it on |
|---|---|---|
| `ACADEMY_TEST_TOOLS=1` | server environment | whoever deploys the server |
| `select public.set_test_tools(true);` | database | the service key only |

With the database switch off, a receipt, an inbound WhatsApp message or a template status can
come only from the provider's webhook. A call from a signed-in person is refused with
`TEST_TOOLS_OFF`, even if it goes straight to the database.

`e2e/global-setup.ts` turns the database switch on before the browser tests and refuses to do so
on anything but a local database. **Never turn either switch on in production.** To check:

```sql
select public.test_tools_enabled();  -- must be false in production
```

## 7. File paths that come from the caller

Some files are read with the server's own key, which no storage rule limits (generated returns,
staff scans). For those, a path is never trusted because a row holds it:

- **When it is stored.** The function that records the path checks it is the one the app writes:
  `attach_census_file()` accepts only `<school>/<campus>/<name>-<run id>.csv|xlsx`;
  `add_staff_document()` and `add_staff_compliance_document()` accept only a file in the folder of
  the member of staff the document is filed against. Anything else is `FILE_PATH_INVALID`.
- **When it is read.** The census download route and the staff document preview check the stored
  path again before using the server's key, so a row written before the check existed is not
  served either.
- **Before it is written.** The two staff document screens ask `staff_document_folder()` whether
  this person may file a document for that member of staff before the file is uploaded. They used
  to upload first and ask afterwards.

The other functions that take a path from a signed-in user were reviewed in January 2027. None is
read back with the server's key today: the file is read through storage rules scoped to the
school, or the stored path is never read at all (`request_concession_award`, `verify_competency`,
`start_bank_statement_import`, `start_gateway_settlement_import`, `complete_board_export_run`,
`complete_board_exam_form_export`, `complete_timetable_export`). **If you add a download for one
of these that uses the server's key, add the path check first.**

The timetable export also stores a download link written by whoever asked for the export. The
page shows it only when it is a signed link to this app's own `timetable-exports` store.

Migration `20270118010000_audit_file_paths_and_gps.sql`; tests in
`supabase/tests/database/audit_access_small_items.test.sql`.


## 8. No school is not the same as "the system"

Many database functions were written so that "no school in the token" means "the database or a
scheduled job is calling, so every school is in scope". That is true for the database itself
(pg_cron, the SQL editor) and the service key. It is not true for a person: an account that
signed up on its own, a temporary password (section 5), a second sign-in step not yet done, or the
staff of a suspended school all have a session with no school.

So `app.auth_tenant_id()` answers in three ways:

| Caller (database role) | Answer |
| --- | --- |
| A member of a school (`authenticated`) | their school |
| Signed in or signed out with no usable school (`authenticated`, `anon`) | `app.no_school_id()`, `00000000-0000-0000-0000-000000000000`: no school has it |
| The database, pg_cron, the SQL editor (`postgres`); the service key (`service_role`) | no school (null): every school is in scope |

With that, `app.auth_tenant_id() is null or tenant_id = app.auth_tenant_id()` matches nothing for a
person with no school, and `if app.auth_tenant_id() is not null then <check>` runs its check and
refuses. When writing a new function, still refuse a caller with no school up front
(`if app.auth_tenant_id() is null or app.auth_role() not in (...) then raise ...`), and leave
"every school" to functions only the service key or a scheduled job can run.

Migration `20270122070000_audit_no_school_is_not_the_system.sql`; tests in
`supabase/tests/database/audit_no_school_is_not_the_system.test.sql`.
