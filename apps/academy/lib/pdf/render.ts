/**
 * The house PDF seam. Established by FR-F15 (timetable print and export) as
 * lib/timetable-export/pdf.ts, moved here by FR-T01 (certificate template
 * designer) once a second, unrelated feature needed the same renderer and
 * the same Nastaliq machinery — the module was never timetable-specific,
 * only its address was. Callers own their own HTML; this owns the bytes.
 *
 * FR-F15: how a stored PDF file actually gets produced, and why this way.
 *
 * The ACs need real PDF bytes in a bucket behind a signed URL, so print
 * CSS alone (`@media print` + `@page`, no dependency at all) is not
 * sufficient on its own — it produces a correct printout but never a
 * stored file. Of the ways to produce the bytes:
 *
 *   * pdf-lib / @react-pdf/renderer / jsPDF draw text glyph-by-glyph from
 *     a font's cmap with no OpenType shaping. Nastaliq is almost entirely
 *     GSUB ligature substitution — Urdu rendered that way comes out as
 *     disconnected isolated forms, i.e. AC4 fails by construction. Each is
 *     also a new production dependency.
 *   * Headless Chromium shapes text with HarfBuzz, honours `@page { size:
 *     A4 portrait }` / `A3 landscape` natively, and subsets and embeds the
 *     Nastaliq face into the PDF it writes. Playwright already ships one
 *     for this repo's e2e suite, so this adds NO new package.
 *
 * Chromium therefore wins on correctness and on dependency weight at the
 * same time, and this module is deliberately the whole seam: FR-T09
 * (certificates) and FR-J09 (report cards) render their own HTML and call
 * renderPdf() — they will need the same Urdu shaping and the same paper
 * sizes.
 *
 * Production: @playwright/test is a devDependency, so on Vercel the
 * browser is @sparticuz/chromium driven by playwright-core (see
 * launchBrowser below). If no browser can be launched the export fails
 * loudly with RENDERER_UNAVAILABLE and the job records it; it never
 * silently returns something that is not a PDF.
 */
import type { Browser, BrowserContext, Page } from 'playwright-core';

/** Paper sizes any caller of this seam prints on, as CSS `@page size` names. */
export type PageFormat = 'A3' | 'A4' | 'A5' | 'Legal';

/**
 * A complete, self-contained print document: the HTML carries its own
 * `@page` rule and every asset inlined (fonts as data: URIs, images as
 * data: URIs), because the renderer loads it with setContent() and no
 * network. pageFormat/landscape restate what the stylesheet already says,
 * for callers that want to record or display it.
 */
export type PrintDocument = { html: string; pageFormat: PageFormat; landscape: boolean };

export type RenderOptions = {
  /** How long one document may take before the render is abandoned. Default: one minute. */
  timeoutMs?: number;
};

/** One document: a challan, a certificate, a report card. */
export const RENDER_TIMEOUT_MS = 60_000;
/** One file of many pages: a section's challans, a campus's ID cards. For routes with maxDuration = 300. */
export const BATCH_RENDER_TIMEOUT_MS = 240_000;

export class RendererUnavailableError extends Error {
  constructor(cause: unknown) {
    super('RENDERER_UNAVAILABLE');
    this.cause = cause;
  }

  /** The first line of why Chromium would not start, short enough to show a signed-in user. */
  get reason(): string {
    const text = this.cause instanceof Error ? this.cause.message : String(this.cause);
    return text.split('\n')[0]!.slice(0, 300);
  }
}

/**
 * A document that was not ready in time. It is a kind of "renderer unavailable" on purpose: every
 * caller already answers that with "PDF rendering is unavailable right now", which is the right
 * thing to tell the person, and the server log carries the real reason.
 */
export class RenderTimeoutError extends RendererUnavailableError {
  constructor(timeoutMs: number) {
    super(new Error(`RENDER_TIMEOUT: the document was not ready after ${Math.round(timeoutMs / 1000)} seconds`));
  }
}

// Vercel functions have no Chromium of their own (@playwright/test is a devDependency and its
// browser download never reaches the deployment), so there the browser comes from
// @sparticuz/chromium, a Chromium build packaged for serverless. Locally and in CI the browser
// Playwright already installed is used, or ACADEMY_CHROMIUM_PATH when set.
async function launchBrowser(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  if (process.env.VERCEL && !process.env.ACADEMY_CHROMIUM_PATH) {
    const serverless = (await import('@sparticuz/chromium')).default;
    return chromium.launch({ executablePath: await serverless.executablePath(), args: serverless.args, headless: true });
  }
  if (process.env.ACADEMY_CHROMIUM_PATH) {
    return chromium.launch({ executablePath: process.env.ACADEMY_CHROMIUM_PATH });
  }
  try {
    return await chromium.launch();
  } catch (error) {
    // A local Playwright installation can include the full browser without
    // the separate headless shell. Only retry that missing-binary case.
    if (!(error instanceof Error) || !error.message.includes("Executable doesn't exist")) throw error;
    return chromium.launch({ channel: 'chromium', headless: true });
  }
}

