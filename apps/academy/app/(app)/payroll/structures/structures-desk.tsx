'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { pkr } from '@/lib/rpc-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  EmployeeSalaryStructureRow,
  saveEmployeeSalaryStructure,
  ActionState,
} from '../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import {
  Plus,
  Search,
  CheckCircle2,
  Calendar,
  DollarSign,
  UserCheck,
} from 'lucide-react';
import { todayPk } from '@/lib/dates';
import { DatePicker } from '@/components/ui/date-picker';
import { SelectFinder } from '@/components/ui/select-finder';
import { Field, FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';

interface Props {
  initialStructures: EmployeeSalaryStructureRow[];
  staffList: Array<{ id: string; name: string; code: string }>;
  payScales: Array<{ id: string; code: string; name: string }>;
}

export function StructuresDesk({ initialStructures, staffList, payScales }: Props) {
  const router = useRouter();
  const structures = initialStructures;
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  // A message the action gives for one field goes under it (audit UX-08); the rest stays in the toast.
  const fields = useFieldErrors();

  const filtered = structures.filter(
    (s) =>
      s.staff_name.toLowerCase().includes(search.toLowerCase()) ||
      s.employee_code.toLowerCase().includes(search.toLowerCase())
  );

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      const res: ActionState = await saveEmployeeSalaryStructure({ error: null }, formData);
      if (res.error) {
        const rest = fields.take(res);
        if (rest) toast.error(rest);
      } else {
        toast.success('Salary structure revision saved.');
        setModalOpen(false);
        router.refresh();
      }
    });
  };

  const formatPkr = (paisa: number) => {
    return pkr(paisa);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Employee Salary Structures
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Maintain effective-dated compensation revisions with non-overlapping GiST validity history.
          </p>
        </div>
        <Button onClick={() => setModalOpen(true)} className="gap-2 shadow-sm">
          <Plus className="w-4 h-4" />
          Assign / Revise Salary Structure
        </Button>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input aria-label="Search by employee name or code"
            placeholder="Search by employee name or code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-9 bg-card"
          />
        </div>
      </div>

      {/* Structures Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Basic Salary</TableHead>
                <TableHead>Effective Validity Window</TableHead>
                <TableHead>Component Overrides</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Approval</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-sm">
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    No employee salary structures found. Click &quot;Assign / Revise Salary Structure&quot; to configure compensation.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <div>
                        <div className="font-semibold text-foreground flex items-center gap-2">
                          <UserCheck className="w-4 h-4 text-info" />
                          {s.staff_name}
                        </div>
                        <div className="text-xs font-mono text-muted-foreground">{s.employee_code}</div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-semibold text-foreground flex items-center gap-1">
                        <DollarSign className="w-3.5 h-3.5 text-success" />
                        {formatPkr(s.basic_paisa)}
                        <span className="text-xs font-normal text-muted-foreground">/mo</span>
                      </div>
                      {s.pay_scale_code && <div className="text-xs text-muted-foreground">{s.pay_scale_code}</div>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                        <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                        <span>{s.start_date}</span>
                        <span className="text-muted-foreground">&rarr;</span>
                        <span>{s.end_date || 'Open-ended'}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {Object.keys(s.component_overrides || {}).length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(s.component_overrides).map(([k, v]) => (
                            <Badge key={k} variant="default" className="font-mono text-xs">
                              {k}: {formatPkr(v as number)}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Standard catalog formulas</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {!s.end_date || new Date(s.end_date) >= new Date() ? (
                        <Badge variant="default" className="bg-success">Active</Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">Expired</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.approved_at ? (
                        <div className="flex items-center gap-1 text-success">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approved</span>
                        </div>
                      ) : (
                        <span className="text-warning">Draft</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Modal: Assign / Revise Salary Structure */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Assign or Revise Salary Structure"
        description="Creates an effective-dated compensation record. GiST constraints will ensure non-overlapping historical validity."
      >
        <FieldErrorsForm fields={fields} onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="staff_id">Select Employee *</Label>
            <Field>
              <select
                id="staff_id"
                name="staff_id"
                required
                className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
              >
                <option value="">-- Choose a staff member --</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </Field>
            <SelectFinder />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="basic_pkr">Basic Monthly Salary (PKR) *</Label>
            <Input
              id="basic_pkr"
              name="basic_pkr"
              type="number"
              min="1"
              step="1"
              placeholder="e.g. 80000"
              required
            />
            <p className="text-xs text-muted-foreground">
              Basic salary is the base upon which House Rent (45%) and Medical (10%) allowances are calculated.
            </p>
          </div>

          {payScales.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="pay_scale_id">Pay Scale</Label>
              <Field>
                <select
                  id="pay_scale_id"
                  name="pay_scale_id"
                  className="w-full h-10 px-3 rounded-md border border-border bg-card text-sm"
                >
                  <option value="">None</option>
                  {payScales.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="start_date">Effective Start Date *</Label>
              <DatePicker id="start_date" name="start_date" defaultValue={todayPk()} required />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="end_date">Effective End Date</Label>
              <DatePicker id="end_date" name="end_date" placeholder="Leave blank for open-ended" />
            </div>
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
              {isPending ? 'Saving...' : 'Save Structure Revision'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>
    </div>
  );
}
