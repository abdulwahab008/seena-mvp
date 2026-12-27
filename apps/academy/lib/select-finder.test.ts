import { describe, expect, it } from 'vitest';
import { findOptions } from './select-finder';

const people = [
  { value: '', label: 'Choose a student…' },
  { value: '1', label: 'Ahmed Khan · GR 1042 · Class 9 A' },
  { value: '2', label: 'Bilal Ahmed · GR 0877 · Class 9 B' },
  { value: '3', label: 'Sara Khan · GR 1100 · Class 10 A' },
  { value: '4', label: 'Zoë Mahmood · GR 0031 · Class 9 A' },
  { value: '5', label: 'Former student', disabled: true },
];
const values = (typed: string) => findOptions(people, typed).map((o) => o.value);

describe('finding a person in a long dropdown (audit UX-08)', () => {
  it('matches part of a name anywhere, without caring about capitals', () => {
    expect(values('khan')).toEqual(['1', '3']);
    expect(values('HMED')).toEqual(['1', '2']);
  });

  it('puts a name that starts with what was typed ahead of one that only contains it', () => {
    expect(values('ahmed')).toEqual(['1', '2']);
    expect(values('bil')).toEqual(['2']);
  });

  it('puts a word that starts with it ahead of a match inside a word', () => {
    // "mah" starts the word Mahmood (4); nothing else has it.
    expect(values('mah')).toEqual(['4']);
    // "a" starts Ahmed Khan (1); a word starts with it in Bilal Ahmed (2) and "… A" (3, 4).
    expect(values('a')[0]).toBe('1');
  });

  it('needs every word typed, in any order', () => {
    expect(values('khan 9')).toEqual(['1']);
    expect(values('10 sara')).toEqual(['3']);
    expect(values('khan bilal')).toEqual([]);
  });

  it('finds a GR number', () => {
    expect(values('1042')).toEqual(['1']);
    expect(values('08')).toEqual(['2']);
  });

  it('ignores accents, so Zoe finds Zoë', () => {
    expect(values('zoe')).toEqual(['4']);
  });

  it('never offers the placeholder or an entry that cannot be chosen', () => {
    expect(values('choose')).toEqual([]);
    expect(values('former')).toEqual([]);
  });

  it('offers nothing until something is typed, and copes with punctuation', () => {
    expect(values('')).toEqual([]);
    expect(values('   ')).toEqual([]);
    expect(values('(')).toEqual([]);
    expect(values('a.')).toEqual([]);
  });
});
