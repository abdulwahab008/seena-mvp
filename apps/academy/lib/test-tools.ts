/**
 * The simulators the end-to-end tests drive (a made-up reply from a parent, a made-up delivery receipt, a
 * made-up template approval) are for testing, not for schools.
 *
 * Two switches, and both must be on:
 *   - ACADEMY_TEST_TOOLS=1 on the server (playwright.config.ts starts it that way): shows the buttons and
 *     lets the server actions behind them run.
 *   - the database switch (public.set_test_tools, service key only; e2e/global-setup.ts turns it on):
 *     without it the database refuses a receipt or a reply that does not come from the provider, even when
 *     it is called directly. See supabase/migrations/20270108010000_audit_security_guard.sql.
 *
 * On a real server neither is set, so real receipts and replies can only come from the provider's webhooks.
 */
export const showTestTools = () => process.env.ACADEMY_TEST_TOOLS === '1';

export const TEST_TOOLS_ONLY = 'This tool works on a test server only.';

/** What a simulator action answers when the server is not a test server; null when it may run. */
export function testToolsRefusal(): { success: false; error: string } | null {
  return showTestTools() ? null : { success: false, error: TEST_TOOLS_ONLY };
}

/** The database's own refusal (the second switch is off), in words. */
export function testToolsMessage(message: string): string {
  return message.includes('TEST_TOOLS_OFF') ? 'The simulators are switched off in this database.' : message;
}
