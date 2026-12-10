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
