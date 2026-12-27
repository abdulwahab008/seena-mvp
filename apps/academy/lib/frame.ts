import { cache } from 'react';
import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/lib/database.types';
import type { InboxRow } from '@/lib/approvals';
import type { CurrentActor } from '@/lib/hr/current-role';

/**
 * The page frame (audit finding ARCH-01).
 *
 * Every staff page is drawn inside the same frame: the menu, the header, the campus picker, the
 * bell and the approvals badge. Everything the frame needs comes from ONE call to the database
 * function `app_frame()`; it used to be eleven separate reads before each page.
 *
 * The answer is kept for the length of one page render, so a page inside the frame can ask for
 * the signed-in person's role or the list of campuses again without another trip to the database:
 * see `frameRole()` and `frameCampuses()` below.
 */

type AppRole = Database['public']['Enums']['app_role'];

/** One active campus the signed-in person can see. */
export type FrameCampus = {
  id: string;
  code: string;
  name: string;
  /** Position when the campuses are listed by name, in the database's own order. */
  name_order: number;
  /** The campus that was opened first: the one the app works on until the person picks another. */
  oldest: boolean;
};

export type StaffFrame = {
  appUser: { user_id: string; app_role: AppRole; tenant_id: string; full_name: string };
  /** Inside a support session: the name of the person being helped. */
  impersonatedName: string | null;
  /** The campuses this person is assigned to. Empty for roles that are not assigned campus by campus. */
  activeCampusIds: string[];
  tenant: { name: string; name_ur: string | null; setup_finished_at: string | null } | null;
  logoPath: string | null;
  /** Active campuses, in the order of their codes. */
  campuses: FrameCampus[];
  unreadNotifications: number;
  /** The switched-on modules as the database returned them, or null when that part failed. */
  features: unknown;
  featuresError: string | null;
  staffId: string | null;
  /** Null when the inbox could not be read: the badge is then left out, the page is not. */
  inbox: InboxRow[] | null;
  hostelWarden: boolean;
};

export type FrameAnswer =
  | { kind: 'staff'; frame: StaffFrame }
  /** Signed in, but with no staff account: a parent, a student, or someone who belongs to no school. */
  | { kind: 'no-staff-account'; studentAccountStatus: string | null; isGuardian: boolean }
  /** The database refused to answer, for example because a support session has ended. */
  | { kind: 'refused'; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function parseCampuses(v: unknown): FrameCampus[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (!isRecord(c)) return [];
    const id = text(c.id);
    if (!id) return [];
    return [{ id, code: text(c.code) ?? '', name: text(c.name) ?? '', name_order: Number(c.name_order) || 0, oldest: c.oldest === true }];
  });
}

function parseInbox(v: unknown): InboxRow[] | null {
  if (!Array.isArray(v)) return null;
  return v.flatMap((r) => {
    if (!isRecord(r)) return [];
    const queue = text(r.queue);
    return queue ? [{ queue, waiting: Number(r.waiting) || 0, oldest_at: text(r.oldest_at) }] : [];
  });
}

/** Reads what `app_frame()` returned. Anything it does not recognise becomes "no staff account". */
export function parseFrame(raw: unknown): FrameAnswer {
  const data = isRecord(raw) ? raw : {};
  const appUser = isRecord(data.app_user) ? data.app_user : null;
  const role = text(appUser?.app_role);
  const tenantId = text(appUser?.tenant_id);
  if (!appUser || !role || !tenantId) {
    return { kind: 'no-staff-account', studentAccountStatus: text(data.student_account_status), isGuardian: data.is_guardian === true };
  }
  const tenant = isRecord(data.tenant) ? data.tenant : null;
  return {
    kind: 'staff',
    frame: {
      appUser: { user_id: text(appUser.user_id) ?? '', app_role: role as AppRole, tenant_id: tenantId, full_name: text(appUser.full_name) ?? '' },
      impersonatedName: text(data.impersonated_name),
      activeCampusIds: Array.isArray(data.active_campus_ids) ? data.active_campus_ids.filter((id): id is string => typeof id === 'string') : [],
      tenant: tenant ? { name: text(tenant.name) ?? '', name_ur: text(tenant.name_ur), setup_finished_at: text(tenant.setup_finished_at) } : null,
      logoPath: text(data.logo_path),
      campuses: parseCampuses(data.campuses),
      unreadNotifications: Number(data.unread_notifications) || 0,
      features: data.features ?? null,
      featuresError: text(data.features_error),
      staffId: text(data.staff_id),
      inbox: parseInbox(data.inbox),
      hostelWarden: data.hostel_warden === true,
    },
  };
}

/**
 * The frame for the page being rendered. The first caller makes the one call; the layout and every
 * page or helper that asks again during the same render are handed the same answer.
 *
 * If the database cannot be reached this throws, like any other read made while a page is being
 * rendered, and the error screen is shown.
 */
export const loadFrame = cache(async (): Promise<FrameAnswer> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('app_frame', {}, { get: true });
  if (error) return { kind: 'refused', message: error.message };
  return parseFrame(data);
});

/**
 * The signed-in person's role, for a page inside the staff frame. It stands where
 * `supabase.from('app_user').select('app_role').eq('user_id', …).single()` stood, and is shaped
 * like that read so the lines around it stay as they were.
 */
export async function frameRole(): Promise<{ data: { app_role: AppRole } | null }> {
  const answer = await loadFrame();
  return { data: answer.kind === 'staff' ? { app_role: answer.frame.appUser.app_role } : null };
}

/**
 * Who is signed in, for a page inside the staff frame. It stands where `getCurrentActor()`
 * (lib/hr/current-role.ts) stood and returns the same thing. Null for someone with no staff account.
 */
export async function frameActor(): Promise<CurrentActor | null> {
  const answer = await loadFrame();
  if (answer.kind !== 'staff') return null;
  const { user_id, app_role, full_name, tenant_id } = answer.frame.appUser;
  return { userId: user_id, role: app_role, fullName: full_name, tenantId: tenant_id };
}

/**
 * The active campuses the signed-in person can see, for a page inside the staff frame. It stands
 * where `supabase.from('campus').select('id, name').eq('status', 'active').order('code')` stood.
 * Ask for `'name'` to have them listed by name instead of by code.
 */
export async function frameCampuses(order: 'code' | 'name' = 'code'): Promise<{ data: FrameCampus[] }> {
  const answer = await loadFrame();
  if (answer.kind !== 'staff') return { data: [] };
  const campuses = answer.frame.campuses;
  return { data: order === 'name' ? [...campuses].sort((a, b) => a.name_order - b.name_order) : campuses };
}
