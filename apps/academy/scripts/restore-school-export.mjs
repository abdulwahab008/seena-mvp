#!/usr/bin/env node
// Loads a school data export back (audit HR-16). See docs/data-export.md, "Loading an archive back".
//
//   node scripts/restore-school-export.mjs verify <records.zip> [files-1.zip ...]
//       Checks the archive: every part is there with the checksum the manifest gives, and every
//       file in a part has the checksum its part lists. Changes nothing.
//
//   node scripts/restore-school-export.mjs check <records.zip> > check.sql
//   psql "$DATABASE_URL" -f check.sql
//       Proves the archive restores the school exactly, on the database it was made from: in one
//       transaction it takes the school's rows out of every exported table, loads the archive in
//       their place, compares every table with what was there, and rolls everything back.
//
//   node scripts/restore-school-export.mjs load <records.zip> > load.sql
//   psql "$DATABASE_URL" -f load.sql
//       Loads the school into a database that has the system's tables (every migration applied)
//       but not this school. Refuses if the school is already there.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore-school-export.mjs people <records.zip>
//       Makes each person's sign-in again, under the same user id, with the email or phone they
//       signed in with (data/auth_sign_in.csv). No password: each person sets one with "Forgot
//       password". Run it after the load.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/restore-school-export.mjs files <files-1.zip> ...
//       Puts the uploaded files back in their stores, at their paths, after checking each one.
//
// psql runs the scripts as the database owner (postgres): the load turns triggers off for its own
// session (session_replication_role = replica), so rows go in as they were, in any order.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

