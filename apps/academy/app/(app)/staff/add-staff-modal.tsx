'use client';

import * as React from 'react';
import { toast } from 'sonner';
import {
  UserPlus,
  UserCheck,
  ChevronDown,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { DatePicker } from '@/components/ui/date-picker';
import { useRouter } from 'next/navigation';
import { registerStaffMember } from './actions';
import { canGrantRole, rolesToNote } from '@/lib/staff-roles';
import type { InviteDelivery } from '@/lib/staff-invite';
import { InviteLinkPanel } from './invite-link-panel';
import { todayPk } from '@/lib/dates';
import { FieldMessage, fieldProps } from '@/components/ui/field-message';
import { checkNewStaff, firstProblem, type NewStaffField } from '@/lib/staff-new-check';

const FIELD_ID: Record<NewStaffField, string> = {
  fullName: 'staff-full-name',
  cnic: 'staff-cnic',
  passportNo: 'staff-passport',
  dob: 'staff-dob',
  doj: 'staff-doj',
  mobile: 'staff-mobile',
  email: 'staff-email',
};


export interface AddStaffModalProps {
  campusId: string;
  campusName?: string;
  departments?: { id: string; name_en: string; code: string; name_ur?: string | null }[];
  triggerButton?: React.ReactNode;
  /** The signed-in person's role: the role list offers only what they may choose for a new member. */
  actorRole: string;
}

export function AddStaffModal({
  campusId,
  campusName,
  departments = [],
  triggerButton,
  actorRole,
}: AddStaffModalProps) {
  const roleOptions = rolesToNote(actorRole);
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  // Form State
  const [fullName, setFullName] = React.useState('');
  const [fullNameUr, setFullNameUr] = React.useState('');
  const [gender, setGender] = React.useState<'male' | 'female' | 'other'>('male');
  const [idDocType, setIdDocType] = React.useState<'cnic' | 'passport'>('cnic');
  const [cnic, setCnic] = React.useState('');
  const [passportNo, setPassportNo] = React.useState('');
  const [dob, setDob] = React.useState('');
  const [doj, setDoj] = React.useState<string>(todayPk());
  const [contractType, setContractType] = React.useState<'permanent' | 'contractual' | 'visiting'>('permanent');
  const [mobile, setMobile] = React.useState('');
  const [altMobile, setAltMobile] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [emergencyContact, setEmergencyContact] = React.useState('');
  const [role, setRole] = React.useState<string>('subject_teacher');
  // Only someone who may hand out this role may invite a login for it (invite_user decides).
  const canInvite = canGrantRole(actorRole, role);
  const [departmentId, setDepartmentId] = React.useState<string>('');
  const [email, setEmail] = React.useState('');
  const [loginSkipped, setLoginSkipped] = React.useState(false);
  // Problems found before sending, each shown under its own field; and the server's answer.
  const [errors, setErrors] = React.useState<Partial<Record<NewStaffField, string>>>({});
  const [serverError, setServerError] = React.useState<string | null>(null);
  // The optional details (another name, a second phone, the address, an emergency contact) start
  // folded away, so the dialog opens on the eleven fields that are needed.
  const [moreOpen, setMoreOpen] = React.useState(false);
  const clear = (f: NewStaffField) => setErrors((e) => (e[f] ? { ...e, [f]: undefined } : e));

  // Registration Result
  const [delivery, setDelivery] = React.useState<{ email: string; delivery: InviteDelivery } | null>(null);
  const [createdStaff, setCreatedStaff] = React.useState<{
    staff_id: string;
    employee_code: string;
    full_name: string;
  } | null>(null);

  const resetForm = () => {
    setFullName('');
    setFullNameUr('');
    setGender('male');
    setIdDocType('cnic');
    setCnic('');
    setPassportNo('');
    setDob('');
    setDoj(todayPk());
    setContractType('permanent');
    setMobile('');
    setAltMobile('');
    setAddress('');
    setEmergencyContact('');
    setRole('subject_teacher');
    setDepartmentId('');
    setEmail('');
    setLoginSkipped(false);
    setCreatedStaff(null);
    setErrors({});
    setServerError(null);
    setMoreOpen(false);
  };

  // CNIC automatic formatting (xxxxx-xxxxxxx-x)
  const handleCnicChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, '').slice(0, 13);
    if (val.length > 5 && val.length <= 12) {
      val = `${val.slice(0, 5)}-${val.slice(5)}`;
    } else if (val.length > 12) {
      val = `${val.slice(0, 5)}-${val.slice(5, 12)}-${val.slice(12, 13)}`;
    }
    setCnic(val);
    clear('cnic');
  };

  // Mobile formatting (03xx-xxxxxxx)
  const handleMobileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, '').slice(0, 11);
    if (val.length > 4) {
      val = `${val.slice(0, 4)}-${val.slice(4)}`;
    }
    setMobile(val);
    clear('mobile');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    // Every problem at once, each under its field, and the cursor on the first one.
    const found = checkNewStaff({ fullName, idDocType, cnic, passportNo, dob, doj, mobile, email, emailUsed: canInvite }, todayPk());
    setErrors(found);
    const first = firstProblem(found);
    if (first) {
      document.getElementById(FIELD_ID[first])?.focus();
      return;
    }

    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('fullName', fullName);
    if (fullNameUr) fd.set('fullNameUr', fullNameUr);
    fd.set('gender', gender);
    fd.set('idDocumentType', idDocType);
    if (idDocType === 'cnic') fd.set('cnic', cnic);
    if (idDocType === 'passport') fd.set('passportNo', passportNo);
    fd.set('dob', dob);
    fd.set('doj', doj);
    fd.set('contractType', contractType);
    fd.set('mobile', mobile);
    if (altMobile) fd.set('altMobile', altMobile);
    if (address) fd.set('address', address);
    if (emergencyContact) fd.set('emergencyContact', emergencyContact);
    fd.set('role', role);
    if (departmentId && departmentId !== 'none') fd.set('departmentId', departmentId);
    if (email && canInvite) fd.set('email', email);

    startTransition(async () => {
      const result = await registerStaffMember(fd);
      if (result.error) {
        toast.error(result.error);
        setServerError(result.error);
      } else {
        toast.success(`Staff added. Employee code: ${result.data?.employee_code}`);
        setCreatedStaff(result.data ?? null);
        setDelivery(result.delivery && email ? { email, delivery: result.delivery } : null);
        setLoginSkipped(result.loginSkipped === true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('staff-directory-updated', {
              detail: {
                ...result.data,
                departmentId: departmentId && departmentId !== 'none' ? departmentId : null,
                role,
              },
            })
          );
        }
      }
    });
  };

  return (
    <>
      {triggerButton ? (
        <div
          onClick={() => {
            resetForm();
            setOpen(true);
          }}
        >
          {triggerButton}
        </div>
      ) : (
        <Button
          onClick={() => {
            resetForm();
            setOpen(true);
          }}
          data-testid="open-add-staff-modal"
          className="gap-2 bg-primary hover:bg-primary/90 text-primary-foreground"
        >
          <UserPlus className="h-4 w-4" />
          <span>Add staff</span>
        </Button>
      )}

      <Modal
        open={open}
        onClose={() => {
          const wasCreated = Boolean(createdStaff);
          setOpen(false);
          resetForm();
          if (wasCreated) {
            router.refresh();
          }
        }}
        title={createdStaff ? 'Staff added' : 'Add a staff member'}
        description={
          createdStaff
            ? 'Their staff record is saved.'
            : campusName
            ? `Fill in their details to add them to ${campusName}.`
            : 'Fill in their details to add them.'
        }
        size="lg"
      >
        {createdStaff ? (
          <div className="space-y-6 py-2" data-testid="staff-created-success-card">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20 p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold">
                  <UserCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-lg text-emerald-950 dark:text-emerald-200">
                    {createdStaff.full_name}
                  </h3>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Official Employee Code: <span className="font-mono font-bold">{createdStaff.employee_code}</span>
                  </p>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {departmentId && departmentId !== 'none'
                  ? 'They are now in your staff list and their department.'
                  : 'They are now in your staff list. Add them to a department on the Departments page.'}
              </p>
            </div>
            {delivery && <InviteLinkPanel email={delivery.email} delivery={delivery.delivery} />}
            {loginSkipped && (
              <p className="rounded-md border border-warning bg-warning-muted p-3 text-sm" data-testid="login-skipped">
                Their record is saved, but no login was created: your role cannot give logins. Ask the principal or the owner to give them one from the staff list.
              </p>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => {
                  resetForm();
                  setCreatedStaff(null);
                  setDelivery(null);
                  router.refresh();
                }}
              >
                Add another
              </Button>
              <Button
                onClick={() => {
                  setOpen(false);
                  resetForm();
                  router.refresh();
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6 py-2" noValidate>
            {/* 1. Personal & Identity */}
            <div className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground pb-1 border-b">
                1. Personal details
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-full-name">Full Name *</Label>
                  <Input
                    id="staff-full-name"
                    data-testid="staff-full-name"
                    placeholder="e.g. Syed Tariq Mehmood"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      clear('fullName');
                    }}
                    required
                    {...fieldProps('staff-full-name', errors.fullName)}
                  />
                  <FieldMessage forId="staff-full-name" message={errors.fullName} />
                </div>

              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-gender">Gender *</Label>
                  <div className="relative">
                    <select
                      id="staff-gender"
                      data-testid="staff-gender-select"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as 'male' | 'female' | 'other')}
                      className="flex h-10 w-full appearance-none items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
                    >
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="other">Other</option>
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-50" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="staff-id-doc-type">ID Document *</Label>
                  <div className="relative">
                    <select
                      id="staff-id-doc-type"
                      data-testid="staff-id-doc-type-select"
                      value={idDocType}
                      onChange={(e) => setIdDocType(e.target.value as 'cnic' | 'passport')}
                      className="flex h-10 w-full appearance-none items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
                    >
                      <option value="cnic">CNIC</option>
                      <option value="passport">Passport</option>
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-50" />
                  </div>
                </div>

                {idDocType === 'cnic' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="staff-cnic">CNIC Number *</Label>
                    <Input
                      id="staff-cnic"
                      data-testid="staff-cnic"
                      placeholder="35201-1234567-1"
                      value={cnic}
                      onChange={handleCnicChange}
                      maxLength={15}
                      required
                      {...fieldProps('staff-cnic', errors.cnic)}
                    />
                    <FieldMessage forId="staff-cnic" message={errors.cnic} />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="staff-passport">Passport Number *</Label>
                    <Input
                      id="staff-passport"
                      data-testid="staff-passport"
                      placeholder="e.g. PK1234567"
                      value={passportNo}
                      onChange={(e) => {
                        setPassportNo(e.target.value);
                        clear('passportNo');
                      }}
                      required
                      {...fieldProps('staff-passport', errors.passportNo)}
                    />
                    <FieldMessage forId="staff-passport" message={errors.passportNo} />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-dob">Date of Birth *</Label>
                  <DatePicker
                    id="staff-dob"
                    data-testid="staff-dob"
                    value={dob}
                    onChange={(v) => {
                      setDob(v);
                      clear('dob');
                    }}
                    placeholder="Choose date of birth"
                    required
                    {...fieldProps('staff-dob', errors.dob)}
                  />
                  <FieldMessage forId="staff-dob" message={errors.dob} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="staff-doj">Date of Joining *</Label>
                  <DatePicker
                    id="staff-doj"
                    data-testid="staff-doj"
                    value={doj}
                    onChange={(v) => {
                      setDoj(v);
                      clear('doj');
                    }}
                    placeholder="Choose date of joining"
                    required
                    {...fieldProps('staff-doj', errors.doj)}
                  />
                  <FieldMessage forId="staff-doj" message={errors.doj} />
                </div>
              </div>
            </div>

            {/* 2. Role & Department */}
            <div className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground pb-1 border-b">
                2. Role and department
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-role">Role *</Label>
                  <div className="relative">
                    <select
                      id="staff-role"
                      data-testid="staff-role-select"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="flex h-10 w-full appearance-none items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
                    >
                      {roleOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-50" />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="staff-contract-type">Contract Type *</Label>
                  <div className="relative">
                    <select
                      id="staff-contract-type"
                      data-testid="staff-contract-type-select"
                      value={contractType}
                      onChange={(e) => setContractType(e.target.value as 'permanent' | 'contractual' | 'visiting')}
                      className="flex h-10 w-full appearance-none items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
                    >
                      <option value="permanent">Permanent</option>
                      <option value="contractual">Contract</option>
                      <option value="visiting">Visiting / Part-time</option>
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-50" />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="staff-department">Department</Label>
                <div className="relative">
                  <select
                    id="staff-department"
                    data-testid="staff-department-select"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="flex h-10 w-full appearance-none items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
                  >
                    <option value="">-- Choose a department --</option>
                    <option value="none">-- None (office staff) --</option>
                    {departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.code} — {dept.name_en}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-50" />
                </div>
              </div>

              {/* What they can teach needs a class range and their login, so it is recorded on its own screen. */}
              {role.includes('teacher') && (
                <p className="text-[11px] text-muted-foreground" data-testid="teachable-hint">
                  Once they have a login, record what they can teach under Academic Setup, Teachable subjects.
                </p>
              )}
            </div>

            {/* 3. Contact Details */}
            <div className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground pb-1 border-b">
                3. Contact
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-mobile">Mobile Number (WhatsApp) *</Label>
                  <Input
                    id="staff-mobile"
                    data-testid="staff-mobile"
                    placeholder="0300-1234567"
                    value={mobile}
                    onChange={handleMobileChange}
                    maxLength={12}
                    required
                    {...fieldProps('staff-mobile', errors.mobile)}
                  />
                  <FieldMessage forId="staff-mobile" message={errors.mobile} />
                </div>
              </div>
            </div>

            {/* 4. Portal Account */}
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground pb-1 border-b">
                4. Login (optional)
              </div>

              {canInvite ? (
                <div className="space-y-1.5">
                  <Label htmlFor="staff-email">Email for their login (optional)</Label>
                  <Input
                    id="staff-email"
                    data-testid="staff-email"
                    type="email"
                    placeholder="teacher@school.edu.pk"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clear('email');
                    }}
                    {...fieldProps('staff-email', errors.email)}
                  />
                  <FieldMessage forId="staff-email" message={errors.email} />
                  <p className="text-[11px] text-muted-foreground">
                    If you add an email, they get a login invite. After saving, you can share the link.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground" data-testid="login-by-leader">
                  A login is given by the principal or the owner, from this person&apos;s row in the staff list. You can add them now and note their role.
                </p>
              )}
            </div>

            {/* 5. Optional details, folded away */}
            <details
              open={moreOpen}
              onToggle={(e) => setMoreOpen(e.currentTarget.open)}
              className="rounded-md border px-3 py-2"
              data-testid="staff-more-details"
            >
              <summary className="cursor-pointer text-sm font-medium" data-testid="staff-more-details-toggle">
                More details (optional)
                <span className="ml-1 font-normal text-muted-foreground">another name, a second phone, home address, emergency contact</span>
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-full-name-ur">Other name, e.g. on certificates</Label>
                  <Input
                    id="staff-full-name-ur"
                    data-testid="staff-full-name-ur"
                    placeholder="e.g. Tariq Mehmood Chishti"
                    value={fullNameUr}
                    onChange={(e) => setFullNameUr(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-alt-mobile">Second phone</Label>
                  <Input
                    id="staff-alt-mobile"
                    data-testid="staff-alt-mobile"
                    placeholder="e.g. 042-35891234"
                    value={altMobile}
                    onChange={(e) => setAltMobile(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-address">Home address</Label>
                  <Input
                    id="staff-address"
                    data-testid="staff-address"
                    placeholder="House / Street, Area, City"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-emergency">Emergency contact</Label>
                  <Input
                    id="staff-emergency"
                    data-testid="staff-emergency"
                    placeholder="e.g. Brother: 0321-9876543"
                    value={emergencyContact}
                    onChange={(e) => setEmergencyContact(e.target.value)}
                  />
                </div>
              </div>
            </details>

            {serverError && (
              <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="staff-registration-error">
                {serverError}
              </p>
            )}

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-3 border-t">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={pending}
                data-testid="submit-staff-registration"
                className="bg-primary hover:bg-primary/90 text-primary-foreground"
              >
                {pending ? 'Saving…' : 'Add staff'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
