import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimePk } from '@/lib/dates';
import { DatePicker } from '@/components/ui/date-picker';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager, SortableHead, LatestOnly } from '@/components/ui/list-controls';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { listHref, parseSort, sortParam, type Sort } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Report and export audit' };

type SearchParams = { user?: string; from?: string; to?: string; sort?: string; page?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZE = 50;
// Audit UX-07: the trail is sorted and paged from the address, in place of the latest 200.
const SORTS = { when: 'executed_at', report: 'report_key', rows: 'row_count' } as const;
type SortKey = keyof typeof SORTS;
const DEFAULT_SORT: Sort<SortKey> = { key: 'when', dir: 'desc' };

export default async function ReportAuditPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();

  // Only well-formed filters reach the query: a mistyped address shows the whole trail, not an
  // error that reads like a missing permission.
  const filters = {
    user: sp.user && UUID.test(sp.user) ? sp.user : '',
    from: sp.from && DATE.test(sp.from) ? sp.from : '',
    to: sp.to && DATE.test(sp.to) ? sp.to : '',
  };
  const sort = parseSort(sp.sort, Object.keys(SORTS) as SortKey[], DEFAULT_SORT);

  const readAudit = (from: number, to: number) => {
    let q = supabase.from('report_audit').select('id, user_id, report_key, dataset_key, row_count, contains_pii, reason, destination, executed_at', { count: 'exact' });
    if (filters.user) q = q.eq('user_id', filters.user);
    if (filters.from) q = q.gte('executed_at', `${filters.from}T00:00:00+05:00`);
    if (filters.to) q = q.lte('executed_at', `${filters.to}T23:59:59.999+05:00`);
    let ordered = q.order(SORTS[sort.key], { ascending: sort.dir === 'asc' });
    // The newest first among equals, then the id, so a row keeps its place from one page to the next.
    if (sort.key !== 'when') ordered = ordered.order('executed_at', { ascending: false });
    return ordered.order('id').range(from, to);
  };
  const [{ rows, window: pager, error }, { data: alerts }, { data: staff }] = await Promise.all([
    readPage(readAudit, sp.page, PAGE_SIZE),
    supabase.from('report_audit_alert').select('id, user_id, report_keys, pii_report_count, created_at').order('created_at', { ascending: false }).limit(20),
    // The people to filter by, by name (the box used to ask for a user id). Staff only: parents
    // and students do not run reports, and a school has thousands of them.
    supabase.from('app_user').select('user_id, full_name').not('app_role', 'in', '(parent,student)').order('full_name'),
  ]);

  const ids = [...new Set([...(rows ?? []), ...(alerts ?? [])].map((r) => r.user_id))];
  const { data: people } = ids.length ? await supabase.from('app_user').select('user_id, full_name').in('user_id', ids) : { data: [] };
  const nameOf = (id: string) => people?.find((p) => p.user_id === id)?.full_name ?? 'Former user';
  const choices = [...(staff ?? [])];
  if (filters.user && !choices.some((p) => p.user_id === filters.user)) choices.unshift({ user_id: filters.user, full_name: nameOf(filters.user) });
  const listParams = { ...filters, sort: sp.sort };
  const sortHref = (order: string) => listHref('/reports/audit', listParams, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order, page: undefined });
  const pageHref = (p: number) => listHref('/reports/audit', listParams, { page: p > 1 ? String(p) : undefined });
  const filtered = Boolean(filters.user || filters.from || filters.to);
  const exportHref = listHref('/api/reports/audit/export', filters);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Report and export audit</h1>
        <p className="text-sm text-muted-foreground">Who ran or exported what, append-only. Exporting this list is itself recorded.</p>
      </div>

      {(alerts ?? []).length > 0 && (
        <Card className="border-warning/30">
          <CardHeader>
            <CardTitle className="text-base">Alerts: more than 3 personal-data exports in 24 hours</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm" data-testid="pii-alerts">
            {(alerts ?? []).map((a) => (
              <p key={a.id}>
                {nameOf(a.user_id)} exported {a.pii_report_count} reports ({a.report_keys.join(', ')}) — {formatDateTimePk(a.created_at)}
              </p>
            ))}
            <LatestOnly shown={(alerts ?? []).length} limit={20} what="alerts" />
          </CardContent>
        </Card>
      )}

      <form className="flex flex-wrap items-end gap-3 text-sm" method="get" data-testid="audit-filters">
        {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
        <label className="space-y-1">
          <span>Person</span>
          <select name="user" defaultValue={filters.user} className="h-9 w-64 rounded-md border bg-background px-2" data-testid="audit-user">
            <option value="">Everyone</option>
            {choices.map((p) => (
              <option key={p.user_id} value={p.user_id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span>From</span>
          <DatePicker name="from" defaultValue={filters.from || undefined} className="w-44" />
        </label>
        <label className="space-y-1">
          <span>To</span>
          <DatePicker name="to" defaultValue={filters.to || undefined} className="w-44" />
        </label>
        <button type="submit" className="h-9 rounded-md border px-3 hover:bg-accent">
          Filter
        </button>
        {filtered && (
          <Link href="/reports/audit" className="inline-flex h-9 items-center px-2 text-muted-foreground underline">
            Clear
          </Link>
        )}
        <a href={exportHref} className="inline-flex h-9 items-center rounded-md border px-3 hover:bg-accent" data-testid="export-audit">
          Export this list (CSV)
        </a>
        <AutoSubmit />
      </form>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          You do not have access to the audit trail.
        </p>
      ) : (rows ?? []).length === 0 ? (
        <EmptyState
          title={filtered ? 'No report runs match these filters' : 'No report runs recorded'}
          description={filtered ? 'Try another person or dates, or click Clear.' : 'Runs and exports appear here as they happen.'}
        />
      ) : (
        <div className="space-y-3">
          <div data-testid="audit-table">
            <Table className="min-w-[800px]">
              <TableHeader>
                <TableRow>
                  <SortableHead label="When" column="when" sort={sort} href={sortHref} firstDir="desc" />
                  <TableHead>User</TableHead>
                  <SortableHead label="Report" column="report" sort={sort} href={sortHref} />
                  <SortableHead label="Rows" column="rows" sort={sort} href={sortHref} firstDir="desc" numeric />
                  <TableHead>Destination</TableHead>
                  <TableHead>Personal data</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(rows ?? []).map((r) => (
                  <TableRow key={r.id} data-testid="audit-row">
                    <TableCell className="whitespace-nowrap">{formatDateTimePk(r.executed_at)}</TableCell>
                    <TableCell>{nameOf(r.user_id)}</TableCell>
                    <TableCell>{r.report_key}</TableCell>
                    <TableCell numeric>{r.row_count}</TableCell>
                    <TableCell>{r.destination}</TableCell>
                    <TableCell>{r.contains_pii ? <Badge variant="warning">PII</Badge> : '—'}</TableCell>
                    <TableCell>{r.reason ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager window={pager} hrefFor={pageHref} what={pager.total === 1 ? 'report run' : 'report runs'} />
        </div>
      )}
    </div>
  );
}
