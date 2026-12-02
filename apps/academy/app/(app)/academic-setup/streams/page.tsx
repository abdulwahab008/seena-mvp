import { supabaseServer } from '@/lib/supabase/server';
import { BOARD_LABEL } from '@/lib/validation';
import { ActionForm, type FieldDef } from '@/components/action-form';
import { ActionButton } from '@/components/spec-form';
import { PageHeader } from '@/components/ui/page-header';
import { createStream, deleteStream, setClassOffered, setSubjectBoardCode, setHomeworkLoad, setHomeworkNotificationCap, setMarkPrecision, setStreamActive } from './actions';
import { BoardPicker, SectionGroupSelect, StandardGroupButtons } from './board-and-groups';
import { pickActiveCampus } from '@/lib/campus-context';

export const dynamic = 'force-dynamic';

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
// Board codes and group rules are shared by every board in a province (all nine Punjab BISEs
// use the same), so these choices name the province's boards rather than one city.
const FAMILY_CHOICE: Record<keyof typeof BOARD_LABEL, string> = {
  FBISE: 'Federal Board (FBISE)',
  PUNJAB: 'Punjab boards (Lahore, Rawalpindi, Multan and the rest)',
  SINDH: 'Sindh boards (Karachi, Hyderabad, Sukkur and the rest)',
  KPK: 'Khyber Pakhtunkhwa boards (Peshawar, Mardan and the rest)',
  BALOCHISTAN: 'Balochistan board (Quetta)',
  AKU_EB: 'Aga Khan University board',
  CAMBRIDGE: 'Cambridge',
};
const boardOptions = Object.entries(FAMILY_CHOICE).map(([value, label]) => ({ value, label }));

