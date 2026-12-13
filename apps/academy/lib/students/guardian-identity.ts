// A parent's CNIC is an identity paper. Only the roles that handle such papers read it: the
// school's leadership and the front office (admissions officer, receptionist). The database
// enforces this (app.fn_can_read_guardian_identity); this list only decides what a screen offers.
export const GUARDIAN_IDENTITY_ROLES = ['super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'receptionist'] as const;

export function canReadGuardianIdentity(role: string | null | undefined): boolean {
  return !!role && (GUARDIAN_IDENTITY_ROLES as readonly string[]).includes(role);
}
