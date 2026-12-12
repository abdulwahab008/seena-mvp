import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createDeflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';
import { crc32 } from '@/lib/xlsx/writer';

/**
 * FR-A19: the pure parts of a tenant data export — CSV serialisation with a UTF-8 BOM,
 * the manifest, the README and the ZIP container. Nothing here touches the database.
 *
 * Audit HR-16: the archive has two folders. data/ holds every table of the school's records,
 * the rows as stored, so every id resolves inside the archive. readable/ holds files for
 * people, with names in place of ids. README.txt says which is which and what is left out.
 *
 * Why the BOM: Excel on Windows is what school offices run, and it mis-renders Urdu in a
 * UTF-8 CSV that lacks the three-byte EF BB BF marker. It is the cheapest line in the whole
 * feature and the difference between an export that works and a support ticket.
 */

export const UTF8_BOM = '﻿';

/**
 * Lossless, because the point of the file is that the school owns its records: numbers,
 * booleans, dates and Urdu text come out exactly as stored, and an empty text ("") is told
 * apart from no value (an empty cell), so the file loads back as it was. The only change is defusing a
 * text cell that a spreadsheet would run as a formula (leading = or @, or a leading + or -
 * unless the whole cell is one plain number): that gets a leading apostrophe. Checking only the
 * character after the sign was not enough: "-1+HYPERLINK(...)" starts like a number and is a
 * formula.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  // An empty text is written "" so that it reads back as empty text, not as no value.
  if (value === '') return '""';
  let s: string;
  if (typeof value === 'string') {
    s = value;
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s))) s = `'${s}`;
  } else if (typeof value === 'object') {
    s = JSON.stringify(value);
  } else {
    s = String(value);
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',') + '\r\n';
}

/** Header first (so an empty table still has its columns), then the rows in column order. */
export function csvChunk(columns: readonly string[], rows: readonly Record<string, unknown>[], withHeader: boolean): string {
  return (withHeader ? csvLine(columns) : '') + rows.map((r) => csvLine(columns.map((c) => r[c]))).join('');
}

export type ExportFolder = 'data' | 'readable';
export type ManifestFile = { file: string; table: string; folder: ExportFolder; title: string | null; rows: number; bytes: number };
export type NotIncluded = { table: string; reason: string };

/** One uploaded file in a part: files/<bucket>/<path> inside files-<part>.zip. */
export type UploadedFile = { file: string; part: number; bytes: number; sha256: string; tables: string[] };
/** A file a record names that is not in any part, and why. */
export type FileLeftOut = { bucket: string; path: string; tables: string[]; reason: 'not_in_storage' | 'changed_during_export' };
export type FilePartSummary = { file: string; part: number; files: number; bytes: number; sha256: string };
export type BucketLeftOut = { bucket: string; reason: string };
/**
 * Audit HR-16: uploaded files travel beside the records, in parts of about 200 MB
 * (files-1.zip, files-2.zip, ...), so no single file of gigabytes is ever built in memory.
 */
export type UploadedFiles = {
  parts: FilePartSummary[];
  files: UploadedFile[];
  /** Files a record names that are not in any part: gone from storage, or changed while the export ran. */
  not_included: FileLeftOut[];
  /** Stores whose files are never exported: exports and job files, which can be made again. */
  buckets_left_out: BucketLeftOut[];
  total_files: number;
  total_bytes: number;
};

export const NO_UPLOADED_FILES: UploadedFiles = { parts: [], files: [], not_included: [], buckets_left_out: [], total_files: 0, total_bytes: 0 };

/** The name of a part beside the records archive. */
export function partFileName(part: number): string {
  return `files-${part}.zip`;
}

export type Manifest = {
  format: 'seena-tenant-export/3';
  encoding: 'utf-8-bom';
  request_id: string;
  tenant_id: string;
  requested_by: string;
  generated_at: string;
  files: ManifestFile[];
  /** Rows in data/, the records themselves. The readable files repeat some of them and are not counted. */
  total_rows: number;
  /** Tables of school records that held no row for this school: listed, with no file. */
  empty_tables: string[];
  /** Tables that are never exported, and why. */
  not_included: NotIncluded[];
  uploaded_files: UploadedFiles;
};

export function buildManifest(input: {
  requestId: string;
  tenantId: string;
  requestedBy: string;
  generatedAt: Date;
  files: ManifestFile[];
  emptyTables?: string[];
  notIncluded?: NotIncluded[];
  uploadedFiles?: UploadedFiles;
}): Manifest {
  return {
    format: 'seena-tenant-export/3',
    encoding: 'utf-8-bom',
    request_id: input.requestId,
    tenant_id: input.tenantId,
    requested_by: input.requestedBy,
    generated_at: input.generatedAt.toISOString(),
    files: input.files,
    total_rows: input.files.filter((f) => f.folder === 'data').reduce((s, f) => s + f.rows, 0),
    empty_tables: [...(input.emptyTables ?? [])].sort(),
    not_included: [...(input.notIncluded ?? [])].sort((a, b) => a.reason.localeCompare(b.reason) || a.table.localeCompare(b.table)),
    uploaded_files: input.uploadedFiles ?? NO_UPLOADED_FILES,
  };
}

