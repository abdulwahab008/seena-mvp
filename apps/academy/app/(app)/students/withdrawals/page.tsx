import { supabaseServer } from '@/lib/supabase/server';
import { formatDatePk, todayPk } from '@/lib/dates';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DatePicker } from '@/components/ui/date-picker';
import { allRows } from '@/lib/supabase/all-rows';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { SortableHead } from '@/components/ui/list-controls';
import { listHref, parseSort, sortParam, sortRows } from '@/lib/list-controls';

export const metadata = { title: 'Withdrawal register' };

// The columns a heading sorts by (audit UX-07); the latest leaver first unless asked.
const SORT_KEYS = ['left', 'student', 'class', 'joined'] as const;
const DEFAULT_SORT = { key: 'left', dir: 'desc' } as const;

export const dynamic = 'force-dynamic';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const STATUS: Record<string, string> = { left: 'Left', transferred: 'Transferred out' };

export default async function WithdrawalRegisterPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; sort?: string }> }) {
  const sp = await searchParams;
  const sort = parseSort(sp.sort, SORT_KEYS, DEFAULT_SORT);
  const sortHref = (order: string) => listHref('/students/withdrawals', sp, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order });
  const to = sp.to && DATE.test(sp.to) ? sp.to : todayPk();
  const from = sp.from && DATE.test(sp.from) ? sp.from : `${Number(to.slice(5, 7)) >= 8 ? to.slice(0, 4) : Number(to.slice(0, 4)) - 1}-08-01`;
  const supabase = await supabaseServer();
  const [{ data: withdrawn }, { count: admitted }, { count: active }] = await Promise.all([
    // In full: the count of leavers and the retention figure below are worked out from this list.
    allRows((first, last) =>
      supabase
        .from('enrolment')
        .select('id, status, joined_on, left_on, tc_issued_at, student(name_en, gr_number), class_level(name_en), class_section(name)')
        .in('status', ['left', 'transferred'])
        .gte('left_on', from)
        .lte('left_on', to)
        .is('deleted_at', null)
        .order('left_on', { ascending: false })
        .order('id')
        .range(first, last),
    ),
    supabase.from('enrolment').select('id', { count: 'exact', head: true }).gte('joined_on', from).lte('joined_on', to).is('deleted_at', null).is('previous_enrolment_id', null),
    supabase.from('enrolment').select('id', { count: 'exact', head: true }).eq('status', 'active').is('deleted_at', null).eq('is_current', true),
  ]);
  const left = (withdrawn ?? []).length;
  const retention = (active ?? 0) + left > 0 ? ((active ?? 0) * 100) / ((active ?? 0) + left) : null;
  const shown = sortRows(withdrawn ?? [], sort, {
    left: (e) => e.left_on,
    student: (e) => one(e.student)?.name_en,
    class: (e) => `${one(e.class_level)?.name_en ?? ''} ${one(e.class_section)?.name ?? ''}`.trim(),
    joined: (e) => e.joined_on,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Withdrawal register</h1>
        <p className="text-sm text-muted-foreground">Students who left or transferred out between two dates, with admissions over the same period and how many students the school kept.</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
        {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
        {[
          { name: 'from', label: 'From', value: from },
          { name: 'to', label: 'To', value: to },
        ].map((f) => (
          <label key={f.name} className="space-y-1">
            <span className="block text-muted-foreground">{f.label}</span>
            <DatePicker name={f.name} defaultValue={f.value} className="w-44" />
          </label>
        ))}
        <button type="submit" className="h-9 rounded-md border px-3">
          Show
        </button>
        <AutoSubmit />
      </form>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: 'Admissions', value: String(admitted ?? 0), id: 'admitted' },
          { label: 'Withdrawals', value: String(left), id: 'withdrawn' },
          { label: 'Retention', value: retention === null ? '—' : `${retention.toFixed(1)}%`, id: 'retention' },
        ].map((k) => (
          <Card key={k.id}>
            <CardHeader className="pb-1">
              <CardTitle className="text-sm font-normal text-muted-foreground">{k.label}</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-semibold" data-testid={`kpi-${k.id}`}>
              {k.value}
            </CardContent>
          </Card>
        ))}
      </div>
      {left === 0 ? (
        <p className="text-sm text-muted-foreground">No withdrawals in this period.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead label="Left on" column="left" sort={sort} href={sortHref} firstDir="desc" />
              <SortableHead label="Student" column="student" sort={sort} href={sortHref} />
              <SortableHead label="Class" column="class" sort={sort} href={sortHref} />
              <SortableHead label="Joined" column="joined" sort={sort} href={sortHref} firstDir="desc" />
              <TableHead>How</TableHead>
              <TableHead>TC</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((e) => {
              const s = one(e.student);
              return (
                <TableRow key={e.id} data-testid="withdrawal-row">
                  <TableCell>{e.left_on ? formatDatePk(e.left_on) : ''}</TableCell>
                  <TableCell>
                    {s?.name_en} <span className="text-xs text-muted-foreground">{s?.gr_number}</span>
                  </TableCell>
                  <TableCell>
                    {one(e.class_level)?.name_en} {one(e.class_section)?.name}
                  </TableCell>
                  <TableCell>{formatDatePk(e.joined_on)}</TableCell>
                  <TableCell>{STATUS[e.status] ?? e.status}</TableCell>
                  <TableCell>{e.tc_issued_at ? formatDatePk(e.tc_issued_at.slice(0, 10)) : 'Not issued'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
