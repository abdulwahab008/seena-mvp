import Link from '@/components/app-link';
import { describeIssue, type CheckGroup, type CheckIssue } from '@/lib/timetable-check';

type Shortfall = { section_id: string; subject_code: string; subject_name: string; required_periods: number; scheduled_periods: number };
type Named = { id: string; label: string };

const GROUPS: { key: CheckGroup | 'missing'; title: string; must: boolean }[] = [
  { key: 'clash', title: 'Booked twice at the same time', must: true },
  { key: 'timing', title: 'Lessons outside the school day', must: true },
  { key: 'missing', title: 'Periods still to place', must: false },
  { key: 'teacher', title: 'Teachers', must: false },
  { key: 'room', title: 'Rooms', must: false },
];

// Everything to look at before publishing, each line linking to its class.
export function CheckPanel({
  versionId,
  issues,
  shortfalls,
  sections,
  teachers,
  rooms,
  failed,
}: {
  failed: boolean;
  versionId: string;
  issues: CheckIssue[];
  shortfalls: Shortfall[];
  sections: Named[];
  teachers: Named[];
  rooms: Named[];
}) {
  const label = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.label ?? 'Unknown';
  const names = { teacher: (id: string | null) => label(teachers, id), section: (id: string | null) => label(sections, id), room: (id: string | null) => label(rooms, id) };
  // Lessons without a teacher are counted per class, not listed one by one.
  const noTeacher = new Map<string, number>();
  for (const i of issues) if (i.code === 'SLOT_UNASSIGNED' && i.section_id) noTeacher.set(i.section_id, (noTeacher.get(i.section_id) ?? 0) + 1);
  const lines = [
    ...issues.filter((i) => i.code !== 'SLOT_UNASSIGNED').map((i) => ({ ...describeIssue(i, names), sectionId: i.section_id })),
    ...[...noTeacher].map(([sectionId, n]) => ({
      group: 'teacher' as const,
      text: `${label(sections, sectionId)}: ${n} ${n === 1 ? 'lesson has' : 'lessons have'} no teacher`,
      sectionId,
    })),
    ...shortfalls.map((s) => ({
      group: 'missing' as const,
      text: `${label(sections, s.section_id)} ${s.subject_name}: ${s.scheduled_periods} of ${s.required_periods} periods`,
      sectionId: s.section_id,
    })),
  ];
  const mustFix = lines.filter((l) => GROUPS.find((g) => g.key === l.group)?.must).length;

  return (
    <details className="rounded-lg border bg-card p-4" open={lines.length > 0} data-testid="check-panel">
      <summary className="cursor-pointer select-none text-sm font-medium">
        Check timetable:{' '}
        {failed ? (
          <span className="text-destructive" data-testid="check-failed">the check did not run. Refresh the page.</span>
        ) : lines.length === 0 ? (
          <span className="text-emerald-700" data-testid="check-all-clear">no problems</span>
        ) : (
          <span className={mustFix ? 'text-destructive' : 'text-amber-700'} data-testid="check-summary">
            {mustFix ? `${mustFix} to fix before publishing, ` : ''}
            {lines.length - mustFix} to look at
          </span>
        )}
      </summary>
      <div className="space-y-3 pt-3 text-sm">
        {GROUPS.map((g) => {
          const here = lines.filter((l) => l.group === g.key);
          if (here.length === 0) return null;
          return (
            <div key={g.key} data-testid={`check-group-${g.key}`}>
              <p className={`font-medium ${g.must ? 'text-destructive' : ''}`}>
                {g.title} ({here.length})
              </p>
              <ul className="ml-4 list-disc space-y-0.5">
                {here.slice(0, 30).map((l, i) => (
                  <li key={i}>
                    {l.sectionId ? (
                      <Link href={`/academic-setup/timetable?version=${versionId}&section=${l.sectionId}`} className="hover:underline">
                        {l.text}
                      </Link>
                    ) : (
                      l.text
                    )}
                  </li>
                ))}
                {here.length > 30 && <li className="text-muted-foreground">and {here.length - 30} more</li>}
              </ul>
            </div>
          );
        })}
      </div>
    </details>
  );
}

// This class's subjects with how many periods are placed out of how many it needs.
export function ClassTally({ rows }: { rows: Shortfall[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 text-xs" data-testid="class-tally">
      <span className="py-0.5 text-muted-foreground">Periods placed in this class:</span>
      {[...rows].sort((a, b) => a.subject_name.localeCompare(b.subject_name)).map((r) => {
        const short = r.scheduled_periods < r.required_periods;
        return (
          <span
            key={r.subject_code}
            className={`rounded-full border px-2 py-0.5 tabular-nums ${short ? 'border-amber-400 bg-amber-50 text-amber-900' : 'text-muted-foreground'}`}
            data-testid={`tally-${r.subject_code}`}
          >
            {r.subject_name} {r.scheduled_periods}/{r.required_periods}
          </span>
        );
      })}
    </div>
  );
}
