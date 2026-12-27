import { describe, expect, it, vi } from 'vitest';
import { processDigestDeliveries, toMessage } from './process';
import { DevTransport, NotConfiguredTransport, SchoolSmsTransport, transportFor, type DigestMessage, type DigestTransport } from './transport';

const row = (over: Record<string, unknown> = {}) => ({
  delivery_id: '11111111-1111-4111-8111-111111111111',
  channel: 'sms',
  language_code: 'en',
  to_msisdn: '+923001112233',
  to_email: null,
  title: 'Group daily summary',
  body: 'collected PKR 1,800,000',
  variables: ['01 Oct 2026', '1,800,000'],
  template_name: null,
  ...over,
});

function fakeDb(claimed: unknown[]) {
  const calls: { fn: string; args: Record<string, unknown> | undefined }[] = [];
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    calls.push({ fn, args });
    if (fn === 'dispatch_due_digests') return { data: 2, error: null };
    if (fn === 'claim_digest_deliveries') return { data: claimed, error: null };
    return { data: null, error: null };
  });
  return { db: { rpc } as never, calls };
}

describe('processDigestDeliveries', () => {
  it('reports provider ids for accepted messages', async () => {
    const { db, calls } = fakeDb([row()]);
    const out = await processDigestDeliveries(db, new DevTransport());
    expect(out).toEqual({ dispatched: 2, sent: 1, failed: 0 });
    const report = calls.find((c) => c.fn === 'record_digest_attempt_result')!;
    expect(report.args).toMatchObject({ p_ok: true, p_transient: false });
    expect(String(report.args!.p_provider_msg_id)).toMatch(/^dev-sms-/);
  });

  it('reports transient and permanent failures with their text and code', async () => {
    const { db, calls } = fakeDb([row({ body: '[[fail-transient]]' }), row({ body: '[[fail-permanent]]' })]);
    const out = await processDigestDeliveries(db, new DevTransport());
    expect(out.failed).toBe(2);
    const reports = calls.filter((c) => c.fn === 'record_digest_attempt_result').map((c) => c.args);
    expect(reports[0]).toMatchObject({ p_ok: false, p_transient: true, p_error: 'Simulated provider timeout', p_error_code: 'DEV_TRANSIENT' });
    expect(reports[1]).toMatchObject({ p_ok: false, p_transient: false, p_error_code: 'DEV_PERMANENT' });
  });

  it('treats a throwing transport as a retryable failure instead of losing the attempt', async () => {
    const boom: DigestTransport = { name: 'boom', send: async () => { throw new Error('socket hang up'); } };
    const { db, calls } = fakeDb([row()]);
    await processDigestDeliveries(db, boom);
    expect(calls.find((c) => c.fn === 'record_digest_attempt_result')!.args).toMatchObject({ p_ok: false, p_transient: true, p_error: 'socket hang up' });
  });
});

describe('toMessage / transportFor', () => {
  it('maps the claimed row and defaults missing variables', () => {
    const m = toMessage({ ...row(), channel: 'whatsapp', variables: null, body: null, template_name: 'daily_summary_v1' } as never);
    expect(m).toMatchObject({ channel: 'whatsapp', variables: [], body: '', templateName: 'daily_summary_v1' });
  });
  it('carries the school through, so SMS can use the school own gateway', () => {
    const tenant = '22222222-2222-4222-8222-222222222222';
    expect(toMessage({ ...row(), tenant_id: tenant } as never).tenantId).toBe(tenant);
    expect(toMessage(row() as never).tenantId).toBeNull();
  });
  it('refuses an unknown transport rather than silently using the dev one', () => {
    expect(() => transportFor({ DIGEST_TRANSPORT: 'carrier-pigeon' })).toThrow(/Unknown DIGEST_TRANSPORT/);
  });
});

// Audit fix API-01: email and SMS digests went to a development stub that answered "sent".
describe('a digest is never marked sent without a provider', () => {
  const message = (over: Partial<DigestMessage> = {}): DigestMessage => ({
    deliveryId: '11111111-1111-4111-8111-111111111111',
    channel: 'email',
    languageCode: 'en',
    toMsisdn: '+923001112233',
    toEmail: 'owner@school.test',
    title: 'Group daily summary',
    body: 'collected PKR 1,800,000',
    variables: [],
    templateName: null,
    tenantId: '22222222-2222-4222-8222-222222222222',
    ...over,
  });
  const accepting = (name: string): DigestTransport => ({ name, send: async () => ({ ok: true, providerMsgId: `${name}-1` }) });

  it('with nothing set up, every channel fails with the reason, permanently', async () => {
    const t = transportFor({});
    for (const channel of ['email', 'sms', 'whatsapp'] as const) {
      const r = await t.send(message({ channel }));
      expect(r).toMatchObject({ ok: false, transient: false, errorCode: 'NO_PROVIDER' });
      expect(r.ok ? '' : r.errorText).toMatch(/is set up, so this was not sent/);
    }
    expect(new NotConfiguredTransport().name).toBe('not-configured');
  });

  it('a channel with a real provider uses it; the others still fail honestly', async () => {
    const t = transportFor({}, { email: accepting('mail') });
    expect(await t.send(message({ channel: 'email' }))).toEqual({ ok: true, providerMsgId: 'mail-1' });
    expect(await t.send(message({ channel: 'sms' }))).toMatchObject({ ok: false, errorCode: 'NO_PROVIDER' });
  });

  it('the dev transport runs only when asked for, and never on the live site', async () => {
    expect(transportFor({ DIGEST_TRANSPORT: 'dev' }).name).toBe('dev');
    expect(() => transportFor({ DIGEST_TRANSPORT: 'dev', VERCEL_ENV: 'production' })).toThrow(/refused on the live site/);
    expect(transportFor({ VERCEL_ENV: 'production' }).name).toBe('composite');
  });

  it('SMS goes through the school own gateway, looked up once per school', async () => {
    const lookups: string[] = [];
    const sms = new SchoolSmsTransport(async (tenantId) => {
      lookups.push(tenantId);
      return tenantId.startsWith('2') ? accepting('gateway') : null;
    });
    expect(await sms.send(message({ channel: 'sms' }))).toEqual({ ok: true, providerMsgId: 'gateway-1' });
    expect(await sms.send(message({ channel: 'sms' }))).toEqual({ ok: true, providerMsgId: 'gateway-1' });
    expect(lookups).toHaveLength(1);
    // a school with no gateway, and a delivery whose school is unknown
    expect(await sms.send(message({ channel: 'sms', tenantId: '33333333-3333-4333-8333-333333333333' }))).toMatchObject({ ok: false, transient: false, errorCode: 'NO_PROVIDER' });
    expect(await sms.send(message({ channel: 'sms', tenantId: null }))).toMatchObject({ ok: false, errorCode: 'NO_PROVIDER' });
  });
});
