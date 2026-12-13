import { describe, expect, it } from 'vitest';
import { parseOptionalRupees, parsePercent, parseRupees } from './money';

describe('parseRupees', () => {
  it('reads whole rupees and paisa exactly', () => {
    expect(parseRupees('1500')).toBe(150000);
    expect(parseRupees('1234.57')).toBe(123457);
    expect(parseRupees('0.1')).toBe(10);
    expect(parseRupees('0.07')).toBe(7);
    expect(parseRupees(' 2,50,000.50 ')).toBe(25000050);
    expect(parseRupees(750)).toBe(75000);
  });

  it('is exact where multiplying by 100 is not', () => {
    // 8.2 * 100 is 819.9999999999999 and 1.15 * 100 is 114.99999999999999 in floating point.
    expect(parseRupees('8.2')).toBe(820);
    expect(parseRupees('1.15')).toBe(115);
    expect(parseRupees('4.35')).toBe(435);
    expect(parseRupees('9999999.99')).toBe(999999999);
  });

  it('accepts zero', () => {
    expect(parseRupees('0')).toBe(0);
    expect(parseRupees('0.00')).toBe(0);
  });

  it('refuses anything that is not a plain amount', () => {
    for (const bad of ['', ' ', '12abc', 'abc', '1e5', '-50', '+50', '10.005', '1.', '.5', '1 000', 'Rs 500', 'NaN', 'Infinity', '12345678901']) {
      expect(parseRupees(bad), bad).toBeNull();
    }
    expect(parseRupees(null)).toBeNull();
    expect(parseRupees(undefined)).toBeNull();
    expect(parseRupees(-5)).toBeNull();
    expect(parseRupees(Number.NaN)).toBeNull();
    expect(parseRupees(0.1 + 0.2)).toBeNull();
  });
});

describe('parseOptionalRupees', () => {
  it('treats an empty field as blank and still refuses junk', () => {
    expect(parseOptionalRupees('')).toBe(0);
    expect(parseOptionalRupees(null)).toBe(0);
    expect(parseOptionalRupees(undefined, -1)).toBe(-1);
    expect(parseOptionalRupees('12.5')).toBe(1250);
    expect(parseOptionalRupees('12abc')).toBeNull();
  });
});

describe('parsePercent', () => {
  it('reads 0 to 100 with up to two decimals', () => {
    expect(parsePercent('')).toBe(0);
    expect(parsePercent('0')).toBe(0);
    expect(parsePercent('12.5')).toBe(12.5);
    expect(parsePercent('100')).toBe(100);
  });

  it('refuses the rest', () => {
    for (const bad of ['100.01', '101', '-1', '5%', '1e1', '12.345', 'abc']) {
      expect(parsePercent(bad), bad).toBeNull();
    }
  });
});
