import { supabaseServer } from '@/lib/supabase/server';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { RemarksDesk, type Note, type StudentOption } from './remarks-desk';
import { frameActor, frameCampuses } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Notes for parents' };
export const dynamic = 'force-dynamic';

const LEADERS = ['super_admin', 'owner', 'principal', 'vice_principal'];
const APPROVERS = ['super_admin', 'owner', 'principal'];

export default async function StaffRemarksPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const role = actor?.role ?? '';
  const isLeader = LEADERS.includes(role);

  // Leaders write about any student; a teacher only about students in the sections they teach.
  let students: StudentOption[] = [];
  if (isLeader) {
    // In full, or a school with more than 1,000 students cannot pick the later ones.
    const { data } = await allRows((from, to) => supabase.from('student').select('id, name_en, gr_number').eq('status', 'active').order('name_en').order('id').range(from, to));
    students = (data ?? []).map((s) => ({ id: s.id, name: s.name_en, gr: s.gr_number }));
  } else if (actor) {
    const [{ data: ct }, { data: st }] = await Promise.all([
      supabase.from('section_class_teacher').select('section_id').eq('staff_id', actor.userId).is('effective_to', null),
      supabase.from('section_subject_teacher').select('section_id').eq('staff_id', actor.userId).is('effective_to', null),
    ]);
    const sectionIds = [...new Set([...(ct ?? []), ...(st ?? [])].map((r) => r.section_id))];
    if (sectionIds.length) {
      const { data } = await allRowsFor(sectionIds, (ids, from, to) =>
        supabase
          .from('enrolment')
          .select('student:student_id(id, name_en, gr_number), class_section:section_id(name, class_level(name_en))')
          .in('section_id', ids)
          .eq('status', 'active')
          .order('id')
          .range(from, to),
      );
      students = (data ?? [])
        .flatMap((e): StudentOption[] => {
          const s = one(e.student);
          const sec = one(e.class_section);
          return s ? [{ id: s.id, name: s.name_en, gr: s.gr_number, cls: sec ? `${one(sec.class_level)?.name_en ?? ''} ${sec.name}`.trim() : undefined }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  // A principal sees every note waiting for approval and pages through all notes; a teacher sees
  // all of their own notes.
  const canApprove = APPROVERS.includes(role);
  const columns = 'id, author_id, status, current_version_id, campus_id, created_at, student:student_id(name_en, gr_number)';
  const [paged, waitingVersions, own, { data: campuses }, { data: policies }] = await Promise.all([
    canApprove ? readPage((from, to) => supabase.from('student_remark').select(columns, { count: 'exact' }).order('created_at', { ascending: false }).order('id').range(from, to), sp.page) : null,
    canApprove ? allRows((from, to) => supabase.from('student_remark_version').select('remark_id').eq('status', 'pending').order('id').range(from, to)) : null,
    canApprove || !actor ? null : allRows((from, to) => supabase.from('student_remark').select(columns).eq('author_id', actor.userId).order('created_at', { ascending: false }).order('id').range(from, to)),
    frameCampuses('name'),
    supabase.from('campus_portal_policy').select('campus_id, require_remark_approval'),
  ]);
  const { data: waiting } = await allRowsFor((waitingVersions?.data ?? []).map((v) => v.remark_id), (ids, from, to) => supabase.from('student_remark').select(columns).in('id', ids).order('id').range(from, to));
  waiting.sort((a, b) => b.created_at.localeCompare(a.created_at));
  const remarks = [...new Map([...(paged?.rows ?? []), ...waiting, ...(own?.data ?? [])].map((r) => [r.id, r])).values()];

  // The wording and the writers of the notes shown, and only of those. Both used to be read for the
  // whole school with no filter, so once there were more than 1,000 versions (or 1,000 accounts,
  // parents included) the newest notes could lose their text and fall off the page.
  const [{ data: versions }, { data: authors }] = await Promise.all([
    allRowsFor(remarks.map((r) => r.id), (ids, from, to) =>
      supabase
        .from('student_remark_version')
        .select('id, remark_id, version_number, body, language, status, rejection_reason, created_at')
        .in('remark_id', ids)
        .order('version_number', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRowsFor(remarks.map((r) => r.author_id), (ids, from, to) => supabase.from('app_user').select('user_id, full_name').in('user_id', ids).order('user_id').range(from, to)),
  ]);

  const authorName = new Map((authors ?? []).map((a) => [a.user_id, a.full_name]));
  const latest = new Map<string, (typeof versions)[number]>();
  for (const v of versions ?? []) if (!latest.has(v.remark_id)) latest.set(v.remark_id, v);

  const toNote = (r: (typeof remarks)[number]): Note[] => {
    const v = latest.get(r.id);
    if (!v) return [];
    const student = one(r.student);
    return [
      {
        remarkId: r.id,
        versionId: v.id,
        student: student?.name_en ?? 'Student',
        gr: student?.gr_number ?? '',
        author: authorName.get(r.author_id) ?? 'Staff member',
        mine: r.author_id === actor?.userId,
        body: v.body,
        language: v.language === 'ur' ? 'ur' : 'en',
        status: v.status === 'approved' || v.status === 'rejected' ? v.status : 'pending',
        reason: v.rejection_reason,
        written: v.created_at,
        // An edit waiting for approval leaves the earlier approved text in front of parents.
        parentsSeeEarlier: v.status !== 'approved' && r.current_version_id !== null && r.current_version_id !== v.id,
      },
    ];
  };
  const notes = (paged?.rows ?? []).flatMap(toNote);
  const toCheck = waiting.flatMap(toNote).filter((n) => n.status === 'pending');
  const mine = (own?.data ?? []).flatMap(toNote);

  const policyOf = new Map((policies ?? []).map((p) => [p.campus_id, p.require_remark_approval]));
  const settings = (campuses ?? []).map((c) => ({ campusId: c.id, campus: c.name, approvalRequired: policyOf.get(c.id) ?? true }));

  return (
    <>
      <PageHeader
        title="Notes for parents"
        description="Short notes about a student that parents read in the parent app, for example progress, behaviour or something to work on at home."
      />
      <RemarksDesk
        students={students}
        notes={notes}
        toCheck={toCheck}
        mine={mine}
        settings={settings}
        canApprove={canApprove}
        pager={paged && <Pager window={paged.window} what="notes" hrefFor={(p) => listHref('/staff/remarks', sp, { page: p > 1 ? String(p) : undefined })} />}
      />
    </>
  );
}
