import { redirect } from 'next/navigation';
import { PORTAL_HOME } from '@/lib/portal/pages';

// The portal opens on its home screen: the children, and a large tile for every page.
export default function PortalIndex() {
  redirect(PORTAL_HOME);
}
