import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * The link to use inside the signed-in areas (staff app, parent portal, student portal).
 *
 * It is the framework's link with one default changed: it does not fetch its target ahead of
 * time. Every page here is built per request for the signed-in user, so a link fetched ahead
 * brought back nothing a click could use, yet each one was a full request that the sign-in check
 * in middleware.ts had to verify with the back end: a page with fifteen visible links meant
 * sixteen sign-in checks instead of one, and a list page had one more per visible row. Measured
 * on a click, the page arrives just as fast without them.
 *
 * Pass `prefetch` yourself for the rare link where fetching ahead does help. The public pages
 * (sign-in, password reset, the invitation and claim pages) keep the framework's link.
 */
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
