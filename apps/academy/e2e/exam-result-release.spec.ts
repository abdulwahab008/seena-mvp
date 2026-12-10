import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, HR_SEED_PASSWORD } from './support/hr-seed';

// Audit step 1.15 (ACAD-04, ACAD-03): results reach families only once the school releases
// them, and a paper that has marks cannot be deleted from the set-up screen.

async function seedResults(label: string) {
  const seed = await seedHrTenant(label);
  const { db, tenantId: tenant_id, campusId: campus_id, runId } = seed;
  const one = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<{ id: string }> => {
    const { data, error } = await q;
    if (error || !data) throw new Error(`${what}: ${error?.message}`);
    return data as { id: string };
  };
  const session = await one(db.from('academic_session').select('id').eq('tenant_id', tenant_id).single(), 'session');
  const level = await one(db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '5').single(), 'level');
  const base = { tenant_id, campus_id, session_id: session.id };
  const section = await one(db.from('class_section').insert({ ...base, class_level_id: level.id, name: 'A', capacity: 30 }).select('id').single(), 'section');
  const empty = await one(db.from('class_section').insert({ ...base, class_level_id: level.id, name: 'B', capacity: 30 }).select('id').single(), 'section B');
  const term = await one(
    db.from('exam_term').insert({ ...base, code: 'MID', name: 'Mid Term', sequence: 1, weight_bp: 0, counts_toward_annual: false, status: 'active' }).select('id').single(),
    'term',
  );
  const subject = await one(db.from('subject').insert({ tenant_id, code: 'MATH', name_en: 'Mathematics' }).select('id').single(), 'subject');
  const classSubject = await one(db.from('class_subject').insert({ ...base, class_level_id: level.id, subject_id: subject.id, weekly_periods: 5 }).select('id').single(), 'class subject');
  const examSubject = await one(db.from('exam_subject').insert({ tenant_id, campus_id, exam_term_id: term.id, class_subject_id: classSubject.id }).select('id').single(), 'exam subject');
  await one(db.from('exam_subject_component').insert({ tenant_id, exam_subject_id: examSubject.id, component: 'theory', max_marks: 100, pass_marks: 33, sequence: 1 }).select('id').single(), 'component');

  const student = await one(db.from('student').insert({ tenant_id, campus_id, gr_number: `REL-${runId}`, name_en: 'Ayesha Noor', dob: '2015-01-01', gender: 'female', status: 'active' }).select('id').single(), 'student');
  const enrol = await one(db.from('enrolment').insert({ ...base, class_level_id: level.id, section_id: section.id, student_id: student.id, roll_no: 1, status: 'active' }).select('id').single(), 'enrolment');

  // A parent with a portal login.
  const parentEmail = `parent-${runId}@${label}.test`;
  const { data: created, error: uerr } = await db.auth.admin.createUser({ email: parentEmail, password: HR_SEED_PASSWORD, email_confirm: true });
  if (uerr) throw new Error(`parent: ${uerr.message}`);
  await db.from('app_user').insert({ user_id: created.user!.id, tenant_id, app_role: 'parent', full_name: 'Ayesha Mother' });
  const guardian = await one(db.from('guardian').insert({ tenant_id, name_en: 'Ayesha Mother', phone_e164: '+923001119901', auth_user_id: created.user!.id }).select('id').single(), 'guardian');
  await one(db.from('student_guardian').insert({ tenant_id, student_id: student.id, guardian_id: guardian.id, relationship: 'mother', is_primary: true, receives_academic: true, receives_billing: true }).select('student_id').single(), 'link');

  // The mark and the result it produced (approving the last paper works results out; here they are put in directly).
  await one(db.from('mark_entry').insert({ tenant_id, campus_id, exam_subject_id: examSubject.id, enrolment_id: enrol.id, component_code: 'theory', marks_obtained: 92 }).select('id').single(), 'mark');
  await one(
    db.from('subject_result').insert({ tenant_id, campus_id, exam_term_id: term.id, section_id: section.id, exam_subject_id: examSubject.id, enrolment_id: enrol.id, subject_id: subject.id, obtained: 92, max_marks: 100, pct: 92, is_pass: true }).select('id').single(),
    'result',
  );
  return { ...seed, sectionId: section.id, emptySectionId: empty.id, termId: term.id, examSubjectId: examSubject.id, parentEmail };
}

