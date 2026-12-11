'use client';

import { pkr } from '@/lib/rpc-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import { toast } from 'sonner';
import {
  PayrollRunRow,
  PayrollRunLineRow,
  submitPayrollRunForApproval,
  approvePayrollRun,
  lockPayrollRun,
} from '../../actions';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import {
  ArrowLeft,
  Calendar,
  Lock,
  CheckCircle2,
  Send,
  Download,
  FileText,
  UserCheck,
  TrendingDown,
  Building2,
  DollarSign,
} from 'lucide-react';
import { formatDateTimePk } from '@/lib/dates';
import { useConfirm } from '@/components/use-confirm';

interface Props {
  run: PayrollRunRow;
  lines: PayrollRunLineRow[];
}

export function RunDetailDesk({ run, lines }: Props) {
  const [ask, confirmDialog] = useConfirm();
  const router = useRouter();
  const [selectedLine, setSelectedLine] = useState<PayrollRunLineRow | null>(null);
  const [payslipModalOpen, setPayslipModalOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [generating, setGenerating] = useState(false);
  const locked = run.status === 'locked' || run.status === 'paid';

  async function generatePayslips() {
    setGenerating(true);
    try {
      const res = await fetch(`/api/payroll/runs/${run.id}/payslips`, { method: 'POST' });
      const body = (await res.json()) as { total?: number; created?: number; error?: string };
      if (!res.ok) toast.error(body.error === 'run_not_locked' ? 'Lock the run before generating payslips.' : (body.error ?? 'Could not generate payslips.'));
      else toast.success(`${body.total} payslips ready (${body.created} new).`);
    } finally {
      setGenerating(false);
    }
  }

  const formatPkr = (paisa: number) => {
    return pkr(paisa);
  };

  const handleLock = async () => {
    const ok = await ask({
      title: 'Lock this payroll run?',
      description: 'Locking permanently seals all lines and components. This cannot be undone.',
      confirmLabel: 'Lock run',
      destructive: true,
    });
    if (!ok) return;

    startTransition(async () => {
      const res = await lockPayrollRun(run.id);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success('Payroll run locked successfully.');
        router.refresh();
      }
    });
  };

  const handleApprove = () => {
    startTransition(async () => {
      const res = await approvePayrollRun(run.id);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success('Payroll run approved.');
        router.refresh();
      }
    });
  };

  const handleSubmit = () => {
    startTransition(async () => {
      const res = await submitPayrollRunForApproval(run.id);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success('Payroll submitted for approval.');
        router.refresh();
      }
    });
  };

  const exportBankDisbursementCsv = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const headers = ['Employee Code', 'Full Name', 'Bank', 'Account Title', 'Account No / IBAN', 'Net Disbursable (PKR)'];
    const rows = lines.map((l) => [
      q(l.employee_code),
      q(l.staff_name),
      q(l.bank?.bank_name ?? ''),
      q(l.bank?.account_title ?? ''),
      q(l.bank?.account_no ?? 'MISSING'),
      (l.net_paisa / 100).toFixed(2),
    ]);
    const blob = new Blob([[headers.join(','), ...rows.map((e) => e.join(','))].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `payroll_${run.campus_name || 'campus'}_${run.period_month}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    const missing = lines.filter((l) => !l.bank).length;
    if (missing > 0) toast.warning(`Exported. ${missing} staff ${missing === 1 ? 'member has' : 'members have'} no bank account on file; add it on their staff profile.`);
    else toast.success('Salary disbursement file exported.');
  };

  return (
    <div className="space-y-6">
      {confirmDialog}
      {/* Top Bar Navigation & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <Link href="/payroll/runs">
            <Button variant="ghost" size="sm" className="h-9 w-9 p-0" aria-label="Back to payroll runs">
              <ArrowLeft className="w-5 h-5" aria-hidden />
            </Button>
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {new Date(run.period_month).toLocaleDateString('en-PK', {
                  month: 'long',
                  year: 'numeric',
                })}{' '}
                Payroll Run
              </h1>
              {run.status === 'locked' ? (
                <Badge variant="default" className="bg-slate-900 text-white flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Locked
                </Badge>
              ) : run.status === 'pending_approval' && run.approved_at ? (
                <Badge variant="outline" className="border-emerald-400 text-emerald-700 bg-emerald-50/50">
                  Approved
                </Badge>
              ) : run.status === 'pending_approval' ? (
                <Badge variant="outline" className="border-amber-400 text-amber-600 bg-amber-50/50">
                  Pending Approval
                </Badge>
              ) : (
                <Badge variant="default">Draft</Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {run.campus_name} · generated {formatDateTimePk(run.generated_at)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportBankDisbursementCsv}
            className="gap-1.5 text-xs h-9"
          >
            <Download className="w-3.5 h-3.5" />
            Export Bank File (CSV)
          </Button>

          {locked && (
            <Button size="sm" variant="outline" onClick={generatePayslips} disabled={generating} className="gap-1.5 text-xs h-9" data-testid="generate-payslips">
              <FileText className="w-3.5 h-3.5" />
              {generating ? 'Generating...' : 'Generate payslips'}
            </Button>
          )}

          {run.status === 'draft' && (
            <Button
              size="sm"
              onClick={handleSubmit}
              disabled={isPending}
              className="gap-1.5 text-xs h-9 bg-amber-600 hover:bg-amber-700 text-white"
            >
              <Send className="w-3.5 h-3.5" />
              Submit for Approval
            </Button>
          )}

          {run.status === 'pending_approval' && !run.approved_at && (
            <Button
              size="sm"
              onClick={handleApprove}
              disabled={isPending}
              className="gap-1.5 text-xs h-9 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve Payroll
            </Button>
          )}

          {run.status === 'pending_approval' && run.approved_at && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleLock}
              disabled={isPending}
              className="gap-1.5 text-xs h-9 text-slate-800 dark:text-slate-200 border-slate-400"
            >
              <Lock className="w-3.5 h-3.5" />
              Lock Run
            </Button>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="text-xs text-slate-500 font-medium">Total Gross Earnings</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {formatPkr(run.total_gross_paisa)}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="text-xs text-rose-500 font-medium">Total Deductions</div>
          <div className="text-xl font-bold text-rose-600 dark:text-rose-400 mt-1">
            {formatPkr(run.total_deductions_paisa)}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="text-xs text-emerald-600 font-medium">Net Disbursable</div>
          <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatPkr(run.total_net_paisa)}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="text-xs text-slate-500 font-medium">Employees Processed</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {run.employee_count}
          </div>
        </div>
      </div>

      {/* Employee Lines Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th scope="col" className="py-3.5 px-4">Staff Member</th>
                <th scope="col" className="py-3.5 px-4">Basic</th>
                <th scope="col" className="py-3.5 px-4">Unpaid Days</th>
                <th scope="col" className="py-3.5 px-4">Gross Pay</th>
                <th scope="col" className="py-3.5 px-4">Attendance Ded.</th>
                <th scope="col" className="py-3.5 px-4">Tax Withheld</th>
                <th scope="col" className="py-3.5 px-4">Loan Recovery</th>
                <th scope="col" className="py-3.5 px-4">Other Ded.</th>
                <th scope="col" className="py-3.5 px-4">Net Salary</th>
                <th scope="col" className="py-3.5 px-4 text-right">Payslip</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {lines.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                  <td className="py-3.5 px-4">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{l.staff_name}</div>
                      <div className="text-xs font-mono text-slate-500">{l.employee_code}</div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                    {formatPkr(l.basic_paisa)}
                  </td>
                  <td className="py-3.5 px-4">
                    {l.unpaid_days > 0 ? (
                      <Badge variant="destructive" className="font-mono text-xs">
                        {l.unpaid_days} d
                      </Badge>
                    ) : (
                      <span className="text-xs text-slate-500 font-mono">0</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {formatPkr(l.gross_paisa)}
                  </td>
                  <td className="py-3.5 px-4 text-rose-600 dark:text-rose-400">
                    {l.attendance_deduction_paisa > 0 ? formatPkr(l.attendance_deduction_paisa) : '-'}
                  </td>
                  <td className="py-3.5 px-4 text-rose-600 dark:text-rose-400">
                    {l.tax_withholding_paisa > 0 ? formatPkr(l.tax_withholding_paisa) : '-'}
                  </td>
                  <td className="py-3.5 px-4 text-rose-600 dark:text-rose-400">
                    {l.loan_recovery_paisa > 0 ? formatPkr(l.loan_recovery_paisa) : '-'}
                  </td>
                  <td className="py-3.5 px-4 text-rose-600 dark:text-rose-400" title="Statutory and other deductions, such as EOBI">
                    {l.other_deductions_paisa > 0 ? formatPkr(l.other_deductions_paisa) : '-'}
                  </td>
                  <td className="py-3.5 px-4 font-bold text-emerald-600 dark:text-emerald-400">
                    {formatPkr(l.net_paisa)}
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSelectedLine(l);
                        setPayslipModalOpen(true);
                      }}
                      className="h-8 gap-1 text-xs text-blue-600 hover:text-blue-700"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Breakdown
                    </Button>
                    {locked && (
                      <a href={`/api/payroll/payslips/${l.id}`} target="_blank" rel="noreferrer" className="ml-1 text-xs text-blue-600 hover:underline" data-testid={`payslip-pdf-${l.employee_code}`}>
                        PDF
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payslip & Breakdown Modal */}
      <Modal
        open={payslipModalOpen}
        onClose={() => setPayslipModalOpen(false)}
        title={`Payslip Breakdown: ${selectedLine?.staff_name || ''}`}
        description={`Period: ${new Date(run.period_month).toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })} · Code: ${selectedLine?.employee_code || ''}`}
      >
        {selectedLine && (
          <div className="space-y-4 pt-2 text-sm">
            {/* Attendance & Basis */}
            <div className="grid grid-cols-2 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800 text-xs">
              <div>
                <span className="text-slate-500">Payable Days Basis:</span>{' '}
                <strong className="font-mono">{selectedLine.payable_days} days</strong>
              </div>
              <div>
                <span className="text-slate-500">Unpaid Absences:</span>{' '}
                <strong className="font-mono text-rose-600">{selectedLine.unpaid_days} days</strong>
              </div>
            </div>

            {/* Earnings breakdown */}
            <div className="space-y-2">
              <h3 className="font-semibold text-xs uppercase tracking-wider text-slate-500">Earnings Components</h3>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {(selectedLine.components || [])
                  .filter((c) => c.component_type === 'earning')
                  .map((c) => (
                    <div key={c.id} className="p-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs text-slate-500">{c.code}</span>
                        <span>{c.name_en}</span>
                        {c.is_taxable && <span className="text-[10px] text-amber-600 bg-amber-50 px-1 rounded">Taxable</span>}
                      </div>
                      <span className="font-medium text-slate-900 dark:text-slate-100">{formatPkr(c.amount_paisa)}</span>
                    </div>
                  ))}
                <div className="p-2.5 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/30 font-bold">
                  <span>Gross Earnings</span>
                  <span className="text-slate-900 dark:text-slate-100">{formatPkr(selectedLine.gross_paisa)}</span>
                </div>
              </div>
            </div>

            {/* Deductions breakdown */}
            <div className="space-y-2">
              <h3 className="font-semibold text-xs uppercase tracking-wider text-slate-500">Deductions</h3>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {selectedLine.attendance_deduction_paisa > 0 && (
                  <div className="p-2.5 flex items-center justify-between text-rose-600 dark:text-rose-400">
                    <span>Attendance Deduction ({selectedLine.unpaid_days} days)</span>
                    <span>-{formatPkr(selectedLine.attendance_deduction_paisa)}</span>
                  </div>
                )}
                {selectedLine.tax_withholding_paisa > 0 && (
                  <div className="p-2.5 flex items-center justify-between text-rose-600 dark:text-rose-400">
                    <span>Income Tax Withholding</span>
                    <span>-{formatPkr(selectedLine.tax_withholding_paisa)}</span>
                  </div>
                )}
                {selectedLine.loan_recovery_paisa > 0 && (
                  <div className="p-2.5 flex items-center justify-between text-rose-600 dark:text-rose-400">
                    <span>Loan / Advance Recovery</span>
                    <span>-{formatPkr(selectedLine.loan_recovery_paisa)}</span>
                  </div>
                )}
                {(selectedLine.components || [])
                  .filter((c) => c.component_type === 'deduction')
                  .map((c) => (
                    <div key={c.id} className="p-2.5 flex items-center justify-between text-rose-600 dark:text-rose-400">
                      <span>{c.name_en}</span>
                      <span>-{formatPkr(c.amount_paisa)}</span>
                    </div>
                  ))}
              </div>
            </div>

            {/* Net Salary highlight */}
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between">
              <div>
                <div className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">Net Disbursable Salary</div>
                <div className="text-xs text-emerald-600 dark:text-emerald-400">{run.status === 'paid' ? 'Paid' : 'Payable once the run is paid'}</div>
              </div>
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
                {formatPkr(selectedLine.net_paisa)}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button variant="outline" onClick={() => setPayslipModalOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
