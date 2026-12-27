import { describe, expect, it } from 'vitest';
import { NAV_SECTIONS, arrangeNav } from './navigation';

const ids = (state: Parameters<typeof arrangeNav>[1]) => arrangeNav(NAV_SECTIONS, state).map((s) => s.id);
const hrefs = (state: Parameters<typeof arrangeNav>[1]) => arrangeNav(NAV_SECTIONS, state).flatMap((s) => s.items.map((i) => i.href));

describe('arrangeNav', () => {
  it('puts Setup first until the school finishes it, then last', () => {
    expect(ids({ setupFinished: false, hasStaffRecord: true })[0]).toBe('setup');
    expect(ids({ setupFinished: true, hasStaffRecord: true }).at(-1)).toBe('setup');
  });

  it('shows My Work only to someone with a staff record', () => {
    expect(hrefs({ setupFinished: true, hasStaffRecord: true })).toContain('/my-work');
    expect(hrefs({ setupFinished: true, hasStaffRecord: false })).not.toContain('/my-work');
  });
});
