/**
 * The simulators the end-to-end tests drive (inbound SMS, delivery receipts, webhooks) are for testing, not for
 * schools. They show only when the server runs with ACADEMY_TEST_TOOLS=1, as playwright.config.ts starts it.
 */
export const showTestTools = () => process.env.ACADEMY_TEST_TOOLS === '1';
