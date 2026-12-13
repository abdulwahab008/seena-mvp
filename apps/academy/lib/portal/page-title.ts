import type { Metadata } from 'next';
import { getLang } from '@/lib/i18n/server';
import { t, type MessageKey } from '@/lib/i18n/messages';

/**
 * The browser-tab title of a parent-portal page, in the parent's own language.
 *
 *   export const generateMetadata = portalTitle('nav.fees');
 *
 * The portal layout adds the portal's name after it. Staff pages use a plain
 * `export const metadata = { title: '…' }` instead: they have one language.
 */
export function portalTitle(key: MessageKey) {
  return async (): Promise<Metadata> => ({ title: t(await getLang(), key) });
}
