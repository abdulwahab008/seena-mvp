import Link from '@/components/app-link';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { supabaseServer } from '@/lib/supabase/server';
import { RegisterForm } from './register-form';
import { pickActiveCampus } from '@/lib/campus-context';

const ADMIN_ROLES = ['super_admin', 'owner', 'principal'];

export default async function AttendanceRegisterPage({ searchParams }: { searchParams: Promise<{ section?: string; date?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: appUser } = await supabase.from('app_user').select('app_role').eq('user_id', user!.id).single();
  const isAdmin = !!appUser && ADMIN_ROLES.includes(appUser.app_role);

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
      const { data } = await supabase
        .from('section_class_teacher')
        .select('section_id, class_section(id, name, class_level(name_en))')
        .eq('staff_id', user!.id);
      sections = (data ?? [])
        .map((r) => (Array.isArray(r.class_section) ? r.class_section[0] : r.class_section))
        .filter((s): s is NonNullable<typeof s> => !!s)
        .map((s) => ({
          id: s.id,
          label: `${(Array.isArray(s.class_level) ? s.class_level[0] : s.class_level)?.name_en ?? ''} · ${s.name}`,
        }));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Attendance Register</h1>
        <p className="text-sm text-muted-foreground">One status per enrolled student per day, holiday- and lock-aware.</p>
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
          campusId={campusId}
          sections={sections}
          isAdmin={isAdmin}
          initialSectionId={sections.some((s) => s.id === sp.section) ? sp.section : undefined}
          initialDate={sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined}
        />
      )}
    </div>
  );
}
