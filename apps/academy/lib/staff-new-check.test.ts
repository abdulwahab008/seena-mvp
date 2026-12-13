import { describe, expect, it } from 'vitest';
import { checkNewStaff, firstProblem, type NewStaffValues } from './staff-new-check';

const ok: NewStaffValues = {
  fullName: 'Nadia Hussain',
  idDocType: 'cnic',
  cnic: '35201-1234567-1',
  passportNo: '',
  dob: '1990-03-12',
  doj: '2025-08-01',
  mobile: '0300-1112233',
  email: '',
  emailUsed: true,
};
const TODAY = '2026-12-11';

describe('the Add staff checks', () => {
  it('passes a complete form', () => {
    expect(checkNewStaff(ok, TODAY)).toEqual({});
  });

  it('finds every problem at once, and the first in the order of the dialog', () => {
    const e = checkNewStaff({ ...ok, fullName: ' ', cnic: '35201-12', dob: '', mobile: '0300' }, TODAY);
    expect(Object.keys(e).sort()).toEqual(['cnic', 'dob', 'fullName', 'mobile']);
    expect(firstProblem(e)).toBe('fullName');
    expect(firstProblem({ mobile: 'x', dob: 'y' })).toBe('dob');
    expect(firstProblem({})).toBeNull();
  });

  it('asks for the passport number instead of the CNIC when the document is a passport', () => {
    expect(checkNewStaff({ ...ok, idDocType: 'passport', cnic: '' }, TODAY)).toEqual({ passportNo: 'Enter their passport number.' });
    expect(checkNewStaff({ ...ok, idDocType: 'passport', cnic: '', passportNo: 'PK1234567' }, TODAY)).toEqual({});
  });

  it('wants a birth date before today and a joining date after it', () => {
    expect(checkNewStaff({ ...ok, dob: TODAY }, TODAY).dob).toBe('The date of birth must be before today.');
    expect(checkNewStaff({ ...ok, doj: '1989-01-01' }, TODAY).doj).toBe('The joining date must be after the date of birth.');
    expect(checkNewStaff({ ...ok, doj: '' }, TODAY).doj).toBe('Enter the date they joined.');
    // Joining next month is fine.
    expect(checkNewStaff({ ...ok, doj: '2027-01-01' }, TODAY)).toEqual({});
  });

  it('checks an email only when one is typed and it will be used', () => {
    expect(checkNewStaff({ ...ok, email: 'nadia@' }, TODAY).email).toContain('Enter an email like');
    expect(checkNewStaff({ ...ok, email: 'nadia@school.edu.pk' }, TODAY)).toEqual({});
    expect(checkNewStaff({ ...ok, email: 'nadia@', emailUsed: false }, TODAY)).toEqual({});
  });
});
