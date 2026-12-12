// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The house rules for screens, checked against the source (audit UX-07, UX-08, UX-09).
 *
 * The app has no lint step, so the patterns that were cleaned out are kept out here: each test
 * reads every screen and fails with the file and line of anything that has come back. The
 * message says what to use instead.
 */

const ROOT = path.resolve(__dirname, '..');

function sources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(full));
    else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) found.push(full);
  }
  return found;
}

const files = [...sources(path.join(ROOT, 'app')), ...sources(path.join(ROOT, 'components'))].map((file) => ({
  name: path.relative(ROOT, file),
  text: readFileSync(file, 'utf8'),
}));

/** Every line that matches, as "file:line", skipping comment lines. */
function hits(pattern: RegExp, keep: (line: string, file: string) => boolean = () => true): string[] {
  const found: string[] = [];
  for (const { name, text } of files) {
    text.split('\n').forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
      if (pattern.test(line) && keep(line, name)) found.push(`${name}:${i + 1}`);
    });
  }
  return found;
}

describe('screens follow the house rules', () => {
  it('reads the screens it is checking', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it("says things in the app's own messages, never the browser's alert box", () => {
    // Use toast.error / toast.success from 'sonner', or an <Alert> on the page.
    expect(hits(/(^|[^.\w])alert\(/)).toEqual([]);
  });

  it('writes numbers the same on the server and in the browser', () => {
    // .toLocaleString() with no language follows the device, so the page the server wrote and
    // the page the browser redraws can disagree. Use formatPkr for money, or pass 'en-PK'.
    expect(hits(/\.toLocaleString\(\)/)).toEqual([]);
  });

  it('writes money with the shared formatter', () => {
    // Use formatPkr / formatRupees / formatPkrCompact from '@/lib/format-money'.
    expect(hits(/PKR\s*\$?\{[^}]*\/ ?100\)?\.toLocaleString\(/)).toEqual([]);
    expect(hits(/\/ ?100\)\.toLocaleString\(/)).toEqual([]);
  });

  it('colours a main button with the brand colour, not a brighter blue of its own', () => {
    // Use <Button> (or bg-primary text-primary-foreground hover:bg-primary/90).
    expect(hits(/\bbg-(indigo|blue)-600\b(?!\/)/, (line) => line.includes('text-white'))).toEqual([]);
  });

  it('applies a filter bar as it is changed', () => {
    // Every <form method="get"> is a filter bar and carries <AutoSubmit />, except the two that
    // are actions in disguise: printing admit cards, and copying criteria into a draft.
    const exempt = new Set(['app/(app)/exams/datesheet/page.tsx#/api/exams/admit-cards', 'app/(app)/staff/appraisals/cycles/[cycleId]/page.tsx#copyFrom', 'components/ui/auto-submit.tsx#']);
    const missing: string[] = [];
    for (const { name, text } of files) {
      for (const match of text.matchAll(/<form\b[^>]*method="(?:get|GET)"[^>]*>/g)) {
        const end = text.indexOf('</form>', match.index);
        const whole = text.slice(match.index, end);
        if (whole.includes('<AutoSubmit')) continue;
        const marker = whole.includes('/api/exams/admit-cards') ? '/api/exams/admit-cards' : whole.includes('name="copyFrom"') ? 'copyFrom' : '';
        if (exempt.has(`${name}#${marker}`)) continue;
        missing.push(`${name}:${text.slice(0, match.index).split('\n').length}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('pages a list instead of cutting it at a fixed number', () => {
    // A list read with .limit(200) shows the latest 200 and hides the rest, and its counts and
    // totals cover only those. A list is paged with readPage() and <Pager> (lib/supabase/read-page.ts),
    // or read to the end with allRows() when it must be complete; a count is asked of the database.
    // A short "latest few" card (.limit(20)) is fine.
    const code: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) code.push(full);
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(path.join(ROOT, dir));
    const cut: string[] = [];
    for (const file of code) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
          if ([...line.matchAll(/\.limit\((\d+)\)/g)].some((m) => Number(m[1]) >= 100)) cut.push(`${path.relative(ROOT, file)}:${i + 1}`);
        });
    }
    expect(cut).toEqual([]);
  });

  it('says so when a short panel shows only its latest rows', () => {
    // A panel that reads its newest few rows (.limit(30)) shows the line "The latest 30 … are shown"
    // once it is full (<LatestOnly>, components/ui/list-controls.tsx), so nobody takes it for the whole
    // history (audit UX-07). A queue or a register is read in full or paged instead. A read that is
    // not a list on screen says what it is in a comment just above it: "Lookup" (a type-ahead, a
    // single row by key) or "Preview" (a dashboard card that links to the full list or counts it), or
    // names <LatestOnly> when the line is drawn by the component the rows are handed to.
    const code: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) code.push(full);
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(path.join(ROOT, dir));
    const unsaid: string[] = [];
    for (const file of code) {
      const text = readFileSync(file, 'utf8');
      if (/LatestOnly/.test(text)) continue;
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (line.trim().startsWith('//')) return;
        const short = [...line.matchAll(/\.limit\((\d+)\)/g)].some((m) => Number(m[1]) >= 3 && Number(m[1]) < 100);
        if (!short) return;
        const above = lines.slice(Math.max(0, i - 8), i + 1).join('\n');
        if (/\/\/.*\b(Lookup|Preview|LatestOnly)\b/.test(above)) return;
        unsaid.push(`${path.relative(ROOT, file)}:${i + 1}`);
      });
    }
    expect(unsaid).toEqual([]);
  });

  it('colours every screen with the tokens, not raw palette classes', () => {
    // text-success, bg-destructive-muted, border-border... follow the theme; text-emerald-700 or
    // bg-rose-50 do not, and drift from screen to screen. A dimmed backdrop (bg-black/50), the
    // always-dark sidebar's white text and a receipt printed in black are not palette colours.
    const tokensOnly = (_line: string, file: string) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx');
    const RAW = /(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border(?:-[trblxy])?|ring|divide|from|via|to|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;
    expect(hits(RAW, tokensOnly)).toEqual([]);
  });

  it('builds a list with the shared Table', () => {
    // <Table>, <TableHead>, <TableCell>... give every list the same spacing, header style and row
    // hover (components/ui/table.tsx), so a hand-built <table> is drift. The files named here are
    // not lists and keep their own markup: grids, timetables and calendars, and printed sheets.
    const KEEP = [
      'app/(app)/academic-setup/timetable/timetable-grid.tsx',
      'app/(app)/academic-setup/curriculum/periods-table.tsx',
      'app/(app)/exams/seating/page.tsx',
      'app/(app)/hostel/mess/menu-editor.tsx',
      'app/(app)/homework/section-load-calendar.tsx',
      'app/(app)/my-timetable/page.tsx',
      'app/(app)/transport/routes/[routeId]/sheet/page.tsx',
      'app/portal/fees/challan-actions-client.tsx',
      'components/section-week.tsx',
      'components/subject-trend-chart.tsx',
      'components/ui/table.tsx',
    ];
    const lists = (_line: string, file: string) => !KEEP.includes(file) && !/\.test\.tsx?$/.test(file);
    expect(hits(/<(?:table|thead|tbody|tr|th|td)[\s>]/, lists)).toEqual([]);
  });

  it('says whose GR number it is before a form is sent', () => {
    // A box for a student's GR number is <StudentGrInput> (or type 'student' in a SpecForm), which
    // names the student as the number is typed. A plain text box would let a mistyped number reach
    // the save and come back as "No student has that GR number". Staff screens only: the parent
    // forms (claim a child, link a child) ask for the number as proof and must never name anyone.
    const staff = (_line: string, file: string) => file.startsWith('app/(app)/');
    expect(hits(/<Input\b[^>]*register\('(grNumber|keepGr|removeGr)'/, staff)).toEqual([]);
    expect(hits(/name: 'grNumber', label: '[^']*'(?![^}]*(type: 'student'|student: true))/, staff)).toEqual([]);
  });
});
