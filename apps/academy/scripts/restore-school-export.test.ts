import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildArchive, buildManifest, csvChunk, packFile, partFileName, UTF8_BOM } from '@/lib/tenant-export/archive';
import { makePart } from '@/lib/tenant-export/files';
import { checkSql, loadSql, parseCsv, readRecords, signInsOf, verifyParts } from './restore-school-export.mjs';

// Audit HR-16: an archive loads back.
const TENANT = '11111111-2222-3333-4444-555555555555';
const studentCsv = UTF8_BOM + csvChunk(['id', 'tenant_id', 'name_en', 'name_ur', 'notes'], [
  { id: 's1', tenant_id: TENANT, name_en: "O'Brien", name_ur: '', notes: 'line one\nline two' },
  { id: 's2', tenant_id: TENANT, name_en: '=HYPERLINK("x")', name_ur: 'بلال', notes: null },
], true);

const REQUEST = '99999999-8888-7777-6666-555555555555';
const signInCsv = UTF8_BOM + csvChunk(['tenant_id', 'user_id', 'email', 'phone'], [
  { tenant_id: TENANT, user_id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'owner@school.test', phone: null },
  { tenant_id: TENANT, user_id: 'aaaaaaaa-0000-0000-0000-000000000002', email: null, phone: '+923001234567' },
  { tenant_id: TENANT, user_id: 'aaaaaaaa-0000-0000-0000-000000000003', email: null, phone: null },
], true);

function archive(uploadedFiles?: Parameters<typeof buildManifest>[0]['uploadedFiles']) {
  const manifest = buildManifest({
    requestId: REQUEST,
    tenantId: TENANT,
    requestedBy: 'u1',
    generatedAt: new Date('2026-12-01T00:00:00Z'),
    files: [
      { file: 'readable/students.csv', table: 'readable_students', folder: 'readable', title: 'Students', rows: 2, bytes: 0 },
      { file: 'data/student.csv', table: 'student', folder: 'data', title: null, rows: 2, bytes: 0 },
      { file: 'data/auth_sign_in.csv', table: 'auth_sign_in', folder: 'data', title: null, rows: 3, bytes: 0 },
    ],
    uploadedFiles,
  });
  return buildArchive(manifest, [packFile('readable/students.csv', studentCsv), packFile('data/student.csv', studentCsv), packFile('data/auth_sign_in.csv', signInCsv)]);
}

describe('restore-school-export', () => {
  it('reads the data files of an archive, not the readable ones', () => {
    const { manifest, files } = readRecords(archive().bytes);
    expect(manifest.tenant_id).toBe(TENANT);
    expect(files.map((f: { file: string; columns: string[] }) => [f.file, f.columns])).toEqual([
      ['data/student.csv', ['id', 'tenant_id', 'name_en', 'name_ur', 'notes']],
      ['data/auth_sign_in.csv', ['tenant_id', 'user_id', 'email', 'phone']],
    ]);
  });

  it('reads the CSV the export writes: quoted commas, quotes, line breaks, empty text and no value', () => {
    expect(parseCsv('a,b,c\r\n"x, y","say ""hi""","one\r\ntwo"\r\n"",,z\r\n')).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'one\r\ntwo'],
      ['', null, 'z'],
    ]);
  });

  it('lists the people whose sign-ins can be made again: by email or by phone, never with neither', () => {
    expect(signInsOf(readRecords(archive().bytes))).toEqual([
      { id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'owner@school.test', phone: undefined },
      { id: 'aaaaaaaa-0000-0000-0000-000000000002', email: undefined, phone: '+923001234567' },
    ]);
  });

  it('writes a load script: triggers off for its session, refuses a database that has the school, loads each file through the database', () => {
    const sql: string = loadSql(readRecords(archive().bytes));
    expect(sql).toContain('\\set ON_ERROR_STOP on');
    expect(sql).toContain('set local session_replication_role = replica;');
    expect(sql).toContain(`if exists (select 1 from public.tenant where id = '${TENANT}')`);
    expect(sql).toContain('copy pg_temp.export_restore_s1 ("id", "tenant_id", "name_en", "name_ur", "notes") from stdin with (format csv, header true);');
    expect(sql).toContain("app.export_restore_load('student', 'pg_temp.export_restore_s1'::regclass)");
    // the data goes in as the export wrote it: quoted newline, empty text, the formula guard
    expect(sql).toContain('s1,11111111-2222-3333-4444-555555555555,O\'Brien,"","line one\nline two"\r\n');
    expect(sql).toContain(`'=HYPERLINK(""x"")`);
    // the end-of-data line ends as the data's lines do
    expect(sql).toContain('\r\n\\.\r\n');
    expect(sql.trimEnd().endsWith('commit;')).toBe(true);
    expect(sql).not.toContain('readable/students.csv');
    // who signs in with what is not a table: the people step makes those sign-ins, the load does not
    expect(sql).not.toContain('auth_sign_in');
  });

  it('writes a check script that compares every table and changes nothing', () => {
    const sql: string = checkSql(readRecords(archive().bytes));
    expect(sql).toContain(`app.export_restore_fingerprint('student', '${TENANT}', array['id', 'tenant_id', 'name_en', 'name_ur', 'notes']::text[], '${REQUEST}')`);
    expect(sql).not.toContain('auth_sign_in');
    expect(sql).toContain(`select app.export_restore_check_clear('${TENANT}')`);
    expect(sql.indexOf('export_restore_check_clear')).toBeLessThan(sql.indexOf('copy pg_temp.export_restore_s1'));
    expect(sql.trimEnd().endsWith('rollback;')).toBe(true);
    expect(sql).not.toContain('commit;');
  });

  it('refuses what is not a school data export', () => {
    const bogus = buildArchive(buildManifest({ requestId: REQUEST, tenantId: 'not-a-school', requestedBy: 'u', generatedAt: new Date(0), files: [] }), []);
    expect(() => readRecords(bogus.bytes)).toThrow('The manifest names no school.');
  });

  it('verifies each part against the manifest, and each file against its part', async () => {
    const photo = new Uint8Array(300).fill(9);
    const io = { download: async () => photo };
    const listed = { key: `student-photos/${TENANT}/a.jpg`, bucket: 'student-photos', path: `${TENANT}/a.jpg`, tables: ['student'], stored: true, bytes: 300 };
    const { zip, files } = await makePart(io, 1, [listed], 1);
    const sha = createHash('sha256').update(zip).digest('hex');
    const built = archive({
      parts: [{ file: partFileName(1), part: 1, files: 1, bytes: zip.length, sha256: sha }],
      files: [{ file: `files/${listed.key}`, part: 1, bytes: 300, sha256: files[0]!.sha256, tables: ['student'] }],
      not_included: [],
      buckets_left_out: [],
      total_files: 1,
      total_bytes: 300,
    });
    const { manifest } = readRecords(built.bytes);
    expect(verifyParts(manifest, new Map([['files-1.zip', zip]]))).toEqual({ parts: 1, problems: [] });
    expect(verifyParts(manifest, new Map()).problems).toEqual(['files-1.zip: not given']);
    const damaged = zip.slice();
    damaged[damaged.length - 200] = damaged[damaged.length - 200]! ^ 0xff;
    expect(verifyParts(manifest, new Map([['files-1.zip', damaged]])).problems[0]).toBe('files-1.zip: its checksum is not the one in the manifest');
  });
});
