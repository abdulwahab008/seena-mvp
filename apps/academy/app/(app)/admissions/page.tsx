import { redirect } from 'next/navigation';

// The section has no index page of its own; send /admissions to where admissions start.
export default function AdmissionsIndex() {
  redirect('/front-desk');
}
