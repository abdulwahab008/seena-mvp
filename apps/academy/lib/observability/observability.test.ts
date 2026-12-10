// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertBody, resetAlertLimitsForTests, sendAlert } from './alert';
import { failed } from './api';
import { JobStepFailed, must, runJob } from './job';
import { logEvent, messageOf, pathOnly, redact } from './log';
import { reportRequestError } from './request-error';
import { MODULE_SWITCHED_OFF_SENTENCE, registerKeepAlive, unexpected } from './unexpected';

let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;
const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call) => JSON.parse(String(call[0])));

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  resetAlertLimitsForTests();
  delete process.env.ALERT_WEBHOOK_URL;
  delete process.env.ALERT_WEBHOOK_FORMAT;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('redact', () => {
  it('takes out phone numbers, CNICs, e-mail addresses and tokens', () => {
    expect(redact('Key (cnic)=(35202-1234567-1) already exists')).toBe('Key (cnic)=([number]) already exists');
    expect(redact('guardian 03001234567 / +92 300 1234567 / 0300-1234567')).toBe('guardian [number] / [number] / [number]');
    expect(redact('Key (email)=(parent@example.com) already exists')).toBe('Key (email)=([email]) already exists');
    expect(redact('bad token eyJhbGciOiJIUzI1NiIs.eyJzdWIiOiIxMjM0NTY3ODkw.SflKxwRJSMeKKF2QT4')).toBe('bad token [token]');
    expect(redact('cnic 3520212345671')).toBe('cnic [number]');
  });

  it('keeps what is needed to find the fault', () => {
    const id = '3f0e6a52-7a55-4b0e-9c6e-123456789012';
    expect(redact(`enrolment ${id} not found`)).toBe(`enrolment ${id} not found`);
    expect(redact('due 2026-12-10 01:27:58, amount 26500000, code 23505')).toBe('due 2026-12-10 01:27:58, amount 26500000, code 23505');
    expect(redact('column fee_payment.snapshotted_at does not exist')).toBe('column fee_payment.snapshotted_at does not exist');
  });
});

describe('pathOnly', () => {
  it('drops the query string, which can carry a reset code or an invite token', () => {
    expect(pathOnly('/reset-password?code=abc123')).toBe('/reset-password');
    expect(pathOnly('/students#top')).toBe('/students');
    expect(pathOnly('/students')).toBe('/students');
    expect(pathOnly(null)).toBeNull();
  });

  it('hides a secret carried in the path, and keeps record ids', () => {
    expect(pathOnly('/accept-invite/9f2c4e6a8b0d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3b5d')).toBe('/accept-invite/[token]');
    expect(pathOnly('/api/calendar/feed/Zm9vYmFyLWJhei1xdXgtMTIzNDU2Nzg5MA?x=1')).toBe('/api/calendar/feed/[token]');
    expect(pathOnly('/students/3f0e6a52-7a55-4b0e-9c6e-123456789012/edit')).toBe('/students/3f0e6a52-7a55-4b0e-9c6e-123456789012/edit');
  });
});

describe('logEvent', () => {
  it('writes one JSON line with the level and event, redacted, without empty fields', () => {
    logEvent('error', 'something_failed', { message: 'phone 03001234567', missing: undefined, status: 500 });
    const [line] = logged(errors);
    expect(line).toMatchObject({ level: 'error', event: 'something_failed', message: 'phone [number]', status: 500 });
    expect(line).not.toHaveProperty('missing');
    expect(typeof line.time).toBe('string');
  });

  it('reads the message out of errors, database errors and plain text', () => {
    expect(messageOf(new Error('boom'))).toBe('boom');
    expect(messageOf({ message: 'FORBIDDEN', code: '42501' })).toBe('FORBIDDEN');
    expect(messageOf('plain')).toBe('plain');
    expect(messageOf(null)).toBe('null');
  });
});

describe('sendAlert', () => {
  it('sends nothing when no webhook is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await sendAlert('k', 'title')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts a short text, and does not repeat the same fault inside ten minutes', async () => {
    process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.test/abc';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    expect(await sendAlert('job:retention', 'A background job failed', { job: 'retention/run', message: 'phone 03001234567' })).toBe(true);
    expect(await sendAlert('job:retention', 'A background job failed', { job: 'retention/run' })).toBe(false);
    expect(await sendAlert('job:digests', 'A background job failed', { job: 'digests/run' })).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    expect(url).toBe('https://hooks.example.test/abc');
    const body = JSON.parse(init.body);
    expect(body.text).toContain('A background job failed');
    expect(body.text).toContain('job: retention/run');
    expect(body.text).toContain('phone [number]');
    expect(body.text).not.toContain('03001234567');
  });

  it('stops after twenty alerts in ten minutes, so an outage does not flood the channel', async () => {
    process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.test/abc';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    const results = [];
    for (let i = 0; i < 25; i++) results.push(await sendAlert(`fault-${i}`, 'fault'));
    expect(results.filter(Boolean)).toHaveLength(20);
  });

  it('never throws when the webhook is broken', async () => {
    process.env.ALERT_WEBHOOK_URL = 'https://hooks.example.test/abc';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));
    expect(await sendAlert('a', 'title')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    expect(await sendAlert('b', 'title')).toBe(false);
    expect(logged(warnings).map((l) => l.event)).toEqual(['alert_not_delivered', 'alert_not_delivered']);
  });

  it('speaks the format the chat tool expects', () => {
    expect(alertBody(undefined, 'T', { a: 'x' })).toEqual({ text: 'T\na: x' });
    expect(alertBody('discord', 'T', { a: 'x' })).toEqual({ content: 'T\na: x' });
    expect(alertBody('json', 'T', { a: 'x' })).toEqual({ title: 'T', a: 'x' });
    // the reference number is ten digits: it must not be mistaken for a phone number
    expect(alertBody(undefined, 'T', { reference: '3991491555', message: 'call 03001234567' })).toEqual({ text: 'T\nreference: 3991491555\nmessage: call [number]' });
  });
});

