import type { SupabaseClient } from '@supabase/supabase-js';
import { sha256Hex } from '@/lib/certificates/seal';
import { renderHrPdf } from '@/lib/hr/render';
import { resolveNastaliqFont } from '@/lib/pdf/font';
import type { PrintDocument } from '@/lib/pdf/render';
import { buildPayslipDocument, payslipStrings, type PayslipPayload } from './payslip-document';
import type { Database } from '@/lib/database.types';

type Db = SupabaseClient<Database>;

export class PayslipError extends Error {
  constructor(public readonly code: 'run_not_locked' | 'forbidden' | 'not_found' | 'failed') {
    super(code);
  }
}

export type PayslipFile = {
  path: string;
  version: number;
  sha256: string;
  /** The PDF. Null only when the caller said it does not need the file (`needBytes: false`) and nothing had to be printed. */
  bytes: Uint8Array | null;
  /** A new version was stored. */
  created: boolean;
  /** The PDF browser was used. False when the stored file was already built from the same source. */
  rendered: boolean;
};

export type GeneratePayslipOptions = {
  /** Whether the caller needs the PDF itself. The run-wide "generate all" does not; a download does. Default true. */
  needBytes?: boolean;
};

/**
 * What a payslip file is built from: the page handed to the PDF browser and the time its PDF dates
 * are pinned to. Two requests with the same source produce the same file, so the second one does
 * not need to print. A change to the figures, the wording or the layout changes the source.
 */
export function payslipSourceHash(document: PrintDocument, stampAt: Date): string {
  const source = ['payslip-source-v1', stampAt.toISOString(), document.pageFormat, String(document.landscape), document.html].join('\n');
  return sha256Hex(new TextEncoder().encode(source));
}

/**
 * Produces one line's payslip and stores it.
 *
 * The slip is printed only when it has to be. Each stored version remembers the hash of the source
 * it was built from; when the source built now is the same, the stored file is served and no
 * browser is used. Otherwise the slip is printed (the render is deterministic: PDF dates are pinned
 * to the run lock time), and identical bytes add no version while changed content adds version N+1
 * and keeps the earlier file.
 *
 * `user` reads the payload under the caller's own session (RLS decides who may); `admin` writes
 * storage and the ledger.
 */
export async function generatePayslip(user: Db, admin: Db, lineId: string, userId: string | null, options: GeneratePayslipOptions = {}): Promise<PayslipFile> {
  const needBytes = options.needBytes ?? true;
  const { data, error } = await user.rpc('payslip_payload', { p_run_line_id: lineId });
  if (error) {
    if (error.message.includes('run_not_locked')) throw new PayslipError('run_not_locked');
    if (error.message.includes('FORBIDDEN')) throw new PayslipError('forbidden');
    throw new PayslipError('failed');
  }
  const p = data as unknown as PayslipPayload;
  // A run that is not locked has no fixed time to pin the PDF dates to, so its source differs on
  // every call and it is always printed. payslip_payload refuses such runs anyway.
  const stampAt = new Date(p.run_locked_at ?? Date.now());
  const sourceSha256 = payslipSourceHash(buildPayslipDocument(p, resolveNastaliqFont()), stampAt);

  const { data: latest } = await admin
    .from('payslip')
    .select('id, version, sha256, storage_path, source_sha256')
    .eq('run_line_id', lineId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latest && latest.source_sha256 === sourceSha256) {
    if (!needBytes) return { path: latest.storage_path, version: latest.version, sha256: latest.sha256, bytes: null, created: false, rendered: false };
    const stored = await admin.storage.from('payslips').download(latest.storage_path);
    if (!stored.error && stored.data) {
      const bytes = new Uint8Array(await stored.data.arrayBuffer());
      // The ledger hash is the proof the file is the one that was registered. A file that does not
      // match is not served; the slip is printed again below.
      if (sha256Hex(bytes) === latest.sha256) return { path: latest.storage_path, version: latest.version, sha256: latest.sha256, bytes, created: false, rendered: false };
    }
  }

  const bytes = await renderHrPdf((font) => buildPayslipDocument(p, font), payslipStrings(p), stampAt);
  const sha256 = sha256Hex(bytes);

  if (latest && latest.sha256 === sha256) {
    // Same file as the stored one. Note what it was built from so the next request skips the print
    // (slips stored before the source hash existed, or a source change that printed identically).
    if (latest.source_sha256 !== sourceSha256) await admin.rpc('note_payslip_source', { p_payslip_id: latest.id, p_source_sha256: sourceSha256 });
    return { path: latest.storage_path, version: latest.version, sha256, bytes, created: false, rendered: true };
  }

  const version = (latest?.version ?? 0) + 1;
  const path = `${p.tenant_id}/${p.run_id}/${p.staff_id}-v${version}.pdf`;
  const up = await admin.storage.from('payslips').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (up.error) throw new PayslipError('failed');
  const reg = await admin.rpc('register_payslip', {
    p_run_line_id: lineId, p_version: version, p_storage_path: path, p_sha256: sha256, p_generated_by: userId ?? undefined, p_source_sha256: sourceSha256,
  });
  if (reg.error) throw new PayslipError('failed');
  return { path, version, sha256, bytes, created: true, rendered: true };
}
