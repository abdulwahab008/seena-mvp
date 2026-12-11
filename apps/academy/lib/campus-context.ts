import { cookies } from 'next/headers';
import { supabaseServer } from '@/lib/supabase/server';

export const ACTIVE_CAMPUS_COOKIE = 'sa_campus';

// A school with more than one campus picks the campus it is working on in the header; every
// campus-scoped screen reads that choice here instead of silently taking the first campus.
// The cookie is only a preference: a value the user can no longer see falls back to the first.
export async function pickActiveCampus<T extends { id: string; oldest?: boolean }>(campuses: T[] | null | undefined): Promise<T | undefined> {
  if (!campuses?.length) return undefined;
  const chosen = (await cookies()).get(ACTIVE_CAMPUS_COOKIE)?.value;
  const picked = campuses.find((c) => c.id === chosen);
  if (picked || campuses.length === 1) return picked ?? campuses[0];
  // Callers list campuses by code or by name, so "the first" differed between screens, and adding
  // a branch could move the whole app onto it. With no choice made, use the oldest campus.
  // A list that came from the page frame (lib/frame.ts) already says which one that is.
  const marked = campuses.find((c) => c.oldest === true);
  if (marked) return marked;
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from('campus')
    .select('id')
    .in('id', campuses.map((c) => c.id))
    .order('created_at')
    // Two campuses made in the same moment must give every screen the same answer.
    .order('id')
    .limit(1)
    .maybeSingle();
  return campuses.find((c) => c.id === data?.id) ?? campuses[0];
}

type SessionRow = { id: string; is_current?: boolean | null; campus_id?: string | null };

// The session a campus-scoped screen works in: the campus's own current session, then a
// tenant-wide current one. Never another campus's session.
export function pickSessionForCampus<T extends SessionRow>(sessions: T[] | null | undefined, campusId: string | undefined): T | undefined {
  const mine = (sessions ?? []).filter((s) => s.campus_id === undefined || s.campus_id === null || s.campus_id === campusId);
  return mine.find((s) => s.is_current && s.campus_id === campusId) ?? mine.find((s) => s.is_current) ?? mine[0];
}

// Each campus names its own sessions, usually the same; a list of every campus's sessions needs the campus to tell them apart.
export function withCampusLabel<T extends { name: string; campus?: { name: string } | null }>(s: T): T {
  return s.campus ? { ...s, name: `${s.name} · ${s.campus.name}` } : s;
}

// Forms that offer a campus picker default to its first entry: put the header's campus there.
export async function activeCampusFirst<T extends { id: string }>(campuses: T[] | null | undefined): Promise<T[]> {
  const active = await pickActiveCampus(campuses);
  return active ? [active, ...(campuses ?? []).filter((c) => c.id !== active.id)] : (campuses ?? []);
}
