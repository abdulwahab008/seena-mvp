// Run explicitly in a production build when the worker secret is write-only.
// Pin both recipients. Neither an incoming Host header nor a preview URL is trusted.
import { pathToFileURL } from 'node:url';

const site = 'https://seena-academy.vercel.app';

export async function configureWorkers(env, commit, expiresAt, project, request = fetch) {
  if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main') return 'skipped';
  if (!/^[0-9a-f]{40}$/.test(commit) || env.VERCEL_GIT_COMMIT_SHA !== commit) return 'skipped';
  const remaining = Date.parse(expiresAt) - Date.now();
  if (!(remaining > 0 && remaining <= 3600000)) return 'skipped';

  if (!/^[a-z]{20}$/.test(project)) throw new Error('Expected a Supabase project reference');
  const database = 'https://' + project + '.supabase.co';
  const worker = env.EXPORT_WORKER_SECRET;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (env.NEXT_PUBLIC_SUPABASE_URL !== database || !key || !worker || worker.length < 16) {
    throw new Error('Invalid worker configuration');
  }

  // Authenticate with the live app before touching Vault. Never follow redirects
  // or write service responses, request headers or thrown fetch errors to logs.
  const options = { redirect: 'error', signal: AbortSignal.timeout(20000) };
  const check = await request(site + '/api/internal/health/schedules', {
    ...options,
    headers: { 'x-worker-secret': worker },
  });
  if (check.status === 200 && (await check.json()).healthy === true) return 'already healthy';
  if (
    check.status !== 503 ||
    !(await check.json()).problems?.some((p) => p.job === 'worker_messages')
  ) {
    throw new Error('Live worker preflight failed');
  }

  const result = await request(database + '/rest/v1/rpc/configure_worker_endpoint', {
    ...options,
    method: 'POST',
    headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ p_base_url: site, p_worker_secret: worker }),
  });
  if (!result.ok || (await result.json()) !== 'stored') throw new Error('Vault write failed');
  return 'stored';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(
      'Worker setup:',
      await configureWorkers(process.env, process.argv[2], process.argv[3], process.argv[4]),
    );
  } catch {
    console.error('Worker setup failed. Verify the production credentials and scheduler health.');
    process.exitCode = 1;
  }
}
