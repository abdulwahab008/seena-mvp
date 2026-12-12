'use client';

import { useState, useTransition, useMemo } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import {
  CalendarCheck,
  Clock,
  Users,
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  Calendar,
  FileText,
  RotateCcw,
  Sparkles,
  Info,
  Plus,
  Pencil,
  Power,
} from 'lucide-react';
import { ApplyLeaveForm, type InitialLeave, type LeaveType, type StaffOption } from './apply-leave-form';
import { ApplicationList, type ApplicationRow } from './application-list';
import { ApprovalQueue, type PendingRow } from './approval-queue';
import { cancelLeave, initializeStandardLeavePolicies, toggleLeavePolicyActive } from './actions';
import { LeavePolicyModal } from './leave-policy-modal';
import { useConfirm } from '@/components/use-confirm';
import { todayPk } from '@/lib/dates';
import Link from '@/components/app-link';
import { Pager } from '@/components/ui/list-controls';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { listHref, type PageWindow } from '@/lib/list-controls';

export type LeaveRosterRow = {
  id: string;
  from_date: string;
  to_date: string;
  is_half_day: boolean;
  working_days: number;
  reason: string | null;
  status: string;
  submitted_at: string;
  leave_type: { code: string; name_en: string; is_paid: boolean } | null;
  staff: { id: string; full_name: string; employee_code: string } | null;
};

/** One page of the roster, with the filters it was read with: a status, or 'all', and words to find in a name or code. */
export type RosterPage = { rows: LeaveRosterRow[]; window: PageWindow; status: string; q: string };

export type LeavePolicy = {
  id: string;
  code: string;
  name_en: string;
  entitlement_days: number;
  accrual_method: string;
  is_paid: boolean;
  doc_required_after_days: number | null;
  carry_forward_cap_days: number | null;
  eligible_genders: string[];
  eligible_contract_types: string[];
  is_active: boolean;
};

export type LeaveDashboardProps = {
  isApprover: boolean;
  userRole: string;
  staffId?: string | null;
  staffList: StaffOption[];
  /** From a link: the form opens on this person and these days, on the Apply tab. */
  initialApply?: InitialLeave;
  leaveTypes: LeaveType[];
  balances: Record<string, number>;
  myApplications: ApplicationRow[];
  pendingApplications: PendingRow[];
  /** For approvers. */
  roster?: RosterPage;
  /** From a link: the tab to open on. */
  initialTab?: string;
  policies: LeavePolicy[];
  metrics: {
    onLeaveToday: number;
    pendingApprovals: number;
    totalActiveStaff: number;
    totalPaidQuota: number;
  };
};

function statusBadgeVariant(status: string): 'warning' | 'success' | 'destructive' | 'outline' {
  switch (status) {
    case 'pending':
      return 'warning';
    case 'approved':
      return 'success';
    case 'rejected':
      return 'destructive';
    default:
      return 'outline';
  }
}


/** How the days of a leave type reach a person, in one line. */
function grantRule(p: LeavePolicy): string {
  if (p.accrual_method === 'monthly_accrual') return 'A twelfth of the yearly days is added each month.';
  if (p.accrual_method === 'none') return 'Given by HR when it is needed, not every year.';
  return 'Given to working staff each 1 January, and to new staff the night after they are added.';
}

/** What happens to unused days when the year ends, in one line. */
function carryRule(p: LeavePolicy): string {
  if (p.accrual_method === 'none') return 'Does not lapse at year end.';
  const cap = p.carry_forward_cap_days ?? 0;
  if (cap <= 0) return 'Unused days lapse on 31 December.';
  return `Up to ${cap} unused ${cap === 1 ? 'day carries' : 'days carry'} into the next year; the rest lapse.`;
}

