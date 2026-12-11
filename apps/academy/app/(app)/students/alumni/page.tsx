import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager, SortableHead } from '@/components/ui/list-controls';
import { listHref, pageWindow, parseSort, sortParam, type Sort } from '@/lib/list-controls';

export const metadata = { title: 'Alumni' };

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = { graduated: 'Graduated', left: 'Left' };
const PAGE_SIZE = 50;
// Audit UX-07: every former student, a page at a time, in place of the first 300 by name.
const SORTS = { name: 'name_en', gr: 'gr_number' } as const;
type SortKey = keyof typeof SORTS;
const DEFAULT_SORT: Sort<SortKey> = { key: 'name', dir: 'asc' };

export default async function AlumniPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; sort?: string; page?: string }> }) {
  const sp = await searchParams;
  const status = sp.status === 'left' || sp.status === 'all' ? sp.status : 'graduated';
  const q = (sp.q ?? '').trim().slice(0, 60);
  const sort = parseSort(sp.sort, Object.keys(SORTS) as SortKey[], DEFAULT_SORT);
  const requestedPage = Number(sp.page) || 1;
  const from = (Math.max(1, requestedPage) - 1) * PAGE_SIZE;
  const supabase = await supabaseServer();

  let query = supabase
    .from('student')
    .select('id, name_en, gr_number, father_name_en, status, enrolment(created_at, class_level:class_level_id(name_en), session:session_id(name))', { count: 'exact' })
    .is('deleted_at', null);
  query = status === 'all' ? query.in('status', ['graduated', 'left']) : query.eq('status', status);
  // Only letters, digits, spaces and . ' - reach the filter, inside quotes, so nothing typed can
  // change what the filter says.
  const words = q.replace(/[^\p{L}\p{N} .'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (words) query = query.or(`name_en.ilike."*${words}*",gr_number.ilike."*${words}*"`);
  const { data: students, count } = await query
    .order(SORTS[sort.key], { ascending: sort.dir === 'asc' })
    .order('id')
    .range(from, from + PAGE_SIZE - 1);
  const pager = pageWindow(count ?? 0, PAGE_SIZE, requestedPage);
  const listParams = { q, status: status === 'graduated' ? undefined : status, sort: sp.sort };
  const sortHref = (order: string) => listHref('/students/alumni', listParams, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order, page: undefined });
  const pageHref = (p: number) => listHref('/students/alumni', listParams, { page: p > 1 ? String(p) : undefined });

  const rows = (students ?? []).map((s) => {
    const last = [...(s.enrolment ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return { ...s, lastClass: one(last?.class_level)?.name_en ?? '—', lastSession: one(last?.session)?.name ?? '—' };
  });

  return (
    <>
      <PageHeader title="Alumni" description="Students who have graduated or left, with the last class and session they were in." />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
        {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
        <Input name="q" defaultValue={q} placeholder="Name or GR number" className="max-w-xs" aria-label="Search alumni" />
        <select name="status" defaultValue={status} className="h-10 rounded-md border border-input bg-background px-3 text-sm" aria-label="Status">
          <option value="graduated">Graduated</option>
          <option value="left">Left</option>
          <option value="all">Both</option>
        </select>
        <Button type="submit" variant="outline">
          Search
        </Button>
        <AutoSubmit />
      </form>
      {rows.length === 0 ? (
        <EmptyState
          title="No alumni found"
          description={q ? 'No former student matches that name or GR number.' : 'Students appear here once their status is graduated or left.'}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead label="Name" column="name" sort={sort} href={sortHref} />
              <SortableHead label="GR" column="gr" sort={sort} href={sortHref} />
              <TableHead>Father</TableHead>
              <TableHead>Last class</TableHead>
              <TableHead>Session</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s) => (
              <TableRow key={s.id} data-testid="alumni-row">
                <TableCell>
                  <Link href={`/students/${s.id}`} className="font-medium text-primary underline">
                    {s.name_en}
                  </Link>
                </TableCell>
                <TableCell>{s.gr_number}</TableCell>
                <TableCell>{s.father_name_en ?? '—'}</TableCell>
                <TableCell>{s.lastClass}</TableCell>
                <TableCell>{s.lastSession}</TableCell>
                <TableCell>{STATUS_LABEL[s.status] ?? s.status}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="mt-3">
        <Pager window={pager} hrefFor={pageHref} what={pager.total === 1 ? 'former student' : 'former students'} />
      </div>
    </>
  );
}
