import { describe, expect, it } from 'vitest';
import { staffUsername } from './staff-username';

describe('staffUsername', () => {
  it('is the first real name and the employee number', () => {
    expect(staffUsername('Abdul Wahab', 'SA-MAIN-0014')).toBe('abdul014');
    expect(staffUsername('Muhammad Ali', 'SA-MAIN-0022')).toBe('ali022');
    expect(staffUsername('Syeda Fatima Zahra', 'SA-MAIN-1203')).toBe('fatima1203');
    expect(staffUsername('عائشہ', 'X-7')).toBe('staff007');
    expect(staffUsername('Muhammad', 'L1')).toBe('muhammad001');
  });

  it('always meets the username rule', () => {
    for (const name of ['A B', 'Dr. O’Neil-Smith', 'Mr M', 'Averyveryveryverylongfirstname Khan']) {
      expect(staffUsername(name, 'SA-MAIN-000099')).toMatch(/^[a-z0-9][a-z0-9._-]{2,31}$/);
    }
  });
});
