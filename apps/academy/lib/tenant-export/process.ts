import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '@/lib/database.types';
import { buildArchive, buildManifest, csvChunk, FilePacker, partFileName, rowCountsByFile, UTF8_BOM, type ManifestFile, type NotIncluded, type PackedFile } from './archive';
import { DEFAULT_PART_BYTES, DEFAULT_PART_FILES, describeUploadedFiles, filePageSchema, packFileParts, partSchema, type FilesIo } from './files';

type Db = SupabaseClient<Database>;

export type TenantExportOptions = {
  /** How long one run may spend making parts of uploaded files before it hands the export back. */
  budgetMs?: number;
  partBytes?: number;
  partFiles?: number;
};

// A run of the worker route may last five minutes and builds report exports first: parts of
// files are made for two minutes at most, then the export goes back in the queue and the next
// run (every two minutes) carries on.
const FILE_BUDGET_MS = 120_000;
const FILE_PAGE = 1000;

function partBytesFromEnv(): number {
  const mb = Number(process.env.TENANT_EXPORT_PART_MB);
  return Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : DEFAULT_PART_BYTES;
}

// The database and storage calls the part builder needs, for one export.
function filesIo(db: Db, job: { request_id: string; tenant_id: string }): FilesIo {
  return {
    async list(after, limit) {
      const { data, error } = await db.rpc('tenant_export_files', { p_request_id: job.request_id, p_limit: limit, p_after: after ?? undefined });
      if (error) throw new Error(`files: ${error.message}`);
      return filePageSchema.parse(data);
    },
    async parts() {
      const { data, error } = await db
        .from('data_export_file_part')
        .select('part, storage_path, last_key, file_count, bytes, checksum_sha256, files')
        .eq('request_id', job.request_id)
        .order('part');
      if (error) throw new Error(`parts: ${error.message}`);
      return z.array(partSchema).parse(data ?? []);
    },
    async download(bucket, path) {
      const { data, error } = await db.storage.from(bucket).download(path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async upload(part, bytes) {
      const path = `${job.tenant_id}/${job.request_id}-${partFileName(part)}`;
      const { error } = await db.storage.from('tenant-exports').upload(path, bytes, { contentType: 'application/zip', upsert: true });
      if (error) throw new Error(`upload ${partFileName(part)}: ${error.message}`);
      return path;
    },
    async record(p) {
      const { error } = await db.rpc('record_tenant_export_part', {
        p_request_id: job.request_id,
        p_part: p.part,
        p_storage_path: p.storagePath,
        p_first_key: p.firstKey,
        p_last_key: p.lastKey,
        p_file_count: p.files.length,
        p_bytes: p.bytes,
        p_checksum: p.sha256,
        p_files: p.files,
      });
      if (error) throw new Error(`record ${partFileName(p.part)}: ${error.message}`);
    },
    now: () => Date.now(),
  };
}

const PAGE = 5000;
const tablesSchema = z.array(
  z.object({
    table_key: z.string(),
    file_name: z.string(),
    columns: z.array(z.string()),
    folder: z.enum(['data', 'readable']),
    title: z.string().nullable(),
    key_column: z.string().nullable(),
  }),
);
type ExportTable = z.infer<typeof tablesSchema>[number];
const pageSchema = z.array(z.record(z.string(), z.unknown()));
const keyedPageSchema = z.object({ rows: pageSchema, last: z.string().nullable() });

// Reads one source page by page and compresses each page as it arrives. A source with a key is
// read "after the last id", so page 400 of a big table costs what page 1 did; the few with no
// single key (link tables, counters, the short readable lists) are read by offset.
async function packTable(db: Db, requestId: string, t: ExportTable): Promise<{ packed: PackedFile; rows: number }> {
  const packer = new FilePacker(t.file_name);
  await packer.add(UTF8_BOM);
  let rows = 0;
  if (t.key_column) {
    let after: string | undefined;
    for (let first = true; ; first = false) {
      const { data, error } = await db.rpc('tenant_export_rows', { p_request_id: requestId, p_table_key: t.table_key, p_limit: PAGE, p_after: after });
      if (error) throw new Error(`${t.table_key}: ${error.message}`);
      const page = keyedPageSchema.parse(data);
      await packer.add(csvChunk(t.columns, page.rows, first));
      rows += page.rows.length;
      if (page.rows.length < PAGE || page.last === null) break;
      after = page.last;
    }
  } else {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await db.rpc('tenant_export_page', { p_request_id: requestId, p_table_key: t.table_key, p_offset: offset, p_limit: PAGE });
      if (error) throw new Error(`${t.table_key}: ${error.message}`);
      const page = pageSchema.parse(data);
      await packer.add(csvChunk(t.columns, page, offset === 0));
      rows += page.length;
      if (page.length < PAGE) break;
    }
  }
  return { packed: await packer.finish(), rows };
}

// Claims queued tenant exports and builds their archives in the long-running worker route.
// Audit HR-16: every table of the school's records goes in (data/), with files a person can
// read beside them (readable/). Tables that hold nothing for this school are skipped in one
// query up front and listed in the manifest; what is deliberately left out is listed with its reason.
// Uploaded files come first, in parts that survive a stopped run; the records archive is made
// last, in one go, with a manifest that lists every file and its part.
export async function processTenantExports(db: Db, maxJobs = 1, options: TenantExportOptions = {}): Promise<{ processed: number; failed: number; continuing: number }> {
  let processed = 0;
  let failed = 0;
  let continuing = 0;
  for (let i = 0; i < maxJobs; i++) {
    const { data: claimed, error } = await db.rpc('claim_tenant_export');
    const job = claimed?.[0];
    if (error || !job) break;
    try {
      const io = filesIo(db, job);
      const allPacked = await packFileParts(io, {
        partBytes: options.partBytes ?? partBytesFromEnv(),
        partFiles: options.partFiles ?? DEFAULT_PART_FILES,
        pageSize: FILE_PAGE,
        deadline: Date.now() + (options.budgetMs ?? FILE_BUDGET_MS),
        concurrency: 4,
      });
      if (!allPacked) {
        const { error: yieldError } = await db.rpc('yield_tenant_export', { p_request_id: job.request_id });
        if (yieldError) throw new Error(yieldError.message);
        continuing++;
        continue;
      }

      const { data: tableData, error: tablesError } = await db.rpc('tenant_export_tables');
      if (tablesError) throw new Error(tablesError.message);
      const tables = tablesSchema.parse(tableData);
      const { data: nonEmptyData, error: nonEmptyError } = await db.rpc('tenant_export_nonempty', { p_request_id: job.request_id });
      if (nonEmptyError) throw new Error(nonEmptyError.message);
      const nonEmpty = new Set(z.array(z.string()).parse(nonEmptyData));

      const packedFiles: PackedFile[] = [];
      const files: ManifestFile[] = [];
      const emptyTables: string[] = [];
      for (const t of tables) {
        // A readable file is always there, if only as its heading row: its absence would read as a fault.
        if (t.folder === 'data' && !nonEmpty.has(t.table_key)) {
          emptyTables.push(t.table_key);
          continue;
        }
        const { packed, rows } = await packTable(db, job.request_id, t);
        packedFiles.push(packed);
        files.push({ file: t.file_name, table: t.table_key, folder: t.folder, title: t.title, rows, bytes: packed.size });
      }

      const { data: excluded, error: excludedError } = await db.from('tenant_export_exclusion').select('source_table, reason');
      if (excludedError) throw new Error(excludedError.message);
      const notIncluded: NotIncluded[] = (excluded ?? []).map((e) => ({ table: e.source_table, reason: e.reason }));
      const { data: bucketsOut, error: bucketsError } = await db.from('tenant_export_bucket_exclusion').select('bucket, reason');
      if (bucketsError) throw new Error(bucketsError.message);
      const uploadedFiles = await describeUploadedFiles(io, FILE_PAGE, bucketsOut ?? []);

      const manifest = buildManifest({ requestId: job.request_id, tenantId: job.tenant_id, requestedBy: job.requested_by, generatedAt: new Date(), files, emptyTables, notIncluded, uploadedFiles });
      const archive = buildArchive(manifest, packedFiles);
      const path = `${job.tenant_id}/${job.request_id}.zip`;
      const { error: uploadError } = await db.storage.from('tenant-exports').upload(path, archive.bytes, { contentType: 'application/zip', upsert: true });
      if (uploadError) throw new Error(`upload: ${uploadError.message}`);

      await db.rpc('complete_tenant_export', {
        p_request_id: job.request_id,
        p_storage_path: path,
        p_bytes: archive.bytes.length,
        p_checksum: archive.sha256,
        p_row_counts: rowCountsByFile(manifest),
      });
      processed++;
    } catch (e) {
      await db.rpc('fail_tenant_export', { p_request_id: job.request_id, p_error: e instanceof Error ? e.message : 'unknown error' });
      failed++;
    }
  }
  return { processed, failed, continuing };
}

// Daily: archives past their 72 hours are marked expired by the database job; here the blobs go.
// The parts of uploaded files go with them, and those of an export that failed for good at once.
export async function purgeExpiredTenantExports(db: Db): Promise<number> {
  await db.rpc('expire_tenant_exports');
  const { data } = await db.rpc('tenant_exports_to_purge', { p_limit: 200 });
  let purged = 0;
  for (const row of data ?? []) {
    const { error } = await db.storage.from('tenant-exports').remove([row.storage_path]);
    if (error) continue;
    await db.rpc('mark_tenant_export_purged', { p_request_id: row.request_id });
    purged++;
  }
  const { data: parts } = await db.rpc('tenant_export_parts_to_purge', { p_limit: 500 });
  for (const row of parts ?? []) {
    const { error } = await db.storage.from('tenant-exports').remove([row.storage_path]);
    if (error) continue;
    await db.rpc('mark_tenant_export_part_purged', { p_request_id: row.request_id, p_part: row.part });
  }
  return purged;
}
