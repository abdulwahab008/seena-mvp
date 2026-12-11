import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';
import { PORTAL_PAGES } from '../lib/portal/pages';

// Audit findings UX-11 and UX-06: the parent portal on a small phone, and in Urdu.
//
// A parent used to land on Homework, facing one sideways-scrolling row of nineteen small links.
// The child they picked was forgotten on the next page. A parent whose child had left was told
// "No child is linked". Most pages stayed in English after choosing Urdu, and the Urdu typeface
// depended on what the phone happened to have installed.

const PHONE = { width: 360, height: 780 };

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/portal\/home$/);
}

/** A parent account linked to the given students, built the way activation builds one. */
async function parentOf(db: Awaited<ReturnType<typeof seedFeesTenant>>['db'], tenant: string, studentIds: string[], label: string) {
  const email = `parent-${randomUUID().slice(0, 8)}@${label}.test`;
  const { data: user } = await db.auth.admin.createUser({ email, password: SEED_PASSWORD, email_confirm: true });
  const { data: guardian } = await db
    .from('guardian')
    .insert({ tenant_id: tenant, name_en: 'Home Parent', phone_e164: `+92300${Math.floor(1000000 + Math.random() * 8999999)}`, auth_user_id: user.user!.id })
    .select('id')
    .single();
  for (const studentId of studentIds) {
    await db.from('student_guardian').insert({ tenant_id: tenant, student_id: studentId, guardian_id: guardian!.id, relationship: 'father', is_primary: true, receives_billing: true });
  }
  return email;
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('a parent of two lands on a home screen that fits a phone, and the chosen child follows them from page to page', async ({ browser }) => {
  test.setTimeout(150000);
  const { db, tenant, challans } = await seedFeesTenant(2, 'home-e2e');
  const { data: enrolments } = await db.from('enrolment').select('id, student_id, student:student_id(name_en)').in('id', challans.map((c) => c.enrolment_id));
  const kids = (enrolments ?? [])
    .map((e) => ({ enrolmentId: e.id as string, studentId: e.student_id as string, name: (Array.isArray(e.student) ? e.student[0] : e.student)!.name_en as string }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const [first, second] = kids as [(typeof kids)[number], (typeof kids)[number]];
  const challanOf = (kid: (typeof kids)[number]) => challans.find((c) => c.enrolment_id === kid.enrolmentId)!.challan_no as string;
  const email = await parentOf(db, tenant, kids.map((k) => k.studentId), 'home-e2e');

  const phone = await browser.newContext({ viewport: PHONE });
  const page = await phone.newPage();

  // 1. Signing in lands on the home screen, not on Homework.
  await signIn(page, email);
  await expect(page.getByTestId('portal-home')).toBeVisible();
  await expect(page.getByTestId('home-child')).toHaveCount(2);
  // Every page of the portal has a large tile.
  await expect(page.getByTestId('home-tile')).toHaveCount(PORTAL_PAGES.length);

  // 2. The menu fits the phone: Home, four main pages and More. Nothing runs off the side.
  const nav = page.getByTestId('portal-nav');
  await expect(nav.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  for (const name of ['Attendance', 'Fees', 'Homework', 'Results']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'More', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Timetable', exact: true })).toBeHidden();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Each menu link is tall enough for a thumb.
  for (const box of await nav.getByRole('link').evaluateAll((links) => links.filter((l) => (l as HTMLElement).offsetParent !== null).map((l) => l.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(40);
  }

  // 3. Choosing the second child here is remembered on every page that shows one child.
  await page.getByTestId('home-child').filter({ hasText: second.name }).click();
  await expect(page.getByTestId('home-showing')).toContainText(second.name);

  await page.goto('/portal/fees');
  await expect(page.getByTestId(`challan-card-${challanOf(second)}`)).toBeVisible();
  await expect(page.getByTestId(`challan-card-${challanOf(first)}`)).toHaveCount(0);

  await page.goto('/portal/attendance');
  await expect(page.getByTestId(`attendance-child-${second.name}`)).toHaveClass(/bg-primary/);

  await page.goto('/portal/homework');
  await expect(page.getByTestId(`homework-child-${second.name}`)).toHaveClass(/bg-primary/);
  await expect(page.getByTestId(`homework-child-${first.name}`)).not.toHaveClass(/bg-primary/);

  // 4. Switching on one page carries to the next, and back to the home screen.
  await page.getByTestId(`homework-child-${first.name}`).click();
  await expect(page.getByTestId(`homework-child-${first.name}`)).toHaveClass(/bg-primary/);
  await page.goto('/portal/fees');
  await expect(page.getByTestId(`challan-card-${challanOf(first)}`)).toBeVisible();
  await page.goto('/portal/home');
  await expect(page.getByTestId('home-showing')).toContainText(first.name);

  // 5. A page that is not in the short menu shows there while it is open, and "More" leads back to all the tiles.
  await page.getByTestId('home-tile').filter({ hasText: 'Timetable' }).click();
  await expect(page).toHaveURL(/\/portal\/timetable$/);
  await expect(nav.getByRole('link', { name: 'Timetable', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'More', exact: true }).click();
  await expect(page).toHaveURL(/\/portal\/home#all$/);

  // 6. An address naming somebody else's child opens the parent's own child, never the other one.
  await page.goto(`/portal/home?child=${randomUUID()}`);
  await expect(page.getByTestId('home-child')).toHaveCount(2);

  // 7. Every page names the child the same way in its address: ?child=<the student>.
  for (const [path, testId] of [
    ['/portal/fees', `fees-child-${second.name}`],
    ['/portal/attendance', `attendance-child-${second.name}`],
    ['/portal/homework', `homework-child-${second.name}`],
    ['/portal/timetable', `timetable-child-${second.name}`],
    ['/portal/results', `results-child-${second.name}`],
  ] as const) {
    await page.goto(path);
    const href = await page.getByTestId(testId).getAttribute('href');
    expect(href, path).toContain(`child=${second.studentId}`);
    expect(href, path).not.toMatch(/enrolment=|section=/);
  }

  // 8. A link made before this, which named the enrolment, still opens that child (the other
  //    one was chosen last, so it is the address that decides).
  await page.goto(`/portal/fees?child=${first.studentId}`);
  await expect(page.getByTestId(`challan-card-${challanOf(first)}`)).toBeVisible();
  await page.goto(`/portal/fees?enrolment=${second.enrolmentId}`);
  await expect(page.getByTestId(`challan-card-${challanOf(second)}`)).toBeVisible();
  await expect(page.getByTestId(`challan-card-${challanOf(first)}`)).toHaveCount(0);
  await phone.close();
});

test('choosing Urdu turns the whole portal to Urdu, right to left, in a typeface the app brings with it', async ({ browser }) => {
  test.setTimeout(150000);
  const { db, tenant, challans } = await seedFeesTenant(1, 'home-ur-e2e');
  const { data: enrolment } = await db.from('enrolment').select('student_id').eq('id', challans[0]!.enrolment_id).single();
  const email = await parentOf(db, tenant, [enrolment!.student_id as string], 'home-ur-e2e');

  const phone = await browser.newContext({ viewport: PHONE });
  const page = await phone.newPage();
  await signIn(page, email);

  await page.getByTestId('language-toggle').click();
  await expect(page.getByRole('heading', { name: 'خوش آمدید' })).toBeVisible();
  await expect(page.locator('[dir="rtl"][lang="ur"]').first()).toBeVisible();
  await expect(page.getByTestId('portal-nav').getByRole('link', { name: 'مزید', exact: true })).toBeVisible();

  // The pages that used to stay in English.
  const headings: Array<[string, string]> = [
    ['/portal/attendance', 'حاضری'],
    ['/portal/homework', 'ہوم ورک'],
    ['/portal/timetable', 'ٹائم ٹیبل'],
    ['/portal/results', 'نتائج'],
    ['/portal/datesheet', 'ڈیٹ شیٹ'],
    ['/portal/circulars', 'سرکلر'],
    ['/portal/calendar', 'تقریبات اور چھٹیاں'],
    ['/portal/remarks', 'اساتذہ کے ریمارکس'],
    ['/portal/consent', 'رضامندی'],
    ['/portal/tickets', 'مدد اور شکایات'],
    ['/portal/link-child', 'ایک اور بچہ شامل کریں'],
  ];
  for (const [path, heading] of headings) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 2, name: heading }), path).toBeVisible();
    expect(await overflow(page), `${path} fits the phone`).toBeLessThanOrEqual(0);
  }

  // Month names are Urdu; the figures stay Latin.
  await page.goto('/portal/attendance');
  const month = await page.getByTestId('attendance-current-month-label').innerText();
  expect(month).toMatch(/\d{4}/);
  expect(month).not.toMatch(/[A-Za-z]/);
  expect(month).not.toMatch(/[٠-٩۰-۹]/);

  // The Urdu typeface is served by the app and really loads, whatever the phone has installed.
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    const family = getComputedStyle(document.querySelector('h2')!).fontFamily;
    await document.fonts.load(`16px ${family.split(',')[0]}`, 'حاضری');
    return { family, loaded: [...document.fonts].some((f) => f.family.includes('Noto Nastaliq Urdu') && f.status === 'loaded') };
  });
  expect(font.family).toContain('Noto Nastaliq Urdu');
  expect(font.loaded).toBe(true);

  // Back to English for whoever signs in next on this account.
  await page.getByTestId('language-toggle').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Attendance' })).toBeVisible();
  await phone.close();
});

test('a parent whose child has left is told so, and is not asked to link a child again', async ({ page }) => {
  test.setTimeout(120000);
  const { db, tenant, challans } = await seedFeesTenant(1, 'home-left-e2e');
  const { data: enrolment } = await db.from('enrolment').select('id, student_id, student:student_id(name_en)').eq('id', challans[0]!.enrolment_id).single();
  const studentId = enrolment!.student_id as string;
  const name = (Array.isArray(enrolment!.student) ? enrolment!.student[0] : enrolment!.student)!.name_en as string;
  const email = await parentOf(db, tenant, [studentId], 'home-left-e2e');

  // The child leaves the school.
  const left = await db.from('enrolment').update({ status: 'left' }).eq('id', enrolment!.id);
  expect(left.error).toBeNull();
  const gone = await db.from('student').update({ status: 'left' }).eq('id', studentId);
  expect(gone.error).toBeNull();

  await signIn(page, email);
  const notice = page.getByTestId('portal-home-empty');
  await expect(notice).toHaveAttribute('data-reason', 'left');
  await expect(page.getByTestId('no-child-left')).toContainText(`No longer enrolled at the school: ${name}`);
  await expect(page.getByText('No child is linked to this account yet.')).toHaveCount(0);
  // The tiles are still there: circulars, the calendar and help do not need a current child.
  await expect(page.getByTestId('home-tile')).toHaveCount(PORTAL_PAGES.length);

  await page.goto('/portal/fees');
  await expect(page.getByTestId('portal-fees-empty')).toHaveAttribute('data-reason', 'left');
});

test('a phone can add the app to its home screen', async ({ page, request }) => {
  // The description is public: a browser asks for it without the session cookie.
  const response = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const manifest = await response.json();
  expect(manifest.name).toBe('Classora');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/dashboard');
  const sizes = (manifest.icons as Array<{ sizes: string; src: string; purpose: string }>).map((i) => `${i.sizes} ${i.purpose}`);
  expect(sizes).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']));
  for (const icon of manifest.icons as Array<{ src: string }>) {
    const image = await request.get(icon.src, { maxRedirects: 0 });
    expect(image.status(), icon.src).toBe(200);
    expect(image.headers()['content-type']).toBe('image/png');
  }

  // Every page points at it, and gives an iPhone its own icon.
  await page.goto('/login');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#2E44B8');
});
