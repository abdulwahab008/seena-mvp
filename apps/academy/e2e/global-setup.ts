import { createClient } from '@supabase/supabase-js';

// The browser tests drive the messaging simulators (a made-up reply from a parent, a made-up delivery
// receipt). The database refuses those from a signed-in user unless it has been told it is a test
// database, which only the service key can do. A real database is never told.
export default async function globalSetup() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set: the browser tests need it to seed data.');
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url) && process.env.E2E_ALLOW_REMOTE_DATABASE !== '1') {
    throw new Error(
      `The browser tests switch the messaging simulators on in the database, and ${url} is not a local database. ` +
        'Point NEXT_PUBLIC_SUPABASE_URL at the local stack, or set E2E_ALLOW_REMOTE_DATABASE=1 for a throwaway test project.',
    );
  }
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await admin.rpc('set_test_tools', { p_enabled: true });
  if (error) throw new Error(`Could not switch the test simulators on: ${error.message}`);
}
