import { redirect } from 'next/navigation';

// The portal has no index page of its own; a parent typing /portal lands where activation sends them.
export default function PortalIndex() {
  redirect('/portal/homework');
}