test('parents see a term only after the exam office releases the section, and lose it again if the release is taken back', async ({ page, browser, baseURL }) => {
  test.setTimeout(120000);
  const { db, mkUser, sectionId, emptySectionId, termId, parentEmail } = await seedResults('release-e2e');
  const controller = await mkUser('exams', 'exam_controller');

  const ctx = await browser.newContext({ baseURL: baseURL ?? undefined });
  const parent = await ctx.newPage();
  await signInAs(parent, parentEmail);
  await parent.goto('/portal/results');
  await expect(parent.getByTestId('portal-result-empty')).toBeVisible();
  await expect(parent.getByTestId('portal-result-table')).toHaveCount(0);

  // The exam office sees the result already, and the section waiting to be released.
  await signInAs(page, controller.email);
  await page.goto(`/exams/results?term=${termId}`);
  const board = page.getByTestId('release-board');
  await expect(board).toBeVisible();
  await expect(page.getByTestId('release-summary')).toContainText('0 of 1 section with results');
  await expect(page.getByTestId(`release-status-${sectionId}`)).toContainText('Not released');
  await expect(page.getByTestId(`release-status-${emptySectionId}`)).toContainText('Waiting for every paper to be approved');
  await expect(page.getByTestId(`release-one-${emptySectionId}`)).toHaveCount(0);

  await page.getByTestId('release-all').click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText('Results released for 1 section.')).toBeVisible();
  await expect(page.getByTestId(`release-status-${sectionId}`)).toContainText('Released');
  await expect(page.getByTestId(`release-status-${sectionId}`)).toContainText('by exams user');
  await expect(page.getByTestId('release-summary')).toContainText('1 of 1 section with results');
  const { count: released } = await db.from('exam_result_release').select('id', { count: 'exact', head: true }).eq('exam_term_id', termId);
  expect(released).toBe(1);

  await parent.reload();
  await expect(parent.getByTestId('portal-result-table')).toBeVisible();
  await expect(parent.getByTestId('portal-result-Mathematics')).toContainText('92');

  // Released by mistake: taken back, and the parent no longer sees it.
  await page.getByTestId(`release-withdraw-${sectionId}`).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText('Results taken back.')).toBeVisible();
  await expect(page.getByTestId(`release-status-${sectionId}`)).toContainText('Not released');
  await parent.reload();
  await expect(parent.getByTestId('portal-result-empty')).toBeVisible();
  await ctx.close();
});

test('a teacher cannot open the release board, and a paper with marks cannot be deleted', async ({ page }) => {
  test.setTimeout(120000);
  const { db, mkUser, termId, examSubjectId, owner } = await seedResults('paper-freeze-e2e');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });

  await signInAs(page, teacher.email);
  await page.goto(`/exams/results?term=${termId}`);
  await expect(page.getByRole('heading', { name: 'Term results' })).toBeVisible();
  await expect(page.getByTestId('release-board')).toHaveCount(0);
  await page.context().clearCookies();

  // The owner tries to delete the paper that already has a mark.
  await signInAs(page, owner.email);
  await page.goto('/exams/subjects');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('exam-subject-row-Mathematics').getByRole('button', { name: 'Remove' }).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText(/This paper cannot be deleted/).first()).toBeVisible();
  const { count: still } = await db.from('exam_subject').select('id', { count: 'exact', head: true }).eq('id', examSubjectId);
  expect(still).toBe(1);
  const { count: marks } = await db.from('mark_entry').select('id', { count: 'exact', head: true }).eq('exam_subject_id', examSubjectId);
  expect(marks).toBe(1);
});
