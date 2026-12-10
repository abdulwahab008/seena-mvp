import { describe, expect, it } from 'vitest';
import { providerLabel, receiptFields, whatsAppChallenge, whatsAppStatuses } from './receipt-request';

describe('reading a delivery receipt', () => {
  it('reads a JSON object', () => {
    expect(receiptFields('{"message_id":"m-1","status":"delivered"}', 'application/json')).toEqual({ message_id: 'm-1', status: 'delivered' });
  });

  it('reads a form body, which is what many SMS companies send', () => {
    expect(receiptFields('msgid=778123&status=DELIVRD&to=923001234567', 'application/x-www-form-urlencoded')).toEqual({ msgid: '778123', status: 'DELIVRD', to: '923001234567' });
    expect(receiptFields('sms_id=55&status=failed', null)).toEqual({ sms_id: '55', status: 'failed' });
  });

  it('refuses what is neither: empty, a list, a bare word, broken JSON', () => {
    for (const body of ['', '   ', '[1,2]', '"delivered"', '{"a":', 'null', 'just words']) {
      expect(receiptFields(body, 'application/json'), body).toBeNull();
    }
  });

  it('keeps a provider label only when it is a short plain name', () => {
    expect(providerLabel('sms_aggregator')).toBe('sms_aggregator');
    for (const bad of ['Has Space', 'x'.repeat(41), '', 7, null, undefined, "a'; drop"]) expect(providerLabel(bad)).toBeNull();
  });
});

describe('a notice from the WhatsApp Cloud API', () => {
  const notice = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '1029384756',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '923000000000', phone_number_id: '111' },
              statuses: [
                { id: 'wamid.AAA', status: 'delivered', timestamp: '1700000000', recipient_id: '923001234567' },
                { id: 'wamid.BBB', status: 'FAILED', timestamp: 1700000001, recipient_id: '923007654321', errors: [{ code: 131026, title: 'Message undeliverable' }] },
              ],
            },
          },
        ],
      },
    ],
  };

  it('gives one receipt for each status in it', () => {
    expect(whatsAppStatuses(notice)).toEqual([
      { provider_ref: 'wamid.AAA', status: 'delivered', recipient: '923001234567', timestamp: '1700000000', error_code: undefined, error_title: undefined },
      { provider_ref: 'wamid.BBB', status: 'failed', recipient: '923007654321', timestamp: '1700000001', error_code: '131026', error_title: 'Message undeliverable' },
    ]);
  });

  it('gives none for a notice that carries an incoming message and no status', () => {
    const incoming = { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'wamid.IN', from: '923001234567', text: { body: 'hello' } }] } }] }] };
    expect(whatsAppStatuses(incoming)).toEqual([]);
  });

  it('skips a status with no id or no state, and survives odd shapes', () => {
    expect(whatsAppStatuses({ entry: [{ changes: [{ value: { statuses: [{ status: 'read' }, { id: 'wamid.C' }, null, 'x'] } }] }] })).toEqual([]);
    expect(whatsAppStatuses({ entry: 'nonsense' })).toEqual([]);
    expect(whatsAppStatuses({ entry: [null, { changes: null }, { changes: [{ value: null }] }] })).toEqual([]);
  });

  it('stops at the limit, so one notice cannot carry thousands', () => {
    const many = { entry: [{ changes: [{ value: { statuses: Array.from({ length: 50 }, (_, i) => ({ id: `wamid.${i}`, status: 'sent' })) } }] }] };
    expect(whatsAppStatuses(many, 10)).toHaveLength(10);
  });

  it('still reads our own flat shape', () => {
    expect(whatsAppStatuses({ provider_ref: 'ref-1', status: 'Read' })).toEqual([{ provider_ref: 'ref-1', status: 'read' }]);
    expect(whatsAppStatuses({ message_id: 'ref-2', status: 'failed' })).toEqual([{ provider_ref: 'ref-2', status: 'failed' }]);
    expect(whatsAppStatuses({ status: 'delivered' })).toEqual([]);
  });
});

describe("Meta's check that the webhook address is ours", () => {
  const token = 'a-verify-token-we-chose-1234';
  const ask = (fields: Record<string, string>) => new URLSearchParams(fields);

  it('echoes the challenge when the token is ours', () => {
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '1158201444' }), token)).toBe('1158201444');
  });

  it('refuses a wrong token, a wrong mode, or a missing challenge', () => {
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': `${token}x`, 'hub.challenge': '1' }), token)).toBeNull();
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': token.replace('a', 'b'), 'hub.challenge': '1' }), token)).toBeNull();
    expect(whatsAppChallenge(ask({ 'hub.mode': 'unsubscribe', 'hub.verify_token': token, 'hub.challenge': '1' }), token)).toBeNull();
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': token }), token)).toBeNull();
  });

  it('refuses everything when no token is set on the server, or it is too short to be one', () => {
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' }), undefined)).toBeNull();
    expect(whatsAppChallenge(ask({ 'hub.mode': 'subscribe', 'hub.verify_token': 'short', 'hub.challenge': '1' }), 'short')).toBeNull();
  });
});
