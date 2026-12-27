import { describe, expect, it } from 'vitest';
import { GUARDIAN_RELATIONSHIPS } from '@/lib/validation/common';
import { DOCUMENT_TYPES } from '@/lib/validation/admissions';
import {
  DOCUMENT_TYPE_LABELS,
  GUARDIAN_RELATIONSHIP_LABELS,
  canRejectApplication,
  canWithdrawApplication,
  documentTypeLabel,
  pkDateInDays,
} from './labels';

describe('admissions labels', () => {
  it('has a label for every relationship and document type the database knows', () => {
    for (const r of GUARDIAN_RELATIONSHIPS) expect(GUARDIAN_RELATIONSHIP_LABELS[r]).toBeTruthy();
    for (const d of DOCUMENT_TYPES) expect(DOCUMENT_TYPE_LABELS[d]).toBeTruthy();
  });

  it('falls back to readable words for a document type it has not been told about', () => {
    expect(documentTypeLabel('b_form')).toBe('B-Form');
    expect(documentTypeLabel('vaccination_card')).toBe('vaccination card');
  });

  it('offers reject only before an offer, and withdraw until enrolment', () => {
    // Mirrors app.fn_close_application(): the screen must not offer a button the database refuses.
    const reject = ['submitted', 'under_review', 'test_absent'];
    const withdraw = [...reject, 'offered', 'accepted'];
    for (const status of ['submitted', 'under_review', 'offered', 'accepted', 'declined', 'lapsed', 'enrolled', 'rejected', 'withdrawn', 'test_absent']) {
      expect(canRejectApplication(status), `reject ${status}`).toBe(reject.includes(status));
      expect(canWithdrawApplication(status), `withdraw ${status}`).toBe(withdraw.includes(status));
    }
  });

  it('counts days on the school calendar, not the server clock', () => {
    // 20:30 UTC on the 9th is already 01:30 on the 10th in Karachi.
    const lateEvening = new Date('2026-12-09T20:30:00Z');
    expect(pkDateInDays(0, lateEvening)).toBe('2026-12-10');
    expect(pkDateInDays(14, lateEvening)).toBe('2026-12-24');
    expect(pkDateInDays(30, lateEvening)).toBe('2027-01-09');
  });
});
