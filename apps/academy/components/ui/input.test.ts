import { describe, expect, it } from 'vitest';
import type { ChangeEvent } from 'react';
import { stripLeadingZeros } from './input';

const typed = (value: string) => {
  const e = { target: { value } } as ChangeEvent<HTMLInputElement>;
  stripLeadingZeros(e);
  return e.target.value;
};

describe('number box leading zeros', () => {
  it('drops the zero left behind when a cleared box is retyped', () => {
    expect(typed('030')).toBe('30');
    expect(typed('010')).toBe('10');
    expect(typed('0005')).toBe('5');
    expect(typed('-05')).toBe('-5');
  });
  it('keeps zero itself and decimals', () => {
    expect(typed('0')).toBe('0');
    expect(typed('0.5')).toBe('0.5');
    expect(typed('100')).toBe('100');
    expect(typed('')).toBe('');
  });
});
