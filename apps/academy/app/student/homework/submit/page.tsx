import { SubmitHomeworkView } from '@/app/portal/homework/submit/submit-view';

export const metadata = { title: 'Submit homework | Student Portal' };

export default async function StudentSubmitHomeworkPage({ searchParams }: { searchParams: Promise<{ homework?: string; enrolment?: string }> }) {
  return <SubmitHomeworkView sp={await searchParams} backHref="/student/homework" />;
}
