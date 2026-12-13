'use client';

import { ErrorScreen } from '@/components/screens/error-screen';

// A failure outside the staff shell and the portals (sign-in, set-up and public pages), or in a shell's own layout.
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <ErrorScreen error={error} reset={reset} homeHref="/" homeLabel="Go to the home page" />
    </main>
  );
}
