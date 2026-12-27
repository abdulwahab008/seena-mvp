import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { GuardianForm } from './guardian-form';
import { GuardianList } from './guardian-list';
import { EnrolForm } from './enrol-form';
import { FeePlanView, type FeePlanLineRow } from './fee-plan-view';
import { ConcessionAwardView, type AwardRow } from './concession-award-view';
import { LedgerView, type LedgerEntryRow } from './ledger-view';
import { PaymentView, type PaymentRow } from './payment-view';
import { ElectiveChoiceView, type ElectiveBucket } from './elective-choice-view';
import { DeleteStudentControl } from './delete-student-control';
import { EditStudentControl } from './edit-student-control';
import { WithdrawStudentControl } from './withdraw-student-control';
import { ReadmitStudentControl } from './readmit-student-control';
import { MedicalView, type StudentMedical } from './medical-view';
import { IncidentView } from './incident-view';
import { StudentLogin } from './student-login';
import { canSeeConcessionAwards, hasFeeAccess } from '@/lib/auth/fee-access';
import { formatDatePk } from '@/lib/dates';
import { PhotoUpload } from '@/components/photo-upload';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatPkr } from '@/lib/format-money';
import { frameRole } from '@/lib/frame';
import { loginName, schoolSignIn } from '@/lib/staff-login';

export const metadata = { title: 'Student profile' };