describe('unexpected', () => {
  it('keeps the original message in the log and hands back the sentence to show', () => {
    expect(unexpected('column "snapshotted_at" does not exist', 'communication/segments')).toBe('Something went wrong. Please try again.');
    expect(unexpected({ message: 'deadlock detected' }, 'fees/counter', 'Something went wrong. Try again.')).toBe('Something went wrong. Try again.');
    expect(logged(errors)).toMatchObject([
      { level: 'error', event: 'unexpected_error', source: 'communication/segments', message: 'column "snapshotted_at" does not exist' },
      { level: 'error', event: 'unexpected_error', source: 'fees/counter', message: 'deadlock detected' },
    ]);
  });

  it('says a module is switched off in plain words, and pages nobody about it', () => {
    const kept: Promise<unknown>[] = [];
    registerKeepAlive((work) => void kept.push(work));
    expect(unexpected({ message: 'FEATURE_DISABLED', details: 'module.transport' }, 'transport/routes')).toBe(MODULE_SWITCHED_OFF_SENTENCE);
    expect(unexpected('FEATURE_DISABLED', 'homework', 'Could not save the homework.')).toBe(MODULE_SWITCHED_OFF_SENTENCE);
    expect(kept).toHaveLength(0);
    expect(logged(errors)).toEqual([]);
  });

  it('asks the server to stay alive until the alert has gone out, and survives when it cannot', () => {
    const kept: Promise<unknown>[] = [];
    registerKeepAlive((work) => void kept.push(work));
    unexpected('x', 'a');
    expect(kept).toHaveLength(1);
    registerKeepAlive(() => {
      throw new Error('not inside a request');
    });
    expect(unexpected('y', 'b')).toBe('Something went wrong. Please try again.');
  });
});

describe('reportRequestError', () => {
  it('logs the reference the error screen shows, the path without its query, and no headers', async () => {
    const error = Object.assign(new Error('Could not read GET /student: no answer from the database within 20 seconds'), { digest: '3991491555' });
    await reportRequestError(error, { path: '/students?q=Ahmed', method: 'GET', headers: { cookie: 'sb-access-token=secret' } }, { routePath: '/(app)/students', routeType: 'render', renderSource: 'react-server-components' });
    const [line] = logged(errors);
    expect(line).toMatchObject({ event: 'request_failed', reference: '3991491555', method: 'GET', path: '/students', route: '/(app)/students', kind: 'render' });
    expect(JSON.stringify(line)).not.toContain('secret');
    expect(JSON.stringify(line)).not.toContain('Ahmed');
  });
});

describe('runJob', () => {
  it('answers 200 with the job summary', async () => {
    const response = await runJob('storage/purge', async () => ({ removed: 3, failed: 0 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: 3, failed: 0 });
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('answers 500 and logs the reason when a step fails, instead of 200 with zeros', async () => {
    const response = await runJob('retention/run', async () => {
      const tenants = must('run the nightly purge', { data: null, error: { message: 'canceling statement due to statement timeout' } });
      return { tenants };
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'job failed', job: 'retention/run' });
    expect(logged(errors)).toMatchObject([{ event: 'job_failed', job: 'retention/run', message: 'run the nightly purge: canceling statement due to statement timeout' }]);
  });

  it('notes items a finished job could not process', async () => {
    const response = await runJob('exports/run', async () => ({ processed: 2, failed: 1, tenantArchives: { processed: 0, failed: 2 } }));
    expect(response.status).toBe(200);
    expect(logged(warnings)).toMatchObject([{ event: 'job_items_failed', job: 'exports/run', failed: 3 }]);
  });

  it('must() hands the data back when there is no error', () => {
    expect(must('step', { data: 7, error: null })).toBe(7);
    expect(() => must('step', { data: null, error: new Error('nope') })).toThrow(JobStepFailed);
  });
});

describe('failed', () => {
  it('answers with the sentence for the user and logs the cause for the team', async () => {
    const response = await failed('api/challans/[id]/pdf', new Error('browserType.launch: Executable does not exist'), { error: 'PDF rendering is unavailable right now.' }, 503);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'PDF rendering is unavailable right now.' });
    expect(logged(errors)).toMatchObject([
      { event: 'api_request_failed', source: 'api/challans/[id]/pdf', status: 503, message: 'browserType.launch: Executable does not exist' },
    ]);
  });

  it('falls back to the sentence shown when there is no caught error', async () => {
    await failed('api/library-covers/[titleId]', null, { error: 'unavailable' }, 502);
    expect(logged(errors)).toMatchObject([{ event: 'api_request_failed', status: 502, message: 'unavailable' }]);
  });
});
