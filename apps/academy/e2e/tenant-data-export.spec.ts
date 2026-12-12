import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';
import { readZip } from '../lib/tenant-export/archive';

// FR-A19: the Owner exports the whole school; the archive has the CSVs (with a BOM) and a manifest;
// a Principal is refused; an expired link answers EXPORT_LINK_EXPIRED.
// Audit HR-16: the archive holds every table of records (data/), files with names in place of ids
// (readable/) and a README; the screen says what is in it and what is not. The uploaded files
// come in parts beside it (files-N.zip), with the same checks on their links; a file the records
// name but storage does not have is listed as left out; who signs in with what is in data/.

const SECRET = process.env.EXPORT_WORKER_SECRET!;

test('the owner exports all school data; a principal cannot; the link expires', async ({ page, browser, baseURL, request }) => {
  test.setTimeout(180000);
  const { db, email, tenant, campusId } = await seedFeesTenant(3, 'tenantexport-e2e');

  const principalEmail = `principal-${tenant.slice(0, 8)}@tenantexport-e2e.test`;
  const { data: p } = await db.auth.admin.createUser({ email: principalEmail, password: SEED_PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: p.user!.id, tenant_id: tenant, app_role: 'principal', full_name: 'Export Principal' });
  await db.from('user_campus').insert({ user_id: p.user!.id, tenant_id: tenant, campus_id: campusId });

  // One student has a photo in storage; another's record names a photo that storage does not have.
  const { data: kids } = await db.from('student').select('id').eq('tenant_id', tenant).order('id').limit(2);
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(`photo of ${kids![0]!.id}`), 0xff, 0xd9]);
  const photoPath = `${tenant}/${kids![0]!.id}.jpg`;
  const lostPath = `${tenant}/${kids![1]!.id}.jpg`;
  const up = await db.storage.from('student-photos').upload(photoPath, photo, { contentType: 'image/jpeg' });
  expect(up.error).toBeNull();
  await db.from('student').update({ photo_path: photoPath }).eq('id', kids![0]!.id);
  await db.from('student').update({ photo_path: lostPath }).eq('id', kids![1]!.id);

  const signIn = async (pg: import('@playwright/test').Page, e: string) => {
    await pg.goto('/login');
    await pg.waitForLoadState('networkidle');
    await pg.getByLabel('Email').fill(e);
    await pg.getByLabel('Password').fill(SEED_PASSWORD);
    await pg.getByRole('button', { name: 'Sign in' }).click();
    await expect(pg).not.toHaveURL(/\/login/);
  };

  await signIn(page, email);
  await page.goto('/settings/data-export');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('export-contents')).toContainText('names in place of codes');
  await expect(page.getByTestId('export-contents')).toContainText('Uploaded files: photographs');
  await expect(page.getByTestId('export-contents')).toContainText('Not in the file: passwords and keys');
  await page.getByTestId('request-tenant-export').click();
  await expect(page.getByTestId('tenant-export')).toHaveCount(1);

  await expect.poll(async () => (await request.post('/api/internal/exports/run', { headers: { 'x-worker-secret': SECRET } })).status(), { timeout: 60_000 }).toBe(200);
  await page.reload();
  await expect(page.getByTestId('tenant-export').first()).toContainText('done', { timeout: 60000 });

  const link = await page.getByTestId('tenant-export-download').first().getAttribute('href');
  const file = await page.request.get(link!);
  expect(file.status()).toBe(200);
  const body = await file.body();
  expect(body.subarray(0, 2).toString()).toBe('PK');
  expect(body.toString('latin1')).toContain('manifest.json');
  expect(body.toString('latin1')).toContain('students.csv');

  // HR-16: what is inside.
  const zip = readZip(new Uint8Array(body));
  const text = (name: string) => new TextDecoder('utf-8').decode(zip.get(name)!);
  for (const name of ['README.txt', 'manifest.json', 'readable/students.csv', 'readable/staff.csv', 'data/student.csv', 'data/enrolment.csv', 'data/class_level.csv', 'data/class_section.csv', 'data/academic_session.csv', 'data/tenant.csv', 'data/app_user.csv']) {
    expect([...zip.keys()], name).toContain(name);
  }
  // The file for people: three students, each with a class and a section by name, and no id anywhere in it.
  const readable = text('readable/students.csv').trim().split('\r\n');
  expect(readable[0]).toContain('gr_number,name');
  expect(readable[0]).toContain('class,section');
  expect(readable).toHaveLength(4);
  expect(readable.slice(1).join('\n')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  const { data: placed } = await db.from('enrolment').select('class_level(name_en), class_section(name)').eq('tenant_id', tenant).limit(1).single();
  const where = placed as unknown as { class_level: { name_en: string }; class_section: { name: string } };
  expect(readable.slice(1).some((line) => line.includes(`${where.class_level.name_en},${where.class_section.name}`))).toBe(true);
  // The records as stored: the ids in the enrolment file resolve inside the archive.
  const cells = (name: string) => text(name).trim().split('\r\n').map((line) => line.split(','));
  const enrolments = cells('data/enrolment.csv');
  const classCol = enrolments[0]!.indexOf('class_level_id');
  const classIds = new Set(cells('data/class_level.csv').slice(1).map((r) => r[0]));
  expect(enrolments).toHaveLength(4);
  for (const row of enrolments.slice(1)) expect(classIds.has(row[classCol]!)).toBe(true);
  expect(cells('data/tenant.csv')).toHaveLength(2);
  // Only this school.
  expect(text('data/student.csv').trim().split('\r\n')).toHaveLength(4);
  const manifest = JSON.parse(text('manifest.json'));
  expect(manifest.format).toBe('seena-tenant-export/3');
  expect(manifest.empty_tables).toContain('hostel_room');
  expect(manifest.not_included.some((n: { table: string; reason: string }) => n.table === 'audit_log' && n.reason === 'own_export')).toBe(true);
  expect(manifest.files.some((f: { file: string }) => f.file === 'data/hostel_room.csv')).toBe(false);
  const readme = text('README.txt');
  expect(readme).toContain('readable/students.csv');
  expect(readme).toContain('UPLOADED FILES');
  expect(readme).toContain('files-1.zip');
  await expect(page.getByTestId('tenant-export').first()).toContainText('records in');

  // Who signs in with what: the owner's email, never a password.
  const signIns = text('data/auth_sign_in.csv');
  expect(signIns.split('\r\n')[0]).toBe('tenant_id,user_id,email,phone');
  expect(signIns).toContain(email);
  expect(signIns).toContain(principalEmail);

  // The uploaded files: one part with the photo; the lost one is listed as left out.
  expect(manifest.uploaded_files.parts).toHaveLength(1);
  expect(manifest.uploaded_files.files).toEqual([{ file: `files/student-photos/${photoPath}`, part: 1, bytes: photo.length, sha256: createHash('sha256').update(photo).digest('hex'), tables: ['student'] }]);
  expect(manifest.uploaded_files.not_included).toEqual([expect.objectContaining({ bucket: 'student-photos', path: lostPath, reason: 'not_in_storage' })]);
  await expect(page.getByTestId('tenant-export-part')).toHaveCount(1);
  await expect(page.getByTestId('tenant-export-part')).toHaveText(/Part 1 \(1 file, /);
  const partLink = await page.getByTestId('tenant-export-part').getAttribute('href');
  expect(partLink).toMatch(/\?part=1$/);
  const partFile = await page.request.get(partLink!);
  expect(partFile.status()).toBe(200);
  const part = readZip(new Uint8Array(await partFile.body()));
  expect([...part.keys()].sort()).toEqual([`files/student-photos/${photoPath}`, 'part.json']);
  expect(Buffer.from(part.get(`files/student-photos/${photoPath}`)!).equals(Buffer.from(photo))).toBe(true);
  expect(JSON.parse(new TextDecoder().decode(part.get('part.json')!)).files).toHaveLength(1);
  expect((await page.request.get(link!.replace(/$/, '?part=2'), { maxRedirects: 0 })).status()).toBe(404);

  const { data: audit } = await db.from('tenant_export_audit').select('checksum_sha256, row_counts').eq('tenant_id', tenant);
  expect(audit).toHaveLength(1);
  expect(audit![0]!.checksum_sha256).toMatch(/^[0-9a-f]{64}$/);
  expect((audit![0]!.row_counts as Record<string, number>)['data/student.csv']).toBe(3);
  expect((audit![0]!.row_counts as Record<string, number>)['readable/students.csv']).toBe(3);

  // A Principal is refused, in the UI and at the link.
  const pctx = await browser.newContext({ baseURL: baseURL ?? undefined });
  const pp = await pctx.newPage();
  await signIn(pp, principalEmail);
  await pp.goto('/settings/data-export');
  await expect(pp.getByTestId('export-not-permitted')).toBeVisible();
  const denied = await pp.request.get(link!, { maxRedirects: 0 });
  expect(denied.status()).toBe(403);
  expect((await pp.request.get(partLink!, { maxRedirects: 0 })).status()).toBe(403);
  await pctx.close();

  // 73 hours later the link is dead.
  const { data: reqRow } = await db.from('data_export_request').select('id').eq('tenant_id', tenant).single();
  await db.from('data_export_request').update({ completed_at: new Date(Date.now() - 73 * 3600e3).toISOString(), expires_at: new Date(Date.now() - 1 * 3600e3).toISOString() }).eq('id', reqRow!.id);
  const expired = await page.request.get(link!, { maxRedirects: 0 });
  expect(expired.status()).toBe(410);
  expect((await expired.json()).code).toBe('EXPORT_LINK_EXPIRED');
  const expiredPart = await page.request.get(partLink!, { maxRedirects: 0 });
  expect(expiredPart.status()).toBe(410);
  await page.reload();
  await expect(page.getByTestId('tenant-export-part')).toHaveCount(0);
});
