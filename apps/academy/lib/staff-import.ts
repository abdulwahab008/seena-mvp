import { toCsv } from '@/lib/csv';
import { z } from 'zod';
import { STAFF_ROLE_OPTIONS, type StaffRole } from '@/lib/staff-roles';

export const STAFF_IMPORT_COLUMNS = ['Name', 'Gender', 'CNIC', 'Date of birth', 'Date of joining', 'Mobile', 'Role', 'Department', 'Contract type', 'Email', 'Basic salary'] as const;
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
    role: StaffRole | null;
    departmentId: string;
    contractType: 'permanent' | 'contractual' | 'visiting';
    email: string;
    salaryPaisa: number | null;
  } | null;
  errors: string[];
  /** Worth a look, but not a reason to skip the row: two people can share a name or a phone. */
  warnings: string[];
};

// A whole-school import never hands out super admin; that stays a deliberate, single choice.
export const IMPORT_ROLES = STAFF_ROLE_OPTIONS.filter((o) => o.value !== 'super_admin');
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
  storekeeper: 'storekeeper',
  'hostel warden': 'hostel_warden',
  nurse: 'nurse',
  // How schools also write them.
  vp: 'vice_principal',
  'deputy principal': 'vice_principal',
  'head teacher': 'principal',
  headmaster: 'principal',
  headmistress: 'principal',
  'head of dept': 'head_of_department',
  'examination controller': 'exam_controller',
  'controller of examination': 'exam_controller',
  hr: 'hr_manager',
  'hr officer': 'hr_manager',
  'human resource manager': 'hr_manager',
  'front desk': 'receptionist',
  account: 'accountant',
  'account officer': 'accountant',
  'transport incharge': 'transport_manager',
  'transport in charge': 'transport_manager',
  'library incharge': 'librarian',
  'store keeper': 'storekeeper',
  'store incharge': 'storekeeper',
  'store in charge': 'storekeeper',
  shopkeeper: 'storekeeper',
  warden: 'hostel_warden',
  'hostel incharge': 'hostel_warden',
  'hostel in charge': 'hostel_warden',
};

/** "Exams Controller", "exam-controller" and "Exam Controller" read the same: no punctuation, no plural s. */
function roleKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[-_/]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');
}

const ROLE_LOOKUP = new Map<string, StaffRole>([
  ...IMPORT_ROLES.flatMap((o) => [[roleKey(o.label), o.value] as const, [roleKey(o.value), o.value] as const]),
  ...Object.entries(ROLE_WORDS).map(([k, v]) => [roleKey(k), v] as const),
]);

// The template's own example rows. A file that still has them would add two people who do not exist.
const EXAMPLE_CNICS = new Set(['35202-1234567-8', '35202-7654321-9']);

/** The server checks rows again, since they come back from the browser between preview and import. */
export const staffImportValuesSchema = z.object({
  fullName: z.string().trim().min(2).max(200),
  gender: z.enum(['male', 'female', 'other']),
  cnic: z.string().regex(/^\d{5}-\d{7}-\d$/),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  doj: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mobile: z.string().trim().min(10).max(25),
  role: z.enum(IMPORT_ROLES.map((o) => o.value) as [StaffRole, ...StaffRole[]]).nullable(),
  departmentId: z.string().uuid().or(z.literal('')),
  contractType: z.enum(['permanent', 'contractual', 'visiting']),
  email: z.string().trim().toLowerCase().email().or(z.literal('')),
  salaryPaisa: z.number().int().positive().max(100_000_000_00).nullable(),
});

