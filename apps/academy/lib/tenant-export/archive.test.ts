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
    expect(m.format).toBe('seena-tenant-export/2');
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
    expect(readme).toContain('Uploaded files');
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
      return { data: null, error: null };
    });
    const db = {
      rpc,
      from: () => ({ select: async () => ({ data: [{ source_table: 'otp_attempt', reason: 'secret' }], error: null }) }),
      storage: { from: () => ({ upload: async (path: string, bytes: Uint8Array) => (uploaded.push({ path, bytes }), { error: null }) }) },
    } as never;

    expect(await processTenantExports(db)).toEqual({ processed: 1, failed: 0 });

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
  });

  it('marks the request failed (and keeps nothing) when a page cannot be read', async () => {
    const calls: string[] = [];
    const db = {
      rpc: async (fn: string) => {
        calls.push(fn);
        if (fn === 'claim_tenant_export') return { data: [{ request_id: 'r', tenant_id: 't', requested_by: 'u' }], error: null };
        if (fn === 'tenant_export_tables') return { data: [TABLES[0]], error: null };
        if (fn === 'tenant_export_nonempty') return { data: ['student'], error: null };
        if (fn === 'tenant_export_rows') return { data: null, error: { message: 'boom' } };
        return { data: null, error: null };
      },
      from: () => ({ select: async () => ({ data: [], error: null }) }),
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    } as never;
    expect(await processTenantExports(db)).toEqual({ processed: 0, failed: 1 });
    expect(calls).toContain('fail_tenant_export');
    expect(calls).not.toContain('complete_tenant_export');
  });
});
