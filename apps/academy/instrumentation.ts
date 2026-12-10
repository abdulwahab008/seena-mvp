import type { Instrumentation } from 'next';

// Runs once when a server instance starts.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Lets an alert raised in the middle of a server action finish sending after the response has
  // gone out, instead of being cut off when a serverless instance is frozen.
  const [{ after }, { registerKeepAlive }] = await Promise.all([import('next/server'), import('./lib/observability/unexpected')]);
  registerKeepAlive((work) => after(work));
}

// Called by Next whenever a page, a route handler, a server action or the middleware throws.
// Without it those errors reached nobody: the user saw an error screen and the team saw nothing.
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { reportRequestError } = await import('./lib/observability/request-error');
  await reportRequestError(error, request, context);
};
