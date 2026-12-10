import { NotFoundScreen } from '@/components/screens/status-screens';

export default function StudentNotFound() {
  return (
    <NotFoundScreen homeHref="/student" homeLabel="Back to my timetable" message="There is nothing at this address. The link may be old or mistyped." />
  );
}