// supabase-js types every embedded to-one relation as a possible array —
// the FK is unique per enrolment/section row, so it's really ever 0 or 1.
function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export default async function StudentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseServer();

  // FR-A15 AC1: explicit filter, not just RLS — an Owner/Super Admin also
  // matches student_recycle_bin_read (OR'd with the ordinary SELECT
  // policy), so a soft-deleted student's page would otherwise keep
  // rendering as if nothing happened. The Recycle Bin is the only route to
  // a deleted student's record now.
  const { data: student } = await supabase
    .from('student')
    .select('id, name_en, name_ur, gr_number, dob, gender, campus_id, status, father_name_en, b_form_no, category_id, region_id, previous_school_id, religion, photo_path, no_readmission_flag')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  if (!student) notFound();

  // The latest 50; the incident list says so under them (<LatestOnly>).
  const { data: incidents } = await supabase
    .from('student_incident')
    .select('id, occurred_on, category, severity, description, action_taken, parent_informed')
    .eq('student_id', id)
    .order('occurred_on', { ascending: false })
    .limit(50);

  const [{ data: enrolment }, { data: allSections }, { data: guardianLinks }, { data: appUser }, { data: lookups }] = await Promise.all([
    // FR-A15: explicit filter — an enrolment can be soft-deleted on its
    // own (not only cascaded from its student), and an Owner/Super Admin
    // also matches enrolment_recycle_bin_read, so this would otherwise
    // keep showing a deleted enrolment as the student's active one.
    supabase
      .from('enrolment')
      .select('id, roll_no, session_id, class_section(name, class_level_id, class_level(name_en))')
      .eq('student_id', id)
      .eq('status', 'active')
      .is('deleted_at', null)
      // A promoted student has two active enrolments (this year's and next year's). The database
      // names one of them current; without this the page found two rows and showed "Not enrolled".
      .eq('is_current', true)
      .maybeSingle(),
    supabase.from('class_section').select('id, name, class_level(name_en, ordinal), session:session_id(name, is_current, status)').eq('campus_id', student.campus_id).eq('is_active', true),
    supabase
      .from('student_guardian')
      .select('guardian_id, relationship, is_primary, receives_billing, may_collect_child, portal_access, portal_blocked_at, guardian(name_en, phone_e164, auth_user_id, profession_id)')
      .eq('student_id', id)
      .is('to_date', null),
    frameRole(),
    supabase.from('student_lookup').select('id, kind, name, area, is_active').order('name'),
  ]);

  // Fee data (plan, payments, ledger) is for the fee staff; the admissions officer also sees concession
  // awards, which they request. The database returns nothing to anyone else, which would read as "no
  // fees", so those sections are left out for them.
  const role = appUser?.app_role;
  const showFees = hasFeeAccess(role);
  const showAwards = canSeeConcessionAwards(role);

  let feePlanLines: FeePlanLineRow[] = [];
  if (enrolment && showFees) {
    const { data: plan } = await supabase.from('fee_plan').select('id').eq('enrolment_id', enrolment.id).maybeSingle();
    if (plan) {
      const { data: lineRows } = await supabase
        .from('fee_plan_line')
        .select(
          'id, amount_paisa, pending_amount_paisa, override_reason, override_status, frequency, effective_to, fee_head(name_en, code)'
        )
        .eq('plan_id', plan.id);
      feePlanLines = (lineRows ?? []).map((l) => ({
        id: l.id,
        headName: one(l.fee_head)?.name_en ?? 'Unknown',
        headCode: one(l.fee_head)?.code ?? 'unknown',
        amountPaisa: l.amount_paisa,
        pendingAmountPaisa: l.pending_amount_paisa,
        overrideReason: l.override_reason,
        overrideStatus: l.override_status,
        frequency: l.frequency,
        effectiveTo: l.effective_to,
      }));
    }
  }

  const canAdjust = role === 'super_admin' || role === 'owner' || role === 'accountant';
  const canApprove = role === 'super_admin' || role === 'owner' || role === 'principal';
  const canRequestAward =
    role === 'super_admin' || role === 'owner' || role === 'principal' || role === 'accountant' || role === 'admissions_officer';
  const canPostLedger = role === 'super_admin' || role === 'owner' || role === 'accountant';
  const canReverseLedger = role === 'super_admin' || role === 'owner';
  // Mirrors post_ledger_entry() and the adjustment guard on fee_payment: entries that lower dues are the owner's.
  const canLowerDues = role === 'super_admin' || role === 'owner';
  const canRecordPayment = role === 'super_admin' || role === 'owner' || role === 'accountant';
  // FR-A15: mirrors soft_delete()'s own FORBIDDEN role list — the roles who
  // can admit a student are the roles who can undo admitting one.
  const canDelete = role === 'super_admin' || role === 'owner' || role === 'principal' || role === 'admissions_officer';
  // Mirrors the role check of issue_transfer_certificate() and issue_character_certificate().
  const canIssueCertificate = canDelete;
  // Mirrors withdraw_student()'s own role check.
  const isLeadership = role === 'super_admin' || role === 'owner' || role === 'principal';
  const canWithdraw = isLeadership && (student.status === 'active' || student.status === 'on_leave');
  const canReadmit = isLeadership && (student.status === 'left' || student.status === 'struck_off' || student.status === 'transferred');
  // Mirrors fn_get_student_medical()'s staff roles; each read is logged as a health-record access.
  const showMedical = isLeadership || role === 'nurse';
  const lookupName = new Map((lookups ?? []).map((l) => [l.id, l.area ? `${l.name} (${l.area})` : l.name]));
  const lookupOptions = (kind: string, current: (string | null)[]) =>
    (lookups ?? []).filter((l) => l.kind === kind && (l.is_active || current.includes(l.id))).map((l) => ({ id: l.id, label: lookupName.get(l.id)! }));
  const profile = [
    ['Category', student.category_id],
    ['Region', student.region_id],
    ['Previous school', student.previous_school_id],
  ].flatMap(([label, id]) => (id ? [`${label}: ${lookupName.get(id) ?? ''}`] : []));

  const [{ data: schemes }, { data: awardSession }] = await Promise.all([
    supabase.from('concession_scheme').select('id, code, name_en, calc_type, value').eq('is_active', true).order('code'),
    enrolment ? supabase.from('academic_session').select('ends_on').eq('id', enrolment.session_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  let awards: AwardRow[] = [];
  if (enrolment && showAwards) {
    const { data: awardRows } = await supabase
      .from('concession_award')
      .select(
        'id, calc_type, value, effective_from, effective_to, status, rejection_reason, concession_scheme(name_en, approver_role)'
      )
      .eq('enrolment_id', enrolment.id)
      .order('created_at', { ascending: false });
    awards = (awardRows ?? []).map((a) => {
      const scheme = one(a.concession_scheme);
      return {
        id: a.id,
        schemeName: scheme?.name_en ?? 'Unknown',
        calcType: a.calc_type,
        value: a.value,
        effectiveFrom: a.effective_from,
        effectiveTo: a.effective_to,
        status: a.status,
        rejectionReason: a.rejection_reason,
        canApprove: role === 'super_admin' || role === 'owner' || role === scheme?.approver_role,
      };
    });
  }

  let ledgerEntries: LedgerEntryRow[] = [];
  let balancePaisa = 0;
  if (enrolment && showFees) {
    const [{ data: ledgerRows }, { data: balance }] = await Promise.all([
      supabase
        .from('fee_ledger')
        .select('id, entry_type, amount_paisa, direction, value_date, reversal_of_id')
        .eq('enrolment_id', enrolment.id)
        .order('posted_at', { ascending: false }),
      supabase.rpc('student_balance', { p_enrolment_id: enrolment.id }),
    ]);
    const reversedIds = new Set((ledgerRows ?? []).map((r) => r.reversal_of_id).filter(Boolean));
    ledgerEntries = (ledgerRows ?? []).map((r) => ({
      id: r.id,
      entryType: r.entry_type,
      amountPaisa: r.amount_paisa,
      direction: r.direction,
      valueDate: r.value_date,
      reversalOfId: r.reversal_of_id,
      isReversed: reversedIds.has(r.id),
    }));
    balancePaisa = balance ?? 0;
  }

  let payments: PaymentRow[] = [];
  if (enrolment && showFees) {
    const { data: paymentRows } = await supabase
      .from('fee_payment')
      .select('id, amount_paisa, mode, value_date, reference_no, reversed_at, reversal_reason')
      .eq('enrolment_id', enrolment.id)
      .order('received_at', { ascending: false });
    const paymentIds = (paymentRows ?? []).map((p) => p.id);
    const { data: allocationRows } =
      paymentIds.length > 0
        ? await supabase
            .from('fee_payment_allocation')
            .select('payment_id, amount_paisa, fee_challan(challan_no), fee_head(code)')
            .in('payment_id', paymentIds)
        : { data: [] };
    payments = (paymentRows ?? []).map((p) => ({
      id: p.id,
      amountPaisa: p.amount_paisa,
      mode: p.mode,
      valueDate: p.value_date,
      referenceNo: p.reference_no,
      reversedAt: p.reversed_at,
      reversalReason: p.reversal_reason,
      allocations: (allocationRows ?? [])
        .filter((a) => a.payment_id === p.id)
        .map((a) => ({
          challanNo: one(a.fee_challan)?.challan_no ?? 'unknown',
          feeHeadCode: one(a.fee_head)?.code ?? 'unknown',
          amountPaisa: a.amount_paisa,
        })),
    }));
  }

  let electiveBuckets: ElectiveBucket[] = [];
  // Sections of a closed session are history: enrolling into one would put the student in last year.
  // A section of a session that has not started yet is offered, with the session named.
  const sections = (allSections ?? [])
    .filter((s) => one(s.session)?.status !== 'closed')
    .map((s) => {
      const session = one(s.session);
      return { ...s, name: session && !session.is_current ? `${s.name} (${session.name})` : s.name };
    });
  sections.sort((a, b) => (one(a.class_level)?.ordinal ?? 0) - (one(b.class_level)?.ordinal ?? 0) || a.name.localeCompare(b.name));
  const enrolledSection = enrolment ? one(enrolment.class_section) : null;
  const enrolledClassLevelId = enrolledSection?.class_level_id ?? null;
  if (enrolment && enrolledClassLevelId) {
    const [{ data: classSubjects }, { data: choices }] = await Promise.all([
      supabase
        .from('class_subject')
        .select('elective_bucket, subject(id, code, name_en)')
        .eq('campus_id', student.campus_id)
        .eq('session_id', enrolment.session_id)
        .eq('class_level_id', enrolledClassLevelId)
        .not('elective_bucket', 'is', null)
        .order('elective_bucket'),
      supabase
        .from('student_elective_choice')
        .select('elective_bucket, subject_id')
        .eq('student_id', student.id)
        .eq('session_id', enrolment.session_id)
        .eq('class_level_id', enrolledClassLevelId),
    ]);
    const chosenByBucket = new Map((choices ?? []).map((c) => [c.elective_bucket, c.subject_id]));
    const bucketMap = new Map<number, ElectiveBucket>();
    for (const row of classSubjects ?? []) {
      const subj = one(row.subject);
      if (row.elective_bucket === null || !subj) continue;
      const existing = bucketMap.get(row.elective_bucket) ?? { bucket: row.elective_bucket, options: [], chosenSubjectId: chosenByBucket.get(row.elective_bucket) ?? null };
      existing.options.push({ subjectId: subj.id, code: subj.code, nameEn: subj.name_en });
      bucketMap.set(row.elective_bucket, existing);
    }
    electiveBuckets = Array.from(bucketMap.values()).sort((a, b) => a.bucket - b.bucket);
  }

  const classLevel = enrolledSection ? one(enrolledSection.class_level) : null;
  const monthlyPaisa = feePlanLines.filter((l) => !l.effectiveTo && l.frequency === 'monthly').reduce((sum, l) => sum + l.amountPaisa, 0);
  const { data: leftEnrolment } =
    student.status === 'left'
      ? await supabase.from('enrolment').select('left_on, section_id').eq('student_id', student.id).eq('status', 'left').is('deleted_at', null).order('left_on', { ascending: false }).limit(1).maybeSingle()
      : { data: null };
  const { data: medical } = showMedical ? await supabase.rpc('fn_get_student_medical', { p_student_id: student.id }) : { data: null };
  const { data: photo } = student.photo_path
    ? await supabase.storage.from('student-photos').createSignedUrl(student.photo_path, 3600)
    : { data: null };
  // Mirrors link_student_login()'s roles, the only ones who can read these accounts.
  const { data: login } = isLeadership
    ? await supabase.from('student_portal_account').select('status').eq('student_id', student.id).maybeSingle()
    : { data: null };
  const username = login ? loginName(student.gr_number, (await schoolSignIn()).code) : null;
  const showLogin = isLeadership && (login !== null || student.status === 'active');
  const { data: certificates } = canIssueCertificate
    ? await supabase.from('certificate_issue').select('id, certificate_type, serial_no, issued_at, status').eq('student_id', student.id).in('status', ['issued', 'cancelled']).order('issued_at', { ascending: false })
    : { data: null };
  const facts: [string, string | null][] = [
    ['GR number', student.gr_number],
    ['Class', classLevel && enrolledSection ? `${classLevel.name_en} · ${enrolledSection.name}` : 'Not enrolled'],
    ['Roll no.', enrolment?.roll_no != null ? String(enrolment.roll_no) : null],
    ['Gender', student.gender === 'male' ? 'Male' : student.gender === 'female' ? 'Female' : student.gender],
    ['Date of birth', student.dob ? formatDatePk(student.dob) : null],
    ["Father's name", student.father_name_en],
    ['B-Form', student.b_form_no],
  ];
  const nav = [
    ['enrolment', 'Enrolment'],
    ...(certificates?.length ? [['certificates', 'Certificates']] : []),
    ...(showLogin ? [['login', 'Login']] : []),
    ['guardians', 'Guardians'],
    ['discipline', 'Discipline'],
    ...(showMedical ? [['medical', 'Medical']] : []),
    ...(showFees ? [['fees', 'Fees']] : []),
    ...(enrolment && showAwards ? [['concessions', 'Concessions']] : []),
    ...(enrolment && showFees ? [['payments', 'Payments'], ['ledger', 'Ledger']] : []),
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Card>
        <CardContent className="space-y-5 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              <PhotoUpload kind="student" id={student.id} name={student.name_en} url={photo?.signedUrl ?? null} canEdit={canDelete} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-semibold">{student.name_en}</h1>
                  <Badge variant={student.status === 'active' ? 'success' : 'outline'} className="capitalize">
                    {student.status}
                  </Badge>
                </div>
                {student.name_ur && (
                  <p className="text-sm text-muted-foreground" dir="rtl" lang="ur">
                    {student.name_ur}
                  </p>
                )}
                {profile.length > 0 && (
                  <p className="text-sm text-muted-foreground" data-testid="student-lookups">
                    {profile.join(' · ')}
                  </p>
                )}
              </div>
            </div>
            {canDelete && (
              <div className="flex gap-2">
                <EditStudentControl
                  student={student}
                  options={{
                    category: lookupOptions('category', [student.category_id]),
                    region: lookupOptions('region', [student.region_id]),
                    school: lookupOptions('school', [student.previous_school_id]),
                  }}
                />
                {canReadmit && (
                  <ReadmitStudentControl
                    studentId={student.id}
                    studentName={student.name_en}
                    flagged={student.no_readmission_flag}
                    defaultSectionId={leftEnrolment?.section_id ?? ''}
                    sections={(sections ?? []).map((s) => ({ id: s.id, label: `${one(s.class_level)?.name_en ?? ''} · ${s.name}` }))}
                  />
                )}
                {canWithdraw && <WithdrawStudentControl studentId={student.id} studentName={student.name_en} />}
                <DeleteStudentControl studentId={student.id} studentName={student.name_en} />
              </div>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {facts
              .filter(([, v]) => v)
              .map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
          </dl>
        </CardContent>
      </Card>

      {enrolment && showFees && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Balance due" value={`${formatPkr(balancePaisa)}`} tone={balancePaisa > 0 ? 'text-destructive' : 'text-success'} />
          <Stat label="Monthly fee" value={feePlanLines.length ? `${formatPkr(monthlyPaisa)}` : 'No fee plan'} />
          <Stat label="Guardians" value={String((guardianLinks ?? []).length)} />
        </div>
      )}

      <nav aria-label="Sections" className="flex flex-wrap gap-1 rounded-lg border bg-card p-1 text-sm">
        {nav.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-md px-3 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>

      <Section id="enrolment" title="Enrolment">
        {classLevel && enrolledSection ? (
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
            <p data-testid="student-enrolment">
              {classLevel.name_en} · Section {enrolledSection.name} · Roll {enrolment!.roll_no ?? '—'}
            </p>
            {/* Audit UX-03. Each opens its screen with this student already chosen. */}
            {canIssueCertificate && (
              <p className="text-muted-foreground" data-testid="student-certificate-links">
                Issue a{' '}
                <Link href={`/certificates/issue/character?student=${student.id}`} className="text-primary underline" data-testid="issue-cc-link">
                  character certificate
                </Link>
                {' '}or a{' '}
                <Link href={`/certificates/issue?student=${student.id}`} className="text-primary underline" data-testid="issue-tc-link">
                  transfer certificate
                </Link>
              </p>
            )}
          </div>
        ) : student.status === 'left' ? (
          <p data-testid="student-left" className="text-sm">
            Left the school{leftEnrolment?.left_on ? ` on ${formatDatePk(leftEnrolment.left_on)}` : ''} and is listed in the{' '}
            <Link href="/students/withdrawals" className="underline">
              withdrawal register
            </Link>
            .
            {showFees && (
              <>
                {' '}Settle the final fees in{' '}
                <Link href="/fees/settlements" className="underline">
                  Withdrawal Settlements
                </Link>
                .
              </>
            )}
            {canIssueCertificate && (
              <>
                {' '}Issue the{' '}
                <Link href={`/certificates/issue?student=${student.id}`} className="underline" data-testid="issue-tc-link">
                  transfer certificate
                </Link>
                {' '}or a{' '}
                <Link href={`/certificates/issue/character?student=${student.id}`} className="underline" data-testid="issue-cc-link">
                  character certificate
                </Link>
                .
              </>
            )}
          </p>
        ) : (
          <EnrolForm studentId={student.id} sections={sections ?? []} />
        )}
        {enrolment && enrolledClassLevelId && (
          <div className="mt-4 space-y-2 border-t pt-4">
            <h3 className="text-sm font-medium">Elective choices</h3>
            <ElectiveChoiceView studentId={student.id} sessionId={enrolment.session_id} classLevelId={enrolledClassLevelId} buckets={electiveBuckets} />
          </div>
        )}
      </Section>

      {!!certificates?.length && (
        <Section id="certificates" title="Certificates" description="Every certificate issued to this student.">
          <ul className="divide-y text-sm" data-testid="student-certificates">
            {certificates.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2">
                <span>
                  <span className="capitalize">{c.certificate_type.replace(/_/g, ' ')}</span> certificate · {c.serial_no} · {formatDatePk(c.issued_at)}
                </span>
                {c.status === 'issued' ? (
                  <a href={`/api/certificates/${c.id}/download`} target="_blank" rel="noopener" className="text-primary underline">
                    Open
                  </a>
                ) : (
                  <span className="text-muted-foreground">Cancelled</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {showLogin && (
        <Section id="login" title="Student login" description="For the student portal: timetable, homework, attendance and results.">
          <StudentLogin studentId={student.id} username={username} active={login?.status === 'active'} enrolled={!!enrolment} />
        </Section>
      )}

      <Section id="guardians" title="Guardians" description="Parents and others who may collect the child or receive fee notices.">
        <div className="space-y-4">
          <GuardianList
            studentId={student.id}
            canManagePortal={isLeadership || role === 'vice_principal' || role === 'admissions_officer'}
            links={guardianLinks ?? []}
            professions={lookupOptions('profession', (guardianLinks ?? []).map((l) => one(l.guardian)?.profession_id ?? null))}
            canEditProfession={canDelete}
            canUnlink={isLeadership}
          />
          <GuardianForm studentId={student.id} firstGuardianName={(guardianLinks ?? []).length === 0 ? (student.father_name_en ?? '') : null} />
        </div>
      </Section>

      <Section id="discipline" title="Discipline">
        <IncidentView studentId={student.id} incidents={incidents ?? []} />
      </Section>

      {showMedical && (
        <Section id="medical" title="Medical">
          <MedicalView studentId={student.id} medical={medical?.student_id ? (medical as StudentMedical) : null} />
        </Section>
      )}

      {showFees && (
        <Section id="fees" title="Fees" description="This student's fee plan. Changes apply to challans generated afterwards.">
          <FeePlanView studentId={student.id} lines={feePlanLines} canAdjust={canAdjust} canApprove={canApprove} />
        </Section>
      )}

      {enrolment && showAwards && (
        <Section id="concessions" title="Concession awards">
          <ConcessionAwardView studentId={student.id} enrolmentId={enrolment.id} awards={awards} schemes={schemes ?? []} canRequest={canRequestAward} sessionEnd={awardSession?.ends_on ?? ''} />
        </Section>
      )}

      {enrolment && showFees && (
        <Section id="payments" title="Payments" description="Money received from this student. Record a payment here.">
          <PaymentView studentId={student.id} enrolmentId={enrolment.id} payments={payments} canRecord={canRecordPayment} canAdjust={canLowerDues} canReverse={canReverseLedger} />
        </Section>
      )}

      {enrolment && showFees && (
        <Section id="ledger" title="Ledger" description="The full account history: every charge, payment and adjustment, with the balance.">
          <LedgerView
            studentId={student.id}
            enrolmentId={enrolment.id}
            balancePaisa={balancePaisa}
            entries={ledgerEntries}
            canPost={canPostLedger}
            canPostCredit={canLowerDues}
            canReverse={canReverseLedger}
          />
        </Section>
      )}
    </div>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-20">
      <CardHeader className="p-5 pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="p-5 pt-0">{children}</CardContent>
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-xl font-semibold tabular-nums ${tone ?? ''}`}>{value}</p>
      </CardContent>
    </Card>
  );
}
