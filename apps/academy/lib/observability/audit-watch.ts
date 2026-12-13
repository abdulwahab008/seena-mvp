import { sendAlert } from './alert';
import { logEvent } from './log';

// The audit-log half of the health watch (/api/internal/health/watch). The database answers
// public.audit_chain_health() with one row per problem:
//
//   broken   the nightly check found a changed or missing audit row in a school's chain
//   waiting  audit rows have been waiting to be linked for more than half an hour, which means
//            the linker (job audit_chain_seal) is not running
//
// See docs/audit-log.md.

export type AuditChainProblem = { problem: string; tenant_id: string; detail: string };

/**
 * Raises the audit-log alerts. A broken chain means an audit row was changed or removed, which
 * nothing in the app can do: it is announced as its own alert, never folded into the job alert.
 * School ids are logged, not posted: the alert names how many schools and the first reason.
 */
export async function watchAuditChain(rows: AuditChainProblem[]): Promise<{ broken: number; waiting: number; alerted: boolean }> {
  const broken = rows.filter((row) => row.problem === 'broken');
  const waiting = rows.filter((row) => row.problem === 'waiting');
  let alerted = false;

  if (broken.length > 0) {
    const ids = broken.map((row) => row.tenant_id).sort();
    logEvent('error', 'audit_chain_broken', { count: broken.length, tenants: ids.slice(0, 8).join(','), first: broken[0]!.detail });
    alerted =
      (await sendAlert(`audit-broken:${ids.join(',')}`, `The audit log of ${broken.length} school${broken.length === 1 ? '' : 's'} failed its integrity check`, {
        first: broken[0]!.detail,
        next: 'See docs/audit-log.md, "When the check fails".',
      })) || alerted;
  }
  if (waiting.length > 0) {
    logEvent('warn', 'audit_chain_waiting', { count: waiting.length, first: waiting[0]!.detail });
    alerted =
      (await sendAlert('audit-waiting', `Audit rows of ${waiting.length} school${waiting.length === 1 ? ' are' : 's are'} not being linked`, {
        first: waiting[0]!.detail,
        next: 'The job audit_chain_seal is not running: see the job list.',
      })) || alerted;
  }
  return { broken: broken.length, waiting: waiting.length, alerted };
}
