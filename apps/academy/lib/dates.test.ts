import { describe, expect, it } from 'vitest';
import { dayAfter, formatDatePk, formatDateTimePk, pkDateTimeInputToIso, toPkDate, toPkDateTimeInput } from './dates';

describe('toPkDate', () => {
  it('is already tomorrow in Karachi at 22:30 UTC', () => {
    expect(toPkDate(new Date('2026-11-05T22:30:00Z'))).toBe('2026-11-06');
  });
  it('is the same day after 19:00 UTC rolls back', () => {
    expect(toPkDate(new Date('2026-11-05T18:59:00Z'))).toBe('2026-11-05');
  });
});

describe('formatDatePk', () => {
  it('prints day, short month and year in Karachi time', () => {
    expect(formatDatePk('2026-11-05T22:30:00Z')).toBe('06 Nov 2026');
    expect(formatDateTimePk('2026-11-05T22:30:00Z')).toBe('06 Nov 2026, 03:30');
  });
});

// Audit CAL-01: the school calendar saved a typed time as UTC, so 09:00 was shown as 14:00.
describe('a date and time typed into a form', () => {
  it('is Pakistan time, whatever zone the server runs in', () => {
    expect(pkDateTimeInputToIso('2026-12-15T09:00')).toBe('2026-12-15T04:00:00.000Z');
    // Midnight in Pakistan is still the day before in UTC.
    expect(pkDateTimeInputToIso('2026-12-25T00:00')).toBe('2026-12-24T19:00:00.000Z');
  });
  it('comes back as it was typed', () => {
    for (const typed of ['2026-12-15T09:00', '2026-12-25T00:00', '2026-12-31T23:59', '2027-03-01T04:59']) {
      expect(toPkDateTimeInput(pkDateTimeInputToIso(typed)!)).toBe(typed);
    }
  });
  it('refuses anything that is not a date and time', () => {
    expect(pkDateTimeInputToIso('')).toBeNull();
    expect(pkDateTimeInputToIso(undefined)).toBeNull();
    expect(pkDateTimeInputToIso('2026-12-15')).toBeNull();
    expect(pkDateTimeInputToIso('2026-13-45T99:99')).toBeNull();
    expect(pkDateTimeInputToIso('2026-12-15T09:00:00Z')).toBeNull();
  });
});

describe('dayAfter', () => {
  it('rolls over a month and a year', () => {
    expect(dayAfter('2026-12-15')).toBe('2026-12-16');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });
});
