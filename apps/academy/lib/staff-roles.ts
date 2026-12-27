// Every staff role a school can hand out. Parent and student accounts are created through the
// guardian and student flows, never through a staff invitation. invite_user() still decides
// whether the inviter may grant a given role (app.fn_can_grant_role).
export const STAFF_ROLE_OPTIONS = [
  { value: 'subject_teacher', label: 'Subject Teacher' },
  { value: 'class_teacher', label: 'Class Teacher' },
  { value: 'head_of_department', label: 'Head of Department' },
  { value: 'principal', label: 'Principal' },
  { value: 'vice_principal', label: 'Vice Principal' },
  { value: 'admissions_officer', label: 'Admissions Officer' },
  { value: 'receptionist', label: 'Receptionist' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'exam_controller', label: 'Exam Controller' },
  { value: 'hr_manager', label: 'HR Manager' },
  { value: 'librarian', label: 'Librarian' },
  { value: 'transport_manager', label: 'Transport Manager' },
  { value: 'storekeeper', label: 'Storekeeper' },
  { value: 'hostel_warden', label: 'Hostel Warden' },
  { value: 'nurse', label: 'Nurse' },
  { value: 'super_admin', label: 'Super Admin (every campus)' },
] as const;

export type StaffRole = (typeof STAFF_ROLE_OPTIONS)[number]['value'];
export const STAFF_ROLES = STAFF_ROLE_OPTIONS.map((o) => o.value) as [StaffRole, ...StaffRole[]];

const LABELS: Record<string, string> = Object.fromEntries(STAFF_ROLE_OPTIONS.map((o) => [o.value, o.label]));
export const roleLabel = (role: string): string =>
  LABELS[role] ?? (role === 'owner' ? 'Owner' : role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));

// Who may choose which role. Both mirror the database, which is what actually decides (app.fn_can_grant_role
// and app.fn_can_preset_login_role); these only keep a form from offering what would be refused.

const PORTAL = ['parent', 'student', 'none'];
const RUNS_THE_SCHOOL = ['principal', 'owner', 'super_admin'];

/** May `actor` give someone a login with the role `target`? */
export function canGrantRole(actor: string, target: string): boolean {
  if (PORTAL.includes(target)) return false;
  if (actor === 'super_admin') return true;
  if (actor === 'owner') return target !== 'super_admin';
  if (actor === 'principal') return target !== 'super_admin' && target !== 'owner';
  return false;
}

/**
 * May `actor` note `target` as the role a staff record's future login will get? Anyone who registers staff may
 * note an ordinary role; a role that runs the school needs someone who could hand it out themselves.
 */
export function canNoteRole(actor: string, target: string): boolean {
  if (PORTAL.includes(actor) || PORTAL.includes(target)) return false;
  return canGrantRole(actor, target) || !RUNS_THE_SCHOOL.includes(target);
}

export const rolesToGrant = (actor: string) => STAFF_ROLE_OPTIONS.filter((o) => canGrantRole(actor, o.value));
export const rolesToNote = (actor: string) => STAFF_ROLE_OPTIONS.filter((o) => canNoteRole(actor, o.value));

/** What to tell someone whose chosen role the database refused (app.assert_can_preset_login_role). */
export const ROLE_REFUSED = 'Your role cannot choose that role. Pick a different one, or ask the principal or owner.';
export const isRoleRefusal = (error: { message: string; details?: string | null }): boolean =>
  error.message.includes('FORBIDDEN') && (error.details ?? '').includes('cannot grant that role');
