'use client';

import { ErrorScreen } from '@/components/screens/error-screen';

export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorScreen
      error={error}
      reset={reset}
      homeHref="/portal"
      homeLabel="Back to the portal"
      secondary="یہ صفحہ نہیں کھل سکا۔ براہِ کرم دوبارہ کوشش کریں۔"
    />
  );
}
