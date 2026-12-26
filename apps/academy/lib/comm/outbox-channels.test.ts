import { expect, it } from 'vitest';
import { checkRecipient, supportsOutbox } from './outbox-channels';

it('offers only ordinary delivery channels supported by the worker', () => {
  expect(['sms', 'whatsapp', 'email', 'push'].filter(supportsOutbox)).toEqual(['sms', 'email']);
  expect(checkRecipient('whatsapp', '+923001234567')).toMatch(/digests/);
});

it('requires the contact detail that matches the chosen channel', () => {
  expect(checkRecipient('email', '+923001234567')).toMatch(/email/);
  expect(checkRecipient('email', undefined, ' school@example.test ')).toBeNull();
  expect(checkRecipient('sms', undefined, 'parent@example.test')).toMatch(/country code/);
  expect(checkRecipient('sms', '+923001234567')).toBeNull();
});
