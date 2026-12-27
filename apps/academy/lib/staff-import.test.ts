import { describe, it, expect } from 'vitest';
import { buildStaffImportTemplateCsv, mapStaffHeader, markExistingStaff, toIsoDate, validateStaffRows, STAFF_IMPORT_COLUMNS } from './staff-import';

describe('staff import', () => {
  it('reads day-first and ISO dates, and refuses impossible ones', () => {
    expect(toIsoDate('15/03/1992')).toBe('1992-03-15');
    expect(toIsoDate('1-4-2024')).toBe('2024-04-01');
    expect(toIsoDate('2024-04-01')).toBe('2024-04-01');
    expect(toIsoDate('31/02/2024')).toBeNull();
    expect(toIsoDate('March 2024')).toBeNull();
  });

  it('accepts a good row and names every problem in a bad one', () => {
    const header = mapStaffHeader([...STAFF_IMPORT_COLUMNS].map((c) => c.toUpperCase()));
    expect(header.ok).toBe(true);
    if (!header.ok) return;
    const rows = validateStaffRows(
      [
        ['Ayesha Khan', 'F', '3520211112222', '15/03/1992', '01/04/2024', '0300-1234567', 'Teacher', 'sci', '', ' Ayesha@Gmail.com '],
        ['Bilal', 'Boy', '35202-1111222-2', '01/01/2020', '01/01/2019', '123', 'Techer', 'Sports', 'Weekly', 'not-an-email'],
        ['', '', '', '', '', '', '', '', ''],
      ],
      header.index,
      [{ id: 'dep-1', code: 'SCI', name_en: 'Science' }],
      '2026-12-03',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.values).toEqual({
      fullName: 'Ayesha Khan',
      gender: 'female',
      cnic: '35202-1111222-2',
      dob: '1992-03-15',
      doj: '2024-04-01',
      mobile: '0300-1234567',
      role: 'subject_teacher',
      departmentId: 'dep-1',
      contractType: 'permanent',
      email: 'ayesha@gmail.com',
      salaryPaisa: null,
    });
    expect(rows[1]!.values).toBeNull();
    expect(rows[1]!.errors).toEqual([
      'Gender should be Male or Female.',
      'Same CNIC as row 2.',
      'Date of birth makes them younger than 16.',
      'Date of joining is before the date of birth.',
      'Mobile should be like 0300-1234567.',
      'Role "Techer" is not one the app knows. Use one from the guide above, e.g. Teacher, Class Teacher, Accountant, or leave it empty.',
      'Department "Sports" does not exist yet. Add it under Staff → Departments, or leave it empty.',
      'Contract type should be Permanent, Contract or Visiting.',
      'Email does not look right. Leave it empty to give a username instead.',
    ]);
  });

  it('takes a missing role and a salary, and flags people who look repeated', () => {
    const header = mapStaffHeader([...STAFF_IMPORT_COLUMNS]);
    if (!header.ok) throw new Error(header.message);
    const rows = validateStaffRows(
      [
        ['Samreen', 'Female', '35201-1234567-1', '19/03/1992', '05/04/2024', '0300-1234575', '', '', 'Permanent', '', 'Rs 45,000'],
        ['Samreen', 'F', '35201-1234567-2', '19/03/1992', '05/04/2024', '+92 300 1234575', 'Teacher', '', '', '', '38000'],
        ['Talat', 'F', '35201-1234567-3', '17/03/1992', '03/04/2024', '0300-1234573', '', '', '', 'talat@gmail.com', 'lots'],
      ],
      header.index,
      [],
      '2026-12-04',
    );
    expect(rows[0]!.values).toMatchObject({ role: null, salaryPaisa: 4_500_000 });
    expect(rows[0]!.warnings).toEqual(['Role not set. They are added; choose their role later to give them a login.']);
    expect(rows[1]!.values).toMatchObject({ role: 'subject_teacher', salaryPaisa: 3_800_000 });
    expect(rows[1]!.warnings).toEqual(['Same mobile as row 2.', 'Same name and date of birth as row 2. Is this the same person?']);
    expect(rows[2]!.values).toBeNull();
    expect(rows[2]!.errors).toEqual(['Give a role to send an invitation, or leave Email empty.', 'Basic salary should be a monthly amount in rupees, like 45000.']);

    const marked = markExistingStaff(rows, { cnics: ['35201-1234567-1'], mobiles: ['+92 300 1234575'] });
    expect(marked[0]!.values).toBeNull();
    expect(marked[0]!.errors).toContain('Already on staff (same CNIC).');
    expect(marked[1]!.warnings).toContain('This mobile is already on a staff record.');
  });

  it('reads roles the way schools write them, and refuses the template example rows', () => {
    const header = mapStaffHeader([...STAFF_IMPORT_COLUMNS]);
    if (!header.ok) throw new Error(header.message);
    const roles = ['Exams Controller', 'exam-controller', 'Vice-Principal', 'VP', 'Head Teacher', 'Admission Officer', 'H.R. Manager', 'Class Teachers', 'Nurses'];
    const rows = validateStaffRows(
      roles.map((r, i) => [`Person ${i}`, 'F', `35202-50000${String(i).padStart(2, '0')}-1`, '15/03/1990', '01/04/2024', `0300-12345${String(i).padStart(2, '0')}`, r]),
      header.index,
      [],
      '2026-12-05',
    );
    expect(rows.map((r) => r.values?.role)).toEqual(['exam_controller', 'exam_controller', 'vice_principal', 'vice_principal', 'principal', 'admissions_officer', 'hr_manager', 'class_teacher', 'nurse']);

    // The two roles added for the shop and the hostel (audit HR-15), as schools write them.
    const added = ['Storekeeper', 'Store Keeper', 'Store In-charge', 'Shopkeeper', 'Hostel Warden', 'Warden', 'Hostel Incharge'];
    const addedRows = validateStaffRows(
      added.map((r, i) => [`Keeper ${i}`, 'M', `35202-60000${String(i).padStart(2, '0')}-1`, '15/03/1990', '01/04/2024', `0300-22345${String(i).padStart(2, '0')}`, r]),
      header.index,
      [],
      '2026-12-05',
    );
    expect(addedRows.map((r) => r.values?.role)).toEqual(['storekeeper', 'storekeeper', 'storekeeper', 'storekeeper', 'hostel_warden', 'hostel_warden', 'hostel_warden']);

    const template = buildStaffImportTemplateCsv().trim().split('\n').slice(1).map((l) => l.split(','));
    const examples = validateStaffRows(template, header.index, [], '2026-12-05');
    expect(examples.every((r) => r.values === null && r.errors.some((e) => e.startsWith("This is the template's example CNIC")))).toBe(true);
  });

  it('names the columns a file is missing', () => {
    const r = mapStaffHeader(['Name', 'CNIC']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('Gender, Date of birth, Date of joining, Mobile, Role');
  });
});
