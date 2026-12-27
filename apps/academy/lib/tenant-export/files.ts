import { createHash } from 'node:crypto';
import { z } from 'zod';
import { partFileName, storeFile, zipPacked, type BucketLeftOut, type FileLeftOut, type FilePartSummary, type PackedFile, type UploadedFile, type UploadedFiles } from './archive';

/**
 * Audit HR-16: the school's uploaded files, packed in parts beside the records archive.
 *
 * The database lists the files a school's records name (tenant_export_files), a page at a time
 * in key order (bucket/path). They are packed into ZIPs of about 200 MB, each stored and
 * recorded as soon as it is made (data_export_file_part), so:
 *   - no single archive of gigabytes is ever held in memory;
 *   - the worker can stop after a few minutes and the next run carries on after the last part;
 *   - a part that was being made when a run stopped is simply made again.
 * Nothing here talks to the database or storage directly: process.ts passes those in.
 */

export const fileSchema = z.object({
  key: z.string(),
  bucket: z.string(),
  path: z.string(),
  tables: z.array(z.string()),
  stored: z.boolean(),
  bytes: z.number().nullable(),
  mimetype: z.string().nullable().optional(),
});
export type ListedFile = z.infer<typeof fileSchema>;
export const filePageSchema = z.object({ files: z.array(fileSchema), last: z.string().nullable() });
export type FilePage = z.infer<typeof filePageSchema>;

export const partFileSchema = z.object({ key: z.string(), bytes: z.number(), sha256: z.string() });
export type PartFile = z.infer<typeof partFileSchema>;
export const partSchema = z.object({
  part: z.number(),
  storage_path: z.string().nullable(),
  last_key: z.string(),
  file_count: z.number(),
  bytes: z.number(),
  checksum_sha256: z.string(),
  files: z.array(partFileSchema),
});
export type RecordedPart = z.infer<typeof partSchema>;

export type FilesIo = {
  /** One page of the school's files after `after` (null: from the start). */
  list(after: string | null, limit: number): Promise<FilePage>;
  /** The parts already made for this export, in order. */
  parts(): Promise<RecordedPart[]>;
  /** The bytes of one stored file, or null when storage no longer has it. */
  download(bucket: string, path: string): Promise<Uint8Array | null>;
  /** Stores a part's ZIP and returns where. */
  upload(part: number, bytes: Uint8Array): Promise<string>;
  record(part: { part: number; storagePath: string; firstKey: string; lastKey: string; files: PartFile[]; bytes: number; sha256: string }): Promise<void>;
  now(): number;
};

export type FileLimits = {
  /** A part is closed once its files reach this many bytes (a single larger file gets a part of its own). */
  partBytes: number;
  /** ...or this many files. */
  partFiles: number;
  /** Rows asked of the database at a time. */
  pageSize: number;
  /** After this moment no new part is started: the run hands the export back and the next one carries on. */
  deadline: number;
  /** Downloads at a time. */
  concurrency: number;
};

