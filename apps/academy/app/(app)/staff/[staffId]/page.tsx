import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { isHrWriter, one } from '@/lib/hr/current-role';
import { PhotoUpload } from '@/components/photo-upload';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CorrectionForm, IssueForm, ReinstateForm } from './discipline-forms';
import { InitiateExitForm } from '../exits/exit-forms';
import { GiveLoginForm } from '../give-login-form';
import { ResetStaffPassword } from '../login-slip';
import { StaffActionsMenu } from '../staff-manage';
import { staffUsername } from '@/lib/auth/staff-username';
import { roleLabel } from '@/lib/staff-roles';
import { ActionForm } from '@/components/action-form';
import { ActionButton } from '@/components/spec-form';
import { Button } from '@/components/ui/button';
import { CONTRACT_TYPE_LABEL } from '@/lib/validation/staff';
import { formatDatePk, formatDateTimePk, todayPk } from '@/lib/dates';
import { pkr } from '@/lib/rpc-action';
import { addStaffContract, confirmProbation, linkStaffLogin, setStaffBankAccount } from './contract-actions';
import { frameActor } from '@/lib/frame';

export const metadata = { title: 'Staff member' };

export const dynamic = 'force-dynamic';

const TYPE_LABEL: Record<string, string> = {
  warning: 'Warning',
  show_cause: 'Show-cause notice',
  inquiry: 'Inquiry',
  suspension: 'Suspension',
  termination: 'Termination (misconduct)',
  reinstatement: 'Reinstatement',
};

type DisciplinaryRow = {
  id: string;
  action_type: string;
  issued_on: string;
  issued_by_name: string | null;
  description: string;
  response_due_on: string | null;
  staff_response: string | null;
  responded_at: string | null;
  outcome: string | null;
  supersedes_id: string | null;
  created_at: string;
  superseded: boolean;
};

