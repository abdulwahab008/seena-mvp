import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { formatPkrCompact } from '@/lib/format-money';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ExportDefaultersButton } from './export-button';
import { PromiseButton, WriteOffButton } from '../commitments/commitment-forms';
import { formatDateTimePk } from '@/lib/dates';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager, SortLink } from '@/components/ui/list-controls';
import { ariaSort, listHref, parseSort, sortParam } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Fee defaulters' };

const PAGE = 50;
const BUCKETS = ['1-30', '31-60', '61-90', '90+'] as const;
type Bucket = (typeof BUCKETS)[number];
type SearchParams = { bucket?: string; class?: string; hardship?: string; offset?: string; sort?: string };

// The columns a heading can order by, and the view column behind each.
const SORT_COLUMNS = { days: 'days_overdue', outstanding: 'outstanding_paisa', student: 'student_name', gr: 'gr_number', due: 'oldest_due_date' } as const;
const DEFAULT_SORT = { key: 'days', dir: 'desc' } as const;

export default async function DefaultersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const bucket = BUCKETS.find((b) => b === sp.bucket) as Bucket | undefined;
  const includeHardship = sp.hardship === 'show';
  const offset = Math.max(0, Number(sp.offset ?? 0) || 0);
  const sort = parseSort(sp.sort, ['days', 'outstanding', 'student', 'gr', 'due'], DEFAULT_SORT);
  const supabase = await supabaseServer();

  const readDefaulters = (from: number, to: number) => {
    let q = supabase
      .from('v_fee_defaulter')
      .select('enrolment_id, gr_number, student_name, guardian_phone, outstanding_paisa, oldest_due_date, days_overdue, bucket, has_active_concession, refreshed_at, class_id', { count: 'exact' });
    if (bucket) q = q.eq('bucket', bucket);
    if (sp.class) q = q.eq('class_id', sp.class);
    if (!includeHardship) q = q.eq('has_active_concession', false);
    return (
      q
        .order(SORT_COLUMNS[sort.key], { ascending: sort.dir === 'asc' })
        // The enrolment breaks ties, so rows keep their places from one page to the next.
        .order('enrolment_id')
        .range(from, to)
    );
  };

  const { data: verified } = await supabase.auth.getClaims();
  const canWriteOff = ['super_admin', 'owner', 'principal'].includes(String(verified?.claims.app_role));
  const [{ rows, window: pager }, { data: totals }, { data: classes }] = await Promise.all([
    readPage(readDefaulters, Math.floor(offset / PAGE) + 1, PAGE),
    supabase.rpc('fn_defaulter_bucket_totals', { p_include_hardship: includeHardship }),
    supabase.from('class_level').select('id, name_en').order('ordinal'),
  ]);

  const receivable = (totals ?? []).reduce((s, t) => s + Number(t.outstanding_paisa), 0);
  const refreshed = rows?.[0]?.refreshed_at ?? null;
  const current = { bucket, class: sp.class, hardship: includeHardship ? 'show' : undefined, sort: sp.sort ? sortParam(sort) : undefined };
  const qs = (extra: Record<string, string | undefined>) => listHref('', current, extra).replace(/^\?/, '');
  const pageHref = (p: number) => listHref('/fees/defaulters', current, { offset: p > 1 ? String((p - 1) * PAGE) : undefined });
  // A new order starts again from the first page.
  const sortHref = (order: string) => listHref('/fees/defaulters', current, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order, offset: undefined });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Fee defaulters</h1>
        <p className="text-sm text-muted-foreground">
          Days overdue are counted from the oldest unpaid challan. Rebuilt nightly{refreshed ? `; as of ${formatDateTimePk(refreshed)}` : ''}. Students on an approved hardship concession are hidden unless you ask.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-5" data-testid="bucket-totals">
        {(totals ?? []).map((t) => (
          <Link key={t.bucket} href={`?${qs({ bucket: t.bucket, offset: undefined })}`}>
            <Card className={t.bucket === bucket ? 'border-primary' : ''}>
              <CardHeader className="p-3 pb-1">
                <CardDescription>{t.bucket} days</CardDescription>
                <CardTitle className="text-lg">{formatPkrCompact(Number(t.outstanding_paisa))}</CardTitle>
                <p className="text-xs text-muted-foreground">{t.students} students</p>
              </CardHeader>
            </Card>
          </Link>
        ))}
        <Card>
          <CardHeader className="p-3 pb-1">
            <CardDescription>Total receivable</CardDescription>
            <CardTitle className="text-lg" data-testid="receivable">
              {formatPkrCompact(receivable)}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
        {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
        <label className="space-y-1">
          <span>Class</span>
          <select name="class" defaultValue={sp.class ?? ''} className="h-9 rounded-md border bg-background px-2">
            <option value="">All</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name_en}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span>Bucket</span>
          <select name="bucket" defaultValue={bucket ?? ''} className="h-9 rounded-md border bg-background px-2">
            <option value="">All</option>
            {BUCKETS.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="hardship" value="show" defaultChecked={includeHardship} /> Include hardship
        </label>
        <button className="h-9 rounded-md border px-3 hover:bg-accent">Apply</button>
        <AutoSubmit />
      </form>

      {(rows ?? []).length === 0 ? (
        <EmptyState title="No defaulters match" description="Nothing is overdue for this filter." />
      ) : (
        <div className="overflow-x-auto rounded-md border" data-testid="defaulter-table">
          <Table className="min-w-[900px]">
            <TableHeader>
              <TableRow>
                <TableHead aria-sort={ariaSort(sort, 'gr')}>
                  <SortLink label="GR" column="gr" sort={sort} href={sortHref} />
                </TableHead>
                <TableHead aria-sort={ariaSort(sort, 'student')}>
                  <SortLink label="Student" column="student" sort={sort} href={sortHref} />
                </TableHead>
                <TableHead aria-sort={ariaSort(sort, 'outstanding')}>
                  <SortLink label="Outstanding" column="outstanding" sort={sort} href={sortHref} firstDir="desc" />
                </TableHead>
                <TableHead aria-sort={ariaSort(sort, 'due')}>
                  <SortLink label="Oldest due" column="due" sort={sort} href={sortHref} />
                </TableHead>
                <TableHead aria-sort={ariaSort(sort, 'days')}>
                  <SortLink label="Days" column="days" sort={sort} href={sortHref} firstDir="desc" />
                </TableHead>
                <TableHead>Bucket</TableHead>
                <TableHead>Guardian</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(rows ?? []).map((r) => (
                <TableRow key={r.enrolment_id} data-testid="defaulter-row">
                  <TableCell>{r.gr_number}</TableCell>
                  <TableCell>
                    {r.student_name} {r.has_active_concession && <Badge variant="info">hardship concession</Badge>}
                  </TableCell>
                  <TableCell>{formatPkrCompact(Number(r.outstanding_paisa))}</TableCell>
                  <TableCell>{r.oldest_due_date}</TableCell>
                  <TableCell>{r.days_overdue}</TableCell>
                  <TableCell>{r.bucket}</TableCell>
                  <TableCell>{r.guardian_phone ?? '—'}</TableCell>
                  <TableCell>
                    {r.enrolment_id && (
                      <div className="flex gap-1">
                        <PromiseButton enrolmentId={r.enrolment_id} studentName={r.student_name ?? ''} outstandingRupees={Math.round(Number(r.outstanding_paisa) / 100)} />
                        {canWriteOff && <WriteOffButton enrolmentId={r.enrolment_id} studentName={r.student_name ?? ''} outstandingRupees={Math.round(Number(r.outstanding_paisa) / 100)} />}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Pager window={pager} hrefFor={pageHref} what={pager.total === 1 ? 'student' : 'students'} />

      <ExportDefaultersButton classId={sp.class || undefined} bucket={bucket} hideHardship={!includeHardship} />
    </div>
  );
}
