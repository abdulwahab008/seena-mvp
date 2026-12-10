import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyWebhookSignature } from './comm-webhook-verifier';

const SECRET = 'unit-test-secret-0123456789';
const sign = (body: string, secret = SECRET) => createHmac('sha256', secret).update(body, 'utf8').digest('hex');

describe('verifyWebhookSignature', () => {
  const original = process.env.COMM_WEBHOOK_SECRET;
  beforeEach(() => {
    process.env.COMM_WEBHOOK_SECRET = SECRET;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.COMM_WEBHOOK_SECRET;
    else process.env.COMM_WEBHOOK_SECRET = original;
  });

  it('accepts a correct signature, with or without the sha256= prefix', () => {
    const body = '{"id":"1"}';
    expect(verifyWebhookSignature(body, sign(body))).toBe(true);
    expect(verifyWebhookSignature(body, `sha256=${sign(body)}`)).toBe(true);
  });

  it('rejects a wrong, empty or malformed signature', () => {
    expect(verifyWebhookSignature('{"id":"1"}', sign('{"id":"2"}'))).toBe(false);
    expect(verifyWebhookSignature('{"id":"1"}', '')).toBe(false);
    expect(verifyWebhookSignature('{"id":"1"}', null)).toBe(false);
    expect(verifyWebhookSignature('{"id":"1"}', 'not-hex')).toBe(false);
  });

  it('fails closed when the secret is unset or too short — there is no default secret', () => {
    const body = '{"id":"1"}';
    const old = 'seena-comm-webhook-secret-key-2026';
    delete process.env.COMM_WEBHOOK_SECRET;
    expect(verifyWebhookSignature(body, sign(body, old))).toBe(false);
    process.env.COMM_WEBHOOK_SECRET = 'short';
    expect(verifyWebhookSignature(body, sign(body, 'short'))).toBe(false);
  });
});

describe('signatureMatches and keyMatches (a school\'s own receipt key)', () => {
  const key = 'a'.repeat(64);
  const body = '{"message_id":"m-1","status":"delivered"}';

  it('accepts the signature made with that key and no other', async () => {
    const { signatureMatches } = await import('./comm-webhook-verifier');
    expect(signatureMatches(key, body, sign(body, key))).toBe(true);
    expect(signatureMatches(key, body, `sha256=${sign(body, key)}`)).toBe(true);
    expect(signatureMatches(key, body, sign(body, 'b'.repeat(64)))).toBe(false);
    expect(signatureMatches(key, `${body} `, sign(body, key))).toBe(true); // a trailing space or line break
    expect(signatureMatches(key, body.replace('m-1', 'm-2'), sign(body, key))).toBe(false);
  });

  it('never accepts anything when there is no key', async () => {
    const { signatureMatches, keyMatches } = await import('./comm-webhook-verifier');
    for (const none of [null, undefined, '']) {
      expect(signatureMatches(none, body, sign(body, ''))).toBe(false);
      expect(keyMatches(none, '')).toBe(false);
      expect(keyMatches(none, null)).toBe(false);
    }
  });

  it('accepts the key itself, sent whole, and nothing close to it', async () => {
    const { keyMatches } = await import('./comm-webhook-verifier');
    expect(keyMatches(key, key)).toBe(true);
    expect(keyMatches(key, ` ${key}\n`)).toBe(true);
    expect(keyMatches(key, key.slice(0, 63))).toBe(false);
    expect(keyMatches(key, `${key}a`)).toBe(false);
    expect(keyMatches(key, key.toUpperCase())).toBe(false);
    expect(keyMatches(key, null)).toBe(false);
  });

  it('refuses a signature that is not 64 hex characters', async () => {
    const { signatureMatches } = await import('./comm-webhook-verifier');
    expect(signatureMatches(key, body, 'abcd')).toBe(false);
    expect(signatureMatches(key, body, 'z'.repeat(64))).toBe(false);
    expect(signatureMatches(key, body, null)).toBe(false);
  });
});
