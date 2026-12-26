'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { pkr } from '@/lib/rpc-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  StaffLoanSummaryRow,
  createStaffLoan,
  decideStaffLoan,
  recordLoanPayoff,
  ActionState,
} from '../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import {
  Plus,
  DollarSign,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  Wallet,
  ArrowDownCircle,
} from 'lucide-react';
import { todayPk } from '@/lib/dates';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { SelectFinder } from '@/components/ui/select-finder';

interface Props {
  initialLoans: StaffLoanSummaryRow[];
  staffList: Array<{ id: string; name: string; code: string }>;
  /** The owner decides loans that the accountant or HR manager entered. */
  canDecide: boolean;
}

export function LoansDesk({ initialLoans, staffList, canDecide }: Props) {
  const router = useRouter();
  const allLoans = initialLoans;
  // Money has only left for a loan that was approved: the totals leave out the ones still waiting
  // and the ones the owner said no to.
  const loans = allLoans.filter((l) => l.status !== 'pending' && l.status !== 'rejected');
  const waitingCount = allLoans.filter((l) => l.status === 'pending').length;
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [payoffModalOpen, setPayoffModalOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<StaffLoanSummaryRow | null>(null);
  const [isPending, startTransition] = useTransition();
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const createFields = useFieldErrors();
  const payoffFields = useFieldErrors();

  const totalDisbursedPaisa = loans.reduce((acc, l) => acc + Number(l.principal_paisa || 0), 0);
  const totalRepaidPaisa = loans.reduce((acc, l) => acc + Number(l.total_repaid_paisa || 0), 0);
  const totalOutstandingPaisa = loans.reduce((acc, l) => acc + Number(l.outstanding_paisa || 0), 0);

  const formatPkr = (paisa: number) => {
    return pkr(paisa);
  };

  const handleCreateSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      const res: ActionState = await createStaffLoan({ error: null }, formData);
      if (res.error) {
        const rest = createFields.take(res);
        if (rest) toast.error(rest);
      } else {
        createFields.reset();
        toast.success(res.waiting ? 'Sent to the owner for approval. Nothing is paid out or recovered until then.' : 'Loan / Advance disbursed successfully.');
        setCreateModalOpen(false);
        router.refresh();
      }
    });
  };

  // Saying no needs a reason. It is typed into the row itself rather than a browser dialog.
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const decide = (loan: StaffLoanSummaryRow, approve: boolean) => {
    startTransition(async () => {
      const res = await decideStaffLoan(loan.id, approve, approve ? undefined : rejectNote);
      if (res.error) toast.error(res.error);
      else {
        toast.success(approve ? 'Approved. Recovery starts with payroll.' : 'Rejected. Nothing was paid out.');
        setRejectingId(null);
        setRejectNote('');
        router.refresh();
      }
    });
  };

  const handlePayoffSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedLoan) return;

    const formData = new FormData(e.currentTarget);
    formData.set('loan_id', selectedLoan.id);

    startTransition(async () => {
      const res: ActionState = await recordLoanPayoff({ error: null }, formData);
      if (res.error) {
        const rest = payoffFields.take(res);
        if (rest) toast.error(rest);
      } else {
        toast.success('Lump sum payment recorded.');
        setPayoffModalOpen(false);
        setSelectedLoan(null);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Staff Loans & Salary Advances
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage principal disbursements, automated monthly payroll recovery installments, and payoffs. A loan entered by the
            accountant or HR manager is paid out and recovered only after the owner approves it.
          </p>
          {waitingCount > 0 && (
            <p className="mt-1 text-sm font-medium text-warning" data-testid="loans-waiting-count">
              {waitingCount} waiting for the owner&apos;s approval.
            </p>
          )}
        </div>
        <Button onClick={() => setCreateModalOpen(true)} className="gap-2 shadow-sm">
          <Plus className="w-4 h-4" />
          {canDecide ? 'Disburse New Loan / Advance' : 'Request Loan / Advance'}
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-info-muted text-info flex items-center justify-center font-bold">
            <Wallet className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Total Disbursed</div>
            <div className="text-2xl font-bold text-foreground">
              {formatPkr(totalDisbursedPaisa)}
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-success-muted text-success flex items-center justify-center font-bold">
            <ArrowDownCircle className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Total Recovered</div>
            <div className="text-2xl font-bold text-foreground">
              {formatPkr(totalRepaidPaisa)}
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-warning-muted text-warning flex items-center justify-center font-bold">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Outstanding Balance</div>
            <div className="text-2xl font-bold text-warning">
              {formatPkr(totalOutstandingPaisa)}
            </div>
          </div>
        </div>
      </div>

      {/* Loans Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff Member</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Principal Amount</TableHead>
                <TableHead>Monthly Recovery</TableHead>
                <TableHead>Repaid</TableHead>
                <TableHead>Outstanding</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-end">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-sm">
              {allLoans.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No staff loans or advances recorded.
                  </TableCell>
                </TableRow>
              ) : (
                allLoans.map((l) => (
                  <TableRow key={l.id} data-testid={`loan-row-${l.id}`}>
                    <TableCell>
                      <div>
                        <div className="font-semibold text-foreground">{l.staff_name}</div>
                        <div className="text-xs font-mono text-muted-foreground">{l.employee_code}</div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {l.loan_type === 'salary_advance' ? (
                        <Badge variant="default" className="bg-primary-muted text-primary">
                          Advance
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-info text-info">
                          Term Loan
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-medium text-foreground">
                      {formatPkr(l.principal_paisa)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatPkr(l.installment_paisa)}
                      <span className="text-xs text-muted-foreground">/mo</span>
                    </TableCell>
                    <TableCell className="text-success font-medium">
                      {formatPkr(l.total_repaid_paisa)}
                    </TableCell>
                    <TableCell className="font-bold text-foreground">
                      {formatPkr(l.outstanding_paisa)}
                    </TableCell>
                    <TableCell>
                      {l.status === 'closed' ? (
                        <Badge variant="outline" className="text-muted-foreground border-border">
                          Closed
                        </Badge>
                      ) : l.status === 'active' ? (
                        <Badge variant="default" className="bg-success">
                          Active
                        </Badge>
                      ) : l.status === 'pending' ? (
                        <Badge variant="warning" data-testid={`loan-status-${l.id}`}>
                          Waiting for the owner
                        </Badge>
                      ) : l.status === 'rejected' ? (
                        <span title={l.decision_note ?? undefined}>
                          <Badge variant="outline" className="text-muted-foreground border-border" data-testid={`loan-status-${l.id}`}>
                            Rejected
                          </Badge>
                        </span>
                      ) : (
                        <Badge variant="default">{l.status}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-end">
                      {l.status === 'pending' && canDecide && rejectingId !== l.id && (
                        <span className="inline-flex gap-2">
                          <Button size="sm" className="h-8 text-xs" disabled={isPending} onClick={() => decide(l, true)} data-testid={`loan-approve-${l.id}`}>
                            Approve
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={isPending}
                            onClick={() => {
                              setRejectingId(l.id);
                              setRejectNote('');
                            }}
                            data-testid={`loan-reject-${l.id}`}
                          >
                            Reject
                          </Button>
                        </span>
                      )}
                      {l.status === 'pending' && canDecide && rejectingId === l.id && (
                        <span className="inline-flex flex-wrap items-center justify-end gap-2">
                          <Input
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            placeholder="Why not?"
                            maxLength={300}
                            className="h-8 w-44"
                            aria-label="Reason for rejecting"
                            data-testid={`loan-reject-note-${l.id}`}
                          />
                          <Button
                            variant="destructive"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={isPending || rejectNote.trim().length < 5}
                            onClick={() => decide(l, false)}
                            data-testid={`loan-reject-confirm-${l.id}`}
                          >
                            Reject
                          </Button>
                          <Button variant="outline" size="sm" className="h-8 text-xs" disabled={isPending} onClick={() => setRejectingId(null)}>
                            Cancel
                          </Button>
                        </span>
                      )}
                      {l.status === 'active' && l.outstanding_paisa > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedLoan(l);
                            payoffFields.reset();
                            setPayoffModalOpen(true);
                          }}
                          className="gap-1 text-xs h-8"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          Payoff
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Create Modal */}
      <Modal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title={canDecide ? 'Disburse Staff Loan or Salary Advance' : 'Request a Staff Loan or Salary Advance'}
        description={
          canDecide
            ? 'Creates a recovery schedule that automatically deducts from monthly payroll generation.'
            : 'The request goes to the owner. Nothing is paid out, posted to the accounts or deducted from salary until the owner approves it.'
        }
      >
        <FieldErrorsForm fields={createFields} onSubmit={handleCreateSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="staff_id">Staff Member *</Label>
            <Field>
              <select
                id="staff_id"
                name="staff_id"
                required
                className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
              >
                <option value="">-- Choose employee --</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </Field>
            <SelectFinder />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="loan_type">Facility Type</Label>
              <Field>
                <select
                  id="loan_type"
                  name="loan_type"
                  className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
                >
                  <option value="loan">Staff Loan (Multi-Month)</option>
                  <option value="salary_advance">Emergency Advance</option>
                </select>
              </Field>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="principal_pkr">Principal Amount (PKR) *</Label>
              <Input
                id="principal_pkr"
                name="principal_pkr"
                type="number"
                min="1"
                step="1"
                placeholder="e.g. 100000"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="installment_pkr">Monthly Installment (PKR) *</Label>
              <Input
                id="installment_pkr"
                name="installment_pkr"
                type="number"
                min="1"
                step="1"
                placeholder="e.g. 10000"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="disbursed_at">Disbursement Date</Label>
              <DatePicker id="disbursed_at" name="disbursed_at" defaultValue={todayPk()} required />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="repayment_start_month">Recovery Start Month</Label>
            <DatePicker id="repayment_start_month" name="repayment_start_month" defaultValue={new Date().toISOString().slice(0, 7) + '-01'} required />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes / Purpose</Label>
            <Input
              id="notes"
              name="notes"
              placeholder="e.g. Medical emergency or home renovation advance"
            />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateModalOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Processing...' : canDecide ? 'Disburse Facility' : 'Send for Approval'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>

      {/* Lump-Sum Payoff Modal */}
      <Modal
        open={payoffModalOpen}
        onClose={() => setPayoffModalOpen(false)}
        title="Record Early Loan Payoff"
        description={`Record manual settlement for ${selectedLoan?.staff_name || 'employee'}.`}
      >
        <FieldErrorsForm fields={payoffFields} key={`${selectedLoan?.id}-${selectedLoan?.outstanding_paisa}`} onSubmit={handlePayoffSubmit} className="space-y-4 pt-2">
          {selectedLoan && (
            <div className="p-3 rounded-lg bg-muted text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Remaining Balance:</span>
                <span className="font-bold text-foreground">
                  {formatPkr(selectedLoan.outstanding_paisa)}
                </span>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="amount_pkr">Payoff Amount (PKR) *</Label>
            <Input
              id="amount_pkr"
              name="amount_pkr"
              type="number"
              min="1"
              max={selectedLoan ? selectedLoan.outstanding_paisa / 100 : undefined}
              defaultValue={selectedLoan ? selectedLoan.outstanding_paisa / 100 : 0}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="payoff-notes">Reference / Notes</Label>
            <Input
              id="payoff-notes"
              name="notes"
              placeholder="e.g. Direct cash deposit or bank receipt #1234"
              defaultValue="Direct lump sum payment"
            />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPayoffModalOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Recording...' : 'Confirm Payment'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>
    </div>
  );
}
