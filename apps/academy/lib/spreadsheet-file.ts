import { parseCsv } from '@/lib/student-import';

export const OLD_EXCEL_MESSAGE = 'This is an old Excel file (.xls). Open it in Excel, choose File > Save As, pick "Excel Workbook (.xlsx)" or CSV, and upload that file.';
export const UNREADABLE_EXCEL_MESSAGE = 'This Excel file could not be read. Save it again as "Excel Workbook (.xlsx)" or as CSV, and upload that file.';

/** What a file input offers when an upload takes a CSV file or an Excel workbook. */
export const SHEET_ACCEPT = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files inside a zip, read from its central directory. */
async function unzip(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  let end = bytes.length - 22;
  while (end >= 0 && u32(bytes, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');

  const files = new Map<string, string>();
  const text = new TextDecoder();
  let at = u32(bytes, end + 16);
  for (let i = u16(bytes, end + 10); i > 0 && u32(bytes, at) === 0x02014b50; i--) {
    const method = u16(bytes, at + 10);
    const size = u32(bytes, at + 20);
    const nameLength = u16(bytes, at + 28);
    const local = u32(bytes, at + 42);
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (!wanted(name)) continue;
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const data = bytes.subarray(start, start + size);
    files.set(name, text.decode(method === 0 ? data : await inflate(data)));
  }
  return files;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ENTITIES[n]!)
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex: string, code: string) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
    .replace(/_x000D_/g, '');

/** All the text of a string item: its runs joined, without the phonetic guide Excel keeps beside them. */
const textOf = (xml: string) => [...xml.replace(/<rPh[\s>][\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1]!)).join('');

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

// Excel's built-in date and time formats; a custom format is a date when it has a day, month or year letter.
const BUILT_IN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function dateStyles(styles: string | undefined): Set<number> {
  const result = new Set<number>();
  if (!styles) return result;
  const custom = new Set<number>();
  for (const m of styles.matchAll(/<numFmt\s[^>]*>/g)) {
    const code = unescapeXml(attr(m[0], 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if (/[dmy]/i.test(code)) custom.add(Number(attr(m[0], 'numFmtId')));
  }
  const xfs = /<cellXfs[\s>][\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '';
  [...xfs.matchAll(/<xf\s[^>]*>/g)].forEach((m, i) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    if (BUILT_IN_DATE_FORMATS.has(id) || custom.has(id)) result.add(i);
  });
  return result;
}

/** Excel keeps a date as the number of days since 30 December 1899 (or 1 January 1904 in old Mac workbooks). */
function serialToIsoDate(serial: number, date1904: boolean): string {
  const ms = Math.round((serial + (date1904 ? 1462 : 0) - 25569) * 86_400_000);
  return new Date(ms).toISOString().slice(0, 10);
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

/**
 * The first sheet of an Excel workbook as rows of text, the shape parseCsv gives. A date cell comes out
 * as 2016-04-25, so the day and the month cannot be swapped the way they can in a typed 4/12/2016.
 */
export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const files = await unzip(bytes, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const workbook = files.get('xl/workbook.xml') ?? '';
  const firstSheetId = attr(/<sheet\s[^>]*>/.exec(workbook)?.[0] ?? '', 'r:id');
  const rel = [...(files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*>/g)].find((m) => attr(m[0], 'Id') === firstSheetId);
  const target = rel ? attr(rel[0], 'Target')!.replace(/^\/?(xl\/)?/, 'xl/') : 'xl/worksheets/sheet1.xml';
  const sheet = files.get(target);
  if (sheet === undefined) throw new Error('no sheet');

  const strings = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => textOf(m[1] ?? ''));
  const dates = dateStyles(files.get('xl/styles.xml'));
  const date1904 = /<workbookPr\s[^>]*date1904="(1|true)"/.test(workbook);

  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNo = Number(attr(rowMatch[1] ?? '', 'r') ?? rows.length + 1);
    while (rows.length < rowNo - 1) rows.push([]);
    const cells: string[] = [];
    for (const c of (rowMatch[2] ?? '').matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = c[1] ?? '';
      const ref = attr(tag, 'r');
      const at = ref ? columnIndex(ref) : cells.length;
      const type = attr(tag, 't');
      const raw = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '';
      let value: string;
      if (type === 's') value = strings[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = textOf(c[2] ?? '');
      else if (type === 'str' || type === 'e') value = unescapeXml(raw);
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (raw !== '' && dates.has(Number(attr(tag, 's') ?? -1)) && Number.isFinite(Number(raw))) value = serialToIsoDate(Number(raw), date1904);
      // A long number such as a CNIC is stored as 3.5202E+12; write it out in full.
      else value = /e/i.test(raw) && Number.isFinite(Number(raw)) ? String(Number(raw)) : raw;
      while (cells.length < at) cells.push('');
      cells[at] = value;
    }
    rows.push(cells);
  }
  while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c.trim() === '')) rows.pop();
  return rows;
}

/** Reads an uploaded CSV file or Excel workbook into rows of text. */
export async function readSheetFile(file: File): Promise<{ error: string } | { error: null; matrix: string[][] }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return { error: OLD_EXCEL_MESSAGE };
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      return { error: null, matrix: await readXlsx(bytes) };
    } catch {
      return { error: UNREADABLE_EXCEL_MESSAGE };
    }
  }
  return { error: null, matrix: parseCsv(new TextDecoder().decode(bytes)) };
}
