import { describe, expect, it } from 'vitest';
import { isPkMobile, toMobileE164 } from './phone';

describe('toMobileE164', () => {
  it('reads a Pakistani mobile in its usual spellings', () => {
    expect(toMobileE164('0300 1234567')).toBe('+923001234567');
    expect(toMobileE164('3001234567')).toBe('+923001234567');
    expect(toMobileE164('+92-300-1234567')).toBe('+923001234567');
  });

  it('accepts a number from abroad written with + or 00 and its country code', () => {
    expect(toMobileE164('+971 50 123 4567')).toBe('+971501234567');
    expect(toMobileE164('0044 7700 900123')).toBe('+447700900123');
    expect(toMobileE164('+1 (415) 555-0100')).toBe('+14155550100');
  });

  it('refuses what it cannot place in a country', () => {
    expect(toMobileE164('971501234567')).toBeNull();
    expect(toMobileE164('12345')).toBeNull();
    expect(toMobileE164('+92 300 123')).toBeNull();
    expect(toMobileE164('+0123456789')).toBeNull();
    expect(toMobileE164('')).toBeNull();
  });
});

describe('isPkMobile', () => {
  it('tells the numbers the school SMS route reaches from the rest', () => {
    expect(isPkMobile('+923001234567')).toBe(true);
    expect(isPkMobile('+971501234567')).toBe(false);
    expect(isPkMobile(null)).toBe(false);
  });
});
