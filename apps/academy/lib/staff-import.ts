import { toCsv } from '@/lib/csv';
import { z } from 'zod';
import { STAFF_ROLE_OPTIONS, type StaffRole } from '@/lib/staff-roles';

export const STAFF_IMPORT_COLUMNS = ['Name', 'Gender', 'CNIC', 'Date of birth', 'Date of joining', 'Mobile', 'Role', 'Department', 'Contract type', 'Email'] as const;
export const MAX_STAFF_IMPORT_ROWS = 500;

export type StaffImportRow = {
  rowNo: number;
  name: string;
  values: {
    fullName: string;
    gender: 'male' | 'female' | 'other';
    cnic: string;
    dob: string;
    doj: string;
    mobile: string;
    role: StaffRole;
    departmentId: string;
    contractType: 'permanent' | 'contractual' | 'visiting';
    email: string;
  } | null;
  errors: string[];
};

// A whole-school import never hands out super admin; that stays a deliberate, single choice.
const IMPORT_ROLES = STAFF_ROLE_OPTIONS.filter((o) => o.value !== 'super_admin');
const ROLE_WORDS: Record<string, StaffRole> = {
  teacher: 'subject_teacher',
  'subject teacher': 'subject_teacher',
  'class teacher': 'class_teacher',
  hod: 'head_of_department',
  'head of department': 'head_of_department',
  principal: 'principal',
  'vice principal': 'vice_principal',
  accountant: 'accountant',
  receptionist: 'receptionist',
  'admissions officer': 'admissions_officer',
  'exam controller': 'exam_controller',
  'hr manager': 'hr_manager',
  librarian: 'librarian',
  'transport manager': 'transport_manager',
  nurse: 'nurse',
};

/** The server checks rows again, since they come back from the browser between preview and import. */
export const staffImportValuesSchema = z.object({
  fullName: z.string().trim().min(2).max(200),
  gender: z.enum(['male', 'female', 'other']),
  cnic: z.string().regex(/^\d{5}-\d{7}-\d$/),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  doj: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mobile: z.string().trim().min(10).max(25),
  role: z.enum(IMPORT_ROLES.map((o) => o.value) as [StaffRole, ...StaffRole[]]),
  departmentId: z.string().uuid().or(z.literal('')),
  contractType: z.enum(['permanent', 'contractual', 'visiting']),
  email: z.string().trim().toLowerCase().email().or(z.literal('')),
});

export function buildStaffImportTemplateCsv() {
  return toCsv(
    [...STAFF_IMPORT_COLUMNS],
    [
      ['Ayesha Khan', 'Female', '35202-1234567-8', '15/03/1992', '01/04/2024', '0300-1234567', 'Teacher', '', 'Permanent', 'ayesha@gmail.com'],
      ['Bilal Ahmed', 'Male', '35202-7654321-9', '02/11/1988', '01/04/2024', '0301-7654321', 'Accountant', '', 'Permanent', ''],
    ],
  );
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Matches the header row to the template's columns, in any order and any letter case. */
export function mapStaffHeader(header: string[]): { ok: true; index: Record<string, number> } | { ok: false; message: string } {
  const index: Record<string, number> = {};
  header.forEach((h, i) => {
    const col = STAFF_IMPORT_COLUMNS.find((c) => norm(c) === norm(h));
    if (col) index[col] = i;
  });
  const missing = STAFF_IMPORT_COLUMNS.slice(0, 7).filter((c) => index[c] === undefined);
  return missing.length ? { ok: false, message: `The file is missing these columns: ${missing.join(', ')}. Download the template and copy your data into it.` } : { ok: true, index };
}

/** 2024-04-01, 01/04/2024 or 01-04-2024 (day first, as written in Pakistan) to 2024-04-01. */
export function toIsoDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

export function validateStaffRows(
  matrix: string[][],
  index: Record<string, number>,
  departments: { id: string; code: string; name_en: string }[],
  today: string,
): StaffImportRow[] {
  const seenCnic = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  const cell = (row: string[], col: string) => (index[col] === undefined ? '' : (row[index[col]!] ?? '').trim());
  const latestDob = `${Number(today.slice(0, 4)) - 16}${today.slice(4)}`;

  return matrix
    .map((row, i) => ({ row, rowNo: i + 2 }))
    .filter(({ row }) => row.some((c) => c.trim() !== ''))
    .map(({ row, rowNo }) => {
      const errors: string[] = [];
      const fullName = cell(row, 'Name');
      if (fullName.length < 2) errors.push('Name is missing.');

      const g = norm(cell(row, 'Gender'));
      const gender = g === 'male' || g === 'm' ? 'male' : g === 'female' || g === 'f' ? 'female' : g === 'other' ? 'other' : null;
      if (!gender) errors.push('Gender should be Male or Female.');

      const digits = cell(row, 'CNIC').replace(/\D/g, '');
      const cnic = digits.length === 13 ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}` : '';
      if (!cnic) errors.push('CNIC should have 13 digits, like 35202-1234567-8.');
      else if (seenCnic.has(cnic)) errors.push(`Same CNIC as row ${seenCnic.get(cnic)}.`);
      else seenCnic.set(cnic, rowNo);

      const dob = toIsoDate(cell(row, 'Date of birth'));
      const doj = toIsoDate(cell(row, 'Date of joining'));
      if (!dob) errors.push('Date of birth should look like 15/03/1992.');
      else if (dob > latestDob) errors.push('Date of birth makes them younger than 16.');
      if (!doj) errors.push('Date of joining should look like 01/04/2024.');
      else if (dob && doj <= dob) errors.push('Date of joining is before the date of birth.');

      const mobile = cell(row, 'Mobile');
      if (mobile.replace(/\D/g, '').length < 10) errors.push('Mobile should be like 0300-1234567.');

      const r = norm(cell(row, 'Role'));
      const role = ROLE_WORDS[r] ?? IMPORT_ROLES.find((o) => norm(o.label) === r || o.value === r.replace(/ /g, '_'))?.value;
      if (!role) errors.push(`Role "${cell(row, 'Role') || '(empty)'}" is not one the app knows, e.g. Teacher, Class Teacher, Accountant.`);

      const dep = norm(cell(row, 'Department'));
      const department = dep ? departments.find((d) => norm(d.name_en) === dep || norm(d.code) === dep) : undefined;
      if (dep && !department) errors.push(`Department "${cell(row, 'Department')}" does not exist yet. Add it under Staff → Departments, or leave it empty.`);

      const c = norm(cell(row, 'Contract type'));
      const contractType = !c || c === 'permanent' ? 'permanent' : c === 'contract' || c === 'contractual' ? 'contractual' : c === 'visiting' ? 'visiting' : null;
      if (!contractType) errors.push('Contract type should be Permanent, Contract or Visiting.');

      const email = cell(row, 'Email').toLowerCase();
      if (email && !z.string().email().safeParse(email).success) errors.push('Email does not look right. Leave it empty to give a username instead.');
      else if (email && seenEmail.has(email)) errors.push(`Same email as row ${seenEmail.get(email)}.`);
      else if (email) seenEmail.set(email, rowNo);

      return {
        rowNo,
        name: fullName,
        errors,
        values:
          errors.length === 0
            ? { fullName, gender: gender!, cnic, dob: dob!, doj: doj!, mobile, role: role!, departmentId: department?.id ?? '', contractType: contractType!, email }
            : null,
      };
    });
}
