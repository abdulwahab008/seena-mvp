import { describe, expect, it } from 'vitest';
import { STAFF_ROLE_OPTIONS, canGrantRole, canNoteRole, isRoleRefusal, rolesToGrant, rolesToNote } from './staff-roles';

const values = (options: readonly { value: string }[]) => options.map((o) => o.value);

// These mirror app.fn_can_grant_role and app.fn_can_preset_login_role; the database tests
// (audit_security_guard.test.sql) hold the same table, so a change to one must be made in both.
describe('who may hand out a role', () => {
  it('lets a super admin hand out every staff role', () => {
    expect(values(rolesToGrant('super_admin'))).toEqual(values(STAFF_ROLE_OPTIONS));
  });

  it('stops the owner at super admin and the principal at owner', () => {
    expect(canGrantRole('owner', 'principal')).toBe(true);
    expect(canGrantRole('owner', 'super_admin')).toBe(false);
    expect(canGrantRole('principal', 'vice_principal')).toBe(true);
    expect(canGrantRole('principal', 'principal')).toBe(true);
    expect(canGrantRole('principal', 'owner')).toBe(false);
    expect(canGrantRole('principal', 'super_admin')).toBe(false);
  });

  it('lets nobody else hand out a login', () => {
    for (const actor of ['hr_manager', 'vice_principal', 'accountant', 'class_teacher', 'parent', 'student', 'none', '']) {
      expect(rolesToGrant(actor)).toEqual([]);
    }
  });

  it('never hands out a portal role', () => {
    for (const target of ['parent', 'student', 'none']) expect(canGrantRole('super_admin', target)).toBe(false);
  });
});

describe('who may note the role a future login will get', () => {
  it('lets HR note an ordinary role but not one that runs the school', () => {
    expect(canNoteRole('hr_manager', 'subject_teacher')).toBe(true);
    expect(canNoteRole('hr_manager', 'accountant')).toBe(true);
    expect(canNoteRole('hr_manager', 'hr_manager')).toBe(true);
    expect(canNoteRole('hr_manager', 'principal')).toBe(false);
    expect(canNoteRole('hr_manager', 'owner')).toBe(false);
    expect(canNoteRole('hr_manager', 'super_admin')).toBe(false);
    expect(values(rolesToNote('hr_manager'))).not.toContain('principal');
    expect(values(rolesToNote('hr_manager'))).not.toContain('super_admin');
    expect(values(rolesToNote('hr_manager'))).toContain('vice_principal');
  });

  it('gives the people who can hand a role out the same list for noting it', () => {
    expect(values(rolesToNote('super_admin'))).toEqual(values(STAFF_ROLE_OPTIONS));
    expect(values(rolesToNote('principal'))).toEqual(values(rolesToGrant('principal')));
    expect(values(rolesToNote('owner'))).toEqual(values(rolesToGrant('owner')));
  });

  it('offers a parent or student nothing', () => {
    expect(rolesToNote('parent')).toEqual([]);
    expect(rolesToNote('student')).toEqual([]);
    expect(rolesToNote('none')).toEqual([]);
  });
});

describe('recognising the refusal', () => {
  it('tells a refused role from any other refusal', () => {
    expect(isRoleRefusal({ message: 'FORBIDDEN', details: 'your role cannot grant that role' })).toBe(true);
    expect(isRoleRefusal({ message: 'FORBIDDEN', details: null })).toBe(false);
    expect(isRoleRefusal({ message: 'STAFF_NOT_FOUND', details: 'your role cannot grant that role' })).toBe(false);
  });
});
