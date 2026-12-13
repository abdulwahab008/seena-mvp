import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono, Noto_Nastaliq_Urdu } from 'next/font/google';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Toaster } from 'sonner';
import { NavigationProgress } from '@/components/navigation-progress';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono' });
// Urdu in its own script hand (Nastaliq), served by the app so it does not depend on what a phone
// has installed. A browser downloads the file the first time a page actually shows Urdu, so
// English pages cost nothing extra.
//
// The Urdu font also carries English letters and figures of its own, in a serif design. So that
// a name, an amount or a date inside Urdu text keeps the app's usual look, the Urdu rule in
// globals.css asks for the app's typeface first (--font-latin) and the Urdu one second: English
// letters are found in the first, Urdu letters only in the second.
// Neither gets a stand-in face (adjustFontFallback): a stand-in is a system font with no limit on
// which letters it draws, and would take the Urdu letters before the Urdu font was reached.
const urdu = Noto_Nastaliq_Urdu({ subsets: ['arabic'], variable: '--font-urdu', display: 'swap', preload: false, adjustFontFallback: false });
const latinInUrdu = Geist({ subsets: ['latin'], variable: '--font-latin', adjustFontFallback: false });

export const metadata: Metadata = {
  // A page sets its own name (`export const metadata = { title: 'Fee defaulters' }`) and the
  // product's name is added after it, so every browser tab says which screen it holds.
  title: { default: 'Classora — School management', template: '%s · Classora' },
  description: 'Admissions, students, fees, attendance and exams for one or many campuses.',
  // The name under the icon once a phone has added the app to its home screen (app/manifest.ts).
  applicationName: 'Classora',
  appleWebApp: { capable: true, title: 'Classora', statusBarStyle: 'default' },
};

// The colour a phone gives its own bars around the app.
export const viewport: Viewport = { themeColor: '#2E44B8' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page is built for its own request. The content security policy (middleware.ts) lets a
  // page run only the scripts marked with that request's one-time value, and Next.js can mark them
  // only while it is building the page for that request: a page built once at deploy time would
  // carry no mark and its scripts would be refused.
  await connection();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${urdu.variable} ${latinInUrdu.variable}`} suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans antialiased">
        {/* Reads the address, which a statically built page only knows in the browser. */}
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
