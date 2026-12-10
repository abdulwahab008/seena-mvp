import { describe, expect, it } from 'vitest';
import { canReadGuardianIdentity } from './guardian-identity';

describe('who reads a parent CNIC', () => {
  it('lets leadership, the front office and the accountant read it', () => {
    for (const role of ['super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'accountant', 'receptionist']) {
      expect(canReadGuardianIdentity(role)).toBe(true);
    }
  });

  it('keeps it from teachers, other staff, parents and students', () => {
    for (const role of ['subject_teacher', 'class_teacher', 'exam_controller', 'head_of_department', 'librarian', 'hr_manager', 'nurse', 'transport_manager', 'parent', 'student', 'none', '', null, undefined]) {
      expect(canReadGuardianIdentity(role)).toBe(false);
    }
  });
});