export function LeaveDashboard({
  isApprover,
  userRole,
  staffId,
  staffList,
  initialApply,
  leaveTypes,
  balances,
  myApplications,
  pendingApplications,
  roster,
  initialTab,
  policies,
  metrics,
}: LeaveDashboardProps) {
  // If the user is an approver and has pending items, default to 'approvals'
  // Otherwise, default to 'apply' for teachers and self-service.
  const [activeTab, setActiveTab] = useState<string>(
    initialTab ?? (isApprover && pendingApplications.length > 0 && !initialApply ? 'approvals' : 'apply')
  );

  // The roster's filters and page live in the address, so a link or a reload keeps them.
  const rosterHref = (changes: Record<string, string | undefined>) =>
    listHref(
      '/leave',
      { tab: 'roster', rstatus: roster?.status === 'all' ? undefined : roster?.status, rq: roster?.q || undefined, page: roster && roster.window.page > 1 ? String(roster.window.page) : undefined },
      changes,
    );

  // Policy Modal state
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [selectedPolicyForEdit, setSelectedPolicyForEdit] = useState<LeavePolicy | null>(null);

  // Policy re-sync & status toggle transitions
  const [syncing, startSyncTransition] = useTransition();
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [, startToggleTransition] = useTransition();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [, startCancelTransition] = useTransition();

  // Dynamically compute the school's active paid leave categories and total paid quota
  const activePaidPolicies = useMemo(() => {
    return policies.filter((p) => p.is_paid && (p.is_active ?? true));
  }, [policies]);

  const dynamicPaidQuota = useMemo(() => {
    return activePaidPolicies.reduce((acc, p) => acc + p.entitlement_days, 0);
  }, [activePaidPolicies]);

  const dynamicPaidHint = useMemo(() => {
    if (activePaidPolicies.length === 0) return 'No paid categories configured';
    return (
      activePaidPolicies
        .map((p) => `${p.entitlement_days}d ${p.code}`)
        .join(' + ') + ' (All others unpaid)'
    );
  }, [activePaidPolicies]);

  const handleSyncPolicies = () => {
    startSyncTransition(async () => {
      const res = await initializeStandardLeavePolicies();
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success('Standard leave types are ready: Casual, Sick and Unpaid.');
      }
    });
  };

  const handleTogglePolicyStatus = (policy: LeavePolicy) => {
    const newStatus = !policy.is_active;
    setTogglingId(policy.id);
    startToggleTransition(async () => {
      const res = await toggleLeavePolicyActive(policy.id, newStatus);
      setTogglingId(null);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(`Policy "${policy.name_en}" ${newStatus ? 'activated' : 'deactivated'}.`);
      }
    });
  };

  const [ask, confirmDialog] = useConfirm();
  const handleCancelApplication = async (row: LeaveRosterRow) => {
    const applicationId = row.id;
    // Audit HR-04: say what cancelling does before it happens.
    const started = row.from_date <= todayPk();
    const ok = await ask({
      title: `Cancel the leave${row.staff?.full_name ? ` for ${row.staff.full_name}` : ''}, ${row.from_date} to ${row.to_date}?`,
      description: started
        ? 'This leave has already started. Cancel it only if it was not taken. The days go back to the balance and the "on leave" marks on the staff register for these dates are removed.'
        : 'The days go back to the leave balance.',
      confirmLabel: 'Cancel the leave',
      cancelLabel: 'Keep the leave',
      destructive: true,
    });
    if (!ok) return;
    setCancellingId(applicationId);
    startCancelTransition(async () => {
      const res = await cancelLeave(applicationId);
      setCancellingId(null);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success('Application cancelled successfully.');
      }
    });
  };

  const tabs = [
    ...(isApprover
      ? [
          {
            id: 'approvals',
            label: 'Pending Approvals',
            icon: Clock,
            badge: pendingApplications.length > 0 ? pendingApplications.length : null,
            badgeVariant: 'warning' as const,
          },
        ]
      : []),
    {
      id: 'apply',
      label: isApprover ? 'Apply for Leave' : 'My Leave Desk',
      icon: Calendar,
    },
    ...(isApprover
      ? [
          {
            id: 'roster',
            label: 'Staff Leave Roster',
            icon: Users,
            badge: roster && roster.window.total > 0 ? roster.window.total : null,
            badgeVariant: 'default' as const,
          },
        ]
      : []),
    {
      id: 'policies',
      label: 'Leave types & quotas',
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-6">
      {confirmDialog}
      {/* Page Header */}
      <PageHeader
        title="Leave"
        description={isApprover ? 'Approve requests, apply for leave for yourself or a colleague, and set up leave types.' : 'Apply for leave and see your balances.'}
        actions={
          isApprover ? (
            <Button
              size="sm"
              onClick={() => {
                setSelectedPolicyForEdit(null);
                setPolicyModalOpen(true);
              }}
              className="gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Add leave type
            </Button>
          ) : undefined
        }
      />

      {/* KPI Stats Row */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          label="On Leave Today"
          value={metrics.onLeaveToday}
          hint="Approved active leaves today"
          icon={CalendarCheck}
          tone={metrics.onLeaveToday > 0 ? 'warning' : 'default'}
        />
        <Stat
          label="Pending Approvals"
          value={metrics.pendingApprovals}
          hint={metrics.pendingApprovals > 0 ? 'Awaiting administrative action' : 'No backlog'}
          icon={Clock}
          tone={metrics.pendingApprovals > 0 ? 'warning' : 'success'}
        />
        <Stat
          label="Active Staff"
          value={metrics.totalActiveStaff}
          hint="Entitled to annual quotas"
          icon={Users}
          tone="default"
        />
        <Stat
          label="Paid Leave Quota"
          value={`${dynamicPaidQuota} Days`}
          hint={dynamicPaidHint}
          icon={ShieldCheck}
          tone="success"
        />
      </div>

      {/* Navigation Tabs */}
      <div className="flex border-b border-border overflow-x-auto no-scrollbar gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={cn(
                'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-all whitespace-nowrap -mb-px',
                isActive
                  ? 'border-primary text-foreground font-semibold'
                  : 'border-transparent text-muted-foreground hover:border-muted-foreground/30 hover:text-foreground'
              )}
            >
              <Icon className={cn('h-4 w-4', isActive ? 'text-primary' : 'text-muted-foreground')} />
              <span>{t.label}</span>
              {t.badge !== null && t.badge !== undefined && (
                <Badge variant={t.badgeVariant ?? 'default'} className="ml-1 text-[11px] py-0 px-1.5">
                  {t.badge}
                </Badge>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Approvals Queue */}
      {activeTab === 'approvals' && isApprover && (
        <div className="space-y-4 animate-in fade-in-50 duration-200">
          <ApprovalQueue applications={pendingApplications} />
        </div>
      )}

      {/* Tab 2: Apply Leave & Personal Applications */}
      {activeTab === 'apply' && (
        <div className="space-y-6 animate-in fade-in-50 duration-200">
          <ApplyLeaveForm
            staffId={staffId}
            leaveTypes={leaveTypes}
            balances={balances}
            staffList={staffList}
            isApprover={isApprover}
            initial={initialApply}
          />
          {(staffId || myApplications.length > 0) && (
            <ApplicationList applications={myApplications} />
          )}
        </div>
      )}

      {/* Tab 3: Staff Leave Roster */}
      {activeTab === 'roster' && isApprover && roster && (
        <div className="space-y-4 animate-in fade-in-50 duration-200">
          <Card>
            <CardHeader className="p-4 pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">All Staff Leave Roster & History</CardTitle>
                  <CardDescription className="text-xs">
                    Comprehensive log of all submitted, approved, rejected, and cancelled applications.
                  </CardDescription>
                </div>
                <form method="get" action="/leave" className="flex flex-wrap items-center gap-2" data-testid="roster-search">
                  <input type="hidden" name="tab" value="roster" />
                  {roster.status !== 'all' && <input type="hidden" name="rstatus" value={roster.status} />}
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input aria-label="Search staff name or code"
                      name="rq"
                      placeholder="Search staff name or code…"
                      defaultValue={roster.q}
                      className="pl-8 h-8 text-xs bg-background"
                    />
                  </div>
                  <Button type="submit" size="sm" variant="outline" className="h-8 text-xs">
                    Search
                  </Button>
                  <AutoSubmit />
                </form>
              </div>

              {/* Status Filter Buttons */}
              <div className="flex flex-wrap items-center gap-1.5 pt-3">
                {['all', 'pending', 'approved', 'rejected', 'cancelled'].map((st) => (
                  <Link
                    key={st}
                    href={rosterHref({ rstatus: st === 'all' ? undefined : st, page: undefined })}
                    aria-current={roster.status === st ? 'page' : undefined}
                    className={cn(
                      'px-2.5 py-1 text-xs rounded-full font-medium transition-colors capitalize',
                      roster.status === st
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    )}
                  >
                    {st}
                  </Link>
                ))}
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {roster.rows.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground text-sm">
                  No leave records matching your search or filters.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff Member</TableHead>
                      <TableHead>Leave Type</TableHead>
                      <TableHead>Dates & Duration</TableHead>
                      <TableHead>Pay Type</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {roster.rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="font-medium text-foreground text-xs">
                            {row.staff?.full_name ?? 'Unknown Staff'}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.staff?.employee_code ?? '—'}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {row.leave_type?.name_en ?? 'Leave'}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div>
                            {row.from_date} to {row.to_date}
                          </div>
                          <div className="font-semibold text-foreground text-[11px]">
                            {row.working_days}d {row.is_half_day ? '(half-day)' : ''}
                          </div>
                        </TableCell>
                        <TableCell>
                          {row.leave_type?.is_paid ? (
                            <Badge variant="success" className="text-[10px] py-0 px-1.5">
                              Paid
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] py-0 px-1.5 text-muted-foreground">
                              Unpaid
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadgeVariant(row.status)} className="capitalize text-xs font-semibold">
                            {row.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-xs truncate">
                          {row.reason || '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          {row.status === 'approved' && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleCancelApplication(row)}
                              disabled={cancellingId === row.id}
                              className="text-xs h-7 text-destructive hover:bg-destructive/10"
                              data-testid={`roster-cancel-${row.id}`}
                            >
                              {cancellingId === row.id ? 'Cancelling…' : 'Cancel'}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {roster.window.total > 0 && (
                <div className="border-t p-4">
                  <Pager window={roster.window} what="applications" hrefFor={(p) => rosterHref({ page: p > 1 ? String(p) : undefined })} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 4: Policies & Quotas */}
      {activeTab === 'policies' && (
        <div className="space-y-6 animate-in fade-in-50 duration-200">
          {/* Policy Summary Callout */}
          <div className="rounded-xl border border-success/30 bg-success-muted/50 p-5 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-success/10 text-success">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-success">
                  School Annual Paid Leave Quota: {dynamicPaidQuota} Days per Year
                </h3>
                <p className="text-xs text-success leading-relaxed max-w-3xl">
                  According to this school&apos;s current active policies, staff members receive{' '}
                  <strong>{dynamicPaidQuota} paid leave days</strong> per calendar year ({dynamicPaidHint}). Any
                  leave beyond {dynamicPaidQuota} days or under unpaid categories is treated as Loss of Pay.
                </p>
                <p className="text-xs text-success leading-relaxed max-w-3xl" data-testid="leave-year-rule">
                  The leave year runs from 1 January to 31 December. Each night the system gives new and
                  eligible staff their days for the year. On 1 January unused days lapse, except the days a
                  leave type lets a person carry over. Entries are never edited: a change is a new entry.
                </p>
              </div>
            </div>
          </div>

          {/* Grid of Policy Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {policies.slice(0, 3).map((p) => (
              <Card key={p.id} className={p.is_paid ? 'border-success/30' : 'border-muted'}>
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between">
                    <Badge variant={p.is_paid ? 'success' : 'outline'} className="text-xs font-semibold">
                      {p.is_paid ? 'Fully Paid' : 'Loss of Pay'}
                    </Badge>
                    <span className="text-xl font-bold text-foreground">{p.entitlement_days} Days</span>
                  </div>
                  <CardTitle className="text-sm font-semibold pt-2">
                    {p.name_en} ({p.code})
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {p.doc_required_after_days
                      ? `Medical certificate mandatory after ${p.doc_required_after_days} days`
                      : 'Standard school policy quota'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0 text-xs text-muted-foreground space-y-1">
                  <p>• {grantRule(p)}</p>
                  <p data-testid={`carry-rule-${p.code}`}>• {carryRule(p)}</p>
                  <p>• Status: {p.is_active ? 'Active policy' : 'Inactive'}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Database Policy Table */}
          <Card>
            <CardHeader className="p-4 pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Configured School Leave Policies</CardTitle>
                  <CardDescription className="text-xs">
                    Customize annual quota ceilings, toggle remuneration, and set document rules for your school.
                  </CardDescription>
                </div>
                {isApprover && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedPolicyForEdit(null);
                        setPolicyModalOpen(true);
                      }}
                      className="text-xs h-8 gap-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add leave type
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleSyncPolicies}
                      disabled={syncing}
                      className="text-xs h-8 gap-1.5"
                    >
                      <RotateCcw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
                      {syncing ? 'Adding…' : 'Add standard leave types'}
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Leave Type Name</TableHead>
                    <TableHead>Annual Quota</TableHead>
                    <TableHead>Remuneration</TableHead>
                    <TableHead>Doc Rule</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {policies.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        {p.code}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground">
                        {p.name_en}
                      </TableCell>
                      <TableCell className="text-xs font-semibold">
                        {p.entitlement_days} days
                        <span className="block text-[11px] font-normal text-muted-foreground">{carryRule(p)}</span>
                      </TableCell>
                      <TableCell>
                        {p.is_paid ? (
                          <Badge variant="success" className="text-[10px] py-0 px-1.5">
                            Fully Paid
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] py-0 px-1.5 text-muted-foreground">
                            Unpaid (Loss of Pay)
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.doc_required_after_days
                          ? `Mandatory > ${p.doc_required_after_days}d`
                          : 'Not required'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={p.is_active ? 'primary' : 'outline'}
                          className="text-[10px] py-0 px-1.5"
                        >
                          {p.is_active ? 'Active' : 'Disabled'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {isApprover && (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedPolicyForEdit(p);
                                setPolicyModalOpen(true);
                              }}
                              className="text-xs h-7 gap-1 px-2"
                              title="Edit Quota & Rules"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </Button>
                            <Button
                              type="button"
                              variant={p.is_active ? 'ghost' : 'outline'}
                              size="sm"
                              onClick={() => handleTogglePolicyStatus(p)}
                              disabled={togglingId === p.id}
                              className="text-xs h-7 px-2 text-muted-foreground hover:text-foreground"
                              title={p.is_active ? 'Disable policy' : 'Enable policy'}
                            >
                              <Power className="h-3 w-3" />
                              {p.is_active ? 'Disable' : 'Enable'}
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Policy Edit/Create In-App Modal */}
      <LeavePolicyModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        policy={selectedPolicyForEdit}
      />
    </div>
  );
}
