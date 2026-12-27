import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildArchive, buildManifest, buildReadme, csvCell, csvChunk, FilePacker, packFile, readZip, rowCountsByFile, UTF8_BOM } from './archive';
import { processTenantExports } from './process';

describe('csv', () => {
  it('writes values losslessly: negatives, booleans, dates and Urdu come out as stored', () => {
    expect(csvCell(-5000)).toBe('-5000');
    expect(csvCell('-12.50')).toBe('-12.50');
    expect(csvCell(true)).toBe('true');
    expect(csvCell('2026-03-01')).toBe('2026-03-01');
    expect(csvCell('عائشہ احمد')).toBe('عائشہ احمد');
    expect(csvCell(null)).toBe('');
    // empty text is not the same as no value: it loads back as empty text
    expect(csvCell('')).toBe('""');
  });
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });
  it('defuses a text cell a spreadsheet would run as a formula, but not numbers', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(csvCell('+923001234567')).toBe('+923001234567');
    expect(csvCell('-12.50')).toBe('-12.50');
    expect(csvCell(-1)).toBe('-1');
    // A sign and a digit do not make a number: these start like one and are formulas.
    expect(csvCell('-1+HYPERLINK("http://example.test","x")')).toBe(`"'-1+HYPERLINK(""http://example.test"",""x"")"`);
    expect(csvCell('+1-1+cmd|calc')).toBe("'+1-1+cmd|calc");
    expect(csvCell('-.5*A1')).toBe("'-.5*A1");
    expect(csvCell('+92 300 1234567')).toBe("'+92 300 1234567");
  });
  it('serialises json columns as json text', () => {
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });
  it('emits the header even when the table has no rows', () => {
    expect(csvChunk(['id', 'name'], [], true)).toBe('id,name\r\n');
  });
  it("orders values by the declared columns, not the row's key order", () => {
    expect(csvChunk(['b', 'a'], [{ a: 1, b: 2 }], false)).toBe('2,1\r\n');
  });
});

