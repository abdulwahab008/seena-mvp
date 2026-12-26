import { zodResolver } from '@hookform/resolvers/zod';
import { describe, expect, it } from 'vitest';
import { createDateRangeBellRuleSchema } from './academic-setup';

describe('school timings form', () => {
  const resolve = zodResolver(createDateRangeBellRuleSchema);
  const options = { fields: {}, shouldUseNativeValidation: false };
  const values = {
    shift: 'MORNING' as const,
    bellTemplateId: '648f52e9-9b55-4795-8c4f-52aa967866fd',
    weekday: '2',
    dateFrom: '2027-01-15',
    dateTo: '',
  };

  it('submits parsed values and applies defaults when the end date is blank', async () => {
    const result = await resolve(values, undefined, options);
    expect(result.errors).toEqual({});
    expect(result.values).toEqual({ ...values, weekday: 2, dateTo: undefined, precedence: 100 });
  });

  it('returns field errors for invalid input without submitting any values', async () => {
    const result = await resolve({ ...values, bellTemplateId: 'invalid', dateTo: '2027-01-14' }, undefined, options);
    expect(result.values).toEqual({});
    expect(result.errors.bellTemplateId?.message).toBe('Choose a timing');
    expect(result.errors.dateTo?.message).toBe('End date must not precede the start date');
  });
});
