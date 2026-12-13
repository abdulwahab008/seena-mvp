import { describe, expect, it } from 'vitest';
import { isolate, localeFor, t, tCode } from './messages';

describe('tCode', () => {
  it('gives the label for a stored code in the chosen language', () => {
    expect(tCode('en', 'att.status', 'half_day')).toBe('Half Day');
    expect(tCode('ur', 'att.status', 'present')).toBe('حاضر');
    expect(tCode('ur', 'hw.feedback', 'needs_improvement')).toBe('بہتری کی ضرورت ہے');
  });

  it('shows a code it does not know as readable words, never as a blank or a raw key', () => {
    expect(tCode('ur', 'tickets.status', 'awaiting_parent')).toBe('awaiting parent');
    expect(tCode('en', 'calendar.type', 'open_day')).toBe('open day');
  });

  it('is empty for no code', () => {
    expect(tCode('en', 'hw.status', null)).toBe('');
    expect(tCode('ur', 'hw.status', undefined)).toBe('');
  });
});

describe('localeFor', () => {
  it('names months and days in Urdu but keeps Latin figures, which bank tellers read off paper', () => {
    const text = new Date(2026, 11, 10).toLocaleDateString(localeFor('ur'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    expect(text).toContain('دسمبر');
    expect(text).toMatch(/2026/);
    expect(text).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('is English for English', () => {
    expect(new Date(2026, 11, 10).toLocaleDateString(localeFor('en'), { month: 'long', year: 'numeric' })).toBe('December 2026');
  });
});

describe('values set inside Urdu sentences', () => {
  it('are wrapped so a date or number after Urdu letters is not rearranged by the browser', () => {
    const due = t('ur', 'hw.due', { date: '2026-12-10' });
    expect(due).toBe(`آخری تاریخ ${isolate('2026-12-10')}`);
    // Invisible marks only: with them removed the sentence is the plain one.
    expect(due.replace(/[⁨⁩]/g, '')).toBe('آخری تاریخ 2026-12-10');
  });

  it('are left exactly as they are in English', () => {
    expect(t('en', 'hw.due', { date: '2026-12-10' })).toBe('Due 2026-12-10');
  });

  it('still shows a missing value as its placeholder', () => {
    expect(t('ur', 'fees.payWith', { amount: 'PKR 1' })).toContain('{gateway}');
  });
});
