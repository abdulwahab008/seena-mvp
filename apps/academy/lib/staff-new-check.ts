/**
 * The checks the Add staff dialog makes before it sends anything (audit UX-08).
 *
 * Every problem is found at once and shown under its own field, instead of one toast at a time.
 * The server checks again (registerStaffMember and the database); these only save a round trip
 * for the mistakes a person makes most often.
 */

export type NewStaffField = 'fullName' | 'cnic' | 'passportNo' | 'dob' | 'doj' | 'mobile' | 'email';

export type NewStaffValues = {
  fullName: string;
  idDocType: 'cnic' | 'passport';
  cnic: string;
  passportNo: string;
  dob: string;
  doj: string;
  mobile: string;
  email: string;
  /** The email is only sent when the person may give a login for the chosen role. */
  emailUsed: boolean;
};

/** The order the fields appear in the dialog: the first one with a problem gets the focus. */
export const NEW_STAFF_FIELD_ORDER: NewStaffField[] = ['fullName', 'cnic', 'passportNo', 'dob', 'doj', 'mobile', 'email'];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkNewStaff(v: NewStaffValues, today: string): Partial<Record<NewStaffField, string>> {
  const e: Partial<Record<NewStaffField, string>> = {};
  if (!v.fullName.trim()) e.fullName = 'Enter their full name.';
  if (v.idDocType === 'cnic' && v.cnic.replace(/\D/g, '').length !== 13) e.cnic = 'Enter the 13-digit CNIC, e.g. 35201-1234567-1.';
  if (v.idDocType === 'passport' && !v.passportNo.trim()) e.passportNo = 'Enter their passport number.';
  if (!ISO_DATE.test(v.dob)) e.dob = 'Enter their date of birth.';
  else if (v.dob >= today) e.dob = 'The date of birth must be before today.';
  if (!ISO_DATE.test(v.doj)) e.doj = 'Enter the date they joined.';
  else if (ISO_DATE.test(v.dob) && v.doj <= v.dob) e.doj = 'The joining date must be after the date of birth.';
  const digits = v.mobile.replace(/\D/g, '');
  if (digits.length < 10) e.mobile = 'Enter a mobile number, e.g. 0300-1234567.';
  if (v.emailUsed && v.email.trim() && !EMAIL.test(v.email.trim())) e.email = 'Enter an email like name@school.edu.pk, or leave it empty.';
  return e;
}

/** The first field with a problem, in the order of the dialog. */
export function firstProblem(errors: Partial<Record<NewStaffField, string>>): NewStaffField | null {
  return NEW_STAFF_FIELD_ORDER.find((f) => errors[f]) ?? null;
}
