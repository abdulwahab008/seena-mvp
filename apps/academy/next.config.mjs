// Kept in step with lib/security-headers.ts (FIXED_SECURITY_HEADERS), which documents each one and
// which lib/security-headers.test.ts compares against this list. Repeated here because this file is
// plain JavaScript read before the TypeScript sources are compiled.
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  // Do not advertise the framework and its version.
  poweredByHeader: false,
  // On every response: pages, API routes and static files. The content security policy is added
  // per page by middleware.ts, because it carries a one-time value.
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '**.supabase.co' }],
  },
  // FR-F15: the timetable PDF renderer launches the headless Chromium
  // Playwright already ships (lib/timetable-export/pdf.ts). Playwright
  // resolves its own browser binaries and driver relative to its package on
  // disk, so it must be required at runtime rather than traced into the
  // server bundle.
  // Leave applications carry up to 10 MB of attachments through a server action.
  // Every request also passes the middleware, which from Next.js 15.5 keeps only the first 10 MB of a
  // body unless told otherwise; a 10 MB file plus its form wrapping is just over that, so the upload
  // silently lost its tail. Both limits must stay equal.
  experimental: { serverActions: { bodySizeLimit: '12mb' }, middlewareClientMaxBodySize: '12mb' },
  serverExternalPackages: ['@playwright/test', 'playwright', 'playwright-core', '@sparticuz/chromium'],
  // @sparticuz/chromium unpacks its browser from bin/*.br at runtime; the tracer can't see those
  // files through a computed path, so ship them with every function that may render a PDF.
  // pnpm's real store path, not the node_modules symlink: Vercel rejects functions containing symlinked directories.
  outputFileTracingIncludes: { '/**': ['../../node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**'] },
};

export default nextConfig;
