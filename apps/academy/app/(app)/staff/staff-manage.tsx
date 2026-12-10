'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { roleLabel, rolesToGrant, rolesToNote } from '@/lib/staff-roles';
import { staffDetailsSchema, type StaffDetails } from '@/lib/staff-details';
import { changeStaffRole, changeStaffUsername, deleteStaffAddedByMistake, getStaffDetails, setStaffLoginActive, updateStaffDetails } from './manage-actions';
import { ResetStaffPassword } from './login-slip';

export type ManagedStaff = {
  id: string;
  name: string;
  role: string | null;
  /** Null when they have no login yet. */
  login: { username: string | null; active: boolean } | null;
};
export type Option = { id: string; name_en: string };

type Dialog = 'edit' | 'role' | 'login' | 'delete' | null;
const SELECT = 'h-10 w-full rounded-md border bg-background px-3 text-sm';

const MANAGERS = ['super_admin', 'owner', 'principal', 'hr_manager'];
const LOGIN_MANAGERS = ['super_admin', 'owner', 'principal'];
const DELETERS = ['super_admin', 'owner', 'hr_manager'];

/**
 * Everything that can be done to one staff member, from the directory's "⋯" or the profile's Manage
 * button. Items appear only for the roles allowed to use them; the database checks again.
 */
export function StaffActionsMenu({
  staff,
  actorRole,
  departments,
  designations,
  onChangeDepartment,
  label,
}: {
  staff: ManagedStaff;
  actorRole: string;
  departments: Option[];
  designations: Option[];
  /** The directory's own department dialog; the profile leaves it out (department is in Edit details). */
  onChangeDepartment?: () => void;
  /** Shown as a labelled button (the profile) instead of an icon (the directory). */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [place, setPlace] = useState<React.CSSProperties>({});
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const shut = () => setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('resize', shut);
    };
  }, [open]);

  // Fixed to the window, not the row: the directory's table scrolls sideways and would cut the menu off.
  const toggleMenu = (button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    const below = window.innerHeight - r.bottom > 300;
    setPlace({ position: 'fixed', right: window.innerWidth - r.right, ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }) });
    setOpen(!open);
  };

  const canManage = MANAGERS.includes(actorRole);
  const canLogin = LOGIN_MANAGERS.includes(actorRole);
  const canDelete = DELETERS.includes(actorRole);
  const pick = (d: Dialog) => {
    setOpen(false);
    setDialog(d);
  };
  const item = 'block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted';

  return (
    <div className="relative inline-block text-left" ref={ref}>
      {label ? (
        <Button type="button" variant="outline" size="sm" onClick={(e) => toggleMenu(e.currentTarget)} aria-haspopup="menu" aria-expanded={open} data-testid="staff-manage-button">
          {label}
        </Button>
      ) : (
        <button
          type="button"
          onClick={(e) => toggleMenu(e.currentTarget)}
          className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={`Actions for ${staff.name}`}
          aria-haspopup="menu"
          aria-expanded={open}
          data-testid={`staff-actions-${staff.name}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      )}
      {open && (
        <div role="menu" style={place} className="z-50 w-56 rounded-md border bg-popover p-1 shadow-lg" data-testid="staff-actions-menu">
          {!label && (
            <Link href={`/staff/${staff.id}`} className={item} role="menuitem">
              Open profile
            </Link>
          )}
          {canManage && (
            <>
              <button type="button" role="menuitem" className={item} onClick={() => pick('edit')}>
                Edit details
              </button>
              {onChangeDepartment && (
                <button
                  type="button"
                  role="menuitem"
                  className={item}
                  onClick={() => {
                    setOpen(false);
                    onChangeDepartment();
                  }}
                >
                  Change department
                </button>
              )}
              <button type="button" role="menuitem" className={item} onClick={() => pick('role')}>
                Change role
              </button>
            </>
          )}
          {canLogin && (
            <button type="button" role="menuitem" className={item} onClick={() => pick('login')}>
              {staff.login ? 'Login and password' : 'Give a login'}
            </button>
          )}
          {canDelete && (
            <>
              <div className="my-1 h-px bg-border" />
              <Link href={`/staff/${staff.id}#leaving`} className={item} role="menuitem">
                Leaves the school…
              </Link>
              <button type="button" role="menuitem" className={`${item} text-destructive`} onClick={() => pick('delete')}>
                Delete — added by mistake
              </button>
            </>
          )}
        </div>
      )}

      {dialog === 'edit' && <EditDetailsDialog staff={staff} departments={departments} designations={designations} onClose={() => setDialog(null)} />}
      {dialog === 'role' && <RoleDialog staff={staff} actorRole={actorRole} onClose={() => setDialog(null)} />}
      {dialog === 'login' && <LoginDialog staff={staff} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDialog staff={staff} onClose={() => setDialog(null)} />}
    </div>
  );
}

