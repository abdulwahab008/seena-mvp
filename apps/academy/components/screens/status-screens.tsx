import Link from '@/components/app-link';
import { FileQuestion, Lock, PowerOff } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The screens that say why no data is shown: nothing at this address, or not allowed. Before these
 * existed a refused page looked like an empty one and a mistyped address showed the framework's
 * bare "404" (audit findings ARCH-03, ARCH-04, UX-01). "Working" is the bar at the top of the
 * screen (components/navigation-progress.tsx); a failure is components/screens/error-screen.tsx.
 */

type ScreenProps = {
  /** Where the way-out button leads, and what it says. */
  homeHref: string;
  homeLabel: string;
  /** A second line under the message, for a portal that speaks Urdu as well. */
  secondary?: string;
};

function Screen({
  icon: Icon,
  title,
  message,
  secondary,
  homeHref,
  homeLabel,
  testId,
}: ScreenProps & { icon: React.ComponentType<{ className?: string }>; title: string; message: string; testId: string }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 py-12 text-center" data-testid={testId}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">{message}</p>
        {secondary ? (
          <p className="mx-auto max-w-md text-sm text-muted-foreground" dir="rtl" lang="ur">
            {secondary}
          </p>
        ) : null}
      </div>
      <Button asChild>
        <Link href={homeHref}>{homeLabel}</Link>
      </Button>
    </div>
  );
}

/** Nothing lives at this address (or the record was removed, or it belongs to someone else). */
export function NotFoundScreen({
  homeHref,
  homeLabel,
  secondary,
  message = 'There is nothing at this address. The record may have been removed, the link may be mistyped, or your account may not be allowed to open it.',
}: ScreenProps & { message?: string }) {
  return (
    <Screen
      icon={FileQuestion}
      title="Page not found"
      message={message}
      secondary={secondary}
      homeHref={homeHref}
      homeLabel={homeLabel}
      testId="not-found-screen"
    />
  );
}

/**
 * The one "you may not open this" screen. It says so in words and names who can help, instead of
 * a page of empty tables with buttons that would only be refused.
 */
export function NoAccess({
  area,
  homeHref = '/dashboard',
  homeLabel = 'Back to the dashboard',
}: Partial<ScreenProps> & { area?: string }) {
  return (
    <Screen
      icon={Lock}
      title="You don't have access to this page"
      message={`${area ? `${area} is` : 'This page is'} not part of your role. If you need it for your work, ask your school's Owner or Principal to change your role.`}
      homeHref={homeHref}
      homeLabel={homeLabel}
      testId="no-access-screen"
    />
  );
}

/**
 * The module this page belongs to is switched off for the school (audit finding HR-06). Shown in
 * place of the page, so nobody works on a screen whose every save would be refused.
 */
export function ModuleOff({
  module,
  message,
  secondary,
  homeHref = '/dashboard',
  homeLabel = 'Back to the dashboard',
}: Partial<ScreenProps> & { module: string; message?: string }) {
  return (
    <Screen
      icon={PowerOff}
      title={`${module} is switched off`}
      message={
        message ??
        `${module} is not part of your school's plan at the moment, so its pages are closed. Nothing has been deleted: the records are kept and come back when it is switched on. To switch it on, the school owner can ask Classora support.`
      }
      secondary={secondary}
      homeHref={homeHref}
      homeLabel={homeLabel}
      testId="module-off-screen"
    />
  );
}
