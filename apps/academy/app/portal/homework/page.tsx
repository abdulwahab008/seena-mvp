import { NoChild } from '../no-child';
import { pickChild } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { HomeworkRealtimeRefresher } from './homework-realtime-refresher';
import { SubmissionRealtimeRefresher } from './submission-realtime-refresher';
import { getLang } from '@/lib/i18n/server';
import { t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.homework');

export default async function PortalHomeworkPage({ searchParams }: { searchParams: Promise<{ section?: string; child?: string }> }) {
  const { section: sectionParam, child: childParam } = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();

  // AC: a parent with multiple children gets a child selector. RLS
  // (enrolment_parent_read_own_children, FR-C11) already scopes this to
  // only the signed-in guardian's own active enrolments.
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, section_id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  type Child = { enrolmentId: string; studentId: string; studentName: string; sectionId: string; sectionLabel: string };
  const children: Child[] = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return {
        enrolmentId: e.id,
        studentId: student.id,
        studentName: student.name_en,
        sectionId: e.section_id,
        sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
      };
    })
    .filter((c): c is Child => !!c);

  // The child the address names, else the one chosen last on any portal page, else the first.
  // The address names the child as well as the section: two children of one family can sit in the
  // same section, and the section alone could not say which of them was tapped.
  const selectedChild = pickChild(children, {
    asked: childParam ?? sectionParam,
    askedId: (c) => (childParam ? c.studentId : c.sectionId),
    remembered: await rememberedChildId(),
    studentId: (c) => c.studentId,
  });
  const selectedSectionId = selectedChild?.sectionId;

  const { data: feedRows } = selectedSectionId
    ? await supabase
        .from('v_student_homework_feed')
        .select('id, subject_name_en, title, description, due_date, estimated_minutes, is_overdue')
        .eq('section_id', selectedSectionId)
        .order('due_date', { ascending: true })
    : { data: [] as never[] };

  const feedIds = (feedRows ?? []).map((r) => r.id).filter((v): v is string => Boolean(v));
  const { data: attachmentRows } = feedIds.length
    ? await supabase.from('homework_attachment').select('id, homework_id, original_filename').in('homework_id', feedIds).order('created_at')
    : { data: [] as never[] };
  const attachmentsFor = (id: string | null) => (attachmentRows ?? []).filter((a) => a.homework_id === id);
  const { data: mySubmissions } = selectedChild && feedIds.length
    ? await supabase.from('homework_submission').select('homework_id, status, feedback_code').eq('enrolment_id', selectedChild.enrolmentId).in('homework_id', feedIds)
    : { data: [] as never[] };
  const submissionFor = (id: string | null) => (mySubmissions ?? []).find((m) => m.homework_id === id);
  const overdue = (feedRows ?? []).filter((r) => r.is_overdue);
  const pending = (feedRows ?? []).filter((r) => !r.is_overdue);

  return (
    <div className="space-y-6">
      <RememberChild studentId={selectedChild?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'hw.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'hw.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild />
      ) : (
        <>
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="homework-child-selector">
              {children.map((c) => (
                <Link
                  key={c.studentId}
                  href={`/portal/homework?section=${c.sectionId}&child=${c.studentId}`}
                  data-testid={`homework-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    c.studentId === selectedChild?.studentId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {selectedSectionId && <HomeworkRealtimeRefresher sectionId={selectedSectionId} />}
          {selectedChild && <SubmissionRealtimeRefresher enrolmentId={selectedChild.enrolmentId} />}

          {overdue.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-destructive">{t(lang, 'hw.overdue')}</h3>
              {overdue.map((h) => (
                <div key={h.id} className="rounded-lg border border-destructive p-3" data-testid={`homework-feed-${h.title}`}>
                  <p className="font-medium">
                    {h.title} <span className="text-muted-foreground">({h.subject_name_en})</span>
                  </p>
                  <p className="text-sm text-muted-foreground">{t(lang, 'hw.due', { date: h.due_date ?? '' })}</p>
                  {submissionFor(h.id) && (
                    <span className="ms-2 rounded bg-muted px-2 py-0.5 text-xs capitalize" data-testid={`feed-status-${h.title}`}>
                      {submissionFor(h.id)?.feedback_code ? tCode(lang, 'hw.feedback', submissionFor(h.id)?.feedback_code) : tCode(lang, 'hw.status', submissionFor(h.id)?.status)}
                    </span>
                  )}
                  {selectedChild && (
                    <Link href={`/portal/homework/submit?homework=${h.id}&enrolment=${selectedChild.enrolmentId}`} className="mt-1 inline-block text-sm underline" data-testid={`homework-submit-${h.title}`}>
                      {t(lang, 'hw.submitWork')}
                    </Link>
                  )}
                  {attachmentsFor(h.id).length > 0 && (
                    <p className="mt-1 text-sm" data-testid="homework-feed-attachments">
                      {attachmentsFor(h.id).map((a) => (
                        <a key={a.id} href={`/api/homework-attachments/${a.id}`} className="me-3 underline" target="_blank" rel="noreferrer">
                          {a.original_filename}
                        </a>
                      ))}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t(lang, 'hw.pending')}</h3>
            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t(lang, 'hw.nonePending')}</p>
            ) : (
              pending.map((h) => (
                <div key={h.id} className="rounded-lg border p-3" data-testid={`homework-feed-${h.title}`}>
                  <p className="font-medium">
                    {h.title} <span className="text-muted-foreground">({h.subject_name_en})</span>
                  </p>
                  <p className="text-sm text-muted-foreground">{t(lang, 'hw.due', { date: h.due_date ?? '' })}</p>
                  {h.description && <p className="mt-1 text-sm">{h.description}</p>}
                  {submissionFor(h.id) && (
                    <span className="ms-2 rounded bg-muted px-2 py-0.5 text-xs capitalize" data-testid={`feed-status-${h.title}`}>
                      {submissionFor(h.id)?.feedback_code ? tCode(lang, 'hw.feedback', submissionFor(h.id)?.feedback_code) : tCode(lang, 'hw.status', submissionFor(h.id)?.status)}
                    </span>
                  )}
                  {selectedChild && (
                    <Link href={`/portal/homework/submit?homework=${h.id}&enrolment=${selectedChild.enrolmentId}`} className="mt-1 inline-block text-sm underline" data-testid={`homework-submit-${h.title}`}>
                      {t(lang, 'hw.submitWork')}
                    </Link>
                  )}
                  {attachmentsFor(h.id).length > 0 && (
                    <p className="mt-1 text-sm" data-testid="homework-feed-attachments">
                      {attachmentsFor(h.id).map((a) => (
                        <a key={a.id} href={`/api/homework-attachments/${a.id}`} className="me-3 underline" target="_blank" rel="noreferrer">
                          {a.original_filename}
                        </a>
                      ))}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
