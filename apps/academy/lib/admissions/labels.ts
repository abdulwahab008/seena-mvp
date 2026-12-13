import { toPkDate } from '@/lib/dates';

// Words for the admissions screens, in one place so the Walk-in Desk and the applications list say
// the same thing.

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  birth_certificate: 'Birth certificate',
  transfer_certificate: 'School leaving certificate',
  passport_photo: 'Passport photo',
  b_form: 'B-Form',
  previous_report_card: 'Previous report card',
  medical_certificate: 'Medical certificate',
  other: 'Other document',
};

export const documentTypeLabel = (docType: string): string => DOCUMENT_TYPE_LABELS[docType] ?? docType.replace(/_/g, ' ');

export const GUARDIAN_RELATIONSHIP_LABELS: Record<string, string> = {
  father: 'Father',
  mother: 'Mother',
  grandparent: 'Grandparent',
  uncle: 'Uncle',
  aunt: 'Aunt',
  sibling: 'Brother or sister',
  legal_guardian: 'Legal guardian',
  other: 'Other relative',
};

/** An application the school can still reject: nothing has been offered yet. */
export const canRejectApplication = (status: string): boolean => ['submitted', 'under_review', 'test_absent'].includes(status);

/** An application the family can still withdraw: anything short of enrolment that is not already closed. */
export const canWithdrawApplication = (status: string): boolean =>
  ['submitted', 'under_review', 'test_absent', 'offered', 'accepted'].includes(status);

// Documents the family still has to bring are promised by a date: two weeks unless the desk says
// otherwise, and never more than 30 days out (the same limit as any promised document).
export const DOCUMENTS_DUE_DEFAULT_DAYS = 14;
export const DOCUMENTS_DUE_MAX_DAYS = 30;

/** A school-calendar date `days` from today, as YYYY-MM-DD. */
export const pkDateInDays = (days: number, from: Date = new Date()): string => toPkDate(new Date(from.getTime() + days * 86_400_000));
