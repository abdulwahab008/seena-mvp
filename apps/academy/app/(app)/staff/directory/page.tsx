import { redirect } from 'next/navigation';

export const metadata = { title: 'Staff directory' };

// The staff list moved to /staff; old links and bookmarks land there.
export default function StaffDirectoryRedirect() {
  redirect('/staff');
}
