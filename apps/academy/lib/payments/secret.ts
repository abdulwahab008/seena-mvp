// Which server variable may hold a payment gateway's signing key.
//
// The owner of a school types the NAME of the variable on Fees → Gateways; the key itself is set on
// the server. The server used to read whichever variable was named. A name whose value is public
// (NEXT_PUBLIC_SUPABASE_URL, for one) then became a "signing key" anybody could use to forge a
// "paid" notice for that school, and a name such as SUPABASE_SERVICE_ROLE_KEY put that key to a use
// it was never meant for. Only names under the prefix kept for gateway keys are read now. The same
// rule is enforced where the name is saved (public.upsert_payment_gateway_config).
export const PAYMENT_SECRET_NAME = /^PAY_SECRET_[A-Z0-9_]{1,52}$/;

export const PAYMENT_SECRET_NAME_HINT = 'The name starts with PAY_SECRET_, for example PAY_SECRET_JAZZCASH.';

// A key shorter than this is treated as not set: an empty or placeholder value must never verify.
const MIN_KEY_LENGTH = 16;

export function isPaymentSecretName(name: string | null | undefined): name is string {
  return typeof name === 'string' && PAYMENT_SECRET_NAME.test(name);
}

type Env = Record<string, string | undefined>;

// The signing key stored under `name`, or undefined when the name is outside the prefix, the
// variable is not set, or its value is too short to be a key.
export function paymentSecret(name: string | null | undefined, env: Env = process.env): string | undefined {
  if (!isPaymentSecretName(name)) return undefined;
  const value = env[name];
  if (typeof value !== 'string' || value.length < MIN_KEY_LENGTH) return undefined;
  return value;
}
