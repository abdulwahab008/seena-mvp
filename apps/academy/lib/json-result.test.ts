import { describe, expect, it } from 'vitest';
import { count, jsonFields, text } from './json-result';

describe('reading a function answer', () => {
  it('gives the fields of an object answer', () => {
    const fields = jsonFields({ id: 'a1', leave_types_created: 4 });
    expect(text(fields.id)).toBe('a1');
    expect(count(fields.leave_types_created)).toBe(4);
  });

  it('gives no fields for an answer that is not an object', () => {
    for (const answer of [null, undefined, 'x', 3, true, [1, 2]])
      expect(jsonFields(answer)).toEqual({});
  });

  it('does not pass a field of the wrong kind off as the right one', () => {
    const fields = jsonFields({ id: 7, count: '4' });
    expect(text(fields.id)).toBeUndefined();
    expect(count(fields.count)).toBeUndefined();
    expect(text(fields.missing)).toBeUndefined();
  });
});
