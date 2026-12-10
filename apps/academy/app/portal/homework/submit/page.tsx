import { SubmitHomeworkView } from './submit-view';
import { getLang } from '@/lib/i18n/server';

export const metadata = { title: 'Submit homework | Parent Portal' };

export default async function SubmitHomeworkPage({ searchParams }: { searchParams: Promise<{ homework?: string; enrolment?: string }> }) {
  return <SubmitHomeworkView sp={await searchParams} backHref="/portal/homework" lang={await getLang()} />;
}
