import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActiveToggle, BankQuestionForm } from './bank-forms';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Question bank' };

const TYPE_LABEL: Record<string, string> = { mcq: 'MCQ', short: 'Short', long: 'Long' };

export default async function QuestionBankPage({ searchParams }: { searchParams: Promise<{ cs?: string; page?: string }> }) {
  const sp = await searchParams;
  const { cs } = sp;
  const supabase = await supabaseServer();
  const { data: subjects } = await supabase.rpc('my_bank_class_subjects');
  const options = subjects ?? [];
  const selected = options.find((o) => o.class_subject_id === cs) ?? options[0];

  const header = (
    <PageHeader
      title="Question bank"
      description={
        <>
          Type in questions for the subjects you teach. <Link href="/exams/papers" className="underline">Question Papers</Link> builds Set A and Set B from these, matching the board pattern, and published papers add their questions here too.
        </>
      }
    />
  );
  if (!selected) {
    return (
      <div>
        {header}
        <EmptyState title="No subjects to add questions to" description="Questions are added by the teachers assigned to each subject this session. Assign subjects to teachers under Academic setup, then they can add questions here." />
      </div>
    );
  }

  const { data: target } = await supabase.from('class_subject').select('subject_id, class_level_id').eq('id', selected.class_subject_id).single();
  // One page of the questions, and the chapter counts over the whole bank.
  const readBank = async (t: { subject_id: string; class_level_id: string }) => {
    const [page, { data: active }] = await Promise.all([
      readPage(
        (from, to) =>
          supabase
            .from('question_bank_item')
            .select('id, chapter, question_type, marks, question_text, options, answer, difficulty, is_active', { count: 'exact' })
            .eq('subject_id', t.subject_id)
            .eq('class_level_id', t.class_level_id)
            .order('chapter')
            .order('question_type')
            .order('created_at')
            .order('id')
            .range(from, to),
        sp.page,
      ),
      allRows((from, to) => supabase.from('question_bank_item').select('chapter, question_type, marks').eq('subject_id', t.subject_id).eq('class_level_id', t.class_level_id).eq('is_active', true).order('id').range(from, to)),
    ]);
    return { questions: page.rows, window: page.window, active };
  };
  const bank = target ? await readBank(target) : null;
  const questions = bank?.questions ?? [];
  const active = bank?.active ?? [];
  const counts = new Map<string, number>();
  for (const q of active) {
    const key = `${q.chapter ?? 'No chapter'} · ${TYPE_LABEL[q.question_type]} ${q.marks}m`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return (
    <div className="space-y-6">
      {header}
      <form className="flex flex-wrap items-end gap-2" method="get">
        <div className="space-y-1">
          <label htmlFor="bankCs" className="text-sm font-medium">
            Class and subject
          </label>
          <select id="bankCs" name="cs" defaultValue={selected.class_subject_id} className="h-10 min-w-64 rounded-md border bg-background px-2 text-sm">
            {options.map((o) => (
              <option key={o.class_subject_id} value={o.class_subject_id}>
                {o.class_name} · {o.subject_name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          Show
        </Button>
        <AutoSubmit />
      </form>

      <Card>
        <CardHeader>
          <CardTitle>
            Add a question: {selected.class_name} · {selected.subject_name}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <BankQuestionForm key={selected.class_subject_id} classSubjectId={selected.class_subject_id} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>In the bank ({active.length} active)</CardTitle>
          {counts.size > 0 && (
            <div className="flex flex-wrap gap-2 pt-2">
              {[...counts].map(([k, n]) => (
                <Badge key={k} variant="outline">
                  {k}: {n}
                </Badge>
              ))}
            </div>
          )}
        </CardHeader>
        <CardContent>
          {questions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No questions yet for this class and subject.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Chapter</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Marks</TableHead>
                  <TableHead>Question</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {questions.map((q) => {
                  const opts = Array.isArray(q.options) ? (q.options as string[]) : [];
                  return (
                    <TableRow key={q.id} className={q.is_active ? undefined : 'opacity-50'}>
                      <TableCell>{q.chapter}</TableCell>
                      <TableCell>{TYPE_LABEL[q.question_type]}</TableCell>
                      <TableCell>{q.marks}</TableCell>
                      <TableCell className="max-w-xl whitespace-pre-line">
                        {q.question_text}
                        {opts.length > 0 && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {opts.map((o, i) => `${'ABCD'[i]}) ${o}`).join('   ')}
                            {q.answer ? ` · Answer: ${q.answer}` : ''}
                          </span>
                        )}
                        {!q.is_active && <span className="mt-1 block text-xs">Retired: not used in new sets</span>}
                      </TableCell>
                      <TableCell className="text-right">
                        <ActiveToggle id={q.id} active={q.is_active} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          {bank && (
            <div className="mt-4">
              <Pager window={bank.window} what="questions" hrefFor={(p) => listHref('/exams/question-bank', sp, { page: p > 1 ? String(p) : undefined })} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