export function buildStaffImportTemplateCsv() {
  return toCsv(
    [...STAFF_IMPORT_COLUMNS],
    [
      ['Ayesha Khan', 'Female', '35202-1234567-8', '15/03/1992', '01/04/2024', '0300-1234567', 'Teacher', '', 'Permanent', 'ayesha@gmail.com', '45000'],
      ['Bilal Ahmed', 'Male', '35202-7654321-9', '02/11/1988', '01/04/2024', '0301-7654321', 'Accountant', '', 'Permanent', '', '38000'],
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
  const seenMobile = new Map<string, number>();
  const seenPerson = new Map<string, number>();
  const cell = (row: string[], col: string) => (index[col] === undefined ? '' : (row[index[col]!] ?? '').trim());
  const latestDob = `${Number(today.slice(0, 4)) - 16}${today.slice(4)}`;

  return matrix
    .map((row, i) => ({ row, rowNo: i + 2 }))
    .filter(({ row }) => row.some((c) => c.trim() !== ''))
    .map(({ row, rowNo }) => {
      const errors: string[] = [];
      const warnings: string[] = [];
      const fullName = cell(row, 'Name');
      if (fullName.length < 2) errors.push('Name is missing.');

      const g = norm(cell(row, 'Gender'));
      const gender = g === 'male' || g === 'm' ? 'male' : g === 'female' || g === 'f' ? 'female' : g === 'other' ? 'other' : null;
      if (!gender) errors.push('Gender should be Male or Female.');

      const digits = cell(row, 'CNIC').replace(/\D/g, '');
      const cnic = digits.length === 13 ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}` : '';
      if (!cnic) errors.push('CNIC should have 13 digits, like 35202-1234567-8.');
      else if (EXAMPLE_CNICS.has(cnic)) errors.push("This is the template's example CNIC. Delete the row if it is the example, or put this person's real CNIC.");
      else if (seenCnic.has(cnic)) errors.push(`Same CNIC as row ${seenCnic.get(cnic)}.`);
      else seenCnic.set(cnic, rowNo);

      const dob = toIsoDate(cell(row, 'Date of birth'));
      const doj = toIsoDate(cell(row, 'Date of joining'));
      if (!dob) errors.push('Date of birth should look like 15/03/1992.');
      else if (dob > latestDob) errors.push('Date of birth makes them younger than 16.');
      if (!doj) errors.push('Date of joining should look like 01/04/2024.');
      else if (dob && doj <= dob) errors.push('Date of joining is before the date of birth.');

      const mobile = cell(row, 'Mobile');
      const mobileKey = mobile.replace(/\D/g, '').slice(-10);
      if (mobileKey.length < 10) errors.push('Mobile should be like 0300-1234567.');
      else if (seenMobile.has(mobileKey)) warnings.push(`Same mobile as row ${seenMobile.get(mobileKey)}.`);
      else seenMobile.set(mobileKey, rowNo);

      const personKey = `${norm(fullName)}|${dob}`;
      if (fullName && dob && seenPerson.has(personKey)) warnings.push(`Same name and date of birth as row ${seenPerson.get(personKey)}. Is this the same person?`);
      else if (fullName && dob) seenPerson.set(personKey, rowNo);

      const r = norm(cell(row, 'Role'));
      const role = r ? ROLE_LOOKUP.get(roleKey(r)) : null;
      if (r && !role) errors.push(`Role "${cell(row, 'Role')}" is not one the app knows. Use one from the guide above, e.g. Teacher, Class Teacher, Accountant, or leave it empty.`);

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
      if (email && !r) errors.push('Give a role to send an invitation, or leave Email empty.');
      if (!r) warnings.push('Role not set. They are added; choose their role later to give them a login.');

      const salaryRaw = cell(row, 'Basic salary').replace(/rs\.?|pkr|,|\s/gi, '');
      const salary = salaryRaw ? Number(salaryRaw) : null;
      if (salary !== null && !(salary > 0 && salary < 100_000_000)) errors.push('Basic salary should be a monthly amount in rupees, like 45000.');

      return {
        rowNo,
        name: fullName,
        errors,
        warnings,
        values:
          errors.length === 0
            ? { fullName, gender: gender!, cnic, dob: dob!, doj: doj!, mobile, role: role ?? null, departmentId: department?.id ?? '', contractType: contractType!, email, salaryPaisa: salary === null ? null : Math.round(salary * 100) }
            : null,
      };
    });
}

/** Marks rows whose CNIC is already on staff (skipped) or whose mobile is (a warning), as the server reported. */
export function markExistingStaff(rows: StaffImportRow[], existing: { cnics: string[]; mobiles: string[] }): StaffImportRow[] {
  const cnics = new Set(existing.cnics);
  const mobiles = new Set(existing.mobiles);
  return rows.map((r) => {
    if (!r.values) return r;
    if (cnics.has(r.values.cnic)) return { ...r, values: null, errors: [...r.errors, 'Already on staff (same CNIC).'] };
    if (mobiles.has(r.values.mobile)) return { ...r, warnings: [...r.warnings, 'This mobile is already on a staff record.'] };
    return r;
  });
}
