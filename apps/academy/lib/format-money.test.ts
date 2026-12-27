import { describe, expect, it } from 'vitest';
import { formatPct, formatPkr, formatPkrCompact, formatRupees } from './format-money';

describe('formatPkrCompact', () => {
  it.each([
    [180000000, 'PKR 18.00 L'],
    [420000000, 'PKR 42.00 L'],
    [850000, 'PKR 8,500'],
    [1500000000, 'PKR 1.50 Cr'],
    [-250000, 'PKR 2,500'.replace('PKR', '-PKR')],
    [0, 'PKR 0'],
  ])('%d paisa -> %s', (paisa, expected) => expect(formatPkrCompact(paisa)).toBe(expected));
});

describe('formatPct', () => {
  it('prints one decimal and a dash for no data', () => {
    expect(formatPct(70)).toBe('70.0%');
    expect(formatPct(null)).toBe('—');
  });
});

describe('formatPkr (audit UX-09: one way to write an exact amount)', () => {
  it.each([
    [1250000, 'PKR 12,500'],
    [1250050, 'PKR 12,500.50'],
    [1250005, 'PKR 12,500.05'],
    [123456789, 'PKR 1,234,567.89'],
    [0, 'PKR 0'],
    [-250000, 'PKR -2,500'],
    [-50000, 'PKR -500'],
  ])('%d paisa -> %s', (paisa, expected) => expect(formatPkr(paisa)).toBe(expected));

  it('shows paisa on every amount when asked, so a statement column lines up', () => {
    expect(formatPkr(1250000, { paisa: 'always' })).toBe('PKR 12,500.00');
    expect(formatPkr(1250050, { paisa: 'always' })).toBe('PKR 12,500.50');
  });

  it('rounds to whole rupees when asked, and never prints minus nothing', () => {
    expect(formatPkr(1250050, { paisa: 'never' })).toBe('PKR 12,501');
    expect(formatPkr(-40, { paisa: 'never' })).toBe('PKR 0');
  });

  it('leaves the currency off for a column headed PKR', () => {
    expect(formatPkr(1250000, { bare: true })).toBe('12,500');
    expect(formatRupees(1250049)).toBe('12,500');
    expect(formatRupees(-1250000)).toBe('-12,500');
  });

  it('shows a dash, or what the caller chose, when there is no amount', () => {
    expect(formatPkr(null)).toBe('—');
    expect(formatPkr(undefined, { empty: '' })).toBe('');
    expect(formatPkr(Number.NaN)).toBe('—');
  });

  it('takes rupees held as a decimal without drifting by a paisa', () => {
    // 1234.56 * 100 is 123455.99999999999 in floating point.
    expect(formatPkr(1234.56 * 100)).toBe('PKR 1,234.56');
    expect(formatPkr(10000 * 100)).toBe('PKR 10,000');
  });
});
