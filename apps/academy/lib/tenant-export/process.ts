import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '@/lib/database.types';
import { buildArchive, buildManifest, csvChunk, FilePacker, rowCountsByFile, UTF8_BOM, type ManifestFile, type NotIncluded, type PackedFile } from './archive';

type Db = SupabaseClient<Database>;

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
const pageSchema = z.array(z.record(z.unknown()));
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
export async function processTenantExports(db: Db, maxJobs = 1): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  for (let i = 0; i < maxJobs; i++) {
    const { data: claimed, error } = await db.rpc('claim_tenant_export');
    const job = claimed?.[0];
    if (error || !job) break;
    try {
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

      const manifest = buildManifest({ requestId: job.request_id, tenantId: job.tenant_id, requestedBy: job.requested_by, generatedAt: new Date(), files, emptyTables, notIncluded });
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
  return { processed, failed };
}

// Daily: archives past their 72 hours are marked expired by the database job; here the blobs go.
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
  return purged;
}
