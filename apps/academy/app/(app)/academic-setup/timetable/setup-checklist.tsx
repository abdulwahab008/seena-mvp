import { loadTeachingSetup, shiftCoverage } from '@/lib/teaching-setup';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Step = { label: string; href: string; done: boolean; detail: string; optional?: boolean };

// The timetable's setup in the order a school does it, each step ticked from what is actually saved.
export async function SetupChecklist({ campusId, sessionId }: { campusId: string; sessionId: string }) {
  const supabase = await supabaseServer();
  const [teaching, { data: timings }, { data: versions }] = await Promise.all([
    loadTeachingSetup(supabase, campusId, sessionId),
    supabase.from('bell_template').select('shift').eq('campus_id', campusId).eq('is_default', true),
    supabase.from('timetable_version').select('status').eq('campus_id', campusId).eq('session_id', sessionId),
  ]);

  const secs = teaching.sections;
  const { timingsDone, timingsDetail } = shiftCoverage(secs, timings ?? []);
  const roomed = secs.filter((s) => s.home_room_id);
  const published = (versions ?? []).some((v) => v.status === 'PUBLISHED');
  const drafting = (versions ?? []).some((v) => v.status === 'DRAFT');

  const steps: Step[] = [
    { label: 'Classes & sections', href: '/academic-setup/classes-sections', done: secs.length > 0, detail: `${secs.length} sections` },
    { label: 'School days & timings', href: '/academic-setup/bell-templates', done: timingsDone, detail: timingsDetail },
    { label: 'Subjects & periods', href: '/academic-setup/curriculum', done: teaching.subjectsDone, detail: teaching.subjectDetail },
    { label: 'Teachers', href: '/academic-setup/timetable-teachers', done: teaching.teachersDone, detail: teaching.teacherDetail, optional: true },
    { label: 'Rooms', href: '/academic-setup/rooms', done: secs.length > 0 && roomed.length === secs.length, detail: `${roomed.length} of ${secs.length} sections have a home room`, optional: true },
    { label: 'Build timetable', href: '/academic-setup/timetable', done: published, detail: published ? 'Published' : drafting ? 'Draft started' : 'Not started' },
  ];
  const left = steps.filter((s) => !s.done && !s.optional).length;

  return (
    <details className="rounded-lg border bg-card p-4" open={left > 0} data-testid="setup-checklist">
      <summary className="cursor-pointer select-none text-sm font-medium">
        Timetable setup: {left === 0 ? <span className="text-success">ready</span> : <span className="text-warning">{left} {left === 1 ? 'step' : 'steps'} to go</span>}
      </summary>
      <ol className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.label} data-testid={`setup-step-${i + 1}`} data-done={s.done || undefined}>
            <Link href={s.href} className="flex items-start gap-2 rounded-md border p-2 hover:bg-muted/50">
              <span
                className={cn(
                  'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs',
                  s.done ? 'bg-success text-success-foreground' : 'border text-muted-foreground',
                )}
                aria-label={s.done ? 'Done' : 'To do'}
              >
                {s.done ? '✓' : i + 1}
              </span>
              <span>
                <span className="font-medium">{s.label}</span>
                {s.optional && <span className="text-xs text-muted-foreground"> (optional)</span>}
                <span className="block text-xs text-muted-foreground">{s.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </details>
  );
}