/**
 * One browser per server instance, shared by every render.
 *
 * Starting Chromium costs far more than printing a page (on the hosting platform it is unpacked
 * first, a second or more), and the old renderer started one for every document: a payroll run of
 * a hundred payslips started a hundred browsers. Now the browser is started on first use, kept
 * while documents keep coming, and closed after half a minute of quiet.
 *
 * Inside it there is one sealed browser context (see sealedContext below), and every document is
 * printed on a new page of that context, closed when the document is done. A context per document
 * would be the more obvious shape, but the serverless Chromium runs as a single process and dies
 * when a context is closed; closing a page it survives. lib/pdf/render-browser.test.ts runs against
 * both browsers (`pnpm run test:pdf-production` for the serverless one), which is how that was found.
 *
 * At most a few documents are printed at once (ACADEMY_PDF_CONCURRENCY, default 2); the rest wait
 * their turn, which keeps memory flat when forty parents download a challan in the same minute.
 *
 * The state lives on globalThis because the app's routes are bundled separately and each bundle
 * would otherwise get a browser of its own.
 */
type Shared = { browser: Browser; context: BrowserContext };
type Pool = {
  shared: Promise<Shared> | null;
  active: number;
  waiting: Array<() => void>;
  idle: ReturnType<typeof setTimeout> | null;
  launches: number;
};
const POOL_KEY = Symbol.for('academy.pdf.pool');
const pool: Pool = ((globalThis as Record<symbol, unknown>)[POOL_KEY] as Pool | undefined) ??
  ((globalThis as Record<symbol, unknown>)[POOL_KEY] = { shared: null, active: 0, waiting: [], idle: null, launches: 0 } satisfies Pool);

const IDLE_CLOSE_MS = 30_000;
const PAGE_CLOSE_MS = 5_000;

function maxConcurrent(): number {
  const n = Number(process.env.ACADEMY_PDF_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 8 ? n : 2;
}

function acquire(): Promise<void> {
  if (pool.idle) {
    clearTimeout(pool.idle);
    pool.idle = null;
  }
  if (pool.active < maxConcurrent()) {
    pool.active += 1;
    return Promise.resolve();
  }
  // release() hands its place straight to the next in line.
  return new Promise((resolve) => pool.waiting.push(resolve));
}

function release(): void {
  const next = pool.waiting.shift();
  if (next) return next();
  pool.active -= 1;
  if (pool.active > 0) return;
  pool.idle = setTimeout(() => {
    pool.idle = null;
    if (pool.active === 0) void closePdfBrowser();
  }, IDLE_CLOSE_MS);
  // Never the reason a process stays alive.
  pool.idle.unref?.();
}

/**
 * The one context every document is printed in.
 *
 * Some of what is printed is written by a school (certificate templates are HTML a principal
 * types). So the pages that print it run no script and can reach nothing: not the internet, not
 * the hosting platform's own internal addresses, not a file on the server. A document that needs
 * a picture or a font carries it inline, as the PrintDocument contract has always said. With no
 * script and no network a document has no way to leave anything behind for the next one, which is
 * what makes it safe for documents to share the context.
 */
async function sealedContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.abort('blockedbyclient'));
  return context;
}

async function sharedContext(): Promise<BrowserContext> {
  if (pool.shared) {
    const existing = await pool.shared.catch(() => null);
    if (existing?.browser.isConnected()) return existing.context;
    pool.shared = null;
  }
  const starting = (async (): Promise<Shared> => {
    const browser = await launchBrowser();
    try {
      return { browser, context: await sealedContext(browser) };
    } catch (cause) {
      await browser.close().catch(() => undefined);
      throw cause;
    }
  })();
  pool.shared = starting;
  pool.launches += 1;
  try {
    const shared = await starting;
    shared.browser.on('disconnected', () => {
      if (pool.shared === starting) pool.shared = null;
    });
    return shared.context;
  } catch (cause) {
    if (pool.shared === starting) pool.shared = null;
    throw cause;
  }
}

/** Closes the shared browser. The next render starts a new one. Used by the idle timer and by tests. */
export async function closePdfBrowser(): Promise<void> {
  const current = pool.shared;
  pool.shared = null;
  if (pool.idle) {
    clearTimeout(pool.idle);
    pool.idle = null;
  }
  if (!current) return;
  const shared = await current.catch(() => null);
  await shared?.browser.close().catch(() => undefined);
}

/** How many times a browser has been started in this process, and how many renders are running or waiting. */
export function pdfPoolStats(): { launches: number; active: number; waiting: number } {
  return { launches: pool.launches, active: pool.active, waiting: pool.waiting.length };
}

/** Closes a document's page. A page that will not close is still busy with a document nobody is waiting for, so the browser goes with it. */
async function discard(page: Page | undefined): Promise<void> {
  if (!page) return;
  let closed = false;
  const settle = () => {
    closed = true;
  };
  await Promise.race([
    page.close().then(settle, settle),
    new Promise<void>((resolve) => setTimeout(resolve, PAGE_CLOSE_MS).unref?.()),
  ]);
  if (!closed) await closePdfBrowser();
}

