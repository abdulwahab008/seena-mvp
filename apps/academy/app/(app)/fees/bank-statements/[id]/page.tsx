import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { humanize } from '@/lib/utils';
import { ReconDesk, type ExceptionRow } from './recon-desk';

export const metadata = { title: 'Reconcile bank statement' };

export default async function BankImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseServer();
  const { data: summary } = await supabase.from('v_bank_recon_summary').select('*').eq('import_id', id).maybeSingle();
  if (!summary) notFound();

  const { data: rows } = await supabase
    .from('bank_recon_exception')
    .select('id, reason, expected_paisa, received_paisa, resolved_at, resolution_note, line:line_id(bank_ref, challan_ref, txn_date, raw_line)')
    .eq('import_id', id)
    .order('created_at');

  const exceptions: ExceptionRow[] = (rows ?? []).map((e) => {
    const line = Array.isArray(e.line) ? e.line[0] : e.line;
    return {
      id: e.id,
      reason: e.reason,
      expected: e.expected_paisa,
      received: e.received_paisa,
      resolved: Boolean(e.resolved_at),
      note: e.resolution_note,
      bankRef: line?.bank_ref ?? null,
      challanRef: line?.challan_ref ?? null,
      date: line?.txn_date ?? null,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reconcile bank statement"
        description={`Exact matches post automatically; everything else waits here for a person. Status: ${humanize(summary.status ?? 'parsed').toLowerCase()}.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/fees/bank-statements">All statements</Link>
          </Button>
        }
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5" data-testid="recon-summary">
        <Stat label="Rows" value={summary.row_count} />
        <Stat label="Read" value={summary.parsed_count} />
        <Stat label="Unreadable" value={summary.failed_count} tone={Number(summary.failed_count) > 0 ? 'warning' : 'default'} />
        <Stat label="Matched" value={summary.matched_count} tone="success" />
        <Stat label="Unresolved" value={summary.unresolved_count} tone={Number(summary.unresolved_count) > 0 ? 'warning' : 'default'} />
      </div>
      <ReconDesk importId={id} status={summary.status ?? 'parsed'} unresolved={Number(summary.unresolved_count ?? 0)} exceptions={exceptions} />
    </div>
  );
}
