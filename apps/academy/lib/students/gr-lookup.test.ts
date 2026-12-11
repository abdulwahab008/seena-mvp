import { describe, expect, it } from 'vitest';
import { describeStudent, grQuery, likeEscape, mergeMatches, searchesNames, type GrStudent } from './gr-lookup';

const s = (gr: string, name = `Student ${gr}`, className = 'Class 5 Blue', status = 'active'): GrStudent => ({ gr, name, className, status });

describe('GR number lookup helpers', () => {
  it('looks up trimmed text, and nothing when it is empty or longer than any GR number', () => {
    expect(grQuery('  1024 ')).toBe('1024');
    expect(grQuery('   ')).toBeNull();
    expect(grQuery('x'.repeat(41))).toBeNull();
    expect(grQuery('x'.repeat(40))).toBe('x'.repeat(40));
  });

  it('searches names from two characters', () => {
    expect(searchesNames('a')).toBe(false);
    expect(searchesNames('ay')).toBe(true);
  });

  it('escapes the LIKE wildcards, so 10_2 does not match 1002', () => {
    expect(likeEscape('10_2%\\')).toBe('10\\_2\\%\\\\');
  });

  it('names the student with the class, and the status only when not active', () => {
    expect(describeStudent(s('101', 'Ayesha Khan'))).toBe('Ayesha Khan · Class 5 Blue');
    expect(describeStudent(s('102', 'Bilal Ahmed', '', 'left'))).toBe('Bilal Ahmed · no current class · left');
    expect(describeStudent(s('103', 'Chandni Rao', 'Class 9 A', 'pending_admission'))).toBe('Chandni Rao · Class 9 A · pending admission');
  });

  it('keeps the exact match out of the list, drops repeats, and stops at the limit', () => {
    const exact = s('12');
    const byGr = [s('12'), s('120'), s('121')];
    const byName = [s('121'), s('300'), s('301')];
    const r = mergeMatches(exact, [byGr, byName], 4);
    expect(r.exact).toBe(exact);
    expect(r.matches.map((m) => m.gr)).toEqual(['120', '121', '300', '301']);
    expect(mergeMatches(null, [byGr, byName], 2).matches.map((m) => m.gr)).toEqual(['12', '120']);
  });
});
