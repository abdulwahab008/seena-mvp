import { UnmarkedView } from './unmarked-view';
import { pickActiveCampus } from '@/lib/campus-context';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Unmarked Attendance' };

export default async function UnmarkedAttendancePage() {
  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Unmarked Attendance</h1>
        <p className="text-sm text-muted-foreground">
          Sections with no or partial attendance for a date, so gaps are caught the same day, not at report card time.
        </p>
      </div>
      {!campusId ? <p className="text-sm text-muted-foreground">No active campus found.</p> : <UnmarkedView campusId={campusId} />}
    </div>
  );
}
