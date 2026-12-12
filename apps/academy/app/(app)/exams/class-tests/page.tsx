import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { formatDatePk, todayPk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { NewTestForm } from './new-test-form';
import { CLASS_TEST_ROLES } from './schemas';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Class tests' };

export const dynamic = 'force-dynamic';

export default async function ClassTestsPage({ searchParams }: { searchParams: Promise<{ section?: string; page?: string }> }) {
  const actor = await frameActor();
  if (!actor || !CLASS_TEST_ROLES.includes(actor.role)) notFound();
  const sp = await searchParams;
  const { section } = sp;
  const supabase = await supabaseServer();
  const readRows = (start: number, end: number) => {
    let query = supabase
      .from('class_test')
      .select('id, title, test_date, total_marks, results_sent_at, subject:subject_id(name_en), section:section_id(name, class_level:class_level_id(name_en)), class_test_mark(marks, absent)', { count: 'exact' })
      .order('test_date', { ascending: false })
      .order('id');
    if (section) query = query.eq('section_id', section);
    return query.range(start, end);
  };
  const [{ rows: tests, window, error }, { data: sectionRows }, { data: subjects }] = await Promise.all([
    readPage(readRows, sp.page),
    supabase.from('class_section').select('id, name, class_level:class_level_id(name_en, ordinal)').eq('is_active', true),
    supabase.from('subject').select('id, name_en').order('name_en'),
  ]);
  const sections = (sectionRows ?? [])
    .map((s) => ({ id: s.id, label: `${one(s.class_level)?.name_en ?? ''} ${s.name}`.trim(), sort: one(s.class_level)?.ordinal ?? 0 }))
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Class tests</h1>
        <p className="text-sm text-muted-foreground">Weekly and monthly tests for one class: set the test, enter marks, and text the results to parents.</p>
      </div>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Add a test</CardTitle>
        </CardHeader>
        <CardContent>
          <NewTestForm sections={sections.map(({ id, label }) => ({ id, label }))} subjects={subjects ?? []} today={todayPk()} />
        </CardContent>
      </Card>
      <form method="get" className="flex items-end gap-2 text-sm">
        <select name="section" defaultValue={section ?? ''} aria-label="Filter by class" className="h-9 rounded-md border bg-background px-2">
          <option value="">All classes</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="submit" className="h-9 rounded-md border px-3">
          Show
        </button>
        <AutoSubmit />
      </form>
      {error ? (
        <p className="text-sm text-destructive">Could not load tests. Try again.</p>
      ) : tests.length === 0 ? (
        <p className="text-sm text-muted-foreground">No class tests yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead>Class</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead>Test</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Students</TableHead>
              <TableHead className="text-right">Average</TableHead>
              <TableHead>Results</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tests.map((t, i) => {
              const sec = one(t.section);
              const marked = (t.class_test_mark ?? []).filter((m) => !m.absent && m.marks !== null);
              const avg = marked.length ? marked.reduce((s, m) => s + Number(m.marks), 0) / marked.length : null;
              return (
                <TableRow key={t.id} data-testid="class-test-row">
                  <TableCell className="tabular text-muted-foreground">{window.first + i}</TableCell>
                  <TableCell>{`${one(sec?.class_level)?.name_en ?? ''} ${sec?.name ?? ''}`.trim()}</TableCell>
                  <TableCell>{one(t.subject)?.name_en ?? ''}</TableCell>
                  <TableCell>
                    <Link href={`/exams/class-tests/${t.id}`} className="font-medium text-primary hover:underline">
                      {t.title}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDatePk(t.test_date)}</TableCell>
                  <TableCell className="tabular text-right">{Number(t.total_marks)}</TableCell>
                  <TableCell className="tabular text-right">{(t.class_test_mark ?? []).length}</TableCell>
                  <TableCell className="tabular text-right">{avg === null ? '' : avg.toFixed(1)}</TableCell>
                  <TableCell>{t.results_sent_at ? <Badge variant="success">Sent</Badge> : <Badge variant="outline">Not sent</Badge>}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pager window={window} what="class tests" hrefFor={(p) => listHref('/exams/class-tests', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
