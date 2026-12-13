import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';
import { canReadGuardianIdentity } from '@/lib/students/guardian-identity';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameActor } from '@/lib/frame';
import { SortableHead } from '@/components/ui/list-controls';
import { listHref, parseSort, sortParam, sortRows } from '@/lib/list-controls';

export const metadata = { title: 'Family list' };

// The columns a heading sorts by (audit UX-07): the family number, the parent's name, and the
// number of children (largest families first).
const SORT_KEYS = ['no', 'name', 'students'] as const;
const DEFAULT_SORT = { key: 'no', dir: 'asc' } as const;

export const dynamic = 'force-dynamic';

const one = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const localPhone = (e164: string) => (e164.startsWith('+92') ? `0${e164.slice(3)}` : e164);

export default async function FamilyListPage({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string }> }) {
  const sp = await searchParams;
  const q = sp.q?.trim() ?? '';
  const sort = parseSort(sp.sort, SORT_KEYS, DEFAULT_SORT);
  const sortHref = (order: string) => listHref('/students/families', sp, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order });
  const supabase = await supabaseServer();
  const actor = await frameActor();
  // The father's CNIC is shown to, and searched by, only the roles that handle identity papers.
  // It is read through a function that answers nobody else; the family list itself has no CNIC.
  const showCnic = canReadGuardianIdentity(actor?.role);
  const [{ data: families, error }, identity] = await Promise.all([
    allRows((from, to) =>
      supabase
        .from('family_group')
        .select('id, family_no, guardian:primary_guardian_id(name_en, phone_e164), student(id, name_en, gr_number, status, deleted_at)')
        .order('family_no')
        .range(from, to),
    ),
    showCnic
      ? allRows((from, to) => supabase.rpc('family_group_identity').order('family_group_id').range(from, to))
      : Promise.resolve({ data: [] as { family_group_id: string; father_cnic: string | null }[], error: null }),
  ]);
  const cnicByFamily = new Map(identity.data.map((r) => [r.family_group_id, r.father_cnic]));

  const digits = q.replace(/\D/g, '');
  const rows = families
    .map((f) => ({ ...f, father_cnic: cnicByFamily.get(f.id) ?? null, guardian: one(f.guardian), students: (f.student ?? []).filter((s) => !s.deleted_at) }))
    .filter((f) => f.students.length > 0)
    .filter(
      (f) =>
        !q ||
        String(f.family_no) === q ||
        (digits.length >= 5 && ((f.father_cnic ?? '').replace(/\D/g, '').includes(digits) || (f.guardian?.phone_e164 ?? '').includes(digits.slice(-10)))) ||
        (f.guardian?.name_en ?? '').toLowerCase().includes(q.toLowerCase()) ||
        f.students.some((s) => s.name_en.toLowerCase().includes(q.toLowerCase())),
    );
  const shown = sortRows(rows, sort, { no: (f) => f.family_no, name: (f) => f.guardian?.name_en, students: (f) => f.students.length });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Family list</h1>
        <p className="text-sm text-muted-foreground">Brothers and sisters grouped by family, linked through the father&apos;s CNIC.</p>
        {!showCnic && <p className="text-sm text-muted-foreground">CNIC numbers are shown to the school office and leadership only.</p>}
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border p-4 text-sm print:hidden">
        {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
        <input name="q" defaultValue={q} placeholder={showCnic ? 'Family number, CNIC, phone, parent or student name' : 'Family number, phone, parent or student name'} aria-label="Search families" className="h-9 min-w-72 flex-1 rounded-md border bg-background px-3" />
        <Button type="submit" size="sm">
          Search
        </Button>
        {q && (
          <Link href={listHref('/students/families', sp, { q: undefined })} className="h-9 px-2 leading-9 text-muted-foreground underline">
            Clear
          </Link>
        )}
        <p className="w-full text-muted-foreground">
          There are <span className="tabular font-medium text-foreground">{rows.length}</span> families
          {q ? ' matching' : ''}.
        </p>
        <AutoSubmit />
      </form>
      {error ? (
        <p className="text-sm text-destructive">Could not load families. Try again.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {q ? 'No families match this search.' : "No families yet. Students are grouped into a family when their father's CNIC is recorded."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <SortableHead label="Family no." column="no" sort={sort} href={sortHref} />
              <SortableHead label="Family name" column="name" sort={sort} href={sortHref} />
              {showCnic && <TableHead>CNIC</TableHead>}
              <TableHead>Mobile</TableHead>
              <SortableHead label="Students" column="students" sort={sort} href={sortHref} firstDir="desc" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((f, i) => (
              <TableRow key={f.id} data-testid="family-row">
                <TableCell className="tabular text-muted-foreground">{i + 1}</TableCell>
                <TableCell className="tabular font-mono">{f.family_no}</TableCell>
                <TableCell className="font-medium">{f.guardian?.name_en ?? ''}</TableCell>
                {showCnic && <TableCell className="tabular">{f.father_cnic ?? ''}</TableCell>}
                <TableCell className="tabular">{f.guardian?.phone_e164 ? localPhone(f.guardian.phone_e164) : ''}</TableCell>
                <TableCell>
                  <ul className="space-y-0.5">
                    {f.students.map((s) => (
                      <li key={s.id}>
                        <Link href={`/students/${s.id}`} className="hover:underline">
                          {s.name_en}
                        </Link>{' '}
                        <span className="text-muted-foreground">({s.gr_number})</span>
                      </li>
                    ))}
                  </ul>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