/** A size for people: 1.2 MB, 340 KB. */
export function readableBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function rowCountsByFile(manifest: Manifest): Record<string, number> {
  return Object.fromEntries(manifest.files.map((f) => [f.file, f.rows]));
}

/** Why a table is not in the archive, in words. The codes are the ones in tenant_export_exclusion. */
export const NOT_INCLUDED_REASON: Record<string, string> = {
  platform: 'Part of the application, the same for every school. Not your data.',
  secret: 'Sign-in details, keys, private links and one-time codes. They never leave the system.',
  log: 'Technical logs of the application and of devices and gateways.',
  queue: 'Work in progress of background jobs, and files they produced.',
  notice: 'Notices and reminders shown inside the application.',
  derived: 'Figures worked out from other records. They are rebuilt from the records when needed.',
  own_export: 'Has its own export: Compliance, Audit trail export.',
};

/** README.txt: what the archive is, in plain words, for whoever opens it. */
export function buildReadme(manifest: Manifest): string {
  const readable = manifest.files.filter((f) => f.folder === 'readable');
  const data = manifest.files.filter((f) => f.folder === 'data');
  const lines: string[] = [
    'SCHOOL DATA EXPORT',
    '',
    `Made on ${manifest.generated_at} (UTC). Export ${manifest.request_id}.`,
    '',
    'This archive holds personal data of students, guardians and staff, including medical',
    'notes, identity numbers, salaries and bank details. Keep it as you would keep the',
    'school\'s own registers.',
    '',
    'HOW TO OPEN THE FILES',
    'Every file is a CSV in UTF-8. Excel, LibreOffice and Google Sheets open them, and Urdu',
    'shows correctly. Money in the readable files is in rupees. Money in the data files is in',
    'paisa (100 paisa to the rupee), as the system stores it. Times are in UTC.',
    '',
    'readable/   FILES FOR PEOPLE',
    'Names in place of ids: a student\'s class is the class name, a payment shows the student.',
    'The rows are in no particular order: sort them in your spreadsheet.',
    ...readable.map((f) => `  ${f.file.padEnd(34)} ${String(f.rows).padStart(8)} rows   ${f.title ?? ''}`),
    '',
    'data/       THE RECORDS AS STORED',
    'One file per table, every column, nothing summarised. A column that ends in _id holds the',
    'id of a row in another file of this folder: campus_id is the id column of campus.csv,',
    'student_id of student.csv, enrolment_id of enrolment.csv, and so on. A column that names a',
    'person who did something (created_by, marked_by, approved_by) holds a user id: look it up',
    'in the user_id column of app_user.csv. Nothing in these files points outside the archive,',
    'except to the application\'s own fixed lists (permissions, plans, tax slabs).',
    ...data.map((f) => `  ${f.file.padEnd(48)} ${String(f.rows).padStart(8)} rows`),
    '',
    `Tables with no rows for this school (${manifest.empty_tables.length}) have no file. manifest.json lists them.`,
    '',
  ];
  const up = manifest.uploaded_files;
  if (up.parts.length > 0) {
    lines.push(
      `files-1.zip ... files-${up.parts.length}.zip   UPLOADED FILES`,
      `${up.total_files} files, ${readableBytes(up.total_bytes)} in all: photographs, scanned documents, and PDFs the`,
      'system made (certificates, report cards, payslips). They come in separate archives, downloaded',
      'from the same screen, so that no single download is too large. Inside, every file is at',
      'files/<store>/<path>, and the path is the one stored in the record that names it: the',
      'photo_path column of data/student.csv, the storage_path column of data/staff_document.csv,',
      'and so on. manifest.json lists every file with its part, its size and its SHA-256.',
      ...up.parts.map((p) => `  ${p.file.padEnd(20)} ${String(p.files).padStart(8)} files   ${readableBytes(p.bytes).padStart(9)}`),
      '',
    );
  } else {
    lines.push('UPLOADED FILES', 'The school had no uploaded files when this export was made.', '');
  }
  lines.push('WHAT IS NOT IN THIS ARCHIVE');
  if (up.not_included.length > 0) {
    lines.push(
      `  ${up.not_included.length} uploaded files that a record names but that were not in the file store when the`,
      '  export was made, or that changed while it ran. manifest.json lists them.',
    );
  }
  if (up.buckets_left_out.length > 0) {
    lines.push(
      '  Files made by exports and imports (export archives, board and timetable files, imported',
      '  sheets and their error reports). They can be made again from the records.',
      `    ${up.buckets_left_out.map((b) => b.bucket).join(', ')}`,
    );
  }
  const byReason = new Map<string, string[]>();
  for (const n of manifest.not_included) byReason.set(n.reason, [...(byReason.get(n.reason) ?? []), n.table]);
  for (const [reason, tables] of byReason) {
    lines.push(`  ${NOT_INCLUDED_REASON[reason] ?? reason}`);
    lines.push(`    ${tables.join(', ')}`);
  }
  lines.push(
    '',
    'LOADING IT BACK',
    'There is no button that loads an archive back into the system. The data folder is complete',
    'enough for a database administrator to load into an empty copy of the system: one table per',
    'file, the same column names, every id intact.',
    '',
    'manifest.json lists every file with its row count, for checking a copy against the original.',
    '',
  );
  return lines.join('\r\n');
}

