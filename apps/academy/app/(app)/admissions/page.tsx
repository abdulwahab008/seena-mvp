import { redirect } from 'next/navigation';

export const metadata = { title: 'Admissions' };

// The section has no index page of its own; send /admissions to where admissions start.
export default function AdmissionsIndex() {
  redirect('/front-desk');
}
