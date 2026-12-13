# Family privacy: who sees what about parents

## Blocking a parent from one child

On a student's page, under Guardians, each parent shows one of four states for that child:

| The page says | It means | What the office can do |
|---|---|---|
| portal active | The parent sees this child in the parent portal. | Block portal access |
| portal blocked for this child | The office switched it off. | Allow portal access |
| not linked to this child yet | The parent has a portal login but has not added this child. | Allow, or Block |
| (nothing, with "Send portal invite") | The parent has no portal login yet. | Block portal access |

A block is the office's decision and only the office lifts it (owner, principal, vice principal,
admissions officer). While a block stands:

- "Add another child" in the portal answers "The school office has switched off portal access to
  this child for you. Please contact the office." The child is not added.
- The signed-out "claim your account" page sends no code for that child and says the same.
- Activating an invite does not show the blocked child.
- The child's medical record is refused to that parent.

A parent can be blocked before they have ever signed in. "Not linked yet" is a different thing:
the parent adds that child himself with the GR number and the last six digits of his CNIC.

On the day this ships, a link that is switched off today is treated as blocked if the audit log
shows a member of staff switched it off last. A link that was switched off by an activation (the
brothers and sisters of the child a parent claimed) stays "not linked yet".

## The invite link

A portal invite is a link. Whoever holds it, signed out, sees the school's name, the parent's
name and the phone number with its middle hidden (+92\*\*\*\*\*\*\*\*34). The full number is not
on the page and cannot be fetched with the link.

The link does not activate an account by itself. Activation needs all three:

1. the login carries the phone number on the invite;
2. the session was opened by typing a one-time code (a password session is refused);
3. the server recorded a right code for this parent, after this invite was made and within the
   last 15 minutes.

Right and wrong codes are written down by the server only. A link holder cannot record a "right
code" for himself or run up wrong codes to lock the parent out.

## A parent's CNIC

A parent's CNIC is read by the roles that handle identity papers: owner, principal, vice
principal, admissions officer, receptionist (and Seena support). A principal, vice principal,
admissions officer or receptionist reads it for the families of their own campuses.

For everyone else:

- the student list does not offer "Parent CNIC" in its search;
- the family list has no CNIC column and does not search by it;
- the search box at the top does not match a CNIC;
- the report builder's "Guardian CNIC" column is empty (the report builder also keeps that
  column to the owner and principal, as before).

Nobody sees a CNIC printed under a name in the search box any more: a CNIC typed in full finds
the parent and shows the phone number.

A parent reads their own guardian record only. They no longer see the other parent's record
(phone, email, CNIC) or any other family's. A librarian and an HR manager read no guardian
records. Teachers, the nurse and the other staff roles still read a guardian's name and phone for
the students of their campus.

## Pay history in the audit log

The audit log is read by the owner, the principal and Seena support. The history of salary, bank
account, loan, payroll and final-settlement records is now for the owner and support only. A
principal still reads the rest of the log for their campuses. The audit export follows the same
rule: a principal's export of those tables is empty.

The tables are listed in `audit_owner_only_table`. To close another table's history to
principals, add its name there.

## For developers

`guardian.cnic`, `guardian.cnic_digits` and `family_group.father_cnic` cannot be selected through
the API by any signed-in user; every other column is granted one by one. Read a CNIC with:

- `app.fn_guardian_cnic(guardian_id)`: one guardian's CNIC, or nothing if the caller may not see it;
- `public.family_group_identity()`: the father's CNIC of each family;
- `public.guardian_ids_by_cnic(text)`: the guardians with exactly this CNIC.

A new column on `guardian` or `family_group` needs its own grant in the migration that adds it,

    grant select (new_column) on public.guardian to authenticated;

or every screen that selects it is refused. `supabase/tests/database/audit_family_privacy.test.sql`
fails until the grant is there. `select *` on either table through the API is refused for the
same reason: name the columns.
