'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useState, useEffect, useTransition, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Search, X } from 'lucide-react';
import { StaffActionsMenu, type Option } from '../staff-manage';
import { assignDepartmentToStaff, searchStaffDirectory, setRoleForStaff, type StaffDirectoryRow } from './actions';
import { roleLabel, rolesToNote } from '@/lib/staff-roles';
import { searchStaffSchema, type SearchStaffInput } from '@/lib/validation/staff';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { assignStaffDepartmentAction } from '../departments/actions';
import { SortButtonHead } from '@/components/ui/sort-button-head';
import { sortRows, type Sort } from '@/lib/list-controls';

type SortKey = 'name' | 'role' | 'department';

export interface DepartmentFilterItem {
  id: string;
  name_en: string;
  code: string;
}

export function StaffDirectorySearch({
  initialResults,
  departments = [],
  designations = [],
  actorRole = '',
}: {
  initialResults: StaffDirectoryRow[];
  departments?: DepartmentFilterItem[];
  designations?: Option[];
  actorRole?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [results, setResults] = useState<StaffDirectoryRow[]>(initialResults);
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('all');
  const [reassignModalStaff, setReassignModalStaff] = useState<StaffDirectoryRow | null>(null);
  const [reassignDeptId, setReassignDeptId] = useState<string>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeptId, setBulkDeptId] = useState<string>('');
  const [bulkRole, setBulkRole] = useState<string>('');
  // Null keeps the order the directory sent: closest matches first for a search, else by name.
  const [sort, setSort] = useState<Sort<SortKey> | null>(null);

  // 1. Synchronize when Server Component updates initialResults
  useEffect(() => {
    setResults(initialResults);
  }, [initialResults]);

  // 2. Reactive listener for staff registration/updates to trigger instant refresh
  const refreshDirectory = useCallback(() => {
    startTransition(async () => {
      const fd = new FormData();
      const result = await searchStaffDirectory({ error: null, results: null }, fd);
      if (!result.error && result.results) {
        setResults(result.results);
      }
    });
  }, []);

  useEffect(() => {
    const handleStaffUpdated = () => {
      refreshDirectory();
    };

    window.addEventListener('staff-directory-updated', handleStaffUpdated);
    return () => {
      window.removeEventListener('staff-directory-updated', handleStaffUpdated);
    };
  }, [refreshDirectory]);

  const { register, handleSubmit } = useForm<SearchStaffInput>({ resolver: zodResolver(searchStaffSchema) });

  const onSearch = handleSubmit((values) => {
    const fd = new FormData();
    if (values.q) fd.set('q', values.q);
    if (values.includeFormer) fd.set('includeFormer', 'on');

    startTransition(async () => {
      const result = await searchStaffDirectory({ error: null, results: null }, fd);
      if (result.error) toast.error(result.error);
      else setResults(result.results ?? []);
    });
  });

  const handleSaveReassignment = async () => {
    if (!reassignModalStaff) return;

    startTransition(async () => {
      const targetDeptId = reassignDeptId === 'none' || !reassignDeptId ? null : reassignDeptId;
      const res = await assignStaffDepartmentAction(reassignModalStaff.staff_id, targetDeptId);
      if (res.error) {
        toast.error(res.error);
      } else {
        const deptObj = departments.find((d) => d.id === targetDeptId);
        const newDeptName = deptObj ? deptObj.name_en : null;
        toast.success(`Updated department for ${reassignModalStaff.full_name}`);
        setResults((prev) =>
          prev.map((row) =>
            row.staff_id === reassignModalStaff.staff_id ? { ...row, department: newDeptName } : row
          )
        );
        setReassignModalStaff(null);
        router.refresh();
      }
    });
  };

  const assignBulk = () =>
    startTransition(async () => {
      const departmentId = bulkDeptId === 'none' ? null : bulkDeptId;
      const r = await assignDepartmentToStaff({ staffIds: [...selected], departmentId });
      if (r.error) return void toast.error(r.error);
      const name = departments.find((d) => d.id === departmentId)?.name_en ?? null;
      setResults((prev) => prev.map((row) => (selected.has(row.staff_id) ? { ...row, department: name } : row)));
      toast.success(`${r.done} ${r.done === 1 ? 'person' : 'people'} ${name ? `moved to ${name}` : 'taken out of their department'}.`);
      setSelected(new Set());
      setBulkDeptId('');
      router.refresh();
    });

  const assignRole = () =>
    startTransition(async () => {
      const r = await setRoleForStaff({ staffIds: [...selected], role: bulkRole });
      if (r.error) return void toast.error(r.error);
      const changed = new Set([...selected]);
      setResults((prev) => prev.map((row) => (changed.has(row.staff_id) && (r.skipped ?? 0) === 0 ? { ...row, role: bulkRole } : row)));
      toast.success(
        `${r.done} ${r.done === 1 ? 'person is' : 'people are'} now ${roleLabel(bulkRole)}.` +
          (r.skipped ? ` ${r.skipped} already ${r.skipped === 1 ? 'has a login' : 'have logins'}; change their role under Setup → User Accounts.` : ''),
      );
      setSelected(new Set());
      setBulkRole('');
      router.refresh();
    });

  const inDepartment =
    selectedDeptFilter === 'all'
      ? results
      : selectedDeptFilter === 'unassigned'
      ? results.filter((r) => !r.department)
      : results.filter((r) => r.department === selectedDeptFilter);
  const filteredResults = sort
    ? sortRows(inDepartment, sort, {
        name: (r) => r.full_name,
        role: (r) => r.designation ?? (r.role ? roleLabel(r.role) : null),
        department: (r) => r.department,
      })
    : inDepartment;

  const allShownSelected = filteredResults.length > 0 && filteredResults.every((r) => selected.has(r.staff_id));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const SELECT = 'h-9 rounded-md border bg-background px-2.5 text-sm';

  return (
    <div className="space-y-3">
      <form onSubmit={onSearch} className="flex flex-wrap items-center gap-2" noValidate>
        <div className="relative min-w-[min(100%,16rem)] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="q" aria-label="Search staff" data-compact className="ps-9" data-testid="staff-directory-query" placeholder="Search by name or employee code" {...register('q')} />
        </div>
        {departments.length > 0 && (
          <select
            aria-label="Department"
            value={selectedDeptFilter}
            onChange={(e) => setSelectedDeptFilter(e.target.value)}
            className="h-10 rounded-md border bg-background px-3 text-sm"
            data-testid="staff-department-filter"
          >
            <option value="all">All departments</option>
            <option value="unassigned">No department</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.name_en}>
                {dept.name_en}
              </option>
            ))}
          </select>
        )}
        <label className="flex h-10 items-center gap-2 px-1 text-sm text-muted-foreground">
          <input type="checkbox" data-testid="staff-directory-include-former" {...register('includeFormer')} />
          Former staff
        </label>
        <Button type="submit" variant="outline" disabled={pending} data-testid="staff-directory-search-button">
          {pending ? 'Searching…' : 'Search'}
        </Button>
      </form>

      {selected.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-md" data-testid="bulk-dept-bar">
          <span className="font-medium">{selected.size} selected</span>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <select aria-label="Department for the selected staff" value={bulkDeptId} onChange={(e) => setBulkDeptId(e.target.value)} className={SELECT} data-testid="bulk-dept-select">
            <option value="">Department…</option>
            <option value="none">No department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name_en}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" variant="secondary" disabled={pending || !bulkDeptId} onClick={assignBulk} data-testid="bulk-dept-assign">
            Apply
          </Button>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <select aria-label="Role for the selected staff" value={bulkRole} onChange={(e) => setBulkRole(e.target.value)} className={SELECT} data-testid="bulk-role-select">
            <option value="">Role…</option>
            {rolesToNote(actorRole).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" variant="secondary" disabled={pending || !bulkRole} onClick={assignRole} data-testid="bulk-role-assign">
            Apply
          </Button>
          <button type="button" onClick={() => setSelected(new Set())} className="ms-auto rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Clear selection">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table className="staff-roster">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input
                  type="checkbox"
                  aria-label="Select everyone shown"
                  checked={allShownSelected}
                  onChange={(e) => setSelected(e.target.checked ? new Set(filteredResults.map((r) => r.staff_id)) : new Set())}
                  data-testid="select-all-staff"
                />
              </TableHead>
              <SortButtonHead label="Name" column="name" sort={sort} onSort={setSort} />
              <SortButtonHead label="Role" column="role" sort={sort} onSort={setSort} />
              <SortButtonHead label="Department" column="department" sort={sort} onSort={setSort} />
              <TableHead>Mobile</TableHead>
              <TableHead>CNIC</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredResults.map((r) => (
              <TableRow key={r.staff_id} data-testid={`staff-directory-row-${r.full_name}`} className={selected.has(r.staff_id) ? 'bg-primary/5' : undefined}>
                <TableCell>
                  <input type="checkbox" aria-label={`Select ${r.full_name}`} checked={selected.has(r.staff_id)} onChange={(e) => toggle(r.staff_id, e.target.checked)} />
                </TableCell>
                <TableCell>
                  <Link href={`/staff/${r.staff_id}`} className="font-medium hover:underline" data-testid={`staff-profile-link-${r.full_name}`}>
                    {r.full_name}
                  </Link>
                  {r.is_former && (
                    <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" data-testid={`staff-directory-former-${r.full_name}`}>
                      former
                    </span>
                  )}
                  {!r.is_former && r.employment_status !== 'active' && (
                    <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{r.employment_status.replace('_', ' ')}</span>
                  )}
                  <div className="font-mono text-xs text-muted-foreground">{r.employee_code}</div>
                  <div className="mt-1 text-xs text-muted-foreground md:hidden print:hidden">
                    {[r.designation ?? (r.role ? roleLabel(r.role) : 'Role not set'), r.department].filter(Boolean).join(' · ')}
                    {r.alsoTeaches && ' · also teaches'}
                    {(r.mobile || r.identity_document_number) && (
                      <details className="mt-1">
                        <summary className="cursor-pointer py-2 text-primary">Contact and ID</summary>
                        {r.mobile && <p>Mobile {r.mobile}</p>}
                        {r.identity_document_number && <p>CNIC {r.identity_document_number}</p>}
                      </details>
                    )}
                  </div>
                </TableCell>
                <TableCell data-testid={`staff-designation-${r.full_name}`}>
                  {r.designation ?? (r.role ? roleLabel(r.role) : <span className="rounded bg-warning-muted px-1.5 py-0.5 text-xs text-foreground">Role not set</span>)}
                  {r.alsoTeaches && <span className="ms-1.5 text-xs text-muted-foreground">· also teaches</span>}
                </TableCell>
                <TableCell data-testid={`staff-dept-${r.full_name}`}>
                  {r.department ?? <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground" data-testid={`staff-directory-mobile-${r.full_name}`}>
                  {r.mobile ?? '—'}
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground" data-testid={`staff-directory-idnum-${r.full_name}`}>
                  {r.identity_document_number ?? '—'}
                </TableCell>
                <TableCell className="text-end">
                  <StaffActionsMenu
                    staff={{ id: r.staff_id, name: r.full_name, role: r.role, login: r.login }}
                    actorRole={actorRole}
                    departments={departments}
                    designations={designations}
                    onChangeDepartment={() => {
                      setReassignModalStaff(r);
                      const currentDept = departments.find((d) => d.name_en === r.department);
                      setReassignDeptId(currentDept ? currentDept.id : 'none');
                    }}
                  />
                </TableCell>
              </TableRow>
            ))}
            {filteredResults.length === 0 && (
              <TableRow>
                <TableCell className="text-center text-muted-foreground" colSpan={7}>
                  No staff found.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {filteredResults.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {filteredResults.length} {filteredResults.length === 1 ? 'person' : 'people'}
        </p>
      )}

      {/* Quick Reassign Department In-App Modal */}
      <Modal
        open={Boolean(reassignModalStaff)}
        onClose={() => setReassignModalStaff(null)}
        title="Change Academic Department"
        description={
          reassignModalStaff ? (
            <>
              Select academic department for{' '}
              <span className="font-semibold text-foreground">{reassignModalStaff.full_name}</span>.
            </>
          ) : undefined
        }
        size="sm"
      >
        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <Label htmlFor="reassign-dept-select">Department</Label>
            <select
              id="reassign-dept-select"
              value={reassignDeptId}
              onChange={(e) => setReassignDeptId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-primary"
              data-testid="reassign-dept-select"
            >
              <option value="none">-- No Department (Unassigned) --</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.code} — {dept.name_en}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReassignModalStaff(null)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSaveReassignment}
              disabled={pending}
              data-testid="confirm-reassign-dept-btn"
            >
              {pending ? 'Saving…' : 'Save Department'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
