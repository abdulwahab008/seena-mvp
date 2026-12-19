import { test, expect, type Page } from '@playwright/test';
import { pageReady, openFold } from './support/ready';
import { randomUUID } from 'node:crypto';
import { seedSchoolOwner, seedSection, SCHOOL_OWNER_PASSWORD, type SeededSchoolOwner } from './support/school-owner-seed';

// Audit step 1.18.
//   ACAD-06  a principal completes a walk-in admission (it used to fail at the last step);
//   ACAD-14  the desk records the documents it saw, who the parent is and the father's name;
//   ACAD-13  an application can be rejected or withdrawn from the applications list.

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function seedPrincipal(owner: SeededSchoolOwner): Promise<{ email: string; password: string }> {
  const email = `principal-${randomUUID().slice(0, 8)}@admissions-118-e2e.test`;
  const { data: created, error: e1 } = await owner.admin.auth.admin.createUser({ email, password: SCHOOL_OWNER_PASSWORD, email_confirm: true });
  if (e1 || !created.user) throw e1 ?? new Error('principal creation failed');
  const { error: e2 } = await owner.admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: owner.tenantId, app_role: 'principal', full_name: 'E2E Principal' });
  if (e2) throw e2;
  const { error: e3 } = await owner.admin.from('user_campus').insert({ user_id: created.user.id, tenant_id: owner.tenantId, campus_id: owner.campusId });
  if (e3) throw e3;
  return { email, password: SCHOOL_OWNER_PASSWORD };
}

/** Class 1 asks for the B-Form and a passport photo (both required) and, optionally, a medical certificate. */
async function seedClassOneChecklist(owner: SeededSchoolOwner) {
  const { data: level, error: e1 } = await owner.admin.from('class_level').select('ordinal').eq('tenant_id', owner.tenantId).eq('code', '1').single();
  if (e1 || !level) throw e1 ?? new Error('class 1 not seeded');
  const rule = (docType: string, isMandatory: boolean) => ({
    tenant_id: owner.tenantId,
    campus_id: owner.campusId,
    min_class_ordinal: level.ordinal,
    max_class_ordinal: level.ordinal,
    doc_type: docType,
    is_mandatory: isMandatory,
    min_count: 1,
    effective_from: '2024-01-01',
  });
  const { error } = await owner.admin
    .from('admission_document_requirement')
    .insert([rule('b_form', true), rule('passport_photo', true), rule('medical_certificate', false)]);
  if (error) throw error;
}

async function recordApplication(page: Page, childName: string, phone: string) {
  await page.goto('/admissions/enquiries');
  await openFold(page, 'enquiry-add');
  await pageReady(page);
  await page.getByTestId('enquiry-class-trigger').click();
  await page.getByRole('option', { name: 'Class 1', exact: true }).click();
  await page.getByLabel("Child's name").fill(childName);
  await page.getByLabel('Date of birth').fill('2020-01-01');
  await page.getByLabel('Parent/guardian name').fill('Nadia Parent');
  await page.getByLabel('Phone').fill(phone);
  await page.getByRole('button', { name: 'Record enquiry' }).click();
  const enquiryCard = page.locator('[data-testid^="enquiry-row-"]').filter({ hasText: childName });
  await expect(enquiryCard).toBeVisible();
  await enquiryCard.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('Application submitted.')).toBeVisible();
}

test('a principal admits a walk-in child, and the desk records only the documents it saw', async ({ page }) => {
  const owner = await seedSchoolOwner('admissions-118');
  await seedSection(owner, '1');
  await seedClassOneChecklist(owner);
  const principal = await seedPrincipal(owner);

  await signIn(page, principal.email, principal.password);
  await page.goto('/admissions/walk-in');
  await pageReady(page);
  await expect(page.locator('h1')).toContainText('Walk-in Admission Desk');

  const childName = `Hamza Tariq ${Date.now().toString().slice(-5)}`;
  await page.locator('#walkin-childName').fill(childName);
  await page.getByTestId('walkin-dob').click();
  await page.locator('[data-testid="walkin-dob-popover"] select').last().selectOption('2019');
  await page.locator('[data-testid="walkin-dob-popover"]').getByRole('button', { name: '15', exact: true }).first().click();
  await page.getByTestId('walkin-gender-male').click();

  // The mother brought the child: the form then asks for the father's name.
  await page.locator('#walkin-parentName').fill('Sadia Bibi');
  await expect(page.getByTestId('walkin-father-note')).toContainText("Sadia Bibi is recorded as the father's name.");
  await page.locator('#walkin-phone').fill('03004567123');
  await page.getByTestId('walkin-relationship').click();
  await page.getByRole('option', { name: 'Mother', exact: true }).click();
  await expect(page.getByTestId('walkin-submit-btn')).toBeDisabled();
  await page.locator('#walkin-fatherName').fill('Tariq Mehmood');

  await page.locator('#walkin-admissionFee').fill('0');

  // Nothing is ticked to begin with; she has the B-Form but not the photo.
  const docs = page.getByTestId('walkin-documents');
  await expect(docs).toContainText('B-Form · required');
  await expect(docs).toContainText('Medical certificate · optional');
  await expect(page.getByTestId('walkin-docs-outstanding')).toHaveText('Still to bring: Passport photo, B-Form.');
  await page.getByTestId('walkin-doc-b_form').check({ force: true });
  await expect(page.getByTestId('walkin-docs-outstanding')).toHaveText('Still to bring: Passport photo.');

  await page.getByTestId('walkin-submit-btn').click();
  await expect(page.getByText(/Admitted Successfully!/i)).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('walkin-outstanding-docs')).toContainText('Passport photo');

  // What was written down.
  const { data: student, error: e1 } = await owner.admin
    .from('student')
    .select('id, father_name_en')
    .eq('tenant_id', owner.tenantId)
    .eq('name_en', childName)
    .single();
  if (e1 || !student) throw e1 ?? new Error('student not created');
  expect(student.father_name_en).toBe('Tariq Mehmood');

  const { data: link } = await owner.admin.from('student_guardian').select('relationship, is_primary').eq('student_id', student.id).single();
  expect(link).toEqual({ relationship: 'mother', is_primary: true });

  const { data: submissions } = await owner.admin
    .from('admission_document_submission')
    .select('doc_type, status, promised_deadline')
    .eq('tenant_id', owner.tenantId)
    .order('doc_type');
  expect((submissions ?? []).map((s) => `${s.doc_type}=${s.status}`).sort()).toEqual(['b_form=verified', 'passport_photo=promised']);
  expect((submissions ?? []).find((s) => s.doc_type === 'passport_photo')?.promised_deadline).toBeTruthy();
});

