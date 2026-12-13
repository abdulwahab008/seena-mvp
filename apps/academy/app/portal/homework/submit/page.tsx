import { SubmitHomeworkView } from './submit-view';
import { getLang } from '@/lib/i18n/server';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('hw.submitWork');

export default async function SubmitHomeworkPage({ searchParams }: { searchParams: Promise<{ homework?: string; enrolment?: string }> }) {
  return <SubmitHomeworkView sp={await searchParams} backHref="/portal/homework" lang={await getLang()} />;
}
