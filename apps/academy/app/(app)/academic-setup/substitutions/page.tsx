import { SubstitutionBoard } from './substitution-board';
import { CoverHistory } from './cover-history';
import { pickActiveCampus } from '@/lib/campus-context';
import { frameCampuses } from '@/lib/frame';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Substitutions' };

export default async function SubstitutionsPage() {
  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;

  return (
    <div className="space-y-6">
      <PageHeader title="Substitutions" description="Mark who is away and give their periods to teachers who are free." />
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
