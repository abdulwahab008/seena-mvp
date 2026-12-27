/** The ordinary message worker supports these channels. Digest templates use a separate worker. */
export function supportsOutbox(channel: string) {
  return channel === 'sms' || channel === 'email';
}

export const channelUnavailable = 'Choose SMS or email. WhatsApp digests are set up separately.';

export function checkRecipient(channel: string, phone?: string, email?: string): string | null {
  if (channel === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email?.trim() ?? '') ? null : 'Enter a valid email address.';
  if (channel === 'sms')
    return /^\+[1-9]\d{7,14}$/.test(phone?.trim() ?? '') ? null : 'Include the country code, for example +923001234567.';
  return channelUnavailable;
}
