import { describe, expect, it } from 'vitest';
import { parseFrame } from './frame';

const full = {
  signed_in: true,
  app_user: { user_id: 'u-1', app_role: 'class_teacher', tenant_id: 't-1', full_name: 'Tahira Teacher' },
  impersonated_name: null,
  active_campus_ids: ['c-1'],
  tenant: { name: 'Frame School', name_ur: null, setup_finished_at: '2026-01-01T00:00:00+00:00' },
  logo_path: 't-1/tenant/logo/2.png',
  campuses: [
    { id: 'c-2', code: '00A', name: 'Askari Campus', name_order: 1, oldest: false },
    { id: 'c-1', code: 'MAIN', name: 'Zamzama Campus', name_order: 2, oldest: true },
  ],
  unread_notifications: 2,
  features: { hostel: true },
  features_error: null,
  staff_id: 's-1',
  inbox: [{ queue: 'student_leave', waiting: 2, oldest_at: '2026-12-10T05:00:00+00:00' }],
  inbox_error: null,
  hostel_warden: true,
  hostel_warden_error: null,
};

describe('parseFrame', () => {
  it('reads a staff member’s frame', () => {
    const answer = parseFrame(full);
    expect(answer.kind).toBe('staff');
    if (answer.kind !== 'staff') return;
    expect(answer.frame.appUser).toEqual({ user_id: 'u-1', app_role: 'class_teacher', tenant_id: 't-1', full_name: 'Tahira Teacher' });
    expect(answer.frame.activeCampusIds).toEqual(['c-1']);
    expect(answer.frame.tenant).toEqual({ name: 'Frame School', name_ur: null, setup_finished_at: '2026-01-01T00:00:00+00:00' });
    expect(answer.frame.logoPath).toBe('t-1/tenant/logo/2.png');
    expect(answer.frame.campuses.map((c) => c.code)).toEqual(['00A', 'MAIN']);
    expect(answer.frame.campuses.find((c) => c.oldest)?.id).toBe('c-1');
    expect(answer.frame.unreadNotifications).toBe(2);
    expect(answer.frame.features).toEqual({ hostel: true });
    expect(answer.frame.staffId).toBe('s-1');
    expect(answer.frame.inbox).toEqual([{ queue: 'student_leave', waiting: 2, oldest_at: '2026-12-10T05:00:00+00:00' }]);
    expect(answer.frame.hostelWarden).toBe(true);
  });

  it('keeps the page when one of the optional parts failed', () => {
    const answer = parseFrame({ ...full, features: null, features_error: 'boom', inbox: null, inbox_error: 'boom', hostel_warden: null, hostel_warden_error: 'boom' });
    expect(answer.kind).toBe('staff');
    if (answer.kind !== 'staff') return;
    expect(answer.frame.features).toBeNull();
    expect(answer.frame.featuresError).toBe('boom');
    // Null, not an empty list: "could not be read" must not look like "nothing is waiting".
    expect(answer.frame.inbox).toBeNull();
    expect(answer.frame.hostelWarden).toBe(false);
  });

  it('tells a parent, a student and a stranger apart from staff', () => {
    expect(parseFrame({ signed_in: true, app_user: null, student_account_status: null, is_guardian: true })).toEqual({
      kind: 'no-staff-account',
      studentAccountStatus: null,
      isGuardian: true,
    });
    expect(parseFrame({ signed_in: true, app_user: null, student_account_status: 'active', is_guardian: false })).toEqual({
      kind: 'no-staff-account',
      studentAccountStatus: 'active',
      isGuardian: false,
    });
    expect(parseFrame({ signed_in: false })).toEqual({ kind: 'no-staff-account', studentAccountStatus: null, isGuardian: false });
  });

  it('never invents a staff account from an answer it cannot read', () => {
    for (const raw of [null, undefined, 'x', 7, [], { app_user: {} }, { app_user: { app_role: 'owner' } }, { app_user: { tenant_id: 't-1' } }]) {
      expect(parseFrame(raw).kind).toBe('no-staff-account');
    }
  });

  it('drops rows it cannot read instead of failing the page', () => {
    const answer = parseFrame({ ...full, campuses: [{ code: 'X' }, null, { id: 'c-9', code: 'Z', name: 'Nine' }], inbox: [{ waiting: 3 }, { queue: 'mess_off', waiting: '4' }], active_campus_ids: ['c-1', 5, null] });
    if (answer.kind !== 'staff') throw new Error('expected a staff frame');
    expect(answer.frame.campuses).toEqual([{ id: 'c-9', code: 'Z', name: 'Nine', name_order: 0, oldest: false }]);
    expect(answer.frame.inbox).toEqual([{ queue: 'mess_off', waiting: 4, oldest_at: null }]);
    expect(answer.frame.activeCampusIds).toEqual(['c-1']);
  });
});
