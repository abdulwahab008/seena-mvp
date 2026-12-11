import { SubstitutionBoard } from './substitution-board';
import { CoverHistory } from './cover-history';
import { pickActiveCampus } from '@/lib/campus-context';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Substitutions' };

export default async function SubstitutionsPage() {
  const { data: campuses } = await frameCampuses();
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