export function readZip(bytes) {
  const out = new Map();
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

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Who signs in with what: not a table of the school, so it is not loaded with the rest (see `people`). */
export const SIGN_INS = 'auth_sign_in';

/** Rows of a CSV written by the export (RFC 4180: quoted fields may hold commas, quotes and line breaks). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
      wasQuoted = true;
    } else if (ch === ',') {
      row.push(wasQuoted || cell !== '' ? cell : null);
      cell = '';
      wasQuoted = false;
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      if (ch === '\r') i++;
      row.push(wasQuoted || cell !== '' ? cell : null);
      rows.push(row);
      row = [];
      cell = '';
      wasQuoted = false;
    } else cell += ch;
  }
  if (cell !== '' || wasQuoted || row.length) {
    row.push(wasQuoted || cell !== '' ? cell : null);
    rows.push(row);
  }
  return rows;
}

/** The text of a CSV file in the archive, without its byte-order mark. */
function csvText(bytes) {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The header row of a CSV written by the export: plain column names, comma separated. */
function headerOf(text) {
  const end = text.indexOf('\r\n');
  return (end < 0 ? text : text.slice(0, end)).split(',').map((c) => (c.startsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c));
}

export function readRecords(bytes) {
  const zip = readZip(bytes);
  const manifestBytes = zip.get('manifest.json');
  if (!manifestBytes) throw new Error('This is not a school data export: it has no manifest.json.');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  if (!/^seena-tenant-export\/[23]$/.test(manifest.format)) throw new Error(`Unknown export format: ${manifest.format}`);
  if (!UUID.test(manifest.tenant_id)) throw new Error('The manifest names no school.');
  const files = manifest.files
    .filter((f) => f.folder === 'data')
    .map((f) => {
      const b = zip.get(f.file);
      if (!b) throw new Error(`${f.file} is listed in the manifest but missing from the archive.`);
      const text = csvText(b);
      return { ...f, text, columns: headerOf(text) };
    });
  return { manifest, files };
}

// Every data/ file goes through a staging table of text columns and is turned back into typed
// values by the database (app.export_restore_load), which knows each column's type.
function loadStatements(files) {
  const out = [];
  files.forEach((f, i) => {
    if (f.table === SIGN_INS) return;
    if (!/^[a-z_]+$/.test(f.table)) throw new Error(`Unexpected table name in the manifest: ${f.table}`);
    const staging = `export_restore_s${i + 1}`;
    const cols = f.columns.map(ident).join(', ');
    out.push(`-- ${f.file}: ${f.rows} rows`);
    out.push(`create temp table ${staging} (${f.columns.map((c) => `${ident(c)} text`).join(', ')}) on commit drop;`);
    out.push(`copy pg_temp.${staging} (${cols}) from stdin with (format csv, header true);`);
    // the data, then the end-of-data line, ending as the data's lines do (\r\n), which COPY insists on
    out.push(f.text.endsWith('\n') ? f.text.slice(0, -1) : f.text);
    out.push(f.text.includes('\r\n') ? '\\.\r' : '\\.');
    out.push(`insert into pg_temp.export_restore_loaded values (${literal(f.file)}, ${literal(f.table)}, ${f.rows}, app.export_restore_load(${literal(f.table)}, 'pg_temp.${staging}'::regclass));`);
  });
  return out;
}

export function loadSql({ manifest, files }) {
  return [
    `-- Loads school ${manifest.tenant_id} from export ${manifest.request_id} (${manifest.generated_at}).`,
    '\\set ON_ERROR_STOP on',
    'begin;',
    'set local session_replication_role = replica;',
    `do $$ begin if exists (select 1 from public.tenant where id = ${literal(manifest.tenant_id)}) then raise exception 'This school is already in this database. An archive is loaded into a database without it.'; end if; end $$;`,
    'create temp table export_restore_loaded (file text, table_key text, expected int, loaded int) on commit drop;',
    ...loadStatements(files),
    `do $$ declare r record; begin for r in select * from pg_temp.export_restore_loaded where loaded <> expected loop raise exception '%: % rows in the archive, % loaded', r.file, r.expected, r.loaded; end loop; end $$;`,
    "select count(*) as files, sum(loaded) as rows from pg_temp.export_restore_loaded;",
    'commit;',
    '',
  ].join('\n');
}

export function checkSql({ manifest, files }) {
  const tenant = literal(manifest.tenant_id);
  if (!UUID.test(manifest.request_id)) throw new Error('The manifest names no export.');
  // the export's own rows are left out of the comparison: an archive cannot hold its own ending
  const request = literal(manifest.request_id);
  return [
    `-- Checks export ${manifest.request_id} (${manifest.generated_at}) against school ${manifest.tenant_id}. Changes nothing: it ends in rollback.`,
    '\\set ON_ERROR_STOP on',
    'begin;',
    'set local session_replication_role = replica;',
    'create temp table export_restore_check (file text primary key, table_key text, cols text[], before text, after text) on commit drop;',
    ...files.filter((f) => f.table !== SIGN_INS).map(
      (f) =>
        `insert into pg_temp.export_restore_check (file, table_key, cols, before) values (${literal(f.file)}, ${literal(f.table)}, array[${f.columns.map(literal).join(', ')}]::text[], app.export_restore_fingerprint(${literal(f.table)}, ${tenant}, array[${f.columns.map(literal).join(', ')}]::text[], ${request}));`,
    ),
    `select app.export_restore_check_clear(${tenant}) as rows_taken_out;`,
    'create temp table export_restore_loaded (file text, table_key text, expected int, loaded int) on commit drop;',
    ...loadStatements(files),
    `update pg_temp.export_restore_check c set after = app.export_restore_fingerprint(c.table_key, ${tenant}, c.cols, ${request});`,
    '\\echo Tables that differ from the database (none is the result to want):',
    "select c.file, c.before, c.after from pg_temp.export_restore_check c where c.before is distinct from c.after order by c.file;",
    "select count(*) filter (where before = after) as tables_identical, count(*) as tables_in_archive from pg_temp.export_restore_check;",
    'rollback;',
    '',
  ].join('\n');
}

export function verifyParts(manifest, partBytesByName) {
  const problems = [];
  const parts = manifest.uploaded_files?.parts ?? [];
  for (const p of parts) {
    const bytes = partBytesByName.get(p.file);
    if (!bytes) {
      problems.push(`${p.file}: not given`);
      continue;
    }
    if (sha256(bytes) !== p.sha256) problems.push(`${p.file}: its checksum is not the one in the manifest`);
    let index;
    let zip;
    try {
      zip = readZip(bytes);
      index = JSON.parse(new TextDecoder().decode(zip.get('part.json')));
    } catch {
      problems.push(`${p.file}: its list of files (part.json) cannot be read`);
      continue;
    }
    for (const f of index.files) {
      const b = zip.get(f.file);
      if (!b) problems.push(`${p.file}: ${f.file} is listed but missing`);
      else if (sha256(b) !== f.sha256) problems.push(`${p.file}: ${f.file} does not match its checksum`);
    }
  }
  return { parts: parts.length, problems };
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain', json: 'application/json', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

async function uploadParts(partPaths) {
  const { url, key } = storageEnv();
  let put = 0;
  for (const p of partPaths) {
    const zip = readZip(new Uint8Array(readFileSync(p)));
    const index = JSON.parse(new TextDecoder().decode(zip.get('part.json')));
    for (const f of index.files) {
      const bytes = zip.get(f.file);
      if (!bytes || sha256(bytes) !== f.sha256) throw new Error(`${path.basename(p)}: ${f.file} is damaged; nothing more is uploaded.`);
      const [, bucket, ...rest] = f.file.split('/');
      const objectPath = rest.map(encodeURIComponent).join('/');
      const ext = rest[rest.length - 1].split('.').pop().toLowerCase();
      const res = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, apikey: key, 'content-type': MIME[ext] ?? 'application/octet-stream', 'x-upsert': 'false' },
        body: bytes,
      });
      if (!res.ok) throw new Error(`${f.file}: the store answered ${res.status} ${await res.text()}`);
      put++;
    }
  }
  return put;
}

