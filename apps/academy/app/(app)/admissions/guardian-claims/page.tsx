import { supabaseServer } from '@/lib/supabase/server';
import { ClaimsDesk, type ClaimRow, type AttemptRow, type PausedRow } from './claims-desk';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Parent portal claims' };

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export default async function GuardianClaimsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  // Claims waiting for the office are all shown; the others are paged, newest first.
  const columns = 'id, status, review_reason, review_note, created_at, student:student_id(name_en, gr_number), guardian:guardian_id(name_en, phone_e164)';
  const [queueRes, restRes, attemptsRes, pausedRes] = await Promise.all([
    allRows((from, to) => supabase.from('guardian_claim').select(columns).eq('status', 'manual_review').order('created_at', { ascending: false }).order('id').range(from, to)),
    readPage((from, to) => supabase.from('guardian_claim').select(columns, { count: 'exact' }).neq('status', 'manual_review').order('created_at', { ascending: false }).order('id').range(from, to), sp.page),
    supabase
      .from('guardian_claim_attempt')
      // The latest 50, with how many there were (the heading's count used to stop at 50); the desk
      // says it lists the latest only (<LatestOnly>).
      .select('id, gr_digits, outcome, created_at', { count: 'exact' })
      .neq('outcome', 'matched')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(50),
    // Children whose sign-up from the public page is paused right now (ten wrong tries in an hour).
    supabase.rpc('guardian_claim_paused'),
  ]);

  const claims: ClaimRow[] = [...queueRes.data, ...restRes.rows].map((c) => ({
    id: c.id,
    status: c.status,
    reason: c.review_reason,
    note: c.review_note,
    createdAt: c.created_at,
    studentName: one(c.student)?.name_en ?? 'Unknown',
    grNumber: one(c.student)?.gr_number ?? null,
    guardianName: one(c.guardian)?.name_en ?? 'Unknown',
    hasPhone: Boolean(one(c.guardian)?.phone_e164),
  }));
  const attempts: AttemptRow[] = (attemptsRes.data ?? []).map((a) => ({
    id: a.id,
    gr: a.gr_digits,
    outcome: a.outcome,
    at: a.created_at,
  }));

  const paused: PausedRow[] = (pausedRes.data ?? []).map((r) => ({
    gr: r.gr_number ?? r.gr_digits,
    studentId: r.student_id,
    studentName: r.student_name,
    tries: r.failed_attempts,
    lastAt: r.last_attempt_at,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Parent portal claims</h1>
        <p className="text-sm text-muted-foreground">
          Parents who could not receive the activation code on the number we hold land here. Fix the phone on the
          guardian record, then approve; nobody can self-enter a different number.
        </p>
      </div>
      <ClaimsDesk
        claims={claims}
        attempts={attempts}
        attemptTotal={attemptsRes.count ?? attempts.length}
        paused={paused}
        pager={<Pager window={restRes.window} what="other claims" hrefFor={(p) => listHref('/admissions/guardian-claims', sp, { page: p > 1 ? String(p) : undefined })} />}
      />
    </div>
  );
}