export default async function StaffProfilePage({ params }: { params: Promise<{ staffId: string }> }) {
  const { staffId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(staffId)) notFound();
  const supabase = await supabaseServer();
  const actor = await frameActor();

  const { data: staff } = await supabase
    .from('staff')
    .select('id, user_id, login_role, also_teaches, employee_code, full_name, full_name_ur, employment_status, contract_type, doj, photo_path, designation:designation_id(name_en), department:department_id(name_en)')
    .eq('id', staffId)
    .maybeSingle();
  if (!staff) notFound();

  const { data: compliance } = await supabase.from('v_staff_compliance').select('compliance_status, expired_types, missing_types').eq('staff_id', staffId).maybeSingle();

  // FR-D15: the disciplinary record. HR and the Owner read it through the
  // restricted RPC; anyone else only ever gets the rows they issued themselves
  // (RLS), and the section is not rendered at all when there are none.
  const isReader = actor?.role === 'hr_manager' || actor?.role === 'owner';
  const canIssue = isReader || actor?.role === 'principal';
  let records: DisciplinaryRow[] = [];
  if (isReader) {
    const { data } = await supabase.rpc('list_staff_disciplinary', { p_staff_id: staffId });
    records = (data ?? []) as DisciplinaryRow[];
  } else {
    const { data } = await supabase
      .from('staff_disciplinary')
      .select('id, action_type, issued_on, description, response_due_on, staff_response, responded_at, outcome, supersedes_id, created_at')
      .eq('staff_id', staffId)
      .order('created_at');
    records = (data ?? []).map((r) => ({ ...r, issued_by_name: actor?.fullName ?? null, superseded: false }));
  }
  const showDiscipline = isReader || records.length > 0;
  const supersededIds = new Set(records.filter((r) => r.supersedes_id).map((r) => r.supersedes_id as string));

  // FR-D16: an exit in progress (or the chance to start one) for HR.
  const canHr = isHrWriter(actor?.role);
  const canBank = canHr || actor?.role === 'accountant';
  const { data: bank } = canBank
    ? await supabase.from('staff_bank_account').select('bank_name, account_title, account_no').eq('staff_id', staffId).maybeSingle()
    : { data: null };
  const { data: openExit } = canHr ? await supabase.from('staff_exit').select('id, status, exit_type, last_working_date').eq('staff_id', staffId).neq('status', 'completed').maybeSingle() : { data: null };

  const { data: contracts } = canHr
    ? await supabase
        .from('staff_contract')
        .select('id, contract_type, start_date, end_date, notice_period_days, contracted_periods_per_week, probation_confirmed_at, staff_contract_pay(gross_salary)')
        .eq('staff_id', staffId)
        .order('start_date', { ascending: false })
    : { data: null };
  const canLink = canHr;
  const [{ data: users }, { data: linkedStaff }] = canLink
    ? await Promise.all([
        supabase.from('app_user').select('user_id, full_name, app_role').eq('status', 'active').neq('app_role', 'parent').order('full_name'),
        supabase.from('staff').select('user_id').not('user_id', 'is', null),
      ])
    : [{ data: null }, { data: null }];
  const taken = new Set((linkedStaff ?? []).map((r) => r.user_id).filter((u) => u !== staff.user_id));
  const linkedUser = (users ?? []).find((u) => u.user_id === staff.user_id);
  const canInvite = ['owner', 'principal', 'super_admin'].includes(actor?.role ?? '');
  const { data: invite } =
    canInvite && !staff.user_id
      ? await supabase.from('tenant_invitation').select('id, email, app_role').eq('staff_id', staff.id).is('accepted_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
      : { data: null };
  const { data: school } = canInvite ? await supabase.from('tenant').select('slug').limit(1).maybeSingle() : { data: null };
  const canManage = ['super_admin', 'owner', 'principal', 'hr_manager'].includes(actor?.role ?? '');
  const [{ data: account }, { data: departmentList }, { data: designationList }] = canManage
    ? await Promise.all([
        staff.user_id ? supabase.from('app_user').select('username, status, app_role').eq('user_id', staff.user_id).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('department').select('id, name_en').order('name_en'),
        supabase.from('designation').select('id, name_en').order('name_en'),
      ])
    : [{ data: null }, { data: null }, { data: null }];
  const { data: photo } = staff.photo_path ? await supabase.storage.from('staff-photos').createSignedUrl(staff.photo_path, 3600) : { data: null };
  const designation = one(staff.designation)?.name_en;
  const department = one(staff.department)?.name_en;
  const complianceStatus = compliance?.compliance_status ?? null;

  // What the staff import or registration already knows, so the first contract is one click.
  const { data: payroll } = canHr && (contracts ?? []).length === 0
    ? await supabase.from('employee_salary_structure').select('basic_paisa').eq('staff_id', staff.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const knownContractType = staff.contract_type === 'contractual' ? 'contract' : staff.contract_type in CONTRACT_TYPE_LABEL ? staff.contract_type : undefined;
  const contractName: Record<string, string> = { permanent: 'Permanent', contractual: 'Contract', contract: 'Contract', visiting: 'Visiting', probation: 'Probation', part_time: 'Part-time' };
  const roleName = staff.login_role ? roleLabel(staff.login_role) : account?.app_role ? roleLabel(account.app_role) : null;
  const signInName = account?.username ? `${account.username}${school?.slug ? `@${school.slug}` : ''}` : null;
  const item = (label: string, value: React.ReactNode) => (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5">
        <div className="flex items-center gap-4">
          <PhotoUpload kind="staff" id={staff.id} name={staff.full_name} url={photo?.signedUrl ?? null} canEdit={canHr} />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold" data-testid="staff-name">
                {staff.full_name}
              </h1>
              <Badge variant={staff.employment_status === 'active' ? 'success' : 'outline'}>{staff.employment_status.replace('_', ' ')}</Badge>
            </div>
            {staff.full_name_ur && (
              <p lang="ur" className="text-sm text-muted-foreground">
                {staff.full_name_ur}
              </p>
            )}
            <p className="text-sm text-muted-foreground">{[roleName ?? 'Role not set', department, staff.employee_code].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Audit UX-03. Opens the leave form on this person; the same roles may apply for a colleague. */}
          {canManage && staff.employment_status === 'active' && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/leave?staff=${staff.id}`} data-testid="staff-record-leave">
                Record leave
              </Link>
            </Button>
          )}
          {canManage && (
            <StaffActionsMenu
              label="Manage"
              actorRole={actor?.role ?? ''}
              departments={departmentList ?? []}
              designations={designationList ?? []}
              staff={{
                id: staff.id,
                name: staff.full_name,
                role: staff.login_role ?? account?.app_role ?? null,
                login: staff.user_id ? { username: account?.username ?? null, active: account?.status === 'active' } : null,
              }}
            />
          )}
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-3" data-testid="staff-details">
            {item(
              'Role',
              <>
                {roleName ?? <span className="rounded bg-warning-muted px-1.5 py-0.5 text-xs font-normal text-foreground">Role not set</span>}
                {staff.also_teaches && <span className="ml-1.5 text-xs font-normal text-muted-foreground">· also teaches</span>}
              </>,
            )}
            {item('Designation', designation ?? '—')}
            {item('Department', department ?? '—')}
            {item('Joined', staff.doj ? formatDatePk(staff.doj) : '—')}
            {item('Contract', contractName[staff.contract_type] ?? staff.contract_type)}
            {item(
              'Documents',
              complianceStatus ? (
                <Link href="/staff/compliance" className="underline underline-offset-2">
                  {complianceStatus.replace('_', ' ')}
                </Link>
              ) : (
                '—'
              ),
            )}
          </dl>
        </CardContent>
      </Card>

      {(canLink || canInvite) && (
        <Card data-testid="login-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Login</CardTitle>
          </CardHeader>
          <CardContent className="max-w-2xl space-y-4 text-sm">
            {staff.user_id ? (
              <>
                <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3" data-testid="linked-login">
                  {item('Signs in as', signInName ? <span className="font-mono">{signInName}</span> : (linkedUser?.full_name ?? 'Their email'))}
                  {item('Role', roleName ?? '—')}
                  {item('Status', account ? (account.status === 'active' ? 'Can sign in' : 'Suspended') : '—')}
                </dl>
                {account?.username && <ResetStaffPassword staffId={staff.id} />}
                {canManage && <p className="text-muted-foreground">Change the username or suspend the login from Manage.</p>}
              </>
            ) : (
              <>
                <p data-testid="linked-login" className="text-muted-foreground">
                  No login yet. Without one they cannot be given periods or subjects, or see their own leave, payslips and timetable.
                </p>
                {canInvite && (
                  <GiveLoginForm
                    staffId={staff.id}
                    suggestedUsername={staffUsername(staff.full_name)}
                    schoolCode={school?.slug ?? null}
                    defaultRole={staff.login_role}
                    actorRole={actor?.role ?? ''}
                    pending={invite ? { id: invite.id, email: invite.email } : null}
                  />
                )}
              </>
            )}
            {canLink && (
              <details className="rounded-md border px-4 py-3">
                <summary className="cursor-pointer text-sm font-medium">{staff.user_id ? 'Link a different login, or unlink' : 'Already has a login? Link it'}</summary>
                <div className="pt-3">
                <ActionForm
                  testId="link-login-form"
                  submitLabel="Save"
                  action={linkStaffLogin.bind(null, staff.id)}
                  resetOnSuccess={false}
                  fields={[
                    {
                      name: 'userId',
                      label: 'Login',
                      type: 'select',
                      required: true,
                      defaultValue: staff.user_id ?? undefined,
                      options: [
                        ...(staff.user_id ? [{ value: 'none', label: 'No login (unlink)' }] : []),
                        ...(users ?? []).filter((u) => !taken.has(u.user_id)).map((u) => ({ value: u.user_id, label: `${u.full_name} (${u.app_role.replaceAll('_', ' ')})` })),
                      ],
                    },
                  ]}
                />
                </div>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      {canHr && (
        <Card data-testid="contract-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Contract and salary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {(contracts ?? []).length === 0 ? (
              <p className="text-muted-foreground">
                {payroll
                  ? 'No contract saved yet. The form is filled in from what you imported: check it and save.'
                  : 'No contract saved yet. Add one so the final settlement and security deposit know their salary.'}
              </p>
            ) : (
              <table className="w-full">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 pr-3">Type</th>
                    <th scope="col" className="pr-3">From</th>
                    <th scope="col" className="pr-3">To</th>
                    <th scope="col" className="pr-3 text-right">Gross / month</th>
                    <th scope="col" className="pr-3">Notice</th>
                    <th scope="col" />
                  </tr>
                </thead>
                <tbody>
                  {(contracts ?? []).map((c) => {
                    const gross = one(c.staff_contract_pay)?.gross_salary;
                    return (
                      <tr key={c.id} className="border-t" data-testid="contract-row">
                        <td className="py-1 pr-3">{CONTRACT_TYPE_LABEL[c.contract_type]}</td>
                        <td className="pr-3">{formatDatePk(c.start_date)}</td>
                        <td className="pr-3">{c.end_date ? formatDatePk(c.end_date) : 'Current'}</td>
                        <td className="pr-3 text-right tabular">{gross == null ? '-' : pkr(Math.round(Number(gross) * 100))}</td>
                        <td className="pr-3">{c.notice_period_days ? `${c.notice_period_days} days` : '-'}</td>
                        <td className="text-right">
                          {c.contract_type === 'probation' && !c.end_date && !c.probation_confirmed_at && (
                            <ActionButton label="Confirm probation" testId="confirm-probation" action={confirmProbation} args={[staffId, c.id]} />
                          )}
                          {c.probation_confirmed_at && <Badge variant="success">Confirmed</Badge>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <div>
              {(contracts ?? []).length > 0 && <h3 className="mb-2 font-medium">New contract or salary revision</h3>}
              <ActionForm
                testId="contract-form"
                submitLabel="Save contract"
                columns={4}
                action={addStaffContract.bind(null, staffId)}
                fields={[
                  {
                    name: 'contractType',
                    label: 'Type',
                    type: 'select',
                    required: true,
                    defaultValue: (contracts ?? []).length === 0 ? knownContractType : undefined,
                    options: Object.entries(CONTRACT_TYPE_LABEL).map(([value, label]) => ({ value, label })),
                  },
                  { name: 'startDate', label: 'Starts on', type: 'date', required: true, defaultValue: (contracts ?? []).length === 0 && staff.doj ? staff.doj : todayPk() },
                  {
                    name: 'grossSalaryPkr',
                    label: 'Gross salary per month (PKR)',
                    type: 'number',
                    required: true,
                    defaultValue: payroll ? String(Number(payroll.basic_paisa) / 100) : undefined,
                  },
                  { name: 'noticeDays', label: 'Notice period (days)', type: 'number', defaultValue: '30' },
                  { name: 'periodsPerWeek', label: 'Periods per week (teachers)', type: 'number' },
                ]}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {canBank && (
        <Card data-testid="bank-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Salary bank account</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              {bank ? `${bank.bank_name} · ${bank.account_title} · ${bank.account_no}` : 'No bank account on file, so this person shows as MISSING on the payroll bank file.'}
            </p>
            <div className="max-w-xl">
              <ActionForm
                testId="bank-form"
                submitLabel={bank ? 'Update bank account' : 'Save bank account'}
                action={setStaffBankAccount.bind(null, staffId)}
                fields={[
                  { name: 'bankName', label: 'Bank', required: true, defaultValue: bank?.bank_name ?? '' },
                  { name: 'accountTitle', label: 'Account title', required: true, defaultValue: bank?.account_title ?? staff.full_name },
                  { name: 'accountNo', label: 'IBAN or account number', required: true, placeholder: 'PK36MEZN0000001234567890', defaultValue: bank?.account_no ?? '' },
                ]}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {canHr && staff.employment_status !== 'exited' && (
        <Card data-testid="exit-card" id="leaving" className="scroll-mt-20">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Leaving the school</CardTitle>
          </CardHeader>
          <CardContent>
            {openExit ? (
              <p className="text-sm">
                An exit is in progress ({openExit.exit_type.replace('_', ' ')}, last day {openExit.last_working_date}).{' '}
                <Link href={`/staff/exits/${openExit.id}`} className="underline" data-testid="open-exit-link">
                  Open the clearance checklist
                </Link>
              </p>
            ) : (
              <InitiateExitForm staffId={staffId} />
            )}
          </CardContent>
        </Card>
      )}

      {canIssue && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Raise a disciplinary matter</CardTitle>
          </CardHeader>
          <CardContent>
            <IssueForm staffId={staffId} canTerminate={isReader} />
          </CardContent>
        </Card>
      )}

      {showDiscipline && (
        <Card data-testid="disciplinary-section">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Disciplinary record</CardTitle>
            <p className="text-xs text-muted-foreground">Visible to HR, the Owner and the person who issued each entry. Entries cannot be edited or deleted.</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm" data-testid="disciplinary-list">
            {records.length === 0 && <p className="text-muted-foreground">No entries.</p>}
            {records.map((r) => {
              const head = !supersededIds.has(r.id);
              return (
                <div key={r.id} className="space-y-2 border-b pb-3" data-testid="disciplinary-row">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {TYPE_LABEL[r.action_type] ?? r.action_type} · {r.issued_on}
                    </span>
                    <span className="flex items-center gap-2">
                      {r.supersedes_id && <Badge variant="outline">replaces an earlier entry</Badge>}
                      {!head && <Badge variant="outline">superseded</Badge>}
                      {r.action_type === 'show_cause' && head && !r.staff_response && r.response_due_on && <Badge variant="warning">response due {r.response_due_on}</Badge>}
                    </span>
                  </div>
                  <p>{r.description}</p>
                  {r.staff_response && (
                    <p className="text-muted-foreground">
                      Staff response ({r.responded_at ? formatDateTimePk(r.responded_at) : ''}): {r.staff_response}
                    </p>
                  )}
                  {r.outcome && <p className="text-muted-foreground">Outcome: {r.outcome}</p>}
                  <p className="text-xs text-muted-foreground">Recorded {formatDateTimePk(r.created_at)}{r.issued_by_name ? ` by ${r.issued_by_name}` : ''}</p>
                  {isReader && head && r.action_type !== 'reinstatement' && (
                    <div className="flex flex-wrap items-start gap-3">
                      <CorrectionForm staffId={staffId} recordId={r.id} isShowCause={r.action_type === 'show_cause'} isSuspension={r.action_type === 'suspension'} />
                      {r.action_type === 'suspension' && <ReinstateForm staffId={staffId} recordId={r.id} />}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
