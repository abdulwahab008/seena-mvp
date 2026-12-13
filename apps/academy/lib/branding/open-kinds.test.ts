import { describe, expect, it } from 'vitest';
import { mayOpenBrandingAsset } from './open-kinds';

const school = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const asset = (asset_type: string) => ({ asset_type, tenant_id: school });

describe('who may open a branding picture through the session-less route', () => {
  it('gives a logo or a letterhead to anyone, signed in or not', () => {
    for (const kind of ['logo', 'letterhead']) {
      expect(mayOpenBrandingAsset(asset(kind), null)).toBe(true);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: other, role: 'parent' })).toBe(true);
    }
  });

  it('gives a signature or a stamp only to staff of the same school', () => {
    for (const kind of ['signature', 'stamp']) {
      expect(mayOpenBrandingAsset(asset(kind), null), `${kind}, no session`).toBe(false);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: other, role: 'owner' }), `${kind}, another school's owner`).toBe(false);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: school, role: 'parent' }), `${kind}, a parent`).toBe(false);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: school, role: 'student' }), `${kind}, a student`).toBe(false);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: school, role: 'owner' }), `${kind}, the owner`).toBe(true);
      expect(mayOpenBrandingAsset(asset(kind), { tenantId: school, role: 'exam_controller' }), `${kind}, staff`).toBe(true);
    }
  });

  it('treats a kind it does not know as private', () => {
    expect(mayOpenBrandingAsset(asset('seal'), null)).toBe(false);
  });
});
