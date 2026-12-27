import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Award, CheckCircle2, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.results');

export default async function StudentResultsPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();

  // Query own subject results (RLS enforces student self scope and checks fn_result_withheld)
  const { data: marksRows } = await supabase
    .from('subject_result')
    .select(`
      id,
      obtained,
      max_marks,
      is_pass,
      subject:subject_id(code, name_en),
      exam_term:exam_term_id(code, name)
    `)
    .order('computed_at', { ascending: false });

  // Query own result position (RLS enforces only own rank, and ONLY when show_rank is true)
  const { data: positionRows } = await supabase
    .from('result_position')
    .select(`
      id,
      total_obtained,
      total_max,
      rank_in_section,
      rank_in_class,
      ranked_out_of,
      ranked_out_of_class,
      is_ranked,
      exam_term:exam_term_id(code, name)
    `);

  const results = marksRows ?? [];
  const positions = positionRows ?? [];
  const latestPosition = positions[0];

  const totalObtained = results.reduce((acc, r) => acc + (r.obtained ?? 0), 0);
  const totalMax = results.reduce((acc, r) => acc + (r.max_marks ?? 0), 0);
  const overallPercentage = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{t(lang, 'student.results.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'student.results.intro')}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {results.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">{t(lang, 'student.results.overall')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {totalObtained} <span className="text-sm font-normal text-muted-foreground">/ {totalMax}</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">{t(lang, 'student.results.aggregate', { pct: String(overallPercentage) })}</p>
            </CardContent>
          </Card>
        )}

        {/* AC 2: When show_rank is enabled, display student's own rank. When disabled, RLS returns 0 rows and this card is hidden */}
        {latestPosition && latestPosition.is_ranked && latestPosition.rank_in_section && (
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-primary">{t(lang, 'student.results.rank')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">
                #{latestPosition.rank_in_section}
                {latestPosition.ranked_out_of ? (
                  <span className="text-sm font-normal text-muted-foreground"> / {latestPosition.ranked_out_of}</span>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {t(lang, 'student.results.rankTerm', {
                  term: (Array.isArray(latestPosition.exam_term) ? latestPosition.exam_term[0] : latestPosition.exam_term)?.name ?? t(lang, 'student.results.currentTerm'),
                })}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {results.length === 0 ? (
        <div className="rounded-lg border bg-card p-12 text-center text-muted-foreground">
          <Award className="mx-auto h-10 w-10 mb-3 opacity-40" />
          <p className="font-medium">{t(lang, 'student.results.none')}</p>
          <p className="text-xs mt-1">{t(lang, 'student.results.noneHint')}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t(lang, 'student.results.col.term')}</TableHead>
                <TableHead>{t(lang, 'results.col.subject')}</TableHead>
                <TableHead className="text-center">{t(lang, 'student.results.col.obtained')}</TableHead>
                <TableHead className="text-center">{t(lang, 'student.results.col.max')}</TableHead>
                <TableHead className="text-center">{t(lang, 'student.results.col.pct')}</TableHead>
                <TableHead className="text-center">{t(lang, 'student.results.col.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.map((r) => {
                const term = Array.isArray(r.exam_term) ? r.exam_term[0] : r.exam_term;
                const subject = Array.isArray(r.subject) ? r.subject[0] : r.subject;
                const pct = r.max_marks && r.max_marks > 0 ? Math.round(((r.obtained ?? 0) / r.max_marks) * 100) : 0;
                return (
                  <TableRow key={r.id} className="last:border-b-0">
                    <TableCell className="font-medium text-muted-foreground">{term?.name ?? '—'}</TableCell>
                    <TableCell className="font-semibold text-foreground">{subject?.name_en ?? '—'}</TableCell>
                    <TableCell className="text-center font-bold">{r.obtained}</TableCell>
                    <TableCell className="text-center text-muted-foreground">{r.max_marks}</TableCell>
                    <TableCell className="text-center font-medium">{pct}%</TableCell>
                    <TableCell className="text-center">
                      {r.is_pass ? (
                        <Badge variant="outline" className="border-success/30 text-success bg-success-muted ">
                          <CheckCircle2 className="me-1 h-3 w-3" /> {t(lang, 'student.results.pass')}
                        </Badge>
                      ) : (
                        <Badge variant="destructive">
                          <XCircle className="me-1 h-3 w-3" /> {t(lang, 'student.results.fail')}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
