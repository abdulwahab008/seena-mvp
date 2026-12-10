import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@/lib/certificates/seal';

// The PDF browser is replaced by a counter: these tests are about WHEN a slip is printed, not how.
const printed = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/hr/render', () => ({
  renderHrPdf: vi.fn(async (build: (font: null) => { html: string }) => {
    printed.count += 1;
    return new TextEncoder().encode(`%PDF-fake ${build(null).html}`);
  }),
}));
vi.mock('@/lib/pdf/font', () => ({ resolveNastaliqFont: () => null }));
vi.mock('./payslip-document', () => ({
  buildPayslipDocument: (p: Record<string, unknown>) => ({ html: `<p>${JSON.stringify(p)}</p>`, pageFormat: 'A4', landscape: false }),
  payslipStrings: () => [],
}));

import { generatePayslip, payslipSourceHash, PayslipError } from './payslip-store';

type Row = { id: string; run_line_id: string; version: number; sha256: string; storage_path: string; source_sha256: string | null };

function fakeSchool(payload: Record<string, unknown>) {
  const ledger: Row[] = [];
  const files = new Map<string, Uint8Array>();
  const state = { payload, payloadError: null as null | { message: string } };

  const user = {
    rpc: async (name: string) => {
      if (name !== 'payslip_payload') throw new Error(`unexpected user rpc ${name}`);
      return state.payloadError ? { data: null, error: state.payloadError } : { data: state.payload, error: null };
    },
  };
  const admin = {
    from: (table: string) => {
      if (table !== 'payslip') throw new Error(`unexpected table ${table}`);
      let line = '';
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => ((line = value), query),
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: ledger.filter((r) => r.run_line_id === line).sort((a, b) => b.version - a.version)[0] ?? null, error: null }),
      };
      return query;
    },
    rpc: async (name: string, args: Record<string, string | number | undefined>) => {
      if (name === 'register_payslip') {
        ledger.push({
          id: `slip-${ledger.length + 1}`, run_line_id: String(args.p_run_line_id), version: Number(args.p_version),
          sha256: String(args.p_sha256), storage_path: String(args.p_storage_path), source_sha256: (args.p_source_sha256 as string | undefined) ?? null,
        });
        return { data: `slip-${ledger.length}`, error: null };
      }
      if (name === 'note_payslip_source') {
        const row = ledger.find((r) => r.id === args.p_payslip_id);
        if (row) row.source_sha256 = String(args.p_source_sha256);
        return { data: null, error: null };
      }
      throw new Error(`unexpected admin rpc ${name}`);
    },
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array) => {
          if (files.has(path)) return { error: { message: 'exists' } };
          files.set(path, bytes);
          return { error: null };
        },
        download: async (path: string) => {
          const bytes = files.get(path);
          if (!bytes) return { data: null, error: { message: 'not found' } };
          return { data: { arrayBuffer: async () => bytes.slice().buffer }, error: null };
        },
      }),
    },
  };
  // The fakes implement only what the store calls.
  type Client = Parameters<typeof generatePayslip>[0];
  return { user: user as unknown as Client, admin: admin as unknown as Client, ledger, files, state };
}

const PAYLOAD = { tenant_id: 't1', run_id: 'r1', staff_id: 's1', net_paisa: 4500000, run_locked_at: '2026-11-30T10:00:00.000Z' };

beforeEach(() => {
  printed.count = 0;
});

