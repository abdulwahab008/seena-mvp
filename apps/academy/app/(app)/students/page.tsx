import { StudentFilters } from './student-filters';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Foldaway } from '@/components/ui/foldaway';
import { NewStudentForm } from './new-student-form';
import { StudentList, type StudentRow } from './student-list';
import { activeCampusFirst } from '@/lib/campus-context';
import { canReadGuardianIdentity } from '@/lib/students/guardian-identity';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager } from '@/components/ui/list-controls';
import { listHref, parseSort, sortParam } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { frameActor, frameCampuses } from '@/lib/frame';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Students' };

export const dynamic = 'force-dynamic';

// Who create_student() lets admit; everyone else sees the roster only.
const ADMITTING_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer'];
const PAGE_SIZE = 50;
const SEARCH_BY = { name: 'Student name', father: 'Father name', gr: 'GR number', phone: 'Parent phone', cnic: 'Parent CNIC' } as const;
type SearchBy = keyof typeof SEARCH_BY;

type Filters = { /** `?admit=1` opens the admit form, for a link that says "admit a student". */ admit?: string; q?: string; by?: string; cls?: string; gender?: string; category?: string; status?: string; page?: string; sort?: string };

// The columns a heading can order by, and the database column behind each.
const SORT_COLUMNS = { gr: 'gr_number', name: 'name_en', father: 'father_name_en' } as const;
const DEFAULT_SORT = { key: 'gr', dir: 'asc' } as const;

