import { cookies } from 'next/headers';
import { PORTAL_CHILD_COOKIE, isChildId } from './children';

/** The student this parent chose last, on any portal page. Null when there is none to trust. */
export async function rememberedChildId(): Promise<string | null> {
  const value = (await cookies()).get(PORTAL_CHILD_COOKIE)?.value;
  return isChildId(value) ? value : null;
}
