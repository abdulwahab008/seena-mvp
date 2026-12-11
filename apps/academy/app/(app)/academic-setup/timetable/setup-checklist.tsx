import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Step = { label: string; href: string; done: boolean; detail: string; optional?: boolean };

// The timetable's setup in the order a school does it, each step ticked from what is actually saved.
export async function SetupChecklist({ campusId, sessionId }: { campusId: string; sessionId: string }) {
  const supabase = await supabaseServer();
  const [{ data: sections }, { data: timings }, { data: planned }, { data: teachers }, { data: versions }] = await Promise.all([
    supabase.from('class_section').select('id, class_level_id, shift, home_room_id').eq('campus_id', campusId).eq('session_id', sessionId).eq('is_active', true),
    supabase.from('bell_template').select('shift').eq('campus_id', campusId).eq('is_default', true),
    supabase.from('class_subject').select('class_level_id, subject_id').eq('campus_id', campusId).eq('session_id', sessionId).gt('weekly_periods', 0),
    supabase.from('section_subject_teacher').select('section_id, subject_id').is('effective_to', null),
    supabase.from('timetable_version').select('status').eq('campus_id', campusId).eq('session_id', sessionId),
  ]);

  const secs = sections ?? [];
  const shifts = new Set(secs.map((s) => s.shift));
  const timed = [...shifts].filter((s) => (timings ?? []).some((t) => t.shift === s));
  const levels = new Set(secs.map((s) => s.class_level_id));
  const levelsPlanned = [...levels].filter((l) => (planned ?? []).some((p) => p.class_level_id === l));
  const lessons = secs.flatMap((s) => (planned ?? []).filter((p) => p.class_level_id === s.class_level_id).map((p) => `${s.id}:${p.subject_id}`));
  const taught = new Set((teachers ?? []).map((t) => `${t.section_id}:${t.subject_id}`));
  const lessonsTaught = lessons.filter((l) => taught.has(l));
  const roomed = secs.filter((s) => s.home_room_id);
  const published = (versions ?? []).some((v) => v.status === 'PUBLISHED');
  const drafting = (versions ?? []).some((v) => v.status === 'DRAFT');

  const steps: Step[] = [
    { label: 'Classes & sections', href: '/academic-setup/classes-sections', done: secs.length > 0, detail: `${secs.length} sections` },
    { label: 'School days & timings', href: '/academic-setup/bell-templates', done: shifts.size > 0 && timed.length === shifts.size, detail: `${timed.length} of ${shifts.size || 1} shifts` },
    { label: 'Subjects & periods', href: '/academic-setup/curriculum', done: levels.size > 0 && levelsPlanned.length === levels.size, detail: `${levelsPlanned.length} of ${levels.size} classes` },
    { label: 'Teachers', href: '/academic-setup/timetable-teachers', done: lessons.length > 0 && lessonsTaught.length === lessons.length, detail: `${lessonsTaught.length} of ${lessons.length} class subjects have a teacher`, optional: true },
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
