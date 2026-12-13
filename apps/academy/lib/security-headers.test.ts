// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXED_SECURITY_HEADERS, contentSecurityPolicy, newNonce } from './security-headers';

const directive = (policy: string, name: string) =>
  policy
    .split('; ')
    .find((d) => d.startsWith(`${name} `))
    ?.slice(name.length + 1)
    .split(' ') ?? [];

describe('the fixed headers', () => {
  it('are the ones next.config.mjs sends on every response', () => {
    const config = readFileSync(join(__dirname, '..', 'next.config.mjs'), 'utf8');
    for (const { key, value } of FIXED_SECURITY_HEADERS) expect(config).toContain(`{ key: '${key}', value: '${value}' }`);
    expect(config.match(/\{ key: '/g)?.length).toBe(FIXED_SECURITY_HEADERS.length);
    expect(config).toContain('poweredByHeader: false');
  });

  it('cover sniffing, referrer, framing, https and device features', () => {
    expect(FIXED_SECURITY_HEADERS.map((h) => h.key)).toEqual([
      'X-Content-Type-Options',
      'Referrer-Policy',
      'X-Frame-Options',
      'Strict-Transport-Security',
      'Permissions-Policy',
    ]);
  });
});

describe('the content security policy', () => {
  const policy = contentSecurityPolicy('abc123', { supabaseUrl: 'https://project.supabase.co' });

  it('runs only the app’s own scripts and the ones this response marks', () => {
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-eval'");
  });

  it('allows the eval the development server needs, and only there', () => {
    expect(directive(contentSecurityPolicy('n', { development: true }), 'script-src')).toContain("'unsafe-eval'");
  });

  it('lets pages talk to the app and the database service, including its live socket', () => {
    expect(directive(policy, 'connect-src')).toEqual(["'self'", 'https://project.supabase.co', 'wss://project.supabase.co']);
    const local = contentSecurityPolicy('n', { supabaseUrl: 'http://127.0.0.1:54321' });
    expect(directive(local, 'connect-src')).toEqual(["'self'", 'http://127.0.0.1:54321', 'ws://127.0.0.1:54321']);
  });

  it('refuses plugins, frames in both directions, a changed base address and forms posted elsewhere', () => {
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'frame-src')).toEqual(["'none'"]);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'"]);
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
  });

  it('still works when the database address is missing or malformed', () => {
    expect(directive(contentSecurityPolicy('n'), 'connect-src')).toEqual(["'self'"]);
    expect(directive(contentSecurityPolicy('n', { supabaseUrl: 'not a url' }), 'connect-src')).toEqual(["'self'"]);
  });

  it('is one header line', () => {
    expect(policy).not.toMatch(/[\r\n]/);
  });
});

describe('the one-time value', () => {
  it('is different every time and safe to put in a header', () => {
    const a = newNonce();
    const b = newNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(a.length).toBeGreaterThanOrEqual(22);
  });
});
