import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { buildCalendarFile } from '@/lib/comm/calendar-feed';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  if (!token || token.trim().length === 0) {
    return new NextResponse('Unauthorized: Missing calendar token', { status: 401 });
  }

  const client = supabaseServiceRole() as any;

  // AC 3: Query guardian ICS events. Throws 42501 if invalid or revoked.
  const { data: events, error } = await client.rpc('get_guardian_ics_events', {
    p_token: token.trim(),
  });

  if (error) {
    // Returns 401 after revocation or if token is invalid
    return new NextResponse('Unauthorized: Invalid or revoked calendar token', {
      status: 401,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  // The file itself (RFC 5545) is laid out in lib/comm/calendar-feed.ts.
  return new NextResponse(buildCalendarFile(events ?? []), {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="campus_events.ics"',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
