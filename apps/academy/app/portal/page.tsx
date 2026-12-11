import { redirect } from 'next/navigation';
import { PORTAL_HOME } from '@/lib/portal/pages';

export const metadata = { title: 'Home' };

// The portal opens on its home screen: the children, and a large tile for every page.
export default function PortalIndex() {
  redirect(PORTAL_HOME);
}
