import Link from '@/components/app-link';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SubmitForm } from './submit-form';
import { SubmissionRealtimeRefresher } from '../submission-realtime-refresher';
import { formatDateTimePk } from '@/lib/dates';
import { t, tCode, type Lang } from '@/lib/i18n/messages';

type SearchParams = { homework?: string; enrolment?: string };

// Shared with the student portal, which reaches the same RPCs as the student themselves.
// `lang` is the reader's chosen language: the parent's in the portal, the student's on the student pages.
export async function SubmitHomeworkView({ sp, backHref, lang = 'en' }: { sp: SearchParams; backHref: string; lang?: Lang }) {
  const ids = z.object({ homework: z.string().uuid(), enrolment: z.string().uuid() }).safeParse(sp);
  if (!ids.success)
    return (
      <div className="space-y-3 rounded-lg border border-dashed p-6 text-center text-sm">
        <p className="text-muted-foreground">{t(lang, 'hw.chooseFirst')}</p>
        <Link href={backHref} className="font-medium underline">
          {t(lang, 'hw.goToHomework')}
        </Link>
      </div>
    );

  const supabase = await supabaseServer();
  const [{ data: hw }, { data: submission }] = await Promise.all([
    supabase.from('homework').select('id, title, description, due_date, max_score').eq('id', ids.data.homework).maybeSingle(),
    supabase.from('homework_submission').select('id, status, version, pending_version, submission_text, submitted_at, is_late, late_by_minutes, feedback_code, feedback_remark, score').eq('homework_id', ids.data.homework).eq('enrolment_id', ids.data.enrolment).maybeSingle(),
  ]);
  if (!hw) return <p className="text-sm text-muted-foreground">{t(lang, 'hw.notAvailable')}</p>;

  const [{ data: files }, { data: history }] = submission
    ? await Promise.all([
        supabase.from('homework_submission_file').select('id, original_filename, version').eq('submission_id', submission.id).order('created_at'),
        supabase.from('homework_submission_version').select('version, snapshot, archived_at').eq('submission_id', submission.id).order('version', { ascending: false }),
      ])
    : [{ data: [] as never[] }, { data: [] as never[] }];
  const live = submission && submission.status !== 'draft';
  const currentFiles = (files ?? []).filter((f) => f.version === submission?.version);

  return (
    <div className="space-y-6">
      <div>
        <Link href={backHref} className="text-sm text-muted-foreground underline">
          {t(lang, 'hw.back')}
        </Link>
        <h2 className="mt-1 text-xl font-semibold">{hw.title}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'hw.dueEndOfDay', { date: hw.due_date })}</p>
        {hw.description && <p className="mt-1 text-sm">{hw.description}</p>}
      </div>

      <SubmissionRealtimeRefresher enrolmentId={ids.data.enrolment} />

      {live && (
        <Card data-testid="current-submission">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-base">
              <span>{t(lang, 'hw.yourSubmission', { version: String(submission.version) })}</span>
              <span className="flex items-center gap-2">
                {submission.is_late && <Badge variant="destructive">{t(lang, 'hw.lateBy', { minutes: String(submission.late_by_minutes) })}</Badge>}
                <Badge variant={submission.status === 'checked' ? 'success' : 'outline'}>{tCode(lang, 'hw.status', submission.status)}</Badge>
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {submission.submission_text && (
              <p dir="auto" data-testid="submission-text">
                {submission.submission_text}
              </p>
            )}
            {submission.feedback_code && (
              <div className="rounded-md border p-2" data-testid="teacher-feedback">
                <Badge variant="success" className="capitalize">
                  {tCode(lang, 'hw.feedback', submission.feedback_code)}
                </Badge>
                {submission.score !== null && hw.max_score !== null && (
                  <span className="ms-2 font-medium">
                    {Number(submission.score)} / {Number(hw.max_score)}
                  </span>
                )}
                {submission.feedback_remark && (
                  <p dir="auto" className="mt-1">
                    {submission.feedback_remark}
                  </p>
                )}
              </div>
            )}
            {currentFiles.map((f) => (
              <p key={f.id}>
                <a href={`/api/homework-submissions/files/${f.id}`} className="underline" target="_blank" rel="noreferrer">
                  {f.original_filename}
                </a>
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{submission?.status === 'checked' ? t(lang, 'hw.reviewed') : live ? t(lang, 'hw.replace') : t(lang, 'hw.submitYours')}</CardTitle>
        </CardHeader>
        <CardContent>
          <SubmitForm homeworkId={hw.id} enrolmentId={ids.data.enrolment} locked={submission?.status === 'checked'} lang={lang} />
        </CardContent>
      </Card>

      {(history ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t(lang, 'hw.earlier')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm" data-testid="submission-history">
            {(history ?? []).map((h) => (
              <p key={h.version}>
                {t(lang, 'hw.versionArchived', { version: String(h.version), when: formatDateTimePk(h.archived_at) })}
              </p>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
