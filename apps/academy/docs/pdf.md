# How PDFs are made

Challans, report cards, certificates, payslips, ID cards, timetables, datesheets and printable
reports are all made the same way: a screen builds an HTML document, and `renderPdf()` in
`lib/pdf/render.ts` prints it with a headless browser. A browser is used because it is the only
renderer that joins Urdu letters correctly.

## The browser

| Where | Browser |
|---|---|
| Production (Vercel) | `@sparticuz/chromium`, driven by `playwright-core` |
| A developer's machine, CI end-to-end tests | The Chromium that Playwright installs (`pnpm exec playwright install chromium`) |
| Anywhere, to override | Set `ACADEMY_CHROMIUM_PATH` to a Chromium binary |

**One browser per server, shared.** The browser is started the first time a PDF is asked for, kept
while documents keep coming and closed after 30 seconds of quiet. Each document is printed on a new
page, closed afterwards. A payroll run of 100 payslips used to start 100 browsers; now it starts
one.

**A few at a time.** At most two documents are printed at once per server (set
`ACADEMY_PDF_CONCURRENCY` to change it, 1 to 8). The rest wait in line.

**A time limit.** A document that is not ready in 60 seconds is abandoned (240 seconds for a file of
many pages: a section's challans, a campus's ID cards, merged report cards, a printable report).
The person sees "PDF rendering is unavailable right now"; the server log says `RENDER_TIMEOUT`.

**A sealed page.** The page that prints a document runs no script and can reach nothing: no web
address, no internal address of the hosting platform, no file on the server. This matters because
certificate templates are HTML that a school writes. Everything a document needs (logo, photos,
signature, font) must be inside it as a `data:` address, which is what every builder already does.
A picture linked by web address will not appear.

## The Urdu font

`assets/fonts/NotoNastaliqUrdu-Regular.ttf` ships with the app and is the font every PDF uses for
Urdu. Before a document is printed, each Urdu character in it is looked up in the font; a missing
character stops the print with a clear error rather than producing an empty box.

The font used to be looked for on the machine only. Developers' laptops and CI had it installed;
the hosting platform did not. See `assets/fonts/README.md` for the version and licence.

## Which routes print, and their time limits

`pdf-routes.mjs` lists every page and API route whose code can reach the renderer. Two things
depend on it:

- The build ships the browser (about 66 MB) and the font with those routes only
  (`next.config.mjs`). It used to ship them with every route in the app.
- Each of those routes sets `export const maxDuration`: 60 seconds for one document, 300 for
  batches. The hosting platform's default is too short to start a browser.

**Adding a screen that prints a PDF:**

1. Build the HTML and call `renderPdf()`. Pass `{ timeoutMs: BATCH_RENDER_TIMEOUT_MS }` for a file
   of many pages.
2. Add `export const maxDuration = 60;` (or 300) to the `page.tsx` or `route.ts`.
3. Add the route to `PDF_ROUTES` in `pdf-routes.mjs`.

`lib/pdf/routes.test.ts` works the list out from the imports and fails, naming the route, if step
2 or 3 is forgotten.

## Upgrading the browser packages

`playwright-core` and `@sparticuz/chromium` are pinned to exact versions in `package.json` and must
be upgraded together: each `@sparticuz/chromium` release is one Chromium version, and each
`playwright-core` release speaks to a narrow range of them.

After changing either:

```bash
pnpm run test:pdf-production
```

This starts the production browser and prints real documents with it: Urdu with the bundled font,
eight documents through one browser, a page that tries to run script and to reach a server, and a
document that runs out of time. CI runs the same command on every pull request.

The production browser is not the same program as the one on a developer's machine. It runs as a
single process and, for example, stops entirely when a browser context is closed, which is why the
renderer closes pages and not contexts. Run the command above before trusting a change to
`lib/pdf/render.ts`.

## What still happens inside the request

A PDF is printed while the person waits, and the answer is the file. For one document that is a
fraction of a second. Batches are bounded: a challan file holds at most one class or section
(`MAX_CHALLANS_PER_FILE`), ID cards at most 500, and every batch route has the 300 second limit.

Printable reports (Reports → Export as PDF) already go through the background queue and arrive on
the Downloads page. Moving the other batches onto that queue is the next step if schools grow past
these bounds; nothing in the renderer would need to change.

### Payslips are printed once

A payslip is stored after it is printed, and each stored version remembers a hash of what it was
built from (`payslip.source_sha256`: the page sent to the browser plus the run's lock time). The
next request builds the same page, sees the same hash and serves the stored file; the browser is
not used. "Generate payslips" on a run that already has them therefore prints nothing, and its
answer says so (`printed: 0`).

A slip is printed again only when its figures or layout changed (that becomes the next version; the
earlier file is kept), when the stored file is missing, or when the stored file no longer matches
the hash in the ledger. Slips stored before this existed are printed once more on their first
request and then noted. The logic is in `lib/payroll/payslip-store.ts`.

## When a PDF fails

| What the person sees | Likely cause | Where to look |
|---|---|---|
| "PDF rendering is unavailable right now" (503) | The browser could not start, or the document timed out | Server log, lines starting `[pdf]` |
| "The Urdu font is missing characters…" (422) | A character the font cannot draw | The response lists the characters |
| A picture is missing from the PDF | It was linked by web address instead of being inlined | The HTML builder for that document |
