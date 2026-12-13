import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDatePk } from '@/lib/dates';
import { PrintButton } from '@/components/print-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Discipline register' };

export const dynamic = 'force-dynamic';

const CATEGORIES = { behaviour: 'Behaviour', bullying: 'Bullying', attendance: 'Attendance', uniform: 'Uniform', academic_dishonesty: 'Cheating', property_damage: 'Property damage', other: 'Other' } as const;
const SEVERITY = { minor: 'success', moderate: 'warning', serious: 'destructive' } as const;
const one = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function DisciplineRegisterPage({ searchParams }: { searchParams: Promise<{ severity?: string; category?: string; q?: string; page?: string }> }) {
  const f = await searchParams;
  const supabase = await supabaseServer();
  const {
    rows: incidents,
    window,
    error,
  } = await readPage((from, to) => {
    let query = supabase
      .from('student_incident')
      .select('id, occurred_on, category, severity, description, action_taken, parent_informed, student:student_id!inner(id, name_en, gr_number)', { count: 'exact' })
      .order('occurred_on', { ascending: false })
      .order('id');
    if (f.severity && f.severity in SEVERITY) query = query.eq('severity', f.severity);
    if (f.category && f.category in CATEGORIES) query = query.eq('category', f.category);
    if (f.q?.trim()) query = query.ilike('student.name_en', `%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    return query.range(from, to);
  }, f.page);
  const select = 'h-9 rounded-md border bg-background px-2';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Discipline register</h1>
          <p className="text-sm text-muted-foreground">Every incident recorded against a student. Record a new one from the student&apos;s profile.</p>
        </div>
        <div className="print:hidden">
          <PrintButton />
        </div>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border p-4 text-sm print:hidden">
        <select name="severity" defaultValue={f.severity ?? ''} aria-label="Severity" className={select}>
          <option value="">All severities</option>
          {Object.keys(SEVERITY).map((s) => (
            <option key={s} value={s}>
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </option>
          ))}
        </select>
        <select name="category" defaultValue={f.category ?? ''} aria-label="Category" className={select}>
          <option value="">All categories</option>
          {Object.entries(CATEGORIES).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input name="q" defaultValue={f.q ?? ''} placeholder="Student name" aria-label="Student name" className="h-9 min-w-48 flex-1 rounded-md border bg-background px-3" />
        <Button type="submit" size="sm">
          Search
        </Button>
        {Object.values(f).some(Boolean) && (
          <Link href="/students/discipline" className="h-9 px-2 leading-9 text-muted-foreground underline">
            Clear
          </Link>
        )}
        <p className="w-full text-muted-foreground">
          There are <span className="tabular font-medium text-foreground">{window.total.toLocaleString('en-PK')}</span> incidents.
        </p>
        <AutoSubmit />
      </form>
      {error ? (
        <p className="text-sm text-destructive">Could not load incidents. Try again.</p>
      ) : incidents.length === 0 ? (
        <p className="text-sm text-muted-foreground">No disciplinary incidents recorded.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Student</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Severity</TableHead>
              <TableHead>What happened</TableHead>
              <TableHead>Action taken</TableHead>
              <TableHead>Parent told</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {incidents.map((r, i) => {
              const s = one(r.student);
              return (
                <TableRow key={r.id} data-testid="incident-row">
                  <TableCell className="tabular text-muted-foreground">{window.first + i}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDatePk(r.occurred_on)}</TableCell>
                  <TableCell>
                    {s && (
                      <Link href={`/students/${s.id}`} className="font-medium hover:underline">
                        {s.name_en} <span className="text-muted-foreground">({s.gr_number})</span>
                      </Link>
                    )}
                  </TableCell>
                  <TableCell>{CATEGORIES[r.category as keyof typeof CATEGORIES] ?? r.category}</TableCell>
                  <TableCell>
                    <Badge variant={SEVERITY[r.severity as keyof typeof SEVERITY] ?? 'outline'}>{r.severity}</Badge>
                  </TableCell>
                  <TableCell className="max-w-xs">{r.description}</TableCell>
                  <TableCell className="max-w-xs">{r.action_taken ?? ''}</TableCell>
                  <TableCell>{r.parent_informed ? 'Yes' : 'No'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pager window={window} what="incidents" hrefFor={(p) => listHref('/students/discipline', f, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
