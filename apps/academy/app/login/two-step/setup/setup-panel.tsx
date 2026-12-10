'use client';

import { TwoStepSetup } from '@/components/two-step-setup';

/** After set-up, a full load: the session is now a finished one and every page must be built with it. */
export function SetupPanel({ redirectTo }: { redirectTo: string }) {
  return <TwoStepSetup onDone={() => window.location.assign(redirectTo)} startLabel="Start set-up" />;
}