const one = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export default async function StudentsPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const f = await searchParams;
  const status = f.status ?? 'active';
  const sort = parseSort(f.sort, ['gr', 'name', 'father'], DEFAULT_SORT);
  const supabase = await supabaseServer();
  const actor = await frameActor();
  // A parent's CNIC is searched only by the roles that handle identity papers. Everyone else is
  // not offered the choice, and the database answers them with nothing.
  const canSearchCnic = canReadGuardianIdentity(actor?.role);
  const requestedBy: SearchBy = f.by && f.by in SEARCH_BY ? (f.by as SearchBy) : 'name';
  const by: SearchBy = requestedBy === 'cnic' && !canSearchCnic ? 'name' : requestedBy;

  const q = f.q?.trim();
  const digits = (q ?? '').replace(/\D/g, '');
  // The CNIC column is not readable from here. The database returns the ids of the guardians with
  // exactly this number, and the list is narrowed to their children.
  let cnicGuardians: string[] = [];
  if (q && by === 'cnic') {
    const { data: guardianIds } = await supabase.rpc('guardian_ids_by_cnic', { p_cnic: digits });
    cnicGuardians = guardianIds?.length ? guardianIds : ['00000000-0000-0000-0000-000000000000'];
  }

  const readStudents = (from: number, to: number) => {
    // FR-A15 AC1: an explicit deleted_at filter, not just RLS — an Owner/Super Admin
    // also matches student_recycle_bin_read (the two SELECT policies are OR'd), so an
    // unfiltered query would silently readmit soft-deleted students into this roster.
    let query = supabase
      .from('student')
      .select(
        'id, name_en, father_name_en, gr_number, status, category:student_lookup!student_category_id_fkey(name), enrolment(status, class_level_id, section_id, section:section_id(name), class_level:class_level_id(name_en)), student_guardian(is_primary, guardian_id, guardian(phone_e164, phone_last10))',
        { count: 'exact' },
      )
      .is('deleted_at', null)
      .eq('enrolment.status', 'active')
      // After promotion a student has two active enrolments; show and filter by the current one only.
      .eq('enrolment.is_current', true);

    if (status !== 'all') query = query.eq('status', status as 'active');
    if (f.gender) query = query.eq('gender', f.gender as 'male');
    if (f.category) query = query.eq('category_id', f.category);
    if (f.cls?.startsWith('c:')) query = query.eq('enrolment.class_level_id', f.cls.slice(2)).not('enrolment', 'is', null);
    if (f.cls?.startsWith('s:')) query = query.eq('enrolment.section_id', f.cls.slice(2)).not('enrolment', 'is', null);

    if (q) {
      if (by === 'name') query = query.ilike('name_en', `%${likeEscape(q)}%`);
      if (by === 'father') query = query.ilike('father_name_en', `%${likeEscape(q)}%`);
      if (by === 'gr') query = query.ilike('gr_number', `%${likeEscape(q)}%`);
      if (by === 'phone') query = query.eq('student_guardian.guardian.phone_last10', digits.slice(-10)).not('student_guardian.guardian', 'is', null).not('student_guardian', 'is', null);
      if (by === 'cnic') query = query.in('student_guardian.guardian_id', cnicGuardians).not('student_guardian', 'is', null);
    }

    // The GR number breaks ties, so two students with the same name keep their places from one page to the next.
    let ordered = query.order(SORT_COLUMNS[sort.key], { ascending: sort.dir === 'asc', nullsFirst: false });
    if (sort.key !== 'gr') ordered = ordered.order('gr_number');
    return ordered.range(from, to);
  };
  const [{ data: campuses }, { rows: data, window: pager }, { data: sections }, { data: categories }] = await Promise.all([
    frameCampuses(),
    readPage(readStudents, f.page, PAGE_SIZE),
    supabase.from('class_section').select('id, name, campus_id, campus:campus_id(code), class_level:class_level_id(id, name_en, ordinal)').eq('is_active', true).eq('is_current', true),
    supabase.from('student_lookup').select('id, name').eq('kind', 'category').eq('is_active', true).order('name'),
  ]);

  const students: StudentRow[] = (data ?? []).map((s) => {
    const enrolment = one(s.enrolment);
    const guardians = s.student_guardian ?? [];
    const primary = guardians.find((g) => g.is_primary) ?? guardians[0];
    return {
      id: s.id,
      name_en: s.name_en,
      father_name_en: s.father_name_en,
      gr_number: s.gr_number,
      status: s.status,
      className: enrolment ? `${one(enrolment.class_level)?.name_en ?? ''} ${one(enrolment.section)?.name ?? ''}`.trim() : '',
      phone: one(primary?.guardian)?.phone_e164 ?? null,
      category: one(s.category)?.name ?? null,
    };
  });

  const classes = new Map<string, { name: string; ordinal: number; sections: { id: string; name: string }[] }>();
  for (const s of sections ?? []) {
    const cl = one(s.class_level);
    if (!cl) continue;
    const entry = classes.get(cl.id) ?? { name: cl.name_en, ordinal: cl.ordinal, sections: [] };
    // Two campuses each have a "Class 1 A": name the campus so the filter doesn't list it twice.
    entry.sections.push({ id: s.id, name: (campuses?.length ?? 0) > 1 ? `${s.name} (${one(s.campus)?.code ?? ''})` : s.name });
    classes.set(cl.id, entry);
  }
  const admitCampuses = await activeCampusFirst(campuses);
  const admitSections = (sections ?? [])
    .flatMap((s) => {
      const cl = one(s.class_level);
      return cl ? [{ id: s.id, campusId: s.campus_id, label: `${cl.name_en} ${s.name}`, ordinal: cl.ordinal }] : [];
    })
    .sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
  const classOptions = [...classes.entries()].sort((a, b) => a[1].ordinal - b[1].ordinal);

  const total = pager.total;
  const hrefFor = (p: number) => listHref('/students', f, { page: p > 1 ? String(p) : undefined });
  // A new order starts again from the first page.
  const sortHref = (order: string) => listHref('/students', f, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order, page: undefined });
  const isFiltered = Object.entries(f).some(([key, value]) => key !== 'sort' && key !== 'page' && Boolean(value));
  const select = 'h-9 rounded-md border bg-background px-2';

  return (
    <div className="space-y-6">
      <PageHeader title="Students" description="Find a student or admit a new one. Each student gets a GR number that never changes." />
      {actor && ADMITTING_ROLES.includes(actor.role) && (
        // The list is what this page is opened for; the admit form waits under its title, open only while the school has no students.
        <Foldaway title="Admit a new student" hint="One student at a time" startOpen={f.admit === '1' || (total === 0 && !isFiltered)} data-testid="admit-panel" className="print:hidden">
          <NewStudentForm campuses={admitCampuses} sections={admitSections} />
        </Foldaway>
      )}

      <form method="get" className="space-y-3 rounded-lg border p-4 text-sm print:hidden" data-testid="student-filters">
        <div className="flex flex-wrap items-end gap-2">
          {/* Kept across a search or a filter change, so the list stays in the order chosen. */}
          {f.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
          {/* What to search by means nothing until there is something to search for. */}
          <select name="by" defaultValue={by} aria-label="Search by" className={`${select} max-w-full`} data-no-auto-submit>
            {Object.entries(SEARCH_BY).filter(([k]) => k !== 'cnic' || canSearchCnic).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <input name="q" defaultValue={q ?? ''} placeholder="Search" aria-label="Search text" className="h-9 min-w-56 flex-1 rounded-md border bg-background px-3" />
          <Button type="submit" size="sm">
            Search
          </Button>
        </div>
        <StudentFilters active={Boolean(f.cls || f.gender || f.category || (f.status && f.status !== 'active'))}>
          <select name="cls" defaultValue={f.cls ?? ''} aria-label="Class" className={`${select} max-w-full`}>
            <option value="">All classes</option>
            {classOptions.map(([id, c]) => (
              <optgroup key={id} label={c.name}>
                <option value={`c:${id}`}>{c.name}, all sections</option>
                {c.sections
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((s) => (
                    <option key={s.id} value={`s:${s.id}`}>
                      {c.name} {s.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <select name="gender" defaultValue={f.gender ?? ''} aria-label="Gender" className={`${select} max-w-full`}>
            <option value="">All genders</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
          <select name="category" defaultValue={f.category ?? ''} aria-label="Category" className={`${select} max-w-full`}>
            <option value="">All categories</option>
            {(categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select name="status" defaultValue={status} aria-label="Status" className={`${select} max-w-full`}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="left">Left</option>
            <option value="all">All statuses</option>
          </select>
          {isFiltered && (
            <Link href="/students" className="h-9 px-2 leading-9 text-muted-foreground underline">
              Clear
            </Link>
          )}
          <AutoSubmit />
        </StudentFilters>
        <p className="text-muted-foreground">
          {total === 1 ? 'There is' : 'There are'} <span className="tabular font-medium text-foreground">{total}</span> {total === 1 ? 'student' : 'students'} matching.
        </p>
      </form>

      <StudentList students={students} offset={pager.from} filtered={isFiltered} sort={sort} sortHref={sortHref} />

      <Pager window={pager} hrefFor={hrefFor} what={total === 1 ? 'student' : 'students'} />
    </div>
  );
}
