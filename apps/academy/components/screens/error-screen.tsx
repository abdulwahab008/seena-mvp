'use client';

import { useEffect, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Shown when a page fails to load or crashes. The point is to say so: before this screen existed a
 * failed read looked exactly like "no records", and a crash showed the framework's own page.
 *
 * The reference is the server's own id for the failure (never the message, which could carry
 * data); support can find the full error in the server log by it.
 */
export function ErrorScreen({
  error,
  reset,
  homeHref,
  homeLabel,
  secondary,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref: string;
  homeLabel: string;
  /** A second line under the message, for a portal that speaks Urdu as well. */
  secondary?: string;
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();

  useEffect(() => {
    // Leaves a trace in the browser console for whoever is helping the user.
    console.error(error);
  }, [error]);

  // The page was built on the server, so trying again means asking the server again; clearing the
  // error alone would only redraw the same failed result.
  const retry = () =>
    startRetry(() => {
      router.refresh();
      reset();
    });

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 py-12 text-center" role="alert" data-testid="error-screen">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <TriangleAlert className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">This page could not be loaded</h1>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          Something went wrong on our side, so nothing is shown rather than a page that might be missing data. Your earlier work is
          saved. Try again; if it keeps happening, tell your school&apos;s administrator.
        </p>
        {secondary ? (
          <p className="mx-auto max-w-md text-sm text-muted-foreground" dir="rtl" lang="ur">
            {secondary}
          </p>
        ) : null}
        {error.digest ? (
          <p className="text-xs text-muted-foreground" data-testid="error-reference">
            Reference: <span className="font-mono">{error.digest}</span>
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={retry} disabled={retrying} data-testid="error-retry">
          {retrying ? 'Trying again…' : 'Try again'}
        </Button>
        <Button asChild variant="outline">
          <Link href={homeHref}>{homeLabel}</Link>
        </Button>
      </div>
    </div>
  );
}
