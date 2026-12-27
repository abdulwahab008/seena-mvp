'use client';

import { ErrorScreen } from '@/components/screens/error-screen';

export default function StudentError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorScreen
      error={error}
      reset={reset}
      homeHref="/student"
      homeLabel="Back to my timetable"
      secondary="یہ صفحہ نہیں کھل سکا۔ براہِ کرم دوبارہ کوشش کریں۔"
    />
  );
}
