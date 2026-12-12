'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { pkr } from '@/lib/rpc-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  SalaryComponentRow,
  saveSalaryComponent,
  ActionState,
} from '../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import {
  Plus,
  Edit2,
  DollarSign,
  TrendingDown,
  Building2,
  CheckCircle,
  XCircle,
  Percent,
} from 'lucide-react';
import { todayPk } from '@/lib/dates';
import { DatePicker } from '@/components/ui/date-picker';
import { FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';

interface Props {
  initialComponents: SalaryComponentRow[];
}

export function ComponentsDesk({ initialComponents }: Props) {
  const router = useRouter();
  const components = initialComponents;
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedComp, setSelectedComp] = useState<SalaryComponentRow | null>(null);
  const [isPending, startTransition] = useTransition();

  // Form states
  const [componentType, setComponentType] = useState<'earning' | 'deduction' | 'employer_contribution'>('earning');
  const [calcMethod, setCalcMethod] = useState<'fixed_paisa' | 'pct_of_basic' | 'pct_of_gross'>('fixed_paisa');
  const [isTaxable, setIsTaxable] = useState(true);
  const [prorates, setProrates] = useState(true);
  const [formKey, setFormKey] = useState(0);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const openCreateModal = () => {
    setSelectedComp(null);
    setComponentType('earning');
    setCalcMethod('fixed_paisa');
    setIsTaxable(true);
    setProrates(true);
    setFormKey((k) => k + 1);
    fields.reset();
    setModalOpen(true);
  };

  const openEditModal = (c: SalaryComponentRow) => {
    setSelectedComp(c);
    setComponentType(c.component_type);
    setCalcMethod(c.calc_method);
    setIsTaxable(c.is_taxable);
    setProrates(c.prorates_on_absence);
    setFormKey((k) => k + 1);
    fields.reset();
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set('component_type', componentType);
    formData.set('calc_method', calcMethod);
    formData.set('is_taxable', isTaxable ? 'true' : 'false');
    formData.set('prorates_on_absence', prorates ? 'true' : 'false');
    if (selectedComp) {
      formData.set('id', selectedComp.id);
    }

    startTransition(async () => {
      const res: ActionState = await saveSalaryComponent({ error: null }, formData);
      if (res.error) {
        const rest = fields.take(res);
        if (rest) toast.error(rest);
      } else {
        toast.success(selectedComp ? 'Component updated' : 'Component created');
        setModalOpen(false);
        router.refresh();
      }
    });
  };

  const formatPkr = (paisa: number) => {
    return pkr(paisa);
  };

  const getTypeBadge = (type: string) => {
    switch (type) {
      case 'earning':
        return <Badge variant="default" className="bg-success hover:bg-success/90">Earning</Badge>;
      case 'deduction':
        return <Badge variant="destructive">Deduction</Badge>;
      case 'employer_contribution':
        return <Badge variant="outline" className="border-primary text-primary">Employer</Badge>;
      default:
        return <Badge variant="default">{type}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Salary Component Catalogue
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure standardized earnings, deductions, calculation rules, and absence proration for payroll.
          </p>
        </div>
        <Button onClick={openCreateModal} className="gap-2 shadow-sm">
          <Plus className="w-4 h-4" />
          Add Salary Component
        </Button>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-success-muted text-success flex items-center justify-center font-bold">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Earnings Allowances</div>
            <div className="text-2xl font-bold text-foreground">
              {components.filter((c) => c.component_type === 'earning').length}
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-destructive-muted text-destructive flex items-center justify-center font-bold">
            <TrendingDown className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Statutory & Other Deductions</div>
            <div className="text-2xl font-bold text-foreground">
              {components.filter((c) => c.component_type === 'deduction').length}
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-border bg-card shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-primary-muted text-primary flex items-center justify-center font-bold">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm text-muted-foreground font-medium">Employer Contributions</div>
            <div className="text-2xl font-bold text-foreground">
              {components.filter((c) => c.component_type === 'employer_contribution').length}
            </div>
          </div>
        </div>
      </div>

      {/* Components Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code & Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Formula / Calculation</TableHead>
                <TableHead>Taxability</TableHead>
                <TableHead>Absence Proration</TableHead>
                <TableHead>Effective Date</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-sm">
              {components.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No salary components configured yet. Default templates will be automatically applied on first payroll run.
                  </TableCell>
                </TableRow>
              ) : (
                components.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-muted text-foreground">
                          {c.code}
                        </span>
                        <span>{c.name_en}</span>
                        {c.name_ur && (
                          <span className="text-xs text-muted-foreground font-normal" dir="rtl">
                            ({c.name_ur})
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {getTypeBadge(c.component_type)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {c.calc_method === 'fixed_paisa' ? (
                        <span>{formatPkr(c.calc_value_paisa)} <span className="text-xs text-muted-foreground">(Fixed)</span></span>
                      ) : c.calc_method === 'pct_of_basic' ? (
                        <span className="flex items-center gap-1">
                          <Percent className="w-3.5 h-3.5 text-info" />
                          {c.calc_pct}% of Basic
                        </span>
                      ) : (
                        <span className="flex items-center gap-1">
                          <Percent className="w-3.5 h-3.5 text-primary" />
                          {c.calc_pct}% of Gross
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {c.is_taxable ? (
                        <div className="flex items-center gap-1.5 text-foreground">
                          <CheckCircle className="w-4 h-4 text-warning" />
                          <span>Taxable</span>
                          {c.exemption_cap_pct > 0 && (
                            <span className="text-xs text-muted-foreground">({c.exemption_cap_pct}% exempt)</span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-muted-foreground">
                          <XCircle className="w-4 h-4 text-muted-foreground" />
                          <span>Exempt</span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {c.prorates_on_absence ? (
                        <Badge variant="outline" className="text-success border-success/30">
                          Prorates
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground border-border">
                          Fixed
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground font-mono text-xs">
                      {c.effective_from}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditModal(c)}
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                        aria-label={`Edit ${c.name_en}`}
                      >
                        <Edit2 className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={selectedComp ? `Edit Component: ${selectedComp.code}` : 'Add Salary Component'}
        description="Define calculation parameters, taxability, and attendance deduction rules."
      >
        <FieldErrorsForm fields={fields} key={formKey} onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="code">Component Code *</Label>
              <Input
                id="code"
                name="code"
                placeholder="e.g. BASIC, CONVEYANCE"
                defaultValue={selectedComp?.code || ''}
                required
                className="font-mono uppercase"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="component_type">Component Category</Label>
              <select
                id="component_type"
                value={componentType}
                onChange={(e) => setComponentType(e.target.value as typeof componentType)}
                className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
              >
                <option value="earning">Earning Allowance</option>
                <option value="deduction">Deduction</option>
                <option value="employer_contribution">Employer Contribution</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="name_en">Name (English) *</Label>
              <Input
                id="name_en"
                name="name_en"
                placeholder="e.g. Conveyance Allowance"
                defaultValue={selectedComp?.name_en || ''}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="name_ur">Name (Urdu)</Label>
              <Input
                id="name_ur"
                name="name_ur"
                placeholder="e.g. سواری الاؤنس"
                defaultValue={selectedComp?.name_ur || ''}
                dir="rtl"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="calc_method">Calculation Method</Label>
              <select
                id="calc_method"
                value={calcMethod}
                onChange={(e) => setCalcMethod(e.target.value as typeof calcMethod)}
                className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
              >
                <option value="fixed_paisa">Fixed Amount (PKR)</option>
                <option value="pct_of_basic">Percentage of Basic Salary</option>
                <option value="pct_of_gross">Percentage of Gross Salary</option>
              </select>
            </div>

            <div className="space-y-1.5">
              {calcMethod === 'fixed_paisa' ? (
                <>
                  <Label htmlFor="calc_value_pkr">Fixed Value (PKR)</Label>
                  <Input
                    id="calc_value_pkr"
                    name="calc_value_pkr"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="e.g. 5000"
                    defaultValue={selectedComp ? selectedComp.calc_value_paisa / 100 : 0}
                  />
                </>
              ) : (
                <>
                  <Label htmlFor="calc_pct">Percentage Rate (%)</Label>
                  <Input
                    id="calc_pct"
                    name="calc_pct"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    placeholder="e.g. 45.0"
                    defaultValue={selectedComp?.calc_pct || 0}
                  />
                </>
              )}
            </div>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <Label htmlFor="is_taxable" className="font-medium cursor-pointer">Subject to Income Tax</Label>
                <p className="text-xs text-muted-foreground">Include this component in employee taxable gross income.</p>
              </div>
              <input
                id="is_taxable"
                type="checkbox"
                checked={isTaxable}
                onChange={(e) => setIsTaxable(e.target.checked)}
                className="w-4 h-4 rounded text-info focus:ring-ring cursor-pointer"
              />
            </div>

            {isTaxable && (
              <div className="space-y-1.5 pl-4 border-l-2 border-border">
                <Label htmlFor="exemption_cap_pct">Tax Exemption Cap (%)</Label>
                <Input
                  id="exemption_cap_pct"
                  name="exemption_cap_pct"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  placeholder="e.g. 100 for fully exempt allowances like Medical"
                  defaultValue={selectedComp?.exemption_cap_pct || 0}
                />
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <div>
                <Label htmlFor="prorates_on_absence" className="font-medium cursor-pointer">Prorate on Unpaid Absence</Label>
                <p className="text-xs text-muted-foreground">Deduct proportionally when an employee has unpaid absence days.</p>
              </div>
              <input
                id="prorates_on_absence"
                type="checkbox"
                checked={prorates}
                onChange={(e) => setProrates(e.target.checked)}
                className="w-4 h-4 rounded text-info focus:ring-ring cursor-pointer"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-2">
            <Label htmlFor="effective_from">Effective From Date</Label>
            <DatePicker id="effective_from" name="effective_from" defaultValue={selectedComp?.effective_from || todayPk()} required />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-border">
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving...' : selectedComp ? 'Update Component' : 'Save Component'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>
    </div>
  );
}
