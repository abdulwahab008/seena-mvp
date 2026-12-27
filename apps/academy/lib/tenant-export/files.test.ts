import { describe, expect, it } from 'vitest';
import { readZip } from './archive';
import { describeUploadedFiles, packFileParts, type FilesIo, type ListedFile, type RecordedPart } from './files';

// Audit HR-16: uploaded files in parts beside the records archive.
function listed(key: string, bytes: number | null, stored = true): ListedFile {
  const [bucket, ...rest] = key.split('/');
  return { key, bucket: bucket!, path: rest.join('/'), tables: ['student'], stored, bytes, mimetype: null };
}

function fakeIo(files: ListedFile[], content: Record<string, Uint8Array>, start = 0) {
  let clock = start;
  const parts: RecordedPart[] = [];
  const zips = new Map<number, Uint8Array>();
  const lists: (string | null)[] = [];
  const io: FilesIo = {
    async list(after, limit) {
      lists.push(after);
      const page = [...files].sort((a, b) => (a.key < b.key ? -1 : 1)).filter((f) => after === null || f.key > after).slice(0, limit);
      return { files: page, last: page.length ? page[page.length - 1]!.key : null };
    },
    async parts() {
      return [...parts].sort((a, b) => a.part - b.part);
    },
    async download(bucket, path) {
      return content[`${bucket}/${path}`] ?? null;
    },
    async upload(part, bytes) {
      zips.set(part, bytes);
      return `t/r-files-${part}.zip`;
    },
    async record(p) {
      parts.push({ part: p.part, storage_path: p.storagePath, last_key: p.lastKey, file_count: p.files.length, bytes: p.bytes, checksum_sha256: p.sha256, files: p.files });
      clock += 10;
    },
    now: () => clock,
  };
  return { io, parts, zips, lists };
}

const limits = { partBytes: 1000, partFiles: 100, pageSize: 2, deadline: Number.POSITIVE_INFINITY, concurrency: 2 };
const bytes = (n: number) => new Uint8Array(n).fill(7);

describe('packFileParts', () => {
  it('reads the listing page by page and closes a part at its size; a file larger than a part gets one of its own', async () => {
    const files = [listed('a/t/1.jpg', 400), listed('a/t/2.jpg', 2500), listed('b/t/3.pdf', 500), listed('b/t/4.pdf', 400), listed('b/t/5.pdf', 200)];
    const content = Object.fromEntries(files.map((f) => [f.key, bytes(f.bytes!)]));
    const { io, parts, zips, lists } = fakeIo(files, content);
    expect(await packFileParts(io, limits)).toBe(true);
    expect(parts.map((p) => p.files.map((f) => f.key))).toEqual([['a/t/1.jpg'], ['a/t/2.jpg'], ['b/t/3.pdf', 'b/t/4.pdf'], ['b/t/5.pdf']]);
    // pages of two, each after the last key of the one before
    expect(lists).toEqual([null, 'a/t/2.jpg', 'b/t/4.pdf']);
    expect([...readZip(zips.get(3)!).keys()]).toEqual(['files/b/t/3.pdf', 'files/b/t/4.pdf', 'part.json']);
  });

  it('closes a part at its number of files too', async () => {
    const files = [listed('a/t/1', 1), listed('a/t/2', 1), listed('a/t/3', 1)];
    const { io, parts } = fakeIo(files, Object.fromEntries(files.map((f) => [f.key, bytes(1)])));
    await packFileParts(io, { ...limits, partFiles: 2 });
    expect(parts.map((p) => p.file_count)).toEqual([2, 1]);
  });

  it('skips files the store does not hold, and leaves out of the part one that vanished before it was read', async () => {
    const files = [listed('a/t/1.jpg', 10), listed('a/t/missing.jpg', null, false), listed('a/t/vanished.jpg', 10)];
    const { io, parts, zips } = fakeIo(files, { 'a/t/1.jpg': bytes(10) });
    expect(await packFileParts(io, limits)).toBe(true);
    expect(parts.map((p) => p.files.map((f) => f.key))).toEqual([['a/t/1.jpg']]);
    // the part still covers the vanished file's key, so a later run does not try it again
    expect(parts[0]!.last_key).toBe('a/t/vanished.jpg');
    expect(JSON.parse(new TextDecoder().decode(readZip(zips.get(1)!).get('part.json')!)).files).toEqual([
      { file: 'files/a/t/1.jpg', bytes: 10, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
  });

  it('makes at least one part per run, then stops at its deadline; the next run starts after the last part', async () => {
    const files = [listed('a/t/1', 600), listed('a/t/2', 600), listed('a/t/3', 600)];
    const content = Object.fromEntries(files.map((f) => [f.key, bytes(600)]));
    const { io, parts, lists } = fakeIo(files, content);
    expect(await packFileParts(io, { ...limits, deadline: 0 })).toBe(false);
    expect(parts.map((p) => p.part)).toEqual([1]);
    lists.length = 0;
    expect(await packFileParts(io, limits)).toBe(true);
    expect(lists[0]).toBe('a/t/1');
    expect(parts.map((p) => [p.part, p.files.map((f) => f.key)])).toEqual([
      [1, ['a/t/1']],
      [2, ['a/t/2']],
      [3, ['a/t/3']],
    ]);
  });
});

describe('describeUploadedFiles', () => {
  it('lists every packed file with its part, and every named file in no part with the reason', async () => {
    const files = [listed('a/t/1.jpg', 10), listed('a/t/2.jpg', 10), listed('a/t/new.jpg', 10), listed('a/t/gone.jpg', null, false)];
    const { io, parts } = fakeIo(files, { 'a/t/1.jpg': bytes(10), 'a/t/2.jpg': bytes(10) });
    parts.push(
      { part: 1, storage_path: 'x', last_key: 'a/t/1.jpg', file_count: 1, bytes: 99, checksum_sha256: 'c1', files: [{ key: 'a/t/1.jpg', bytes: 10, sha256: 's1' }] },
      // a file packed whose record was deleted afterwards: it is in the part, so it is listed
      { part: 2, storage_path: 'y', last_key: 'a/t/old.jpg', file_count: 1, bytes: 88, checksum_sha256: 'c2', files: [{ key: 'a/t/old.jpg', bytes: 5, sha256: 's2' }] },
    );
    const out = await describeUploadedFiles(io, 2, [{ bucket: 'imports', reason: 'queue' }]);
    expect(out.parts).toEqual([
      { file: 'files-1.zip', part: 1, files: 1, bytes: 99, sha256: 'c1' },
      { file: 'files-2.zip', part: 2, files: 1, bytes: 88, sha256: 'c2' },
    ]);
    expect(out.files.map((f) => [f.file, f.part])).toEqual([
      ['files/a/t/1.jpg', 1],
      ['files/a/t/old.jpg', 2],
    ]);
    expect(out.not_included).toEqual([
      { bucket: 'a', path: 't/2.jpg', tables: ['student'], reason: 'changed_during_export' },
      { bucket: 'a', path: 't/gone.jpg', tables: ['student'], reason: 'not_in_storage' },
      { bucket: 'a', path: 't/new.jpg', tables: ['student'], reason: 'changed_during_export' },
    ]);
    expect(out.total_files).toBe(2);
    expect(out.total_bytes).toBe(15);
    expect(out.buckets_left_out).toEqual([{ bucket: 'imports', reason: 'queue' }]);
  });
});