function storageEnv() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the project the school goes to.');
  return { url: url.replace(/\/$/, ''), key };
}

/** The people to make sign-ins for: user id, and the email or phone they signed in with. */
export function signInsOf({ files }) {
  const f = files.find((x) => x.table === SIGN_INS);
  if (!f) return [];
  const [header, ...rows] = parseCsv(f.text);
  const at = (name) => header.indexOf(name);
  return rows.map((r) => ({ id: r[at('user_id')], email: r[at('email')] ?? undefined, phone: r[at('phone')] ?? undefined })).filter((p) => p.id && (p.email || p.phone));
}

async function makeSignIns(archive) {
  const { url, key } = storageEnv();
  let made = 0;
  let there = 0;
  for (const p of signInsOf(archive)) {
    const body = { id: p.id, ...(p.email ? { email: p.email, email_confirm: true } : {}), ...(p.phone ? { phone: p.phone, phone_confirm: true } : {}) };
    const res = await fetch(`${url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) made++;
    else if (res.status === 422) there++;
    else throw new Error(`${p.id}: sign-in not made: ${res.status} ${await res.text()}`);
  }
  return { made, there };
}

async function main() {
  const [command, records, ...rest] = process.argv.slice(2);
  if (command === 'people') {
    const { made, there } = await makeSignIns(readRecords(new Uint8Array(readFileSync(records))));
    process.stderr.write(`${made} sign-ins made; ${there} were there already. Each person sets a password with "Forgot password".\n`);
    return;
  }
  if (command === 'files') {
    const put = await uploadParts([records, ...rest].filter(Boolean));
    process.stderr.write(`${put} files put back.\n`);
    return;
  }
  if (!['verify', 'check', 'load'].includes(command) || !records) {
    process.stderr.write('usage: restore-school-export.mjs verify|check|load|people <records.zip> [files-1.zip ...]\n       restore-school-export.mjs files <files-1.zip> ...\n');
    process.exit(2);
  }
  const archive = readRecords(new Uint8Array(readFileSync(records)));
  if (command === 'verify') {
    const parts = new Map(rest.map((p) => [path.basename(p).replace(/^.*-(files-\d+\.zip)$/, '$1'), new Uint8Array(readFileSync(p))]));
    const { parts: n, problems } = verifyParts(archive.manifest, parts);
    const rows = archive.files.reduce((s, f) => s + f.rows, 0);
    process.stdout.write(`${archive.files.length} data files, ${rows} rows; ${n} parts of uploaded files.\n`);
    for (const p of problems) process.stdout.write(`PROBLEM ${p}\n`);
    process.exit(problems.length ? 1 : 0);
  }
  process.stdout.write(command === 'check' ? checkSql(archive) : loadSql(archive));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}
