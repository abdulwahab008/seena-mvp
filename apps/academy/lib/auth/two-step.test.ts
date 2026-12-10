import { describe, expect, it } from 'vitest';
import { TWO_STEP_PATH, TWO_STEP_ROLES, TWO_STEP_SETUP_PATH, cleanCode, pendingStep, stepPath, tokenClaims, twoStepLedgerKey } from './two-step';

const token = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

describe('reading a token', () => {
  it('returns the claims inside it', () => {
    expect(tokenClaims(token({ aal: 'aal1', two_step_pending: true, app_role: 'owner' }))).toEqual({ aal: 'aal1', two_step_pending: true, app_role: 'owner' });
  });

  it('reads names written in Urdu, which a plain base64 decode would garble', () => {
    expect(tokenClaims(token({ name: 'اسکول' })).name).toBe('اسکول');
  });

  it('answers with nothing, never an error, for a missing or broken token', () => {
    expect(tokenClaims(undefined)).toEqual({});
    expect(tokenClaims(null)).toEqual({});
    expect(tokenClaims('')).toEqual({});
    expect(tokenClaims('not-a-token')).toEqual({});
    expect(tokenClaims('a.%%%.c')).toEqual({});
    expect(tokenClaims(`a.${Buffer.from('"just a string"').toString('base64url')}.c`)).toEqual({});
  });
});

describe('what a session still owes', () => {
  const verified = [{ status: 'verified' }];

  it('owes nothing with no authenticator and no rule', () => {
    expect(pendingStep({ aal: 'aal1' }, [])).toBe('done');
    expect(pendingStep({ aal: 'aal1' }, null)).toBe('done');
    expect(pendingStep({}, undefined)).toBe('done');
  });

  it('owes a code when an authenticator is set up and no code was typed in this session', () => {
    expect(pendingStep({ aal: 'aal1' }, verified)).toBe('code');
    expect(pendingStep({}, verified)).toBe('code');
    // The app does not wait for the database's mark: the sign-in service's own list is enough.
    expect(pendingStep({ aal: 'aal1', two_step_pending: false }, verified)).toBe('code');
  });

  it('owes the set-up when a second step is required and none is set up', () => {
    expect(pendingStep({ aal: 'aal1', two_step_pending: true }, [])).toBe('setup');
    expect(pendingStep({ aal: 'aal1', two_step_pending: true }, [{ status: 'unverified' }])).toBe('setup');
  });

  it('owes nothing once the code has been accepted', () => {
    expect(pendingStep({ aal: 'aal2' }, verified)).toBe('done');
    expect(pendingStep({ aal: 'aal2', two_step_pending: true }, verified)).toBe('done');
  });

  it('is not fooled by a mark that is not exactly true', () => {
    expect(pendingStep({ aal: 'aal1', two_step_pending: 'true' }, [])).toBe('done');
    expect(pendingStep({ aal: 'aal1', two_step_pending: 1 }, [])).toBe('done');
  });

  it('names the screen for each step', () => {
    expect(stepPath('code')).toBe(TWO_STEP_PATH);
    expect(stepPath('setup')).toBe(TWO_STEP_SETUP_PATH);
    expect(stepPath('done')).toBeNull();
  });
});

describe('a typed code', () => {
  it('accepts six digits, with or without the gap authenticator apps show', () => {
    expect(cleanCode('123456')).toBe('123456');
    expect(cleanCode('123 456')).toBe('123456');
    expect(cleanCode(' 123-456 ')).toBe('123456');
  });

  it('refuses anything else', () => {
    for (const bad of ['', '12345', '1234567', 'abcdef', '12345a', null, undefined, 123]) expect(cleanCode(bad)).toBeNull();
  });
});

describe('shared with the database', () => {
  // app.two_step_roles() and hook_mfa_verification_attempt() hold the same values
  // (supabase/tests/database/audit_sign_in_hardening.test.sql).
  it('keeps the list of roles and the ledger key the database uses', () => {
    expect([...TWO_STEP_ROLES]).toEqual(['super_admin', 'owner', 'principal', 'accountant', 'hr_manager']);
    expect(twoStepLedgerKey('7b0d7a52-0000-4000-8000-000000000001')).toBe('two-step:7b0d7a52-0000-4000-8000-000000000001');
  });
});
