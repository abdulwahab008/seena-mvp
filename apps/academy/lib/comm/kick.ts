import { nudgeWorker } from '@/lib/worker-nudge';

// Nudge the message worker so what was just queued goes out within seconds; the request never
// waits for it. The scheduled run, a minute later at most, is the real guarantee.
export async function kickMessageWorker(): Promise<void> {
  await nudgeWorker('/api/internal/messages');
}
