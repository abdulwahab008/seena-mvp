import { NotFoundScreen } from '@/components/screens/status-screens';

// Any address that matches no page at all. "/" sends a signed-in user to their own home.
export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <NotFoundScreen homeHref="/" homeLabel="Go to the home page" />
    </main>
  );
}