describe('the archive', () => {
  const files = [
    { file: 'readable/students.csv', table: 'readable_students', folder: 'readable' as const, title: 'One row per student.', rows: 2, bytes: 0 },
    { file: 'data/student.csv', table: 'student', folder: 'data' as const, title: null, rows: 2, bytes: 0 },
    { file: 'data/class_level.csv', table: 'class_level', folder: 'data' as const, title: null, rows: 14, bytes: 0 },
  ];
  const manifest = buildManifest({
    requestId: 'r1',
    tenantId: 't1',
    requestedBy: 'u1',
    generatedAt: new Date('2026-10-01T10:00:00Z'),
    files,
    emptyTables: ['mark_entry', 'hostel_room'],
    notIncluded: [
      { table: 'otp_attempt', reason: 'secret' },
      { table: 'permission', reason: 'platform' },
    ],
  });
  const studentsCsv = UTF8_BOM + csvChunk(['gr_number', 'name_ur'], [{ gr_number: 'TX1', name_ur: 'عائشہ احمد' }, { gr_number: 'TX2', name_ur: 'بلال خان' }], true);
  const built = buildArchive(manifest, [
    packFile('readable/students.csv', studentsCsv),
    packFile('data/student.csv', studentsCsv),
    packFile('data/class_level.csv', UTF8_BOM + csvChunk(['id'], [], true)),
  ]);
  const unzipped = readZip(built.bytes);

  it('holds every file plus README.txt and manifest.json', () => {
    expect([...unzipped.keys()].sort()).toEqual(['README.txt', 'data/class_level.csv', 'data/student.csv', 'manifest.json', 'readable/students.csv']);
  });
  it('starts every CSV with the UTF-8 byte-order mark so Excel renders Urdu', () => {
    for (const name of ['readable/students.csv', 'data/student.csv', 'data/class_level.csv']) {
      expect([...unzipped.get(name)!.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    }
    expect(new TextDecoder().decode(unzipped.get('data/student.csv')!.subarray(3))).toContain('عائشہ احمد');
  });
  it('lists the row count of every file in the manifest, and counts the records once', () => {
    const m = JSON.parse(new TextDecoder().decode(unzipped.get('manifest.json')!));
    expect(m.format).toBe('seena-tenant-export/3');
    expect(m.files.map((f: { file: string; rows: number }) => [f.file, f.rows])).toEqual([
      ['readable/students.csv', 2],
      ['data/student.csv', 2],
      ['data/class_level.csv', 14],
    ]);
    // the readable file repeats the students; the total is the records in data/
    expect(m.total_rows).toBe(16);
    expect(rowCountsByFile(manifest)).toEqual({ 'readable/students.csv': 2, 'data/student.csv': 2, 'data/class_level.csv': 14 });
  });
  it('says in the manifest which tables were empty and which are never exported', () => {
    expect(manifest.empty_tables).toEqual(['hostel_room', 'mark_entry']);
    expect(manifest.not_included).toEqual([
      { table: 'permission', reason: 'platform' },
      { table: 'otp_attempt', reason: 'secret' },
    ]);
  });
  it('explains itself in README.txt: the two folders, how ids link, what is left out', () => {
    const readme = new TextDecoder().decode(unzipped.get('README.txt')!);
    expect(readme).toBe(buildReadme(manifest));
    expect(readme).toContain('readable/students.csv');
    expect(readme).toContain('One row per student.');
    expect(readme).toContain('data/class_level.csv');
    expect(readme).toContain('user_id column of app_user.csv');
    expect(readme).toContain('UPLOADED FILES');
    expect(readme).toContain('otp_attempt');
    expect(readme).toContain('There is no button that loads an archive back');
  });
  it('checksums the exact bytes it produced', () => {
    expect(built.sha256).toBe(createHash('sha256').update(built.bytes).digest('hex'));
  });
  it('compresses: a repetitive file is far smaller in the archive than on its own', () => {
    const big = UTF8_BOM + csvChunk(['status'], Array.from({ length: 20000 }, () => ({ status: 'present' })), true);
    const packed = packFile('data/attendance_day.csv', big);
    expect(packed.size).toBe(new TextEncoder().encode(big).length);
    expect(packed.data.length).toBeLessThan(packed.size / 20);
  });
  it('packs a file piece by piece to the same content as packing it whole', async () => {
    const pieces = [UTF8_BOM, csvChunk(['id', 'name_ur'], [{ id: 1, name_ur: 'نام' }], true), '', csvChunk(['id', 'name_ur'], [{ id: 2, name_ur: 'بلال' }], false)];
    const packer = new FilePacker('data/x.csv');
    for (const piece of pieces) await packer.add(piece);
    const streamed = await packer.finish();
    const whole = packFile('data/x.csv', pieces.join(''));
    expect(streamed.crc).toBe(whole.crc);
    expect(streamed.size).toBe(whole.size);
    const back = readZip(buildArchive(buildManifest({ requestId: 'r', tenantId: 't', requestedBy: 'u', generatedAt: new Date(0), files: [] }), [streamed]).bytes);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(back.get('data/x.csv')!)).toBe(pieces.join(''));
  });
});

// A stand-in for the service-role client: rpc by name, tables read through the query chain, storage by bucket.
function fakeDb(
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>,
  tables: Record<string, unknown[]>,
  storage: { upload?: (path: string, bytes: Uint8Array) => void; files?: Record<string, Uint8Array> } = {},
) {
  const from = (table: string) => {
    const result = { data: tables[table] ?? [], error: null };
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'in', 'not']) chain[m] = () => chain;
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return chain;
  };
  return {
    rpc,
    from,
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array) => (storage.upload?.(path, bytes), { error: null }),
        download: async (path: string) => {
          const b = storage.files?.[`${bucket}/${path}`];
          // what the storage client gives back: something with arrayBuffer()
          return b ? { data: { arrayBuffer: async () => b.slice().buffer }, error: null } : { data: null, error: { message: 'Object not found' } };
        },
      }),
    },
  } as never;
}

