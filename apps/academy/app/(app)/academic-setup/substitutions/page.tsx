import { supabaseServer } from '@/lib/supabase/server';
import { SubstitutionBoard } from './substitution-board';
import { CoverHistory } from './cover-history';
import { pickActiveCampus } from '@/lib/campus-context';

export const metadata = { title: 'Substitutions' };

export default async function SubstitutionsPage() {
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Substitutions</h1>
        <p className="text-sm text-muted-foreground">Mark who is away and give their periods to teachers who are free.</p>
      </div>
      {!campusId ? (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      ) : (
        <>
          <SubstitutionBoard campusId={campusId} />
          <CoverHistory campusId={campusId} />
        </>
      )}
    </div>
  );
}
