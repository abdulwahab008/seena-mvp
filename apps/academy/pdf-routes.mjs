// Every page and API route whose code can reach the PDF renderer (lib/pdf/render.ts).
//
// Two things hang off this list:
//
//   * next.config.mjs ships the PDF browser (about 66 MB) and the Urdu font with these routes and
//     with no others. It used to ship them with every route in the app.
//   * each of these sets `export const maxDuration`, because starting a browser and printing does
//     not fit in the hosting platform's default time limit.
//
// lib/pdf/routes.test.ts works the list out again from the imports and fails when it is out of
// date, so a new screen that prints a PDF cannot be forgotten here: add its route, and give its
// page.tsx or route.ts a maxDuration.
//
// Plain JavaScript because next.config.mjs is read before the TypeScript sources are compiled.
export const PDF_ROUTES = [
  '/academic-setup/timetable-export',
  '/certificates/issue',
  '/certificates/issue/character',
  '/certificates/issue/leaving',
  '/certificates/register',
  '/certificates/requests',
  '/exams/packets',
  '/exams/results',
  '/students/documents',
  '/transcripts',
  '/portal/certificates',
  '/api/certificate-template/[templateId]/preview',
  '/api/challans/[id]/pdf',
  '/api/challans/batch/pdf',
  '/api/datesheets/[versionId]/pdf',
  '/api/exam-papers/[paperId]/render',
  '/api/exams/admit-cards',
  '/api/id-cards',
  '/api/internal/exports/purge',
  '/api/internal/exports/run',
  '/api/payroll/payslips/[lineId]',
  '/api/payroll/runs/[id]/payslips',
  '/api/seating/[slotId]/pdf',
  '/api/settlements/[id]/pdf',
  '/api/staff-certificates/[id]/pdf',
];

/**
 * The route as a pattern for outputFileTracingIncludes. Next.js matches these with picomatch, where
 * `[id]` would mean "one of the letters i or d", so a dynamic segment becomes `*`.
 *
 * Next.js also lets a pattern match anywhere inside a route's address, so `/transcripts` takes in
 * `/portal/results/transcripts` and `/api/transcripts/[issueId]/download` as well. Those two carry
 * the browser without needing it. To see exactly which routes carry it after a build, look for
 * `@sparticuz/chromium/bin` in the `.nft.json` files under `.next/server/app`.
 */
export const pdfRouteGlob = (route) => route.replace(/\[[^/\]]+\]/g, '*');

/** What a PDF route needs on disk at run time, as paths from the app folder. */
export const PDF_RUNTIME_FILES = [
  // @sparticuz/chromium unpacks its browser from bin/*.br at run time; the tracer cannot see those
  // files through a computed path. pnpm's real store path, not the node_modules symlink: Vercel
  // rejects functions containing symlinked directories.
  '../../node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**',
  // Read with fs at run time (lib/pdf/font.ts), so the tracer cannot see it either.
  './assets/fonts/NotoNastaliqUrdu-Regular.ttf',
];
