import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { loadSetupGuide, requiredSteps } from '@/lib/setup-guide';
import { SetupGuideView } from './setup-guide-view';

export const metadata = { title: 'Set up your school' };

export default async function OnboardingPage() {
  const supabase = await supabaseServer();

  const [{ data: tenant }, { data: presets }, { data: campuses }, { data: sessions }] = await Promise.all([
    supabase.from('tenant').select('id, setup_finished_at').single(),
    supabase.from('class_structure_preset').select('code, label').order('code'),
    supabase.from('campus').select('id').eq('status', 'active').order('code'),
    supabase.from('academic_session').select('id, campus_id').eq('is_current', true),
  ]);

  const campus = await pickActiveCampus(campuses);
  const sessionId = pickSessionForCampus(sessions, campus?.id)?.id ?? null;
  const parts = await loadSetupGuide(supabase, campus?.id ?? null, sessionId);

  // The first time every required step is done, Setup leaves the top of the menu for good.
  if (tenant && !tenant.setup_finished_at && requiredSteps(parts).every((s) => s.done)) {
    await supabase.rpc('finish_school_setup');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Set up your school"
        description="Follow the steps in order. Each one ticks itself when it's done, and you can stop and come back any time."
      />
      <SetupGuideView
        parts={parts}
        classCtx={tenant && campus && sessionId ? { tenantId: tenant.id, campusId: campus.id, sessionId, presets: presets ?? [] } : null}
      />
      <p className="mx-auto max-w-3xl text-sm text-muted-foreground">
        Moving from another system?{' '}
        <Link href="/onboarding/move" className="font-medium text-primary underline">
          Bring your staff, students and fee balances over in three uploads
        </Link>
        .
      </p>
    </div>
  );
}