test('an application is rejected with a reason, and another is withdrawn after its fee was paid', async ({ page }) => {
  const owner = await seedSchoolOwner('admissions-118');
  await seedSection(owner, '1');
  await signIn(page, owner.email, owner.password);

  await recordApplication(page, 'Reject Me Child', '03007771001');
  await recordApplication(page, 'Withdraw Me Child', '03007771002');

  await page.goto('/admissions/applications');
  await pageReady(page);

  // The school turns one down before any offer.
  const rejected = page.locator('[data-testid^="application-row-"]').filter({ hasText: 'Reject Me Child' });
  await rejected.getByTestId(/^reject-application-/).click();
  await rejected.getByTestId(/^close-application-confirm-/).click();
  await expect(page.getByText('Give a reason.')).toBeVisible();
  await rejected.getByTestId(/^close-application-reason-/).fill('Over the age limit for class 1');
  await rejected.getByTestId(/^close-application-confirm-/).click();
  await expect(page.getByText('Application rejected.')).toBeVisible();
  await expect(rejected.getByTestId(/^application-status-/)).toHaveText('rejected');
  await expect(rejected.getByTestId(/^application-close-reason-/)).toHaveText('Reason: Over the age limit for class 1');
  // A closed application offers no further decisions.
  await expect(rejected.getByTestId(/^reject-application-/)).toHaveCount(0);
  await expect(rejected.getByTestId(/^withdraw-application-/)).toHaveCount(0);
  await expect(rejected.getByRole('button', { name: 'Issue offer' })).toHaveCount(0);

  // The other family accepts an offer, pays by bank transfer, then pulls out.
  const withdrawn = page.locator('[data-testid^="application-row-"]').filter({ hasText: 'Withdraw Me Child' });
  await withdrawn.getByLabel('Admission fee').fill('5000');
  await withdrawn.getByRole('button', { name: 'Issue offer' }).click();
  await expect(page.getByText('Offer issued.')).toBeVisible();
  // With an offer out, the school can no longer reject: only the family can withdraw.
  await expect(withdrawn.getByTestId(/^reject-application-/)).toHaveCount(0);
  await withdrawn.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByText('Offer accepted.')).toBeVisible();
  await withdrawn.getByTestId(/^payment-amount-/).fill('5000');
  await withdrawn.getByTestId(/^payment-mode-trigger-/).click();
  await page.getByRole('option', { name: 'online', exact: true }).click();
  await withdrawn.getByTestId(/^record-payment-submit-/).click();
  await expect(page.getByText('Payment recorded.')).toBeVisible();

  await withdrawn.getByTestId(/^withdraw-application-/).click();
  await withdrawn.getByTestId(/^close-application-reason-/).fill('Family moved to Lahore');
  await withdrawn.getByTestId(/^close-application-confirm-/).click();
  await expect(page.getByText(/Application withdrawn\. PKR 5,000 admission fee was already received/)).toBeVisible();
  await expect(withdrawn.getByTestId(/^application-status-/)).toHaveText('withdrawn');
  await expect(withdrawn.getByTestId(/^application-close-reason-/)).toHaveText('Reason: Family moved to Lahore');
  await expect(withdrawn.getByTestId(/^withdrawn-fee-/)).toContainText('PKR 5,000 admission fee was received before the withdrawal');
  // The enrol form went with the offer.
  await expect(withdrawn.getByTestId(/^enrol-submit-/)).toHaveCount(0);

  // In the database: the offer is closed and the money is still on record.
  const { data: apps } = await owner.admin.from('admission_application').select('id, status, close_reason').eq('tenant_id', owner.tenantId);
  expect((apps ?? []).map((a) => a.status).sort()).toEqual(['rejected', 'withdrawn']);
  const withdrawnApp = (apps ?? []).find((a) => a.status === 'withdrawn')!;
  const { data: offer } = await owner.admin.from('admission_offer').select('id, status').eq('application_id', withdrawnApp.id).single();
  expect(offer?.status).toBe('declined');
  const { data: payments } = await owner.admin.from('admission_fee_payment').select('amount_paisa, consumed_by_enrolment_id').eq('offer_id', offer!.id);
  expect(payments).toEqual([{ amount_paisa: 500000, consumed_by_enrolment_id: null }]);
});
