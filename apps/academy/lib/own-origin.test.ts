import { describe, expect, it } from 'vitest';
import { ownOrigin } from './own-origin';

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe('ownOrigin: where the app sends requests to itself', () => {
  it('uses the request host when it is this machine', () => {
    expect(ownOrigin('localhost:3011', env({ NODE_ENV: 'development' }))).toBe('http://localhost:3011');
    expect(ownOrigin('127.0.0.1:3011', env({ NODE_ENV: 'production' }))).toBe('https://127.0.0.1:3011');
    expect(ownOrigin('[::1]:3011', env({ NODE_ENV: 'development' }))).toBe('http://[::1]:3011');
  });

  it('uses the request host when it is an address configured as ours', () => {
    const live = env({ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://app.school.example/', VERCEL_URL: 'academy-abc123.vercel.app', VERCEL_BRANCH_URL: 'academy-git-main.vercel.app' });
    expect(ownOrigin('app.school.example', live)).toBe('https://app.school.example');
    expect(ownOrigin('APP.School.Example', live)).toBe('https://app.school.example');
    expect(ownOrigin('academy-abc123.vercel.app', live)).toBe('https://academy-abc123.vercel.app');
    expect(ownOrigin('academy-git-main.vercel.app', live)).toBe('https://academy-git-main.vercel.app');
  });

  it('never returns a host name that only the request vouches for', () => {
    const live = env({ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://app.school.example' });
    for (const claimed of ['attacker.example', 'app.school.example.attacker.example', 'attacker.example:443', 'app.school.example@attacker.example', 'attacker.example/app.school.example', '169.254.169.254', '10.0.0.5:8080', 'localhost.attacker.example', '']) {
      expect(ownOrigin(claimed, live), claimed).toBe('https://app.school.example');
    }
    expect(ownOrigin(null, live)).toBe('https://app.school.example');
  });

  it('has no answer when nothing is configured and the request names a stranger', () => {
    expect(ownOrigin('attacker.example', env({ NODE_ENV: 'production' }))).toBeNull();
    expect(ownOrigin(null, env({ NODE_ENV: 'production' }))).toBeNull();
  });

  it('falls back to the address Vercel gives the deployment when no site address is set', () => {
    expect(ownOrigin('attacker.example', env({ NODE_ENV: 'production', VERCEL_URL: 'academy-abc123.vercel.app' }))).toBe('https://academy-abc123.vercel.app');
  });
});
