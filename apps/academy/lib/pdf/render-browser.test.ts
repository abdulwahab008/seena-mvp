// @vitest-environment node
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TaskContext } from 'vitest';
import { NASTALIQ_FONT_FAMILY, nastaliqFontFaceCss, resolveNastaliqFont } from './font';
import {
  RenderTimeoutError,
  RendererUnavailableError,
  closePdfBrowser,
  embeddedFontNames,
  isPdf,
  pdfPageCount,
  pdfPoolStats,
  renderPdf,
  type PrintDocument,
} from './render';

// These run against a real browser: whichever one renderPdf() would start on this machine.
//
//   pnpm exec vitest run lib/pdf/render-browser.test.ts            the locally installed browser
//   pnpm run test:pdf-production                                   the pair production runs
//                                                                  (playwright-core + @sparticuz/chromium)
//
// Without a browser they are skipped, unless ACADEMY_REQUIRE_PDF=1 says one must be there: that is
// how CI proves the production pair still works after either package is upgraded.
const REQUIRED = process.env.ACADEMY_REQUIRE_PDF === '1';

const page = (body: string, head = ''): PrintDocument => ({
  html: `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A4 portrait; margin: 12mm } body { font-family: sans-serif }</style>${head}</head><body>${body}</body></html>`,
  pageFormat: 'A4',
  landscape: false,
});

let available = true;
const needsBrowser = (ctx: TaskContext) => {
  if (!available) ctx.skip();
};

beforeAll(async () => {
  try {
    await renderPdf(page('<p>ready</p>'));
  } catch (e) {
    if (!(e instanceof RendererUnavailableError)) throw e;
    available = false;
    if (REQUIRED) throw new Error(`A PDF browser is required for this run and could not be started: ${e.reason}`);
    console.warn('Chromium unavailable: skipping the real-browser renderer checks');
  }
}, 180_000);

afterAll(() => closePdfBrowser());

describe('printing with a real browser', () => {
  it('prints Urdu in the Nastaliq face that ships with the app', async (ctx) => {
    needsBrowser(ctx);
    const font = resolveNastaliqFont();
    expect(font, 'the bundled font').not.toBeNull();
    const pdf = await renderPdf(
      page(
        `<h1>School Leaving Certificate</h1><p dir="rtl" style="font-family: '${NASTALIQ_FONT_FAMILY}'; font-size: 18pt">اسکول کا نام: جماعت ہشتم، فریق الف</p>`,
        `<style>${nastaliqFontFaceCss(font)}</style>`,
      ),
    );
    expect(isPdf(pdf)).toBe(true);
    expect(pdfPageCount(pdf)).toBe(1);
    expect(embeddedFontNames(pdf).some((name) => name.startsWith('NotoNastaliqUrdu'))).toBe(true);
  }, 120_000);

  it('uses one browser for many documents, a few at a time', async (ctx) => {
    needsBrowser(ctx);
    const before = pdfPoolStats();
    const limit = Number(process.env.ACADEMY_PDF_CONCURRENCY) || 2;
    const jobs = Array.from({ length: 8 }, (_, i) => renderPdf(page(`<p>Document ${i + 1}</p>`)));
    // Counted before any of them has had a chance to finish.
    expect(pdfPoolStats().active).toBe(limit);
    expect(pdfPoolStats().waiting).toBe(8 - limit);
    const pdfs = await Promise.all(jobs);
    expect(pdfs.every((pdf) => isPdf(pdf))).toBe(true);
    const after = pdfPoolStats();
    expect(after.launches).toBe(before.launches);
    expect(after.active).toBe(0);
    expect(after.waiting).toBe(0);
  }, 120_000);

  it('runs no script in the document', async (ctx) => {
    needsBrowser(ctx);
    // If this ran, the document would be five pages long.
    const script = `<script>document.body.innerHTML = '<div style="break-after: page">x</div>'.repeat(5);</script>`;
    const pdf = await renderPdf(page(`<p>One page.</p>${script}<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="document.body.innerHTML = '<div style=\\'break-after: page\\'>x</div>'.repeat(5)">`));
    expect(pdfPageCount(pdf)).toBe(1);
  }, 120_000);

  describe('with a server it must not reach', () => {
    let server: Server;
    let origin = '';
    const hits: string[] = [];

    beforeAll(async () => {
      server = createServer((request, response) => {
        hits.push(request.url ?? '');
        response.writeHead(200, { 'content-type': 'text/css' });
        response.end('body { color: red }');
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }));

    it('reaches nothing outside the document: no address on the network, internal or not', async (ctx) => {
      needsBrowser(ctx);
      // The counter works: this request is seen.
      await fetch(`${origin}/from-the-test`);
      expect(hits).toEqual(['/from-the-test']);
      hits.length = 0;

      const pdf = await renderPdf(
        page(
          `<p>Sealed.</p>
           <img src="${origin}/image.png">
           <iframe src="${origin}/frame"></iframe>
           <object data="${origin}/object"></object>
           <div style="background: url(${origin}/background.png)">x</div>
           <script src="${origin}/script.js"></script>
           <script>fetch('${origin}/fetch'); new Image().src = '${origin}/beacon';</script>`,
          `<link rel="stylesheet" href="${origin}/style.css">
           <style>@import url('${origin}/import.css'); @font-face { font-family: x; src: url(${origin}/font.ttf) } p { font-family: x }</style>
           <meta http-equiv="refresh" content="0; url=${origin}/refresh">`,
        ),
      );
      expect(isPdf(pdf)).toBe(true);
      await new Promise((done) => setTimeout(done, 300));
      expect(hits).toEqual([]);
    }, 120_000);
  });

  it('abandons a document that is not ready in time, and is ready for the next one', async (ctx) => {
    needsBrowser(ctx);
    const slow = renderPdf(page('<p>too slow</p>'.repeat(2000)), { timeoutMs: 1 });
    await expect(slow).rejects.toBeInstanceOf(RenderTimeoutError);
    // Every caller already handles this as "PDF rendering is unavailable right now".
    await expect(renderPdf(page('<p>x</p>'), { timeoutMs: 1 })).rejects.toBeInstanceOf(RendererUnavailableError);
    expect(pdfPoolStats().active).toBe(0);
    expect(isPdf(await renderPdf(page('<p>next</p>')))).toBe(true);
  }, 120_000);

  it('starts a new browser when the shared one has gone', async (ctx) => {
    needsBrowser(ctx);
    const before = pdfPoolStats().launches;
    await closePdfBrowser();
    expect(isPdf(await renderPdf(page('<p>again</p>')))).toBe(true);
    expect(pdfPoolStats().launches).toBe(before + 1);
  }, 120_000);
});
