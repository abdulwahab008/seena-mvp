import Link from '@/components/app-link';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { supabaseServer } from '@/lib/supabase/server';
import { RegisterForm } from './register-form';
import { pickActiveCampus } from '@/lib/campus-context';

export const metadata = { title: 'Attendance Register' };

// These roles mark any section of the campus; a teacher marks the sections they are class teacher of, or are covering today.
const ADMIN_ROLES = ['super_admin', 'owner', 'principal', 'vice_principal'];

export default async function AttendanceRegisterPage({ searchParams }: { searchParams: Promise<{ section?: string; date?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: appUser } = await supabase.from('app_user').select('app_role').eq('user_id', user!.id).single();
  const isAdmin = !!appUser && ADMIN_ROLES.includes(appUser.app_role);
  // Locking a day early stays with the Owner and the Principal.
  const canLock = !!appUser && ['super_admin', 'owner', 'principal'].includes(appUser.app_role);

  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;

  let sections: { id: string; label: string }[] = [];
  if (campusId) {
    if (isAdmin) {
      const { data } = await supabase
        .from('class_section')
        .select('id, name, class_level(name_en)')
        .eq('campus_id', campusId)
        .eq('is_active', true)
        // Last year's sections stay switched on after the structure is copied forward; the register is for this year's.
        .eq('is_current', true);
      sections = (data ?? []).map((s) => ({
        id: s.id,
        label: `${(Array.isArray(s.class_level) ? s.class_level[0] : s.class_level)?.name_en ?? ''} · ${s.name}`,
      }));
    } else {
      const [{ data }, { data: cover }] = await Promise.all([
        supabase.from('section_class_teacher').select('section_id, class_section(id, name, class_level(name_en))').eq('staff_id', user!.id),
        // Sections this teacher is covering today, in place of an absent class teacher.
        supabase.rpc('my_cover_sections'),
      ]);
      const own = (data ?? [])
        .map((r) => (Array.isArray(r.class_section) ? r.class_section[0] : r.class_section))
        .filter((s): s is NonNullable<typeof s> => !!s);
      const coverIds = (cover ?? []).map((c) => c.section_id).filter((id) => !own.some((s) => s.id === id));
      const { data: covered } = coverIds.length
        ? await supabase.from('class_section').select('id, name, class_level(name_en)').in('id', coverIds)
        : { data: [] };
      sections = [...own, ...(covered ?? [])].map((s) => ({
        id: s.id,
        label: `${(Array.isArray(s.class_level) ? s.class_level[0] : s.class_level)?.name_en ?? ''} · ${s.name}${coverIds.includes(s.id) ? ' (covering today)' : ''}`,
      }));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Attendance Register</h1>
        <p className="text-sm text-muted-foreground">One mark per student per school day. Holidays, weekly off days and approved leave are applied for you.</p>
      </div>
      {!campusId ? (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      ) : sections.length === 0 ? (
        isAdmin ? (
          <EmptyState
            icon={ClipboardList}
            title="There are no sections to mark yet"
            description="A register belongs to a section of this school year, and none has been added for this campus."
            action={
              <Button asChild>
                <Link href="/academic-setup/classes-sections">Add classes and sections</Link>
              </Button>
            }
            data-testid="register-no-sections"
          />
        ) : (
          // This was one grey line, with no word on why or who could fix it.
          <EmptyState
            icon={ClipboardList}
            title="No class is assigned to you"
            description="A register is marked by the section's class teacher, and you are not the class teacher of any section yet. The Principal sets this under Academic Setup, Classes & Sections, in the Class teacher column. Once that is done, your class will be here."
            data-testid="register-no-section-assigned"
          />
        )
      ) : (
        <RegisterForm
          sections={sections}
          isAdmin={canLock}
          initialSectionId={sections.some((s) => s.id === sp.section) ? sp.section : undefined}
          initialDate={sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined}
          userId={user!.id}
        />
      )}
    </div>
  );
}
