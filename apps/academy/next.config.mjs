/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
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
