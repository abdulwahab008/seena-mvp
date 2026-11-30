import { SubmitHomeworkView } from './submit-view';

export const metadata = { title: 'Submit homework | Parent Portal' };

export default async function SubmitHomeworkPage({ searchParams }: { searchParams: Promise<{ homework?: string; enrolment?: string }> }) {
  return <SubmitHomeworkView sp={await searchParams} backHref="/portal/homework" />;
}
