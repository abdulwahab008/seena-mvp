import { supabaseServer } from '@/lib/supabase/server';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { ApplicationList, type ApplicationRow } from './application-list';
import Link from '@/components/app-link';
import { Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { admissionFeeKey, loadAdmissionFeeDefaults } from '@/lib/admissions/admission-fee-defaults';

export const metadata = { title: 'Applications' };

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export default async function ApplicationsPage() {
  const supabase = await supabaseServer();

  // Every list here is read in full. The API hands back 1,000 rows at a time, and these tables grow
  // with every admission season: past 1,000 the page used to lose applications, show an old offer as
  // the latest one and drop documents, with nothing to say so.
  const [
    { data: apps },
    { data: offers },
    { data: waitlistRows },
    { data: documentRows },
    { data: submissionRows },
  ] = await Promise.all([
    allRows((from, to) =>
      supabase
        .from('admission_application')
        .select(
          'id, application_no, status, close_reason, campus_id, session_id, class_applied_id, checklist_snapshot, admission_enquiry(child_name, parent_name), class_level(name_en)'
        )
        .order('submitted_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) =>
      supabase
        .from('admission_offer')
        .select('id, application_id, status, expires_at, admission_fee_amount, expiry_paused_at, expiry_pause_reason')
        .order('issued_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) => supabase.from('admission_waitlist').select('id, application_id, position, status').neq('status', 'withdrawn').order('id').range(from, to)),
    allRows((from, to) =>
      supabase
        .from('admission_document')
        .select('id, application_id, doc_type, status, reject_reason, b_form_no, created_at')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) => supabase.from('admission_document_submission').select('application_id, doc_type, status').order('id').range(from, to)),
  ]);

  const latestOfferByApp = new Map<
    string,
    { id: string; status: string; expires_at: string; admission_fee_amount: number; expiry_paused_at: string | null; expiry_pause_reason: string | null }
  >();
  for (const o of offers ?? []) {
    if (!latestOfferByApp.has(o.application_id)) latestOfferByApp.set(o.application_id, o);
  }

  // Payments and waivers are shown for an accepted offer, and for a withdrawn application too: an
  // admission fee received before the family pulled out is money the office still has to settle.
  const withdrawnAppIds = new Set((apps ?? []).filter((a) => a.status === 'withdrawn').map((a) => a.id));
  const acceptedOfferIds = (offers ?? []).filter((o) => o.status === 'accepted' || withdrawnAppIds.has(o.application_id)).map((o) => o.id);
  const [{ data: paymentRows }, { data: waiverRows }, { data: sectionRows }] = await Promise.all([
    allRowsFor(acceptedOfferIds, (ids, from, to) =>
      supabase
        .from('admission_fee_payment')
        .select('id, offer_id, amount_paisa, mode, status, consumed_by_enrolment_id')
        .in('offer_id', ids)
        .order('recorded_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRowsFor(acceptedOfferIds, (ids, from, to) =>
      supabase
        .from('admission_fee_waiver')
        .select('id, offer_id, reason, consumed_by_enrolment_id')
        .in('offer_id', ids)
        .order('approved_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    supabase.from('class_section').select('id, campus_id, session_id, class_level_id, name').eq('is_active', true),
  ]);

  const paymentsByOffer = new Map<string, ApplicationRow['payments']>();
  for (const p of paymentRows ?? []) {
    const list = paymentsByOffer.get(p.offer_id) ?? [];
    list.push({ id: p.id, amountPaisa: p.amount_paisa, mode: p.mode, status: p.status, consumed: p.consumed_by_enrolment_id !== null });
    paymentsByOffer.set(p.offer_id, list);
  }
  const waiversByOffer = new Map<string, ApplicationRow['waivers']>();
  for (const w of waiverRows ?? []) {
    const list = waiversByOffer.get(w.offer_id) ?? [];
    list.push({ id: w.id, reason: w.reason, consumed: w.consumed_by_enrolment_id !== null });
    waiversByOffer.set(w.offer_id, list);
  }
  const waitlistByApp = new Map<string, { id: string; position: number | null; status: string }>();
  for (const w of waitlistRows ?? []) waitlistByApp.set(w.application_id, w);
  const documentsByApp = new Map<string, ApplicationRow['documents']>();
  for (const d of documentRows ?? []) {
    const list = documentsByApp.get(d.application_id) ?? [];
    list.push({ id: d.id, docType: d.doc_type, status: d.status, rejectReason: d.reject_reason, bFormNo: d.b_form_no });
    documentsByApp.set(d.application_id, list);
  }

  const feeDefaults = await loadAdmissionFeeDefaults(supabase);

  // Seats left are the same for every application to one class of one campus and session: ask once
  // per class, not once per application.
  const seatKey = (a: { class_applied_id: string; session_id: string; campus_id: string }) => `${a.campus_id}|${a.session_id}|${a.class_applied_id}`;
  const needSeats = new Map<string, { class_applied_id: string; session_id: string; campus_id: string }>();
  for (const a of apps ?? []) {
    if (!latestOfferByApp.get(a.id) && (a.status === 'submitted' || a.status === 'under_review')) needSeats.set(seatKey(a), a);
  }
  const seatsByKey = new Map<string, number>(
    await Promise.all(
      [...needSeats.entries()].map(async ([key, a]) => {
        const { data } = await supabase.rpc('available_seats', { p_class_level_id: a.class_applied_id, p_session_id: a.session_id, p_campus_id: a.campus_id });
        return [key, data ?? 0] as [string, number];
      }),
    ),
  );

  const rows: ApplicationRow[] = (apps ?? []).map((a) => {
      const offer = latestOfferByApp.get(a.id) ?? null;
      const availableSeats: number | null = !offer && (a.status === 'submitted' || a.status === 'under_review') ? (seatsByKey.get(seatKey(a)) ?? 0) : null;
      const sections = (sectionRows ?? [])
        .filter((s) => s.campus_id === a.campus_id && s.session_id === a.session_id && s.class_level_id === a.class_applied_id)
        .map((s) => ({ id: s.id, name: s.name }));

      return {
        id: a.id,
        applicationNo: a.application_no,
        status: a.status,
        closeReason: a.close_reason,
        childName: one(a.admission_enquiry)?.child_name ?? 'Unknown',
        parentName: one(a.admission_enquiry)?.parent_name ?? null,
        className: one(a.class_level)?.name_en ?? 'Unknown',
        offer,
        availableSeats,
        defaultAdmissionFee: feeDefaults[admissionFeeKey(a.campus_id, a.session_id, a.class_applied_id)] ?? null,
        waitlist: waitlistByApp.get(a.id) ?? null,
        checklistSnapshot: (a.checklist_snapshot ?? []) as { doc_type: string; is_mandatory: boolean; min_count: number }[],
        documents: documentsByApp.get(a.id) ?? [],
        savedStatuses: Object.fromEntries((submissionRows ?? []).filter((s) => s.application_id === a.id).map((s) => [s.doc_type, s.status])),
        payments: offer ? (paymentsByOffer.get(offer.id) ?? []) : [],
        waivers: offer ? (waiversByOffer.get(offer.id) ?? []) : [],
        sections,
      };
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Applications</h1>
          <p className="text-sm text-muted-foreground">
            Issue offers against live seat availability, record responses, and reject or withdraw an application that will not go ahead.
          </p>
        </div>
        <Button asChild size="sm" className="gap-1.5">
          <Link href="/admissions/walk-in">
            <Zap className="h-4 w-4" />
            Walk-in admission
          </Link>
        </Button>
      </div>
      <ApplicationList applications={rows} />
    </div>
  );
}