export const DEFAULT_PART_BYTES = 200 * 1024 * 1024;
export const DEFAULT_PART_FILES = 5000;

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** Downloads one batch of files and makes its ZIP. A file storage no longer has is left out of it. */
export async function makePart(io: Pick<FilesIo, 'download'>, part: number, batch: readonly ListedFile[], concurrency: number): Promise<{ zip: Uint8Array; files: PartFile[] }> {
  const got = await mapLimited(batch, concurrency, async (f) => ({ f, bytes: await io.download(f.bucket, f.path) }));
  const entries: PackedFile[] = [];
  const files: PartFile[] = [];
  for (const { f, bytes } of got) {
    if (!bytes) continue;
    entries.push(storeFile(`files/${f.bucket}/${f.path}`, bytes));
    files.push({ key: f.key, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const index = { part, file: partFileName(part), files: files.map((x) => ({ file: `files/${x.key}`, bytes: x.bytes, sha256: x.sha256 })) };
  entries.push(storeFile('part.json', new TextEncoder().encode(JSON.stringify(index, null, 2) + '\n')));
  return { zip: zipPacked(entries), files };
}

/**
 * Makes the parts still to be made. Returns true when every file is in a part, false when the
 * deadline came first (the export is handed back and the next run carries on after the last part).
 * Every run that has anything left makes at least one part, so an export always moves forward.
 */
export async function packFileParts(io: FilesIo, limits: FileLimits): Promise<boolean> {
  const done = await io.parts();
  let part = done.reduce((m, p) => Math.max(m, p.part), 0) + 1;
  let after: string | null = done.length ? done[done.length - 1]!.last_key : null;
  let batch: ListedFile[] = [];
  let batchBytes = 0;

  const flush = async () => {
    const { zip, files } = await makePart(io, part, batch, limits.concurrency);
    const storagePath = await io.upload(part, zip);
    await io.record({ part, storagePath, firstKey: batch[0]!.key, lastKey: batch[batch.length - 1]!.key, files, bytes: zip.length, sha256: sha256(zip) });
    part++;
    batch = [];
    batchBytes = 0;
  };

  for (;;) {
    const page = await io.list(after, limits.pageSize);
    for (const f of page.files) {
      if (!f.stored) continue;
      const size = f.bytes ?? 0;
      if (batch.length > 0 && (batchBytes + size > limits.partBytes || batch.length >= limits.partFiles)) {
        await flush();
        if (io.now() >= limits.deadline) return false;
      }
      batch.push(f);
      batchBytes += size;
    }
    if (page.files.length < limits.pageSize || page.last === null) break;
    after = page.last;
  }
  if (batch.length > 0) await flush();
  return true;
}

/**
 * What the manifest says about the files, once every part is made: each file with its part, and
 * every file a record names that is in no part, with the reason. The listing is read once more,
 * so a file added or removed while the export ran is accounted for.
 */
export async function describeUploadedFiles(io: Pick<FilesIo, 'list' | 'parts'>, pageSize: number, bucketsLeftOut: BucketLeftOut[]): Promise<UploadedFiles> {
  const parts = await io.parts();
  const where = new Map<string, { part: number; bytes: number; sha256: string }>();
  for (const p of parts) for (const f of p.files) where.set(f.key, { part: p.part, bytes: f.bytes, sha256: f.sha256 });
  const files: UploadedFile[] = [];
  const notIncluded: FileLeftOut[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await io.list(after, pageSize);
    for (const f of page.files) {
      const inPart = where.get(f.key);
      if (inPart) {
        files.push({ file: `files/${f.key}`, part: inPart.part, bytes: inPart.bytes, sha256: inPart.sha256, tables: f.tables });
        where.delete(f.key);
      } else {
        notIncluded.push({ bucket: f.bucket, path: f.path, tables: f.tables, reason: f.stored ? 'changed_during_export' : 'not_in_storage' });
      }
    }
    if (page.files.length < pageSize || page.last === null) break;
    after = page.last;
  }
  // A file packed in a part whose record was deleted since: it is in the part, so it is listed.
  for (const [key, inPart] of where) files.push({ file: `files/${key}`, part: inPart.part, bytes: inPart.bytes, sha256: inPart.sha256, tables: [] });
  files.sort((a, b) => a.part - b.part || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const summaries: FilePartSummary[] = parts.map((p) => ({ file: partFileName(p.part), part: p.part, files: p.files.length, bytes: p.bytes, sha256: p.checksum_sha256 }));
  return {
    parts: summaries,
    files,
    not_included: notIncluded,
    buckets_left_out: [...bucketsLeftOut].sort((a, b) => a.bucket.localeCompare(b.bucket)),
    total_files: files.length,
    total_bytes: files.reduce((s, f) => s + f.bytes, 0),
  };
}
