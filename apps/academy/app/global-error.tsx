'use client';

// The last resort: the root layout itself failed, so this page must bring its own <html> and cannot
// rely on the app's styles or components having loaded.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0 }}>
        <main
          role="alert"
          style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center' }}
        >
          <h1 style={{ fontSize: 18, margin: 0 }}>This page could not be loaded</h1>
          <p style={{ maxWidth: 420, color: '#555', fontSize: 14, margin: 0 }}>
            Something went wrong on our side. Try again; if it keeps happening, tell your school&apos;s administrator.
          </p>
          {error.digest ? <p style={{ fontSize: 12, color: '#777', margin: 0 }}>Reference: {error.digest}</p> : null}
          <button type="button" onClick={() => reset()} style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid #999', background: '#fff', cursor: 'pointer' }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
