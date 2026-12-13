import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { CHALLAN_CSS, challanCopiesHtml, challanPayloadSchema } from '@/lib/challan/html';
import { BATCH_RENDER_TIMEOUT_MS, renderPdf, RendererUnavailableError } from '@/lib/pdf/render';
import { failed } from '@/lib/observability/api';
import { MAX_CHALLANS_PER_FILE as MAX_CHALLANS } from '@/lib/challan/print-plan';

export const maxDuration = 300;

const query = z.object({
  campus: z.string().uuid(),
  period: z.string().regex(/^\d{4}-\d{2}-01$/),
  // Audit FIN-13: optionally one class, or one section.
  class: z.string().uuid().optional(),
  section: z.string().uuid().optional(),
});

// Audit BUG-09: one print-ready file of every challan a campus generated for a billing month,
// one A4 page (bank, school and student copies) per challan. Access is the caller's own: the
// challan list is read under RLS and each page comes from portal_challan_payload().
// Audit FIN-13: the file can be for one class or one section; a campus with more challans than
// one file takes is printed class by class from the Challans screen.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const parsed = query.safeParse({
    campus: sp.get('campus'),
    period: sp.get('period'),
    class: sp.get('class') ?? undefined,
    section: sp.get('section') ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ error: 'Choose a campus and billing month.' }, { status: 400 });

  const supabase = await supabaseServer();
  let list = supabase
    .from('fee_challan')
    .select('id, enrolment:enrolment_id!inner(class_level_id, section_id)')
    .eq('campus_id', parsed.data.campus)
    .eq('billing_period', parsed.data.period)
    .is('deleted_at', null)
    .neq('status', 'cancelled');
  if (parsed.data.class) list = list.eq('enrolment.class_level_id', parsed.data.class);
  if (parsed.data.section) list = list.eq('enrolment.section_id', parsed.data.section);
  const { data: rows, error } = await list.order('challan_no').limit(MAX_CHALLANS + 1);
  if (error) return failed('api/challans/batch/pdf', error, { error: 'Could not read the challans.' }, 500);
  // A person clicking the link is sent back to the Challans screen, which says there is nothing to
  // print or lists one file per class or section. Anything else gets the plain answer.
  // The address is relative on purpose: behind a proxy the host this handler sees is not always
  // the one the browser used, and a redirect to another host would arrive without the session.
  const backToScreen = () => {
    const q = new URLSearchParams({ print: parsed.data.period.slice(0, 7) });
    if (parsed.data.class) q.set('class', parsed.data.class);
    if (parsed.data.section) q.set('section', parsed.data.section);
    return new NextResponse(null, { status: 303, headers: { location: `/fees/challans?${q.toString()}`, 'cache-control': 'no-store' } });
  };
  const fromBrowser = req.headers.get('accept')?.includes('text/html') ?? false;
  if (!rows || rows.length === 0) {
    return fromBrowser ? backToScreen() : NextResponse.json({ error: 'No challans for that month.' }, { status: 404 });
  }
  if (rows.length > MAX_CHALLANS) {
    if (fromBrowser) return backToScreen();
    return NextResponse.json(
      { error: `More than ${MAX_CHALLANS} challans. Add class= or section= to print one class or section at a time.` },
      { status: 413 },
    );
  }

  // One call returns every challan of the run, in the order asked for.
  const { data: payloads } = await supabase.rpc('portal_challan_payloads', { p_challan_ids: rows.map((r) => r.id) });
  const pages: string[] = [];
  for (const p of payloads ?? []) {
    const payload = challanPayloadSchema.safeParse(p.payload);
    if (payload.success) pages.push(`<div class="challan-page">${challanCopiesHtml(payload.data)}</div>`);
  }
  if (pages.length === 0) return NextResponse.json({ error: 'No printable challans.' }, { status: 404 });

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Challans ${parsed.data.period}</title>
<style>${CHALLAN_CSS}
.challan-page { break-after: page; }
.challan-page:last-child { break-after: auto; }</style></head><body>${pages.join('')}</body></html>`;
  try {
    const pdf = await renderPdf({ html, pageFormat: 'A4', landscape: false }, { timeoutMs: BATCH_RENDER_TIMEOUT_MS });
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="challans-${parsed.data.period.slice(0, 7)}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    if (e instanceof RendererUnavailableError) return failed('api/challans/batch/pdf', e, { error: 'PDF rendering is unavailable right now.' }, 503);
    throw e;
  }
}