describe('payslip source hash', () => {
  const doc = { html: '<p>a</p>', pageFormat: 'A4' as const, landscape: false };
  const at = new Date('2026-11-30T10:00:00.000Z');

  it('is the same for the same page and lock time', () => {
    expect(payslipSourceHash(doc, at)).toBe(payslipSourceHash({ ...doc }, new Date(at.getTime())));
    expect(payslipSourceHash(doc, at)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the page, the paper or the lock time changes', () => {
    const base = payslipSourceHash(doc, at);
    expect(payslipSourceHash({ ...doc, html: '<p>b</p>' }, at)).not.toBe(base);
    expect(payslipSourceHash({ ...doc, landscape: true }, at)).not.toBe(base);
    expect(payslipSourceHash({ ...doc, pageFormat: 'A5' as typeof doc.pageFormat }, at)).not.toBe(base);
    expect(payslipSourceHash(doc, new Date(at.getTime() + 1000))).not.toBe(base);
  });
});

describe('generating a payslip', () => {
  it('prints and stores version 1 the first time, with what it was built from', async () => {
    const s = fakeSchool(PAYLOAD);
    const f = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    expect(printed.count).toBe(1);
    expect(f).toMatchObject({ version: 1, created: true, rendered: true, path: 't1/r1/s1-v1.pdf' });
    expect(f.bytes && sha256Hex(f.bytes)).toBe(f.sha256);
    expect(s.ledger).toHaveLength(1);
    expect(s.ledger[0]!.source_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(s.files.has('t1/r1/s1-v1.pdf')).toBe(true);
  });

  it('does not print again when nothing changed and the caller needs no file', async () => {
    const s = fakeSchool(PAYLOAD);
    await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    const again = await generatePayslip(s.user, s.admin, 'line-1', 'u1', { needBytes: false });
    expect(printed.count).toBe(1);
    expect(again).toMatchObject({ version: 1, created: false, rendered: false, bytes: null });
    expect(s.ledger).toHaveLength(1);
  });

  it('serves the stored file for a download without printing', async () => {
    const s = fakeSchool(PAYLOAD);
    const first = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    const again = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    expect(printed.count).toBe(1);
    expect(again).toMatchObject({ version: 1, created: false, rendered: false, sha256: first.sha256 });
    expect(again.bytes && sha256Hex(again.bytes)).toBe(first.sha256);
  });

  it('prints again rather than serve a stored file that does not match the ledger', async () => {
    const s = fakeSchool(PAYLOAD);
    const first = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    s.files.set('t1/r1/s1-v1.pdf', new TextEncoder().encode('%PDF-swapped'));
    const again = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    expect(printed.count).toBe(2);
    expect(again).toMatchObject({ version: 1, created: false, rendered: true, sha256: first.sha256 });
    expect(again.bytes && sha256Hex(again.bytes)).toBe(first.sha256);
    expect(s.ledger).toHaveLength(1);
  });

  it('prints again when the stored file is gone', async () => {
    const s = fakeSchool(PAYLOAD);
    await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    s.files.clear();
    const again = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    expect(printed.count).toBe(2);
    expect(again.rendered).toBe(true);
    expect(again.bytes).not.toBeNull();
  });

  it('adds version 2 and keeps version 1 when the figures change', async () => {
    const s = fakeSchool(PAYLOAD);
    const v1 = await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    s.state.payload = { ...PAYLOAD, net_paisa: 4600000 };
    const v2 = await generatePayslip(s.user, s.admin, 'line-1', 'u1', { needBytes: false });
    expect(printed.count).toBe(2);
    expect(v2).toMatchObject({ version: 2, created: true, rendered: true, path: 't1/r1/s1-v2.pdf' });
    expect(v2.sha256).not.toBe(v1.sha256);
    expect(s.ledger.map((r) => r.version)).toEqual([1, 2]);
    expect(s.files.has('t1/r1/s1-v1.pdf')).toBe(true);
    // And the new version is itself not printed again.
    await generatePayslip(s.user, s.admin, 'line-1', 'u1', { needBytes: false });
    expect(printed.count).toBe(2);
  });

  it('prints a slip stored before the source hash existed once, notes its source, and then stops', async () => {
    const s = fakeSchool(PAYLOAD);
    await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    s.ledger[0]!.source_sha256 = null; // as stored by the earlier version of the app
    const upgrade = await generatePayslip(s.user, s.admin, 'line-1', 'u1', { needBytes: false });
    expect(printed.count).toBe(2);
    expect(upgrade).toMatchObject({ version: 1, created: false, rendered: true });
    expect(s.ledger).toHaveLength(1);
    expect(s.ledger[0]!.source_sha256).toMatch(/^[0-9a-f]{64}$/);
    await generatePayslip(s.user, s.admin, 'line-1', 'u1', { needBytes: false });
    expect(printed.count).toBe(2);
  });

  it('keeps each line separate', async () => {
    const s = fakeSchool(PAYLOAD);
    await generatePayslip(s.user, s.admin, 'line-1', 'u1');
    s.state.payload = { ...PAYLOAD, staff_id: 's2' };
    const other = await generatePayslip(s.user, s.admin, 'line-2', 'u1');
    expect(other).toMatchObject({ version: 1, created: true, path: 't1/r1/s2-v1.pdf' });
    expect(printed.count).toBe(2);
  });

  it('refuses before anything is read or printed when the caller may not see the slip', async () => {
    const s = fakeSchool(PAYLOAD);
    s.state.payloadError = { message: 'FORBIDDEN' };
    await expect(generatePayslip(s.user, s.admin, 'line-1', 'u1')).rejects.toMatchObject({ code: 'forbidden' });
    s.state.payloadError = { message: 'run_not_locked' };
    await expect(generatePayslip(s.user, s.admin, 'line-1', 'u1')).rejects.toBeInstanceOf(PayslipError);
    expect(printed.count).toBe(0);
    expect(s.ledger).toHaveLength(0);
  });
});