/** The browser died under a document: the host reclaimed its memory, or another document's page would not close. */
function browserGone(e: unknown): boolean {
  return e instanceof Error && !(e instanceof RendererUnavailableError) && /has been closed|Target closed|Browser closed|Connection closed/i.test(e.message);
}

async function printOnce(doc: PrintDocument, timeoutMs: number): Promise<Buffer> {
  let context: BrowserContext;
  try {
    context = await sharedContext();
  } catch (cause) {
    // Callers answer with a plain 503; the reason belongs in the server log, or a failure on
    // Vercel (a Node version the serverless Chromium does not support, a missing binary) is invisible.
    console.error('[pdf] could not start Chromium:', cause instanceof Error ? cause.message : cause);
    throw new RendererUnavailableError(cause);
  }

  let page: Page | undefined;
  let abandoned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async () => {
      const opened = await context.newPage();
      page = opened;
      if (abandoned) {
        void discard(opened);
        throw new RenderTimeoutError(timeoutMs);
      }
      // A refresh can start a navigation while Chrome is preparing print, even with
      // scripting off. Keep offline mode and request interception on for every page.
      const printable = doc.html.replace(/<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi,
        (tag) => /\bhttp-equiv\s*=\s*["']?refresh\b/i.test(tag) ? '' : tag);
      await opened.setContent(printable, { waitUntil: 'load', timeout: timeoutMs });
      // preferCSSPageSize makes the document's own `@page { size: ... }` rule
      // authoritative, so paper size lives in one place (the stylesheet) and
      // a screen preview of the same HTML paginates identically.
      return opened.pdf({ printBackground: true, preferCSSPageSize: true });
    })();
    // If the clock wins, closing the page below ends the work; its rejection is expected.
    work.catch(() => undefined);
    const clock = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new RenderTimeoutError(timeoutMs)), timeoutMs);
    });
    return await Promise.race([work, clock]);
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') throw new RenderTimeoutError(timeoutMs);
    throw e;
  } finally {
    abandoned = true;
    clearTimeout(timer);
    await discard(page);
  }
}

export async function renderPdf(doc: PrintDocument, options: RenderOptions = {}): Promise<Buffer> {
  const timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;
  await acquire();
  try {
    try {
      return await printOnce(doc, timeoutMs);
    } catch (e) {
      if (!browserGone(e)) throw e;
      // Start a new browser and print the document again, once. A second failure is the answer.
      await closePdfBrowser();
      return await printOnce(doc, timeoutMs);
    }
  } catch (e) {
    if (e instanceof RenderTimeoutError) console.error('[pdf]', e.reason);
    throw e;
  } finally {
    release();
  }
}

/**
 * Page count read back off the produced bytes rather than assumed from the
 * sheet count — AC1/AC2 are about what the file actually contains. Skia
 * (Chromium's PDF writer) emits page objects uncompressed, so the page
 * tree is readable without a full PDF parser.
 */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString('latin1');
  const matches = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return matches ? matches.length : 0;
}

/**
 * FR-J09. Rewrite the document's CreationDate/ModDate to a fixed instant.
 *
 * Two renders of one identical document differ in exactly two places —
 * Chromium writes wall-clock time into `/CreationDate` and `/ModDate` and
 * nothing else varies (verified byte-for-byte against Skia/PDF m151). That
 * is enough to make a report card's digest unreproducible, which would in
 * turn make the checksum on its register a statement about a moment rather
 * than about a document.
 *
 * Substitution is length-preserving, so every byte offset in the xref table
 * stays valid: `D:YYYYMMDDHHMMSS+00'00'` is a fixed 23 characters for any
 * date this function can be given. The length is re-checked anyway and a
 * mismatch leaves the bytes alone — a future renderer that writes a
 * different date format should cost reproducibility, never a corrupt file.
 */
export function stampPdfTimestamps(bytes: Uint8Array, at: Date): Uint8Array {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const stamp =
    `D:${p(at.getUTCFullYear(), 4)}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}` +
    `${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}+00'00'`;

  const text = Buffer.from(bytes).toString('latin1');
  const rewritten = text.replace(/\/(CreationDate|ModDate) \(([^)]*)\)/g, (match, key: string, existing: string) =>
    existing.length === stamp.length ? `/${key} (${stamp})` : match,
  );
  return new Uint8Array(Buffer.from(rewritten, 'latin1'));
}

export function isPdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
}

/** Every font BaseFont name embedded in the document, subset prefix stripped. */
export function embeddedFontNames(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes).toString('latin1');
  const names = new Set<string>();
  for (const match of text.matchAll(/\/BaseFont\s*\/([A-Za-z0-9+,.\-_]+)/g)) {
    names.add(match[1]!.replace(/^[A-Z]{6}\+/, ''));
  }
  return [...names];
}
