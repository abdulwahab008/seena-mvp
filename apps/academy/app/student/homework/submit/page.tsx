import { SubmitHomeworkView } from '@/app/portal/homework/submit/submit-view';
import { getLang } from '@/lib/i18n/server';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('hw.submitWork');

export default async function StudentSubmitHomeworkPage({ searchParams }: { searchParams: Promise<{ homework?: string; enrolment?: string }> }) {
  return <SubmitHomeworkView sp={await searchParams} backHref="/student/homework" lang={await getLang()} />;
}