describe('processTenantExports', () => {
  const TABLES = [
    { table_key: 'student', file_name: 'data/student.csv', columns: ['id', 'name_ur'], folder: 'data', title: null, key_column: 'id' },
    { table_key: 'mark_entry', file_name: 'data/mark_entry.csv', columns: ['id'], folder: 'data', title: null, key_column: 'id' },
    { table_key: 'student_guardian', file_name: 'data/student_guardian.csv', columns: ['student_id', 'guardian_id'], folder: 'data', title: null, key_column: null },
    { table_key: 'readable_students', file_name: 'readable/students.csv', columns: ['gr_number', 'name'], folder: 'readable', title: 'One row per student.', key_column: null },
    { table_key: 'readable_staff', file_name: 'readable/staff.csv', columns: ['employee_code', 'name'], folder: 'readable', title: 'One row per member of staff.', key_column: null },
  ];

  it('reads every table that holds rows, by key or by offset, uploads one archive and reports its checksum and counts', async () => {
    const students = Array.from({ length: 5001 }, (_, i) => ({ id: `s${String(i).padStart(5, '0')}`, name_ur: 'نام' }));
    const links = Array.from({ length: 5001 }, (_, i) => ({ student_id: `s${i}`, guardian_id: `g${i}` }));
    const uploaded: { path: string; bytes: Uint8Array }[] = [];
    const calls: { fn: string; args?: Record<string, unknown> }[] = [];
    const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === 'claim_tenant_export') return { data: [{ request_id: 'req-1', tenant_id: 'ten-1', requested_by: 'usr-1' }], error: null };
      if (fn === 'tenant_export_tables') return { data: TABLES, error: null };
      if (fn === 'tenant_export_nonempty') return { data: ['student', 'student_guardian', 'readable_students'], error: null };
      if (fn === 'tenant_export_rows') {
        const { p_after, p_limit } = args as { p_after?: string; p_limit: number };
        const rows = students.filter((s) => p_after === undefined || s.id > p_after).slice(0, p_limit);
        return { data: { rows, last: rows.length ? rows[rows.length - 1]!.id : null }, error: null };
      }
      if (fn === 'tenant_export_page') {
        const { p_table_key, p_offset, p_limit } = args as { p_table_key: string; p_offset: number; p_limit: number };
        if (p_table_key === 'student_guardian') return { data: links.slice(p_offset, p_offset + p_limit), error: null };
        if (p_table_key === 'readable_students') return { data: p_offset === 0 ? [{ gr_number: 'TX1', name: 'Ayesha' }] : [], error: null };
        return { data: [], error: null };
      }
      if (fn === 'tenant_export_files') return { data: { files: [], last: null }, error: null };
      return { data: null, error: null };
    });
    const db = fakeDb(rpc, { tenant_export_exclusion: [{ source_table: 'otp_attempt', reason: 'secret' }], tenant_export_bucket_exclusion: [{ bucket: 'imports', reason: 'queue' }] }, { upload: (path, bytes) => uploaded.push({ path, bytes }) });

    expect(await processTenantExports(db)).toEqual({ processed: 1, failed: 0, continuing: 0 });

    // by key: the second page starts after the last id of the first, not at an offset
    const keyed = calls.filter((c) => c.fn === 'tenant_export_rows');
    expect(keyed.map((p) => [p.args!.p_table_key, p.args!.p_after])).toEqual([
      ['student', undefined],
      ['student', 's04999'],
    ]);
    // by offset, for the table with no single key
    expect(calls.filter((c) => c.fn === 'tenant_export_page' && c.args?.p_table_key === 'student_guardian').map((p) => p.args!.p_offset)).toEqual([0, 5000]);
    // the empty table is never read
    expect(calls.some((c) => c.args?.p_table_key === 'mark_entry')).toBe(false);

    expect(uploaded[0]!.path).toBe('ten-1/req-1.zip');
    const done = calls.find((c) => c.fn === 'complete_tenant_export')!.args!;
    expect(done.p_row_counts).toEqual({ 'data/student.csv': 5001, 'data/student_guardian.csv': 5001, 'readable/students.csv': 1, 'readable/staff.csv': 0 });
    expect(done.p_checksum).toBe(createHash('sha256').update(uploaded[0]!.bytes).digest('hex'));
    expect(done.p_bytes).toBe(uploaded[0]!.bytes.length);

    const zip = readZip(uploaded[0]!.bytes);
    expect([...zip.keys()].sort()).toEqual(['README.txt', 'data/student.csv', 'data/student_guardian.csv', 'manifest.json', 'readable/staff.csv', 'readable/students.csv']);
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(zip.get('data/student.csv')!);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split('\r\n').length).toBe(5001 + 2); // header + rows + trailing empty
    // a readable file with nothing in it still has its heading row
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(zip.get('readable/staff.csv')!)).toBe(UTF8_BOM + 'employee_code,name\r\n');
    const manifest = JSON.parse(new TextDecoder().decode(zip.get('manifest.json')!));
    expect(manifest.empty_tables).toEqual(['mark_entry']);
    expect(manifest.not_included).toEqual([{ table: 'otp_attempt', reason: 'secret' }]);
    expect(manifest.total_rows).toBe(10002);
    expect(manifest.uploaded_files).toEqual({ parts: [], files: [], not_included: [], buckets_left_out: [{ bucket: 'imports', reason: 'queue' }], total_files: 0, total_bytes: 0 });
  });

  // Audit HR-16: uploaded files travel in parts beside the records, and a stopped run carries on.
  describe('uploaded files', () => {
    const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
    const stored: Record<string, Uint8Array> = {
      'staff-photos/ten-1/c1/a.jpg': bytes(600, 1),
      'student-photos/ten-1/c1/b.jpg': bytes(700, 2),
      'student-photos/ten-1/c1/c.png': bytes(300, 3),
    };
    const listing = [
      { key: 'staff-photos/ten-1/c1/a.jpg', bucket: 'staff-photos', path: 'ten-1/c1/a.jpg', tables: ['staff'], stored: true, bytes: 600, mimetype: 'image/jpeg' },
      { key: 'student-photos/ten-1/c1/b.jpg', bucket: 'student-photos', path: 'ten-1/c1/b.jpg', tables: ['student'], stored: true, bytes: 700, mimetype: 'image/jpeg' },
      { key: 'student-photos/ten-1/c1/c.png', bucket: 'student-photos', path: 'ten-1/c1/c.png', tables: ['student'], stored: true, bytes: 300, mimetype: 'image/png' },
      { key: 'student-photos/ten-1/c1/gone.jpg', bucket: 'student-photos', path: 'ten-1/c1/gone.jpg', tables: ['student'], stored: false, bytes: null, mimetype: null },
    ];

    function school() {
      const uploaded = new Map<string, Uint8Array>();
      const parts: Record<string, unknown>[] = [];
      const calls: { fn: string; args?: Record<string, unknown> }[] = [];
      const rpc = async (fn: string, args?: Record<string, unknown>) => {
        calls.push({ fn, args });
        if (fn === 'claim_tenant_export') return { data: [{ request_id: 'req-1', tenant_id: 'ten-1', requested_by: 'usr-1' }], error: null };
        if (fn === 'tenant_export_tables') return { data: [TABLES[0]], error: null };
        if (fn === 'tenant_export_nonempty') return { data: [], error: null };
        if (fn === 'tenant_export_files') {
          const { p_after, p_limit } = args as { p_after?: string; p_limit: number };
          const page = listing.filter((f) => p_after === undefined || f.key > p_after).slice(0, p_limit);
          return { data: { files: page, last: page.length ? page[page.length - 1]!.key : null }, error: null };
        }
        if (fn === 'record_tenant_export_part') {
          const a = args as Record<string, unknown>;
          parts.push({ part: a.p_part, storage_path: a.p_storage_path, last_key: a.p_last_key, file_count: a.p_file_count, bytes: a.p_bytes, checksum_sha256: a.p_checksum, files: a.p_files });
        }
        return { data: null, error: null };
      };
      const db = fakeDb(rpc, { data_export_file_part: parts, tenant_export_bucket_exclusion: [] }, { upload: (path, b) => uploaded.set(path, b), files: stored });
      return { db, uploaded, parts, calls };
    }

    it('packs the files in parts beside the records, and the manifest says which file is in which part', async () => {
      const { db, uploaded, calls } = school();
      expect(await processTenantExports(db, 1, { partBytes: 1000 })).toEqual({ processed: 1, failed: 0, continuing: 0 });
      // 600 + 700 is over 1000: a new part starts at the second file
      expect([...uploaded.keys()]).toEqual(['ten-1/req-1-files-1.zip', 'ten-1/req-1-files-2.zip', 'ten-1/req-1.zip']);
      const part1 = readZip(uploaded.get('ten-1/req-1-files-1.zip')!);
      expect([...part1.keys()]).toEqual(['files/staff-photos/ten-1/c1/a.jpg', 'part.json']);
      expect([...part1.get('files/staff-photos/ten-1/c1/a.jpg')!]).toEqual([...stored['staff-photos/ten-1/c1/a.jpg']!]);
      const part2 = readZip(uploaded.get('ten-1/req-1-files-2.zip')!);
      expect([...part2.keys()]).toEqual(['files/student-photos/ten-1/c1/b.jpg', 'files/student-photos/ten-1/c1/c.png', 'part.json']);

      const recorded = calls.filter((c) => c.fn === 'record_tenant_export_part').map((c) => c.args!);
      expect(recorded.map((r) => [r.p_part, r.p_first_key, r.p_last_key, r.p_file_count])).toEqual([
        [1, 'staff-photos/ten-1/c1/a.jpg', 'staff-photos/ten-1/c1/a.jpg', 1],
        [2, 'student-photos/ten-1/c1/b.jpg', 'student-photos/ten-1/c1/c.png', 2],
      ]);
      expect(recorded[0]!.p_checksum).toBe(createHash('sha256').update(uploaded.get('ten-1/req-1-files-1.zip')!).digest('hex'));

      const zip = readZip(uploaded.get('ten-1/req-1.zip')!);
      const manifest = JSON.parse(new TextDecoder().decode(zip.get('manifest.json')!));
      expect(manifest.uploaded_files.parts.map((p: { file: string; files: number }) => [p.file, p.files])).toEqual([
        ['files-1.zip', 1],
        ['files-2.zip', 2],
      ]);
      expect(manifest.uploaded_files.files).toEqual([
        { file: 'files/staff-photos/ten-1/c1/a.jpg', part: 1, bytes: 600, sha256: createHash('sha256').update(stored['staff-photos/ten-1/c1/a.jpg']!).digest('hex'), tables: ['staff'] },
        { file: 'files/student-photos/ten-1/c1/b.jpg', part: 2, bytes: 700, sha256: expect.any(String), tables: ['student'] },
        { file: 'files/student-photos/ten-1/c1/c.png', part: 2, bytes: 300, sha256: expect.any(String), tables: ['student'] },
      ]);
      // a record names a file the store no longer has: listed, with the reason
      expect(manifest.uploaded_files.not_included).toEqual([{ bucket: 'student-photos', path: 'ten-1/c1/gone.jpg', tables: ['student'], reason: 'not_in_storage' }]);
      expect(manifest.uploaded_files.total_files).toBe(3);
      expect(manifest.uploaded_files.total_bytes).toBe(1600);
      const readme = new TextDecoder().decode(zip.get('README.txt')!);
      expect(readme).toContain('files-1.zip ... files-2.zip   UPLOADED FILES');
      expect(readme).toContain('photo_path column of data/student.csv');
      expect(readme).toContain('1 uploaded files that a record names but that were not in the file store');
    });

    it('stops after a part when its time is up, hands the export back, and the next run carries on after that part', async () => {
      const { db, uploaded, calls } = school();
      expect(await processTenantExports(db, 1, { partBytes: 1000, budgetMs: 0 })).toEqual({ processed: 0, failed: 0, continuing: 1 });
      expect(calls.map((c) => c.fn)).toContain('yield_tenant_export');
      expect(calls.map((c) => c.fn)).not.toContain('complete_tenant_export');
      expect([...uploaded.keys()]).toEqual(['ten-1/req-1-files-1.zip']);

      calls.length = 0;
      expect(await processTenantExports(db, 1, { partBytes: 1000 })).toEqual({ processed: 1, failed: 0, continuing: 0 });
      // the first listing of the second run starts after the part already made
      expect(calls.find((c) => c.fn === 'tenant_export_files')!.args!.p_after).toBe('staff-photos/ten-1/c1/a.jpg');
      expect([...uploaded.keys()]).toEqual(['ten-1/req-1-files-1.zip', 'ten-1/req-1-files-2.zip', 'ten-1/req-1.zip']);
      const manifest = JSON.parse(new TextDecoder().decode(readZip(uploaded.get('ten-1/req-1.zip')!).get('manifest.json')!));
      expect(manifest.uploaded_files.files.map((f: { part: number }) => f.part)).toEqual([1, 2, 2]);
    });
  });

  it('marks the request failed (and keeps nothing) when a page cannot be read', async () => {
    const calls: string[] = [];
    const db = {
      rpc: async (fn: string) => {
        calls.push(fn);
        if (fn === 'claim_tenant_export') return { data: [{ request_id: 'r', tenant_id: 't', requested_by: 'u' }], error: null };
        if (fn === 'tenant_export_tables') return { data: [TABLES[0]], error: null };
        if (fn === 'tenant_export_nonempty') return { data: ['student'], error: null };
        if (fn === 'tenant_export_files') return { data: { files: [], last: null }, error: null };
        if (fn === 'tenant_export_rows') return { data: null, error: { message: 'boom' } };
        return { data: null, error: null };
      },
      from: (fakeDb(async () => ({ data: null, error: null }), {}) as { from: unknown }).from,
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    } as never;
    expect(await processTenantExports(db)).toEqual({ processed: 0, failed: 1, continuing: 0 });
    expect(calls).toContain('fail_tenant_export');
    expect(calls).not.toContain('complete_tenant_export');
  });
});