function EditDetailsDialog({ staff, departments, designations, onClose }: { staff: ManagedStaff; departments: Option[]; designations: Option[]; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [loaded, setLoaded] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<StaffDetails>({ resolver: zodResolver(staffDetailsSchema) });

  useEffect(() => {
    void getStaffDetails(staff.id).then((r) => {
      if (r.error || !r.details) {
        toast.error(r.error ?? 'Could not load the details.');
        closeRef.current();
        return;
      }
      reset(r.details);
      setLoaded(true);
    });
  }, [staff.id, reset]);

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await updateStaffDetails(staff.id, v);
      if (r.error) return void toast.error(r.error);
      toast.success(`Saved ${v.fullName}'s details.`);
      onClose();
      router.refresh();
    }),
  );

  const field = (name: keyof StaffDetails, labelText: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`sd-${name}`}>{labelText}</Label>
      <Input id={`sd-${name}`} {...props} {...register(name)} />
      {errors[name] && <p className="text-xs text-destructive">{errors[name]?.message}</p>}
    </div>
  );

  const select = (name: 'gender' | 'contractType' | 'designationId' | 'departmentId', labelText: string, options: { value: string; label: string }[]) => (
    <div className="space-y-1">
      <Label htmlFor={`sd-${name}`}>{labelText}</Label>
      <select id={`sd-${name}`} className={SELECT} {...register(name)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
  const date = (name: 'dob' | 'doj', labelText: string) => (
    <div className="space-y-1">
      <Label htmlFor={`sd-${name}`}>{labelText}</Label>
      <Controller control={control} name={name} render={({ field: f }) => <DatePicker id={`sd-${name}`} value={f.value} onChange={f.onChange} onBlur={f.onBlur} />} />
    </div>
  );
  const section = (title: string, children: React.ReactNode) => (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </section>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${staff.name}`}
      description="The CNIC stays as registered."
      size="xl"
      footer={
        loaded && (
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="staff-details-form" disabled={pending} data-testid="save-staff-details">
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </>
        )
      }
    >
      {!loaded ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
      ) : (
        <form id="staff-details-form" onSubmit={onSubmit} className="space-y-5" noValidate data-testid="staff-details-form">
          {section(
            'Personal',
            <>
              {field('fullName', 'Name')}
              {field('fullNameUr', 'Name in Urdu', { dir: 'rtl' })}
              {select('gender', 'Gender', [
                { value: 'female', label: 'Female' },
                { value: 'male', label: 'Male' },
                { value: 'other', label: 'Other' },
              ])}
              {date('dob', 'Date of birth')}
            </>,
          )}
          {section(
            'Work',
            <>
              {select('contractType', 'Contract', [
                { value: 'permanent', label: 'Permanent' },
                { value: 'contractual', label: 'Contract' },
                { value: 'visiting', label: 'Visiting' },
              ])}
              {date('doj', 'Date of joining')}
              {select('designationId', 'Designation', [{ value: '', label: 'None' }, ...designations.map((d) => ({ value: d.id, label: d.name_en }))])}
              {select('departmentId', 'Department', [{ value: '', label: 'None' }, ...departments.map((d) => ({ value: d.id, label: d.name_en }))])}
              <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
                <input type="checkbox" {...register('alsoTeaches')} data-testid="also-teaches" />
                <span className="font-medium">Also teaches</span>
                <span className="text-muted-foreground">— keeps their role, and appears in the teacher lists</span>
              </label>
            </>,
          )}
          {section(
            'Contact',
            <>
              {field('mobile', 'Mobile', { inputMode: 'tel' })}
              {field('altMobile', 'Second mobile', { inputMode: 'tel' })}
              {field('address', 'Address')}
              {field('emergencyContact', 'Emergency contact')}
            </>,
          )}
        </form>
      )}
    </Modal>
  );
}

function RoleDialog({ staff, actorRole, onClose }: { staff: ManagedStaff; actorRole: string; onClose: () => void }) {
  // With a login the role is handed out now; without one it is a note for later. The database checks both.
  const options = staff.login ? rolesToGrant(actorRole) : rolesToNote(actorRole);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState(staff.role ?? '');
  const save = () =>
    startTransition(async () => {
      const r = await changeStaffRole(staff.id, role);
      if (r.error) return void toast.error(r.error);
      toast.success(`${staff.name} is now ${roleLabel(role)}.`);
      onClose();
      router.refresh();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Role of ${staff.name}`}
      description={staff.login ? 'Their login changes too, the next time they sign in.' : 'Their login gets this role when they are given one.'}
      size="sm"
    >
      <div className="space-y-4">
        <select aria-label="Role" className={SELECT} value={role} onChange={(e) => setRole(e.target.value)} data-testid="change-staff-role-select">
          <option value="">Choose a role</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={pending || !role || role === staff.role} onClick={save} data-testid="save-staff-role">
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function LoginDialog({ staff, onClose }: { staff: ManagedStaff; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [username, setUsername] = useState(staff.login?.username ?? '');

  if (!staff.login) {
    return (
      <Modal open onClose={onClose} title={`Give ${staff.name} a login`} size="sm">
        <p className="text-sm">
          Give a login from their profile: a username and password slip, or an email invite.{' '}
          <Link href={`/staff/${staff.id}`} className="font-medium underline">
            Open the profile
          </Link>
          .
        </p>
      </Modal>
    );
  }

  const rename = () =>
    startTransition(async () => {
      const r = await changeStaffUsername(staff.id, username);
      if (r.error) return void toast.error(r.error);
      toast.success(`They now sign in as ${r.loginName}.`);
      onClose();
      router.refresh();
    });
  const toggle = () =>
    startTransition(async () => {
      const r = await setStaffLoginActive(staff.id, !staff.login!.active);
      if (r.error) return void toast.error(r.error);
      toast.success(staff.login!.active ? `${staff.name}'s login is suspended.` : `${staff.name} can sign in again.`);
      onClose();
      router.refresh();
    });

  return (
    <Modal open onClose={onClose} title={`${staff.name}'s login`} size="md">
      <div className="space-y-5 text-sm" data-testid="staff-login-dialog">
        <p>
          Status:{' '}
          <span className={staff.login.active ? 'font-medium text-emerald-700' : 'font-medium text-amber-700'}>{staff.login.active ? 'Can sign in' : 'Suspended'}</span>
        </p>

        {staff.login.username !== null && (
          <section className="space-y-2">
            <Label htmlFor="sl-username">Username</Label>
            <div className="flex gap-2">
              <Input id="sl-username" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoComplete="off" />
              <Button type="button" variant="outline" disabled={pending || !username || username === staff.login.username} onClick={rename} data-testid="save-staff-username">
                Change
              </Button>
            </div>
          </section>
        )}

        {staff.login.username !== null && (
          <section className="space-y-2">
            <p className="font-medium">Password</p>
            <ResetStaffPassword staffId={staff.id} />
          </section>
        )}

        <section className="flex items-center justify-between gap-3 border-t pt-4">
          <p className="text-muted-foreground">{staff.login.active ? 'Stops them signing in. Nothing is deleted.' : 'Lets them sign in again.'}</p>
          <Button type="button" variant={staff.login.active ? 'destructive' : 'default'} disabled={pending} onClick={toggle} data-testid="toggle-staff-login">
            {staff.login.active ? 'Suspend login' : 'Reactivate login'}
          </Button>
        </section>
      </div>
    </Modal>
  );
}

function DeleteDialog({ staff, onClose }: { staff: ManagedStaff; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const remove = () =>
    startTransition(async () => {
      const r = await deleteStaffAddedByMistake(staff.id);
      if (r.error) return void toast.error(r.error, { duration: 10000 });
      toast.success(`${staff.name} is deleted.`);
      onClose();
      router.push('/staff');
      router.refresh();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${staff.name}?`}
      description="Only for a record added by mistake, such as a template example or a duplicate. Their login is deleted too. It cannot be undone."
      size="sm"
    >
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">If they have any attendance, salary, classes or documents, the delete is refused: use &quot;Leaves the school&quot; for them.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={remove} data-testid="confirm-delete-staff">
            {pending ? 'Deleting…' : 'Delete'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
