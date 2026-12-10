import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * POST-only: a GET sign-out can be triggered by any <img> or prefetch on a page
 * the user is merely reading, and browsers pre-fetch links.
 */
export async function POST() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();

  // 303 so the browser turns the POST into a GET for the redirect.
  //
  // The address is relative on purpose. Built from request.url it carried the server's own idea of
  // its host (behind a proxy, or under `next start`, that is "localhost"), which sent people to the
  // wrong place and is refused by the page's content security policy, whose form-action rule covers
  // the redirect that follows a form post. A relative address is resolved by the browser against
  // the address it actually used.
  return new NextResponse(null, { status: 303, headers: { Location: '/login?signed_out=1' } });
}
