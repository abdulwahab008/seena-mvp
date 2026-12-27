import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fieldErrorsOf, missingRequired, placeErrors, requiredMessage } from './field-errors';

describe('fieldErrorsOf', () => {
  it('keeps the first message for each field and leaves out problems with the whole form', () => {
    const schema = z
      .object({
        reason: z.string().min(10, 'Give a reason of at least 10 characters').max(20, 'Too long'),
        days: z.coerce.number().int('Whole days only').min(1, 'At least one day'),
        from: z.string(),
        to: z.string(),
      })
      .refine((v) => v.to >= v.from, 'The last day is before the first');
    const parsed = schema.safeParse({ reason: 'short', days: '0.5', from: '2026-12-10', to: '2026-12-01' });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(fieldErrorsOf(parsed.error)).toEqual({ reason: 'Give a reason of at least 10 characters', days: 'Whole days only' });
  });

  it('names a nested problem by its top-level field', () => {
    const parsed = z.object({ lines: z.array(z.object({ qty: z.number().min(1, 'At least one') })) }).safeParse({ lines: [{ qty: 0 }] });
    if (parsed.success) throw new Error('expected a refusal');
    expect(fieldErrorsOf(parsed.error)).toEqual({ lines: 'At least one' });
  });
});

describe('requiredMessage', () => {
  it('names the field, without a note in brackets at the end', () => {
    expect(requiredMessage('Collector CNIC')).toBe('Collector CNIC is required.');
    expect(requiredMessage('Collected by (name)')).toBe('Collected by is required.');
    expect(requiredMessage('(optional note)')).toBe('(optional note) is required.');
  });
});

describe('missingRequired', () => {
  const fields = [
    { name: 'purpose', label: 'Purpose', required: true },
    { name: 'vehicle', label: 'Vehicle', type: 'select', required: true },
    { name: 'note', label: 'Note' },
    { name: 'campusId', label: 'Campus', type: 'hidden', required: true },
    { name: 'agree', label: 'I agree', type: 'checkbox', required: true },
  ];

  it('names the required fields left empty or blank', () => {
    expect(missingRequired(fields, { purpose: '   ', vehicle: '', note: '', campusId: '', agree: 'false' })).toEqual({
      purpose: 'Purpose is required.',
      vehicle: 'Vehicle is required.',
    });
  });

  it('is empty when every required field has a value', () => {
    expect(missingRequired(fields, { purpose: 'Visit', vehicle: 'v1' })).toEqual({});
  });
});

describe('placeErrors', () => {
  it('puts a message for a shown field under it and keeps the form line clear', () => {
    expect(placeErrors(['reason', 'days'], 'Too short', { reason: 'Too short', days: 'Whole days only' })).toEqual({
      fields: { reason: 'Too short', days: 'Whole days only' },
      form: null,
    });
  });

  it('keeps a refusal from the database on the form line', () => {
    expect(placeErrors(['reason'], 'That bed is already taken', undefined)).toEqual({ fields: {}, form: 'That bed is already taken' });
  });

  it('keeps a message for a field the form does not show on the form line', () => {
    expect(placeErrors(['reason'], 'Choose a campus', { campusId: 'Choose a campus' })).toEqual({ fields: {}, form: 'Choose a campus' });
  });

  it('clears everything after a save', () => {
    expect(placeErrors(['reason'], null, undefined)).toEqual({ fields: {}, form: null });
  });
});