/**
 * One file, ready to go into the archive. The text it came from can be dropped. method 8 is
 * deflate; method 0 is stored as it is, for photographs and PDFs, which are compressed already.
 */
export type PackedFile = { name: string; crc: number; size: number; data: Uint8Array; method?: 0 | 8 };

/** Compresses one file. CSV shrinks to a tenth or less, so the archive of a large school stays small in memory and on disk. */
export function packFile(name: string, text: string): PackedFile {
  const raw = new TextEncoder().encode(text);
  return { name, crc: crc32(raw), size: raw.length, data: new Uint8Array(deflateRawSync(raw, { level: 6 })) };
}

/** An uploaded file as it is: a photograph or a PDF gains nothing from being compressed again. */
export function storeFile(name: string, bytes: Uint8Array): PackedFile {
  return { name, crc: crc32(bytes), size: bytes.length, data: bytes, method: 0 };
}

/**
 * The same, a piece at a time: a table of a large school is read in pages, and each page is
 * compressed as it arrives, so the whole table is never held as text.
 */
export class FilePacker {
  private crc = 0;
  private size = 0;
  private readonly out: Uint8Array[] = [];
  private readonly deflate = createDeflateRaw({ level: 6 });
  private readonly ended: Promise<void>;

  constructor(readonly name: string) {
    this.deflate.on('data', (b: Uint8Array) => this.out.push(b));
    this.ended = new Promise((resolve, reject) => {
      this.deflate.on('end', () => resolve());
      this.deflate.on('error', reject);
    });
  }

  async add(text: string): Promise<void> {
    if (text.length === 0) return;
    const raw = new TextEncoder().encode(text);
    this.crc = crc32(raw, this.crc);
    this.size += raw.length;
    if (!this.deflate.write(raw)) await once(this.deflate, 'drain');
  }

  async finish(): Promise<PackedFile> {
    this.deflate.end();
    await this.ended;
    const data = new Uint8Array(this.out.reduce((s, b) => s + b.length, 0));
    let at = 0;
    for (const b of this.out) {
      data.set(b, at);
      at += b.length;
    }
    return { name: this.name, crc: this.crc, size: this.size, data };
  }
}

export function zipPacked(entries: readonly PackedFile[]): Uint8Array {
  const enc = new TextEncoder();
  const u16 = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff);
  const u32 = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (list: Uint8Array[], ...parts: Uint8Array[]) => {
    let n = 0;
    for (const p of parts) {
      list.push(p);
      n += p.length;
    }
    return n;
  };
  for (const e of entries) {
    const name = enc.encode(e.name);
    // method 8 = deflate, 0 = stored; flag 0x0800 = the name is UTF-8
    const common = [u16(20), u16(0x0800), u16(e.method ?? 8), u16(0), u16(0x21), u32(e.crc), u32(e.data.length), u32(e.size), u16(name.length), u16(0)];
    push(central, u32(0x02014b50), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(offset), name);
    offset += push(chunks, u32(0x04034b50), ...common, name, e.data);
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const all = [...chunks, ...central, u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cdSize), u32(offset), u16(0)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export type BuiltArchive = { bytes: Uint8Array; sha256: string; manifest: Manifest };

/** The files (already packed, in manifest order), then README.txt and manifest.json. */
export function buildArchive(manifest: Manifest, files: readonly PackedFile[]): BuiltArchive {
  const bytes = zipPacked([...files, packFile('README.txt', buildReadme(manifest)), packFile('manifest.json', JSON.stringify(manifest, null, 2) + '\n')]);
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex'), manifest };
}

/** Reads an archive back — used by tests and by anyone verifying one. Handles stored and deflated entries. */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 30 <= bytes.length && dv.getUint32(at, true) === 0x04034b50) {
    const method = dv.getUint16(at + 8, true);
    const packed = dv.getUint32(at + 18, true);
    const nameLen = dv.getUint16(at + 26, true);
    const extraLen = dv.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const start = at + 30 + nameLen + extraLen;
    const body = bytes.subarray(start, start + packed);
    out.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
    at = start + packed;
  }
  return out;
}
