import { describe, it, expect } from 'vitest';
import { mapStaffHeader, toIsoDate, validateStaffRows, STAFF_IMPORT_COLUMNS } from './staff-import';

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
        ['Ayesha Khan', 'F', '3520212345678', '15/03/1992', '01/04/2024', '0300-1234567', 'Teacher', 'sci', ''],
        ['Bilal', 'Boy', '35202-1234567-8', '01/01/2020', '01/01/2019', '123', 'Techer', 'Sports', 'Weekly'],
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
      cnic: '35202-1234567-8',
      dob: '1992-03-15',
      doj: '2024-04-01',
      mobile: '0300-1234567',
      role: 'subject_teacher',
      departmentId: 'dep-1',
      contractType: 'permanent',
    });
    expect(rows[1]!.values).toBeNull();
    expect(rows[1]!.errors).toEqual([
      'Gender should be Male or Female.',
      'Same CNIC as row 2.',
      'Date of birth makes them younger than 16.',
      'Date of joining is before the date of birth.',
      'Mobile should be like 0300-1234567.',
      'Role "Techer" is not one the app knows, e.g. Teacher, Class Teacher, Accountant.',
      'Department "Sports" does not exist yet. Add it under Staff → Departments, or leave it empty.',
      'Contract type should be Permanent, Contract or Visiting.',
    ]);
  });

  it('names the columns a file is missing', () => {
    const r = mapStaffHeader(['Name', 'CNIC']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('Gender, Date of birth, Date of joining, Mobile, Role');
  });
});
