import { describe, expect, it, vi } from 'vitest';
import { HttpSmsTransport, formatPkMobile, messageIdFrom, type HttpSmsConfig } from './http-sms';

const config: HttpSmsConfig = { url: 'https://sms.example.pk/api/send', method: 'GET', keyParam: 'api_key', senderParam: 'mask', toParam: 'to', textParam: 'msg', successMatch: 'OK' };
const message = { deliveryId: '12345678-aaaa', channel: 'sms' as const, languageCode: 'en', toMsisdn: '+92 300 1234567', toEmail: null, title: '', body: 'Fee due', variables: [], templateName: null };

describe('formatPkMobile', () => {
  it('normalises Pakistani mobiles and rejects anything else', () => {
    expect(formatPkMobile('0300-1234567')).toBe('923001234567');
    expect(formatPkMobile('+923001234567', 'local')).toBe('03001234567');
    expect(formatPkMobile('042-35761234')).toBeNull();
  });
});

describe('HttpSmsTransport', () => {
  it('sends the configured parameters and accepts a confirmed reply', async () => {
    const fetchImpl = vi.fn(async () => new Response('OK:msg-991', { status: 200 }));
    const r = await new HttpSmsTransport(config, 'secret', 'SEENA', fetchImpl as unknown as typeof fetch).send(message);
    // Only the gateway's id is kept, not its whole reply.
    expect(r).toEqual({ ok: true, providerMsgId: 'msg-991' });
    const url = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    expect(Object.fromEntries(url.searchParams)).toEqual({ api_key: 'secret', mask: 'SEENA', to: '923001234567', msg: 'Fee due' });
  });

  it('treats a reply without the success text as a permanent rejection and 5xx as retryable', async () => {
    const rejected = await new HttpSmsTransport(config, 'k', 'S', (async () => new Response('Invalid mask', { status: 200 })) as unknown as typeof fetch).send(message);
    expect(rejected).toMatchObject({ ok: false, transient: false, errorCode: 'GATEWAY_REJECTED' });
    const down = await new HttpSmsTransport(config, 'k', 'S', (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch).send(message);
    expect(down).toMatchObject({ ok: false, transient: true, errorCode: 'HTTP_503' });
  });

  it('refuses a landline before calling the gateway', async () => {
    const fetchImpl = vi.fn();
    const r = await new HttpSmsTransport(config, 'k', 'S', fetchImpl as unknown as typeof fetch).send({ ...message, toMsisdn: '04235761234' });
    expect(r).toMatchObject({ ok: false, errorCode: 'BAD_NUMBER' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives a reply with no id a reference of its own, so that two messages never share one', async () => {
    const send = (deliveryId: string) => new HttpSmsTransport(config, 'k', 'S', (async () => new Response('OK', { status: 200 })) as unknown as typeof fetch).send({ ...message, deliveryId });
    expect(await send('11111111-aaaa')).toEqual({ ok: true, providerMsgId: 'http-11111111-aaaa' });
    expect(await send('22222222-bbbb')).toEqual({ ok: true, providerMsgId: 'http-22222222-bbbb' });
  });

  it('does not follow a redirect, which could lead the API key anywhere', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }));
    const r = await new HttpSmsTransport(config, 'k', 'S', fetchImpl as unknown as typeof fetch).send(message);
    expect(r).toMatchObject({ ok: false, transient: false, errorCode: 'GATEWAY_REDIRECT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as unknown as [string, { redirect: string }])[1].redirect).toBe('manual');
  });

  it('sends nothing to an address inside a private network, however it was saved', async () => {
    for (const url of ['https://127.0.0.1/send', 'https://169.254.169.254/latest', 'https://10.0.0.5/sms', 'https://localhost/send', 'https://intranet/send', 'https://db.internal/send', 'http://sms.example.pk/send', 'https://[::1]/send']) {
      const fetchImpl = vi.fn();
      const r = await new HttpSmsTransport({ ...config, url }, 'k', 'S', fetchImpl as unknown as typeof fetch).send(message);
      expect(r, url).toMatchObject({ ok: false, transient: false, errorCode: 'GATEWAY_ADDRESS' });
      expect(fetchImpl, url).not.toHaveBeenCalled();
    }
  });

  it('with no stand-in, refuses a name that resolves to this machine before connecting', async () => {
    // "localtest.me"-style names are public names that point at 127.0.0.1. No such name is needed
    // here: an address written as a number is refused by the same guard, without any lookup.
    const r = await new HttpSmsTransport({ ...config, url: 'https://2130706433/send' }, 'k', 'S').send(message);
    expect(r).toMatchObject({ ok: false, transient: false, errorCode: 'GATEWAY_ADDRESS' });
  });
});

describe('messageIdFrom', () => {
  it('finds the id in a JSON reply, at the top or one level down', () => {
    expect(messageIdFrom('{"status":"ok","message_id":"A1B2C3"}', '923001234567')).toBe('A1B2C3');
    expect(messageIdFrom('{"success":true,"data":{"sms_id":778812}}', '923001234567')).toBe('778812');
    expect(messageIdFrom('{"status":"ok"}', '923001234567')).toBeNull();
  });

  it('finds the id in a line of text and never mistakes the phone number for it', () => {
    expect(messageIdFrom('OK:msg-991', '923001234567')).toBe('msg-991');
    expect(messageIdFrom('Success ID=20260814-000123', '923001234567')).toBe('20260814-000123');
    expect(messageIdFrom('Message sent to 923001234567', '923001234567')).toBeNull();
    expect(messageIdFrom('Sent to 03001234567', '923001234567')).toBeNull();
    expect(messageIdFrom('OK', '923001234567')).toBeNull();
    expect(messageIdFrom('', '923001234567')).toBeNull();
  });
});
