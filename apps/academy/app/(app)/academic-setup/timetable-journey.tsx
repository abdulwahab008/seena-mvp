import Link from 'next/link';
import { Check } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const STEPS: { title: string; hint: string; href: string }[] = [
  { title: 'School timings', hint: 'When each period starts and ends', href: '/academic-setup/bell-templates' },
  { title: 'Subjects per class', hint: 'Which subjects, how many periods a week', href: '/academic-setup/curriculum?journey=1' },
  { title: 'Teachers', hint: 'Who teaches each subject to each section', href: '/academic-setup/teachable-subjects?journey=1#subject-teachers' },
  { title: 'Build timetable', hint: 'Fill automatically, adjust, publish', href: '/academic-setup/timetable' },
  { title: 'Print', hint: 'Class and teacher timetables', href: '/academic-setup/timetable-export' },
];

/**
 * The five timetable pages read as one journey: a numbered bar showing what is done,
 * what is missing before this step can work, and a button to the next step.
 */
export async function TimetableJourney({ step }: { step: 1 | 2 | 3 | 4 | 5 }) {
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;
  if (!campusId) return null;
  const { data: sessions } = await supabase
    .from('academic_session')
    .select('id')
    .or(`campus_id.eq.${campusId},campus_id.is.null`)
    .eq('is_current', true)
    .order('campus_id', { nullsFirst: false })
    .limit(1);
  const sessionId = sessions?.[0]?.id ?? '';

  const [timings, subjects, teachers, published] = await Promise.all([
    supabase.from('bell_template').select('id', { count: 'exact', head: true }).eq('campus_id', campusId).eq('is_default', true),
    supabase.from('class_subject').select('id', { count: 'exact', head: true }).eq('campus_id', campusId).eq('session_id', sessionId).gt('weekly_periods', 0),
    supabase.from('section_subject_teacher').select('id', { count: 'exact', head: true }).is('effective_to', null),
    supabase.from('timetable_version').select('id', { count: 'exact', head: true }).eq('campus_id', campusId).eq('session_id', sessionId).eq('status', 'PUBLISHED'),
  ]);
  const done = [timings, subjects, teachers, published, published].map((r) => (r.count ?? 0) > 0);
  const missing = STEPS.slice(0, step - 1).filter((_, i) => i < 3 && !done[i]);
  const next = step < STEPS.length ? STEPS[step] : null;

  return (
    <div className="mb-6 space-y-3 print:hidden" data-testid="timetable-journey">
      <ol className="grid grid-cols-5 gap-1 rounded-lg border bg-card p-1 text-sm">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const current = n === step;
          return (
            <li key={s.title}>
              <Link
                href={s.href}
                aria-current={current ? 'step' : undefined}
                className={cn('flex h-full items-center gap-2 rounded-md px-2 py-2 hover:bg-muted', current && 'bg-muted')}
              >
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
                    done[i] ? 'border-emerald-600 bg-emerald-600 text-white' : current ? 'border-primary text-primary' : 'text-muted-foreground',
                  )}
                >
                  {done[i] ? <Check className="h-3.5 w-3.5" aria-label="done" /> : n}
                </span>
                <span className="min-w-0">
                  <span className={cn('block truncate font-medium', !current && 'text-muted-foreground')}>{s.title}</span>
                  <span className="hidden truncate text-xs text-muted-foreground lg:block">{s.hint}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {missing.length > 0 && (
        <p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900" data-testid="journey-missing">
          Finish {missing.map((s, i) => (
            <span key={s.title}>
              {i > 0 && (i === missing.length - 1 ? ' and ' : ', ')}
              <Link href={s.href} className="font-medium underline">
                {s.title}
              </Link>
            </span>
          ))}{' '}
          first, or this step will have nothing to work with.
        </p>
      )}
      {next && (
        <div className="flex justify-end">
          <Button asChild variant="outline" size="sm">
            <Link href={next.href} data-testid="journey-next">
              Next: {next.title} →
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}