export default async function StreamsPage() {
  const supabase = await supabaseServer();
  const [{ data: streams }, { data: classes }, { data: campuses }, { data: settings }, { data: sections }, { data: loads }, { data: notifyCap }] = await Promise.all([
    supabase.from('stream').select('id, code, name_en, board, applies_from_ordinal, is_active').order('code'),
    supabase.from('class_level').select('name_en, ordinal').eq('is_active', true).order('ordinal'),
    supabase.from('campus').select('id, name').eq('status', 'active').order('name'),
    supabase.from('campus_setting').select('campus_id, key, value').in('key', ['board', 'board_name', 'mark_precision']),
    supabase
      .from('class_section')
      .select('id, name, stream_id, campus:campus_id(name), class_level:class_level_id(name_en, ordinal), session:session_id(is_current)')
      .eq('is_active', true),
    supabase.from('homework_load_policy').select('campus_id, max_assignments_per_day, max_minutes_per_day, session:session_id(is_current)'),
    supabase.from('homework_notification_policy').select('daily_cap_per_campus').maybeSingle(),
  ]);
  const [{ data: allClasses }, { data: subjects }, { data: codes }] = await Promise.all([
    supabase.from('class_level').select('id, code, name_en, ordinal, is_active').order('ordinal'),
    supabase.from('subject').select('id, name_en').eq('is_active', true).order('name_en'),
    supabase.from('subject_board_code').select('subject_id, board, board_code'),
  ]);
  const subjectName = new Map((subjects ?? []).map((x) => [x.id, x.name_en]));
  const boards = (settings ?? []).filter((x) => x.key === 'board');
  const precisionOf = new Map((settings ?? []).filter((x) => x.key === 'mark_precision').map((x) => [x.campus_id, Number(x.value)]));
  const loadOf = new Map((loads ?? []).filter((l) => one(l.session)?.is_current).map((l) => [l.campus_id, l]));
  const campusOptions = (campuses ?? []).map((c) => ({ value: c.id, label: c.name }));
  const activeCampusId = (await pickActiveCampus(campuses))?.id;
  const className = new Map((classes ?? []).map((c) => [c.ordinal, c.name_en]));
  const boardOf = new Map((boards ?? []).map((b) => [b.campus_id, String(b.value) as keyof typeof BOARD_LABEL]));
  const currentSections = (sections ?? [])
    .filter((s) => one(s.session)?.is_current)
    .sort((a, b) => (one(a.class_level)?.ordinal ?? 0) - (one(b.class_level)?.ordinal ?? 0) || a.name.localeCompare(b.name));
  const multiCampus = (campuses ?? []).length > 1;

  const boardNameOf = new Map(
    (settings ?? []).filter((x) => x.key === 'board_name').map((x) => [x.campus_id, x.value as { code?: string; name?: string } | null]),
  );
  const activeFamily = (activeCampusId && boardOf.get(activeCampusId)) || '';
  const class9Ordinal = (allClasses ?? []).find((c) => c.code === '9')?.ordinal ?? null;
  const groupSections = currentSections.filter((s) => class9Ordinal !== null && (one(s.class_level)?.ordinal ?? 0) >= class9Ordinal);
  const activeStreams = (streams ?? []).filter((s) => s.is_active);
  const activeLoad = activeCampusId ? loadOf.get(activeCampusId) : undefined;
  // One campus needs no campus picker on every rule.
  const hiddenCampusField: FieldDef =
    campusOptions.length === 1
      ? { name: 'campusId', label: 'Campus', type: 'hidden', defaultValue: activeCampusId }
      : { name: 'campusId', label: 'Campus', type: 'select', required: true, defaultValue: activeCampusId, options: campusOptions };

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Board, groups and rules"
        description="Set these once for your school. They decide the grading scale, board forms, which subjects each group studies, and limits on marks and homework."
      />

      <Step n={1} title="Your exam board" why="The board your Class 9 to 12 students sit their exams with. It sets the grading scale, the board registration forms, and how board results are read.">
        <ul className="space-y-1 text-sm" data-testid="campus-boards">
          {(campuses ?? []).map((c) => {
            const named = boardNameOf.get(c.id);
            const fam = boardOf.get(c.id);
            return (
              <li key={c.id}>
                {multiCampus && <span className="font-medium">{c.name}: </span>}
                {named?.name ? (
                  <span className="font-medium">{named.name}</span>
                ) : fam ? (
                  <span className="font-medium">{BOARD_LABEL[fam] ?? fam}</span>
                ) : (
                  <span className="text-muted-foreground">Not chosen yet</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="space-y-4">
          {(campuses ?? []).map((c) => (
            <div key={c.id} className="space-y-1">
              {multiCampus && <p className="text-xs font-medium text-muted-foreground">{c.name}</p>}
              <BoardPicker campusId={c.id} campusName={c.name} currentCode={boardNameOf.get(c.id)?.code ?? null} />
            </div>
          ))}
        </div>
      </Step>

      <Step n={2} title="Classes you teach" why="Hide any class your school does not teach, for example Class 11 and 12 if you stop at Matric. Hidden classes disappear from lists across the app.">
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3" data-testid="classes-offered">
          {(allClasses ?? []).map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 border-b py-1" data-testid={`class-offered-${c.name_en}`}>
              <span className={c.is_active ? '' : 'text-muted-foreground line-through'}>{c.name_en}</span>
              <ActionButton label={c.is_active ? 'Hide' : 'Offer again'} variant="ghost" action={setClassOffered} args={[c.id, !c.is_active]} />
            </li>
          ))}
        </ul>
      </Step>

      <Step
        n={3}
        title="Groups from Class 9"
        why="Students pick a group from Class 9 (Science or Arts) and again from Class 11 (Pre-Medical, Pre-Engineering, ICS, I.Com). Put each section in its group; the group decides which subjects the section studies."
      >
        <StandardGroupButtons family={activeFamily} />
        {(streams ?? []).length > 0 && (
          <table className="w-full text-sm" data-testid="stream-list">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Group</th>
                <th className="pr-3 font-medium">From</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y">
              {(streams ?? []).map((s) => (
                <tr key={s.id} data-testid={`stream-${s.code}`}>
                  <td className="py-1.5 pr-3">
                    {s.name_en} {!s.is_active && <span className="text-xs text-muted-foreground">(Inactive)</span>}
                  </td>
                  <td className="pr-3 text-muted-foreground">{className.get(s.applies_from_ordinal) ?? '—'}</td>
                  <td className="flex justify-end gap-1 py-1">
                    <ActionButton label={s.is_active ? 'Stop using' : 'Use again'} variant="ghost" testId={`stream-toggle-${s.code}`} action={setStreamActive} args={[s.id, !s.is_active]} />
                    <ActionButton label="Delete" variant="ghost" confirm={`Delete the ${s.name_en} group?`} action={deleteStream} args={[s.id]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {groupSections.length > 0 && activeStreams.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Which group is each section?</h3>
            <ul className="divide-y rounded-md border text-sm" data-testid="section-groups">
              {groupSections.map((s) => {
                const ord = one(s.class_level)?.ordinal ?? 0;
                const label = `${multiCampus ? `${one(s.campus)?.name} · ` : ''}${one(s.class_level)?.name_en} ${s.name}`;
                return (
                  <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span>{label}</span>
                    <SectionGroupSelect
                      sectionId={s.id}
                      label={label}
                      streamId={s.stream_id}
                      options={activeStreams.filter((st) => st.applies_from_ordinal <= ord).map((st) => ({ id: st.id, name: st.name_en }))}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer select-none text-sm font-medium">Add a different group</summary>
          <div className="pt-3">
            <ActionForm
              testId="stream-form"
              submitLabel="Add group"
              action={createStream}
              fields={[
                { name: 'nameEn', label: 'Name', required: true, placeholder: 'Computer Science' },
                { name: 'code', label: 'Short code', required: true, placeholder: 'CS' },
                { name: 'nameUr', label: 'Name (Urdu)' },
                { name: 'board', label: 'Board rules', type: 'select', required: true, defaultValue: activeFamily || undefined, options: boardOptions },
                { name: 'fromOrdinal', label: 'Starts from class', type: 'select', required: true, options: (classes ?? []).map((c) => ({ value: String(c.ordinal), label: c.name_en })) },
              ]}
            />
          </div>
        </details>
      </Step>

      <Step n={4} title="Marks and homework" why="How marks are typed, and how much homework a section can be given in a day.">
        <ul className="space-y-1 text-sm" data-testid="campus-rules">
          {(campuses ?? []).map((c) => {
            const p = precisionOf.get(c.id) ?? 0;
            const l = loadOf.get(c.id);
            const limits = [l?.max_assignments_per_day && `${l.max_assignments_per_day} assignments`, l?.max_minutes_per_day && `${l.max_minutes_per_day} minutes`].filter(Boolean);
            return (
              <li key={c.id}>
                {multiCampus && <span className="font-medium">{c.name}: </span>}
                Marks {p === 0 ? 'in whole numbers' : `up to ${p} decimal place${p === 1 ? '' : 's'}`}; homework{' '}
                {limits.length ? `at most ${limits.join(' or ')} a day per section` : 'not limited'}; at most{' '}
                {notifyCap?.daily_cap_per_campus ?? 100} homework messages to parents a day.
              </li>
            );
          })}
        </ul>
        <div className="grid gap-6 md:grid-cols-3">
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Marks</h3>
            <ActionForm
              testId="mark-precision-form"
              submitLabel="Save"
              action={setMarkPrecision}
              fields={[
                hiddenCampusField,
                {
                  name: 'precision',
                  label: 'Decimal places',
                  type: 'select',
                  required: true,
                  defaultValue: String((activeCampusId && precisionOf.get(activeCampusId)) || 0),
                  options: [
                    { value: '0', label: 'Whole marks only (45)' },
                    { value: '1', label: 'One decimal (45.5)' },
                    { value: '2', label: 'Two decimals (45.25)' },
                  ],
                },
              ]}
            />
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Homework per day</h3>
            <ActionForm
              testId="homework-load-form"
              submitLabel="Save"
              action={setHomeworkLoad}
              fields={[
                hiddenCampusField,
                { name: 'maxAssignments', label: 'Most assignments a day', type: 'number', placeholder: 'No limit', defaultValue: activeLoad?.max_assignments_per_day ? String(activeLoad.max_assignments_per_day) : undefined },
                { name: 'maxMinutes', label: 'Most minutes a day', type: 'number', placeholder: 'No limit', defaultValue: activeLoad?.max_minutes_per_day ? String(activeLoad.max_minutes_per_day) : undefined },
              ]}
            />
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Messages to parents</h3>
            <ActionForm
              testId="homework-notify-form"
              submitLabel="Save"
              action={setHomeworkNotificationCap}
              fields={[{ name: 'cap', label: 'Most homework messages a day', type: 'number', required: true, defaultValue: String(notifyCap?.daily_cap_per_campus ?? 100) }]}
            />
          </div>
        </div>
      </Step>

      <details className="rounded-lg border bg-card p-4">
        <summary className="cursor-pointer select-none text-sm font-medium">Advanced: subject codes on board registration forms</summary>
        <div className="space-y-4 pt-4">
          <p className="text-sm text-muted-foreground">
            Only needed if your board prints its own code for a subject on the registration form. A code applies to every board in that province.
          </p>
          {(codes ?? []).length > 0 && (
            <ul className="space-y-1 text-sm" data-testid="board-codes">
              {(codes ?? []).map((c) => (
                <li key={`${c.subject_id}-${c.board}`}>
                  {subjectName.get(c.subject_id) ?? 'Subject'} · {FAMILY_CHOICE[c.board]}: <span className="font-mono">{c.board_code}</span>
                </li>
              ))}
            </ul>
          )}
          <ActionForm
            testId="board-code-form"
            submitLabel="Save code"
            action={setSubjectBoardCode}
            fields={[
              { name: 'subjectId', label: 'Subject', type: 'select', required: true, options: (subjects ?? []).map((x) => ({ value: x.id, label: x.name_en })) },
              { name: 'board', label: 'Board', type: 'select', required: true, defaultValue: activeFamily || undefined, options: boardOptions },
              { name: 'code', label: 'Code used by the board', required: true },
            ]}
          />
        </div>
      </details>
    </div>
  );
}

function Step({ n, title, why, children }: { n: number; title: string; why: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div className="flex gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{n}</span>
        <div className="space-y-0.5">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{why}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
