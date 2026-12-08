import { describe, expect, it } from 'vitest';
import { staffUsername } from './staff-username';

describe('staffUsername', () => {
  it('is the first real name, with the surname when there is one', () => {
    expect(staffUsername('Abdul Wahab')).toBe('abdulwahab');
    expect(staffUsername('Abdul hanan')).toBe('abdulhanan');
    expect(staffUsername('Ghulam Abbas Khan')).toBe('ghulamabbas.khan');
    expect(staffUsername('Muhammad Ali')).toBe('ali');
    expect(staffUsername('Muhammad Ali Khan')).toBe('ali.khan');
    expect(staffUsername('Syeda Fatima Zahra')).toBe('fatima.zahra');
    expect(staffUsername('عائشہ')).toBe('staff');
    expect(staffUsername('Muhammad')).toBe('muhammad');
    expect(staffUsername('Mr Bo')).toBe('staff');
  });

  it('always meets the username rule', () => {
    for (const name of ['A B', 'Dr. O’Neil-Smith', 'Mr M', 'Averyveryveryverylongfirstname Khan']) {
      expect(staffUsername(name)).toMatch(/^[a-z0-9][a-z0-9._-]{2,31}$/);
    }
  });
});
