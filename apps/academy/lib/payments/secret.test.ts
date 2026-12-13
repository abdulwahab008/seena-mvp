import { describe, expect, it } from 'vitest';
import { isPaymentSecretName, paymentSecret } from './secret';

const env = {
  PAY_SECRET_JAZZCASH: 'a-real-signing-key-of-good-length',
  PAY_SECRET_SHORT: 'short',
  PAY_SECRET_EMPTY: '',
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co/a-public-value',
  SUPABASE_SERVICE_ROLE_KEY: 'the-most-powerful-key-the-server-holds',
  PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin',
};

describe('which server variable may hold a gateway signing key', () => {
  it('reads a variable under the prefix kept for gateway keys', () => {
    expect(paymentSecret('PAY_SECRET_JAZZCASH', env)).toBe('a-real-signing-key-of-good-length');
  });

  it('does not read any other variable, however long its value', () => {
    for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'PATH']) {
      expect(paymentSecret(name, env), name).toBeUndefined();
    }
  });

  it('does not accept a name that only contains the prefix, or is in the wrong case', () => {
    for (const name of ['XPAY_SECRET_JAZZCASH', 'pay_secret_jazzcash', 'PAY_SECRET_', 'PAY_SECRET_a', 'PAY_SECRET_X Y', `PAY_SECRET_${'A'.repeat(53)}`]) {
      expect(isPaymentSecretName(name), name).toBe(false);
      expect(paymentSecret(name, { ...env, [name]: 'x'.repeat(40) }), name).toBeUndefined();
    }
  });

  it('treats an unset, empty or very short value as no key at all', () => {
    expect(paymentSecret('PAY_SECRET_MISSING', env)).toBeUndefined();
    expect(paymentSecret('PAY_SECRET_EMPTY', env)).toBeUndefined();
    expect(paymentSecret('PAY_SECRET_SHORT', env)).toBeUndefined();
  });

  it('gives nothing for no name', () => {
    expect(paymentSecret(null, env)).toBeUndefined();
    expect(paymentSecret(undefined, env)).toBeUndefined();
    expect(paymentSecret('', env)).toBeUndefined();
  });
});
