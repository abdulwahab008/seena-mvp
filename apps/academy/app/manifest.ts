import type { MetadataRoute } from 'next';

/**
 * Lets a phone add the app to its home screen (audit finding UX-11).
 *
 * Most parents reach the portal on a phone, from a link in a message. With this file the browser
 * offers "Add to Home screen"; the app then opens from its own icon, full screen, with no address
 * bar. It does not make the app work without a connection: every page still needs the network.
 *
 * It opens on /dashboard on purpose. That address already sends each kind of user to their own
 * place (a parent to the portal home, a student to the student pages, staff to the dashboard, and
 * someone signed out to the sign-in page), so one file serves all of them.
 *
 * The file is served at /manifest.webmanifest, which middleware.ts lists as public: a browser
 * asks for it without the session cookie.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Classora',
    short_name: 'Classora',
    description: 'Attendance, fees, homework and results for your school.',
    id: '/',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#2E44B8',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
