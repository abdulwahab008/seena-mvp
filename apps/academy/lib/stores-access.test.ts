import { describe, expect, it } from 'vitest';
import { canKeepStock, canMoveStock, canSellAtCounter } from './stores-access';

// The same lists as the database functions (supabase/tests/database/audit_storekeeper_and_warden.test.sql).
describe('who is offered the stock and counter forms', () => {
  it('offers stock keeping to the storekeeper, the librarian, the accountant and the owner', () => {
    for (const role of ['storekeeper', 'librarian', 'accountant', 'owner', 'super_admin']) expect(canKeepStock(role), role).toBe(true);
    for (const role of ['principal', 'vice_principal', 'admissions_officer', 'subject_teacher', 'parent', '', undefined, null]) expect(canKeepStock(role), String(role)).toBe(false);
  });

  it('keeps moving stock between stores from the librarian', () => {
    expect(canMoveStock('storekeeper')).toBe(true);
    expect(canMoveStock('accountant')).toBe(true);
    expect(canMoveStock('librarian')).toBe(false);
    expect(canMoveStock('principal')).toBe(false);
  });

  it('offers the counter to the storekeeper, the admissions officer and the accountant', () => {
    for (const role of ['storekeeper', 'admissions_officer', 'accountant', 'owner', 'super_admin']) expect(canSellAtCounter(role), role).toBe(true);
    for (const role of ['librarian', 'principal', 'vice_principal', 'receptionist', undefined]) expect(canSellAtCounter(role), String(role)).toBe(false);
  });
});
