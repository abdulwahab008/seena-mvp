'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { grQuery, likeEscape, mergeMatches, NO_LOOKUP, searchesNames, type GrLookup, type GrStudent } from './gr-lookup';

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

type Row = {
  gr_number: string;
  name_en: string;
  status: string;
  enrolment: { section: { name: string } | { name: string }[] | null; class_level: { name_en: string } | { name_en: string }[] | null }[] | null;
};

function toStudent(r: Row): GrStudent {
  const e = one(r.enrolment);
  const className = e ? `${one(e.class_level)?.name_en ?? ''} ${one(e.section)?.name ?? ''}`.trim() : '';
  return { gr: r.gr_number, name: r.name_en, className, status: r.status };
}

/**
 * Whose GR number is this? Read with the caller's own access (row security decides which
 * students they can see), with the rule the forms' actions use: exact GR number, not deleted.
 * When nothing matches exactly, students whose GR number starts with the text or whose name
 * contains it are offered instead.
 */
export async function lookupStudentByGr(raw: string): Promise<GrLookup> {
  const q = grQuery(typeof raw === 'string' ? raw : '');
  if (!q) return NO_LOOKUP;

  const supabase = await supabaseServer();
  const base = () =>
    supabase
      .from('student')
      .select('gr_number, name_en, status, enrolment(section:section_id(name), class_level:class_level_id(name_en))')
      .is('deleted_at', null)
      // After promotion a student has two active enrolments; the class shown is the current one.
      .eq('enrolment.status', 'active')
      .eq('enrolment.is_current', true);

  const [exactRes, grRes, nameRes] = await Promise.all([
    // Lookup: a type-ahead, eight matches by GR number and eight by name.
    base().eq('gr_number', q).limit(1),
    base().ilike('gr_number', `${likeEscape(q)}%`).order('gr_number').limit(8),
    searchesNames(q) ? base().ilike('name_en', `%${likeEscape(q)}%`).order('name_en').order('gr_number').limit(8) : Promise.resolve({ data: [] }),
  ]);

  const rows = (res: { data: unknown }) => ((res.data ?? []) as Row[]).map(toStudent);
  const exact = rows(exactRes)[0] ?? null;
  return mergeMatches(exact, [rows(grRes), rows(nameRes)]);
}
