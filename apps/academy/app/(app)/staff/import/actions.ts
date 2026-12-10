'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { parseCsv } from '@/lib/student-import';
import { todayPk } from '@/lib/dates';
import { deliverInvitation } from '@/lib/staff-invite';
import { createStaffLoginFor, type LoginSlip } from '@/lib/staff-login';
import { isRoleRefusal } from '@/lib/staff-roles';
import { getCurrentActor } from '@/lib/hr/current-role';
import { MAX_STAFF_IMPORT_ROWS, markExistingStaff, mapStaffHeader, staffImportValuesSchema, validateStaffRows, type StaffImportRow } from '@/lib/staff-import';

const MAX_FILE_SIZE = 2 * 1024 * 1024;
const DEFAULT_NOTICE_DAYS = 30;

/** Reads the file and checks every row. Saves nothing. */
export async function checkStaffImport(formData: FormData): Promise<{ error: string | null; rows?: StaffImportRow[] }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a CSV file.' };
  if (file.size > MAX_FILE_SIZE) return { error: 'The file is larger than 2 MB.' };
  if (!/\.csv$/i.test(file.name)) return { error: 'Save the sheet as CSV first: in Excel, File → Save As → CSV.' };

  const matrix = parseCsv(await file.text());
  if (matrix.length < 2) return { error: 'The file has no staff rows under the header.' };
  const header = mapStaffHeader(matrix[0]!);
  if (!header.ok) return { error: header.message };
  if (matrix.length - 1 > MAX_STAFF_IMPORT_ROWS) return { error: `Import at most ${MAX_STAFF_IMPORT_ROWS} staff at a time.` };

  const supabase = await supabaseServer();
  const { data: departments } = await supabase.from('department').select('id, code, name_en');
  const rows = validateStaffRows(matrix.slice(1), header.index, departments ?? [], todayPk());
  const ready = rows.flatMap((r) => (r.values ? [r.values] : []));
  const { data: existing, error } = await supabase.rpc('staff_import_conflicts', { p_cnics: ready.map((v) => v.cnic), p_mobiles: ready.map((v) => v.mobile) });
  if (error) return { error: error.message.includes('FORBIDDEN') ? 'You do not have permission to register staff.' : 'Could not check the file. Try again.' };
  return { error: null, rows: markExistingStaff(rows, existing as { cnics: string[]; mobiles: string[] }) };
}

export type ImportedInvite = { name: string; email: string; link: string; emailed: boolean };
export type ImportResult = {
  error: string | null;
  created?: number;
  failed?: { rowNo: number; name: string; error: string }[];
  slips?: LoginSlip[];
  invites?: ImportedInvite[];
  /** Added, but something is left for later: no role yet, or the salary not saved. */
  notes?: { rowNo: number; name: string; note: string }[];
};

/**
 * Registers each checked row, the same way the Register Staff form does. A row with an email gets a login
 * invitation; with giveLogins, a row without one gets a username and temporary password.
 */
// ponytail: one row at a time; a 500-row import with logins can run past a short server timeout, batch it if that bites.
export async function importStaff(campusId: string, rows: StaffImportRow[], giveLogins = false): Promise<ImportResult> {
  const ready = rows.filter((r) => r.values);
  if (!campusId || ready.length === 0) return { error: 'There are no rows ready to import.' };
  if (ready.length > MAX_STAFF_IMPORT_ROWS) return { error: `Import at most ${MAX_STAFF_IMPORT_ROWS} staff at a time.` };

  const supabase = await supabaseServer();
  let created = 0;
  const failed: { rowNo: number; name: string; error: string }[] = [];
  const slips: LoginSlip[] = [];
  const invites: ImportedInvite[] = [];
  const notes: { rowNo: number; name: string; note: string }[] = [];
  const actor = await getCurrentActor();
  for (const { rowNo, name, values } of ready) {
    const checked = staffImportValuesSchema.safeParse(values);
    if (!checked.success) {
      failed.push({ rowNo, name, error: 'This row changed after it was checked. Check the file again.' });
      continue;
    }
    const v = checked.data;
    const { data, error } = await supabase.rpc('register_staff_member', {
      p_campus_id: campusId,
      p_full_name: v.fullName,
      p_gender: v.gender,
      p_id_document_type: 'cnic',
      p_cnic: v.cnic,
      p_dob: v.dob,
      p_doj: v.doj,
      p_mobile: v.mobile,
      p_role: v.role,
      p_contract_type: v.contractType,
      p_department_id: v.departmentId || undefined,
    });
    if (!error) {
      created++;
      const staffId = (data as { staff_id: string }).staff_id;
      if (v.salaryPaisa && actor) {
        const { error: salaryError } = await supabase
          .from('employee_salary_structure')
          .insert({ tenant_id: actor.tenantId, campus_id: campusId, staff_id: staffId, validity: `[${v.doj},)`, basic_paisa: v.salaryPaisa, created_by: actor.userId });
        if (salaryError) notes.push({ rowNo, name, note: salaryError.message.includes('row-level security') ? 'Salary not saved: only the owner or HR manager can set salaries.' : 'Salary not saved. Add it under Payroll.' });
        else {
          // The contract card on their profile, which the final settlement and security deposit read.
          const { error: contractError } = await supabase.rpc('create_staff_contract', {
            p_staff_id: staffId,
            p_contract_type: v.contractType === 'contractual' ? 'contract' : v.contractType,
            p_start_date: v.doj,
            p_gross_salary: v.salaryPaisa / 100,
            p_notice_period_days: DEFAULT_NOTICE_DAYS,
          });
          if (contractError) notes.push({ rowNo, name, note: 'Salary saved, but the contract was not. Add it on their profile.' });
        }
      }
      if (!v.role) notes.push({ rowNo, name, note: 'Role not set. Choose it on their profile or the Teachers page, then give them a login.' });
      else if (v.email) {
        // Not register_staff_member's own p_email: that links any existing account with the address.
        const { data: invitationId, error: inviteError } = await supabase.rpc('invite_staff_login', { p_staff_id: staffId, p_email: v.email, p_role: v.role });
        if (inviteError) failed.push({ rowNo, name, error: 'Added, but the login invitation could not be sent. Send it from their profile.' });
        else {
          const delivery = await deliverInvitation(invitationId);
          if (delivery) invites.push({ name, email: v.email, link: delivery.link, emailed: delivery.emailed });
        }
      } else if (giveLogins) {
        const r = await createStaffLoginFor(staffId);
        if (r.slip) slips.push(r.slip);
        else failed.push({ rowNo, name, error: `Added, but no login: ${r.error}` });
      }
    } else if (isRoleRefusal(error)) failed.push({ rowNo, name, error: 'Your role cannot choose the role on this row. Change it, or ask the principal or owner to add this person.' });
    else if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to register staff.', created, failed, slips, invites, notes };
    else failed.push({ rowNo, name, error: error.message.includes('CNIC_CONFLICT') ? 'Already on staff (same CNIC).' : 'Could not be saved. Try this row again.' });
  }
  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null, created, failed, slips, invites, notes };
}
