import { supabaseServer } from '@/lib/supabase/server';
import { todayPk } from '@/lib/dates';
import { loadAdmissionFeeDefaults } from '@/lib/admissions/admission-fee-defaults';
import { WalkInForm } from './walk-in-form';
import { activeCampusFirst } from '@/lib/campus-context';
import { frameCampuses } from '@/lib/frame';

export const metadata = {
  title: 'Walk-in admission desk',
};

export default async function WalkInAdmissionPage() {
  const supabase = await supabaseServer();

  const [
    { data: campuses },
    { data: sessions },
    { data: classLevels },
    { data: sections },
    { data: recentStudents, count: admittedToday },
  ] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, name, campus_id').order('is_current', { ascending: false }).order('starts_on', { ascending: false }),
    supabase.from('class_level').select('id, code, name_en').eq('is_active', true).order('ordinal'),
    supabase.from('class_section').select('id, campus_id, session_id, class_level_id, name').eq('is_active', true),
    supabase
      .from('student')
      // The latest seven, with how many were admitted today in all (the badge used to stop at 10);
      // the form says it lists the latest only (<LatestOnly>).
      .select('id, name_en, gr_number, created_at', { count: 'exact' })
      .is('deleted_at', null)
      .gte('created_at', `${todayPk()}T00:00:00+05:00`)
      .order('created_at', { ascending: false })
      .limit(7),
  ]);
  const admissionFeeDefaults = await loadAdmissionFeeDefaults(supabase);
  const orderedCampuses = await activeCampusFirst(campuses);

  return (
    <WalkInForm
      campuses={orderedCampuses}
      sessions={sessions ?? []}
      classLevels={classLevels ?? []}
      sections={sections ?? []}
      admissionFeeDefaults={admissionFeeDefaults}
      admittedToday={admittedToday ?? (recentStudents ?? []).length}
      recentAdmissions={
        (recentStudents ?? []).map((s) => ({
          id: s.id,
          gr_number: s.gr_number ?? '—',
          name_en: s.name_en,
          created_at: s.created_at,
        }))
      }
    />
  );
}
