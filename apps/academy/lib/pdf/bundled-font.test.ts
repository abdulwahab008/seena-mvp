// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUNDLED_FONT_PATH, checkGlyphCoverage, nastaliqFontFaceCss, parseCmapRanges, resolveNastaliqFont } from './font';

// The Urdu face used to be looked for on the machine only. Developers' laptops and the CI machine
// had it; the hosting platform did not, so production printed Urdu as empty boxes. The font now
// ships with the app (assets/fonts) and is the first place looked.
describe('the Urdu font that ships with the app', () => {
  const override = process.env.ACADEMY_NASTALIQ_FONT_PATH;
  afterEach(() => {
    if (override === undefined) delete process.env.ACADEMY_NASTALIQ_FONT_PATH;
    else process.env.ACADEMY_NASTALIQ_FONT_PATH = override;
  });

  it('is found without anything installed on the machine', () => {
    delete process.env.ACADEMY_NASTALIQ_FONT_PATH;
    const font = resolveNastaliqFont();
    expect(font?.path).toBe(BUNDLED_FONT_PATH);
    expect(font?.isCollection).toBe(false);
    expect(BUNDLED_FONT_PATH).toBe(join(process.cwd(), 'assets', 'fonts', 'NotoNastaliqUrdu-Regular.ttf'));
  });

  it('is the file named in assets/fonts/README.md', () => {
    const digest = createHash('sha256').update(readFileSync(BUNDLED_FONT_PATH)).digest('hex');
    expect(readFileSync(join(process.cwd(), 'assets', 'fonts', 'README.md'), 'utf8')).toContain(digest);
    expect(readFileSync(join(process.cwd(), 'assets', 'fonts', 'OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
  });

  it('can draw every character of ordinary school Urdu', () => {
    const ranges = parseCmapRanges(readFileSync(BUNDLED_FONT_PATH));
    const sample = [
      'اسکول کا نام',
      'طالب علم: محمد احمد ولد عبدالرحمٰن',
      'جماعت ہشتم، فریق الف',
      'فیس چالان برائے ماہِ اگست ۲۰۲۶ء',
      'اردو، ریاضی، اسلامیات، مطالعۂ پاکستان، سائنس، انگریزی',
      'ٹ ڈ ڑ ں ھ ہ ۃ ے ۓ ئ ؤ ژ گ چ پ',
      '۰۱۲۳۴۵۶۷۸۹',
      '، ؛ ؟ ٪',
    ];
    const coverage = checkGlyphCoverage(sample, ranges);
    expect(coverage.checkedCodepoints).toBeGreaterThan(50);
    expect(coverage.missing).toEqual([]);
  });

  it('is inlined into the document, so the PDF carries the exact bytes that were checked', () => {
    delete process.env.ACADEMY_NASTALIQ_FONT_PATH;
    const css = nastaliqFontFaceCss(resolveNastaliqFont());
    expect(css).toContain("font-family: 'Noto Nastaliq Urdu'");
    expect(css).toContain("url(data:font/ttf;base64,");
    expect(css).toContain("format('truetype')");
  });

  it('gives way to an explicit override', () => {
    process.env.ACADEMY_NASTALIQ_FONT_PATH = join(process.cwd(), 'assets', 'fonts', 'OFL.txt');
    expect(resolveNastaliqFont()?.path).toBe(process.env.ACADEMY_NASTALIQ_FONT_PATH);
    process.env.ACADEMY_NASTALIQ_FONT_PATH = '/nowhere/at/all.ttf';
    expect(resolveNastaliqFont()?.path).toBe(BUNDLED_FONT_PATH);
  });

  it('reads the file and its character map once, however many documents are printed', () => {
    delete process.env.ACADEMY_NASTALIQ_FONT_PATH;
    const first = resolveNastaliqFont()!;
    expect(resolveNastaliqFont()).toBe(first);
    expect(parseCmapRanges(first.bytes)).toBe(parseCmapRanges(first.bytes));
  });
});
