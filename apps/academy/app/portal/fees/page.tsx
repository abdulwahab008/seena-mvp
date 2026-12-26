import { NoChild } from '../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { schoolBrand } from '@/lib/school-brand';
import { ChallanActionsClient } from './challan-actions-client';
import { PayPanel } from './pay-panel';
import { getLang } from '@/lib/i18n/server';
import { t, type MessageKey } from '@/lib/i18n/messages';
import { formatPkr } from '@/lib/format-money';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.fees');

/**
 * FR-N04: Fee dues view with pay action for parents/guardians.
 *
 * Surfaces fee challans, line item breakdowns, outstanding dues,
 * payment deadlines, and only the available payment methods and settled copies.
 */

type SearchParams = {
  child?: string;
  /** The name older links used; still read. */
  enrolment?: string;
};

type Child = {
  enrolmentId: string;
  studentId: string;
  studentName: string;
  sectionLabel: string;
};

type FeeChallan = {
  id: string;
  challan_no: string;
  billing_period: string;
  issue_date: string;
  due_date: string;
  gross_paisa: number;
  concession_paisa: number;
  arrears_paisa: number;
  net_paisa: number;
  status: 'unpaid' | 'part_paid' | 'paid' | 'cancelled';
  campus_id: string;
};

type FeeLine = {
  id: string;
  challan_id: string;
  amount_paisa: number;
  concession_paisa: number;
  net_paisa: number;
  line_type: string;
  fee_head_id: string;
};

type FeeHead = {
  id: string;
  name_en: string;
  code: string;
};

const STATUS_CONFIG: Record<
  string,
  { label: string; badgeClass: string }
> = {
  paid: {
    label: 'fees.paid',
    badgeClass: 'bg-success-muted text-success border-success/30',
  },
  unpaid: {
    label: 'fees.unpaid',
    badgeClass: 'bg-destructive-muted text-destructive border-destructive/30',
  },
  part_paid: {
    label: 'fees.partPaid',
    badgeClass: 'bg-warning-muted text-foreground border-warning/30',
  },
  cancelled: {
    label: 'fees.cancelled',
    badgeClass: 'bg-muted text-muted-foreground border-muted',
  },
};

export default async function PortalFeesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const supabase = await supabaseServer();
  const [lang, brand] = await Promise.all([getLang(), schoolBrand()]);

  // 1. Fetch children enrolled for this guardian
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student_id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  const children: Child[] = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return {
        enrolmentId: e.id,
        studentId: student.id,
        studentName: student.name_en,
        sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
      };
    })
    .filter((c): c is Child => !!c);

  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId }, await rememberedChildId());

  // 2. Fetch challans for the selected child
  const dues = new Map<string, { paid: number; balance: number; lateFee: number; total: number; earlier: number; payNow: number; underReconciliation: boolean; gateways: string[] }>();
  const receipts = new Map<string, Set<string>>();
  let challans: FeeChallan[] = [];
  const linesByChallan: Record<string, { id: string; headName: string; lineType: string; amountPaisa: number; concessionPaisa: number; netPaisa: number }[]> = {};
  let template: { bank_name?: string; bank_account_title?: string; bank_account_no?: string } | null = null;

  if (child) {
    const { data: challansData, error: challansError } = await supabase
      .from('fee_challan')
      .select('id, challan_no, billing_period, issue_date, due_date, gross_paisa, concession_paisa, arrears_paisa, net_paisa, status, campus_id')
      .eq('enrolment_id', child.enrolmentId)
      .order('due_date', { ascending: false });

    if (challansError) throw challansError;
    challans = (challansData ?? []) as FeeChallan[];

    const { data: duesData, error: duesError } = await supabase
      .from('v_portal_dues')
      .select('challan_id, allocated_paisa, balance_paisa, late_fee_paisa, total_due_paisa, arrears_due_paisa, pay_now_paisa, under_reconciliation, gateways')
      .eq('enrolment_id', child.enrolmentId);
    if (duesError) throw duesError;
    for (const d of duesData ?? []) {
      if (d.challan_id && d.pay_now_paisa != null) {
        dues.set(d.challan_id, {
          paid: Number(d.allocated_paisa ?? 0),
          balance: Number(d.balance_paisa ?? 0),
          lateFee: Number(d.late_fee_paisa ?? 0),
          total: Number(d.total_due_paisa ?? 0),
          earlier: Number(d.arrears_due_paisa ?? 0),
          payNow: Number(d.pay_now_paisa ?? 0),
          underReconciliation: Boolean(d.under_reconciliation),
          gateways: d.gateways ?? [],
        });
      }
    }

    const challanIds = challans.map((c) => c.id);

    if (challanIds.length > 0) {
      // Fetch lines
      const { data: linesData } = await supabase
        .from('fee_challan_line')
        .select('id, challan_id, amount_paisa, concession_paisa, net_paisa, line_type, fee_head_id')
        .in('challan_id', challanIds);

      // Fetch head names
      const headIds = Array.from(new Set((linesData ?? []).map((l) => l.fee_head_id)));
      const { data: headsData } = headIds.length > 0
        ? await supabase.from('fee_head').select('id, name_en, code').in('id', headIds)
        : { data: [] };

      const headMap = new Map<string, string>();
      for (const h of headsData ?? []) {
        headMap.set(h.id, h.name_en || h.code);
      }

      for (const l of linesData ?? []) {
        if (!linesByChallan[l.challan_id]) {
          linesByChallan[l.challan_id] = [];
        }
        linesByChallan[l.challan_id]!.push({
          id: l.id,
          headName: headMap.get(l.fee_head_id) || 'Tuition / School Fee',
          lineType: l.line_type,
          amountPaisa: l.amount_paisa,
          concessionPaisa: l.concession_paisa,
          netPaisa: l.net_paisa,
        });
      }

      // Fetch bank template for child's campus
      if (challans[0]?.campus_id) {
        const { data: tmpl } = await supabase
          .from('challan_template')
          .select('bank_name, bank_account_title, bank_account_no')
          .eq('campus_id', challans[0].campus_id)
          .maybeSingle();
        template = tmpl;
      }
    }
  }

  // Payment tables are closed to parents, so the advance (money paid beyond the challans, used on
  // the next one) is read with the service client, only for the enrolment RLS already showed them.
  // A payment the school has reversed (a returned cheque, say) is not money in hand.
  let creditPaisa = 0;
  if (child) {
    const admin = supabaseServiceRole();
    const { data: pays } = await admin.from('fee_payment').select('id, amount_paisa, fee_receipt(receipt_no, voided_at)').eq('enrolment_id', child.enrolmentId).is('reversed_at', null);
    const payIds = (pays ?? []).map((p) => p.id);
    const { data: allocs } = payIds.length > 0 ? await admin.from('fee_payment_allocation').select('payment_id, amount_paisa, challan_id').in('payment_id', payIds) : { data: [] };
    for (const p of pays ?? []) {
      const allocations = (allocs ?? []).filter((a) => a.payment_id === p.id);
      for (const a of allocations) {
        const refs = receipts.get(a.challan_id) ?? new Set<string>();
        for (const r of p.fee_receipt) if (!r.voided_at) refs.add(r.receipt_no);
        receipts.set(a.challan_id, refs);
      }
      const used = allocations.reduce((sum, a) => sum + Number(a.amount_paisa), 0);
      creditPaisa += Math.max(0, Number(p.amount_paisa) - used);
    }
  }

  // Outstanding = everything still owed today. Each open challan's "pay now" figure already counts
  // the open challans before it and any dues brought forward, so the latest one is the whole sum;
  // adding the challans up would count the earlier months twice.
  const unresolved = challans.some((c) => (c.status === 'unpaid' || c.status === 'part_paid') && !dues.has(c.id));
  const pending = [...dues.values()].some((d) => d.underReconciliation);
  const outstandingPaisa = challans
    .filter((c) => c.status === 'unpaid' || c.status === 'part_paid')
    .reduce((most, c) => Math.max(most, dues.get(c.id)?.payNow ?? 0), 0);



  return (
    <div className="space-y-6" data-testid="portal-fees-page">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'fees.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'fees.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild testId="portal-fees-empty" />
      ) : (
        <>
          {/* Multi-child switcher */}
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="fees-child-selector">
              {children.map((c) => (
                <Link
                  key={c.enrolmentId}
                  href={childHref('/portal/fees', c.studentId)}
                  data-testid={`fees-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                    c.enrolmentId === child?.enrolmentId
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {/* Outstanding Balance Banner */}
          <div
            className={`rounded-xl border p-5 transition-all ${
              unresolved ? 'bg-muted' : outstandingPaisa > 0
                ? 'bg-destructive-muted/50 border-destructive/30'
                : 'bg-success-muted/50 border-success/30'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t(lang, 'fees.outstanding')}
                </span>
                <div
                  className={`text-3xl font-extrabold mt-1 ${
                    outstandingPaisa > 0 ? 'text-destructive' : 'text-success'
                  }`}
                  data-testid="fees-outstanding-balance"
                >
                  {unresolved ? '—' : formatPkr(outstandingPaisa)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {unresolved ? t(lang, 'fees.unavailable') : pending ? t(lang, 'fees.doNotPayAgain') : outstandingPaisa > 0
                    ? t(lang, 'fees.pleaseClear')
                    : t(lang, 'fees.allClear')}
                </p>
                {creditPaisa > 0 && (
                  <p className="text-sm font-medium text-success mt-2" data-testid="fees-advance-credit">
                    {t(lang, 'fees.advanceCredit', { amount: formatPkr(creditPaisa) })}
                  </p>
                )}
              </div>

            </div>
          </div>

          {/* Challans List */}
          <Card className="shadow-sm border-muted">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-base font-semibold">{t(lang, 'fees.history')}</CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              {challans.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground" data-testid="fees-no-challans">
                  {t(lang, 'fees.noChallans')}
                </div>
              ) : (
                <div className="space-y-4">
                  {challans.map((challan) => {
                    const cfg = STATUS_CONFIG[challan.status] ?? {
                      label: challan.status,
                      badgeClass: 'bg-muted text-muted-foreground',
                    };
                    const due = dues.get(challan.id);
                    const settled = challan.status === 'paid';
                    const open = !settled && challan.status !== 'cancelled';
                    const isOverdue = open && !due?.underReconciliation && new Date(`${challan.due_date}T23:59:59+05:00`) < new Date();

                    return (
                      <div
                        key={challan.id}
                        className="rounded-lg border p-4 hover:border-primary/40 transition-colors bg-card shadow-sm"
                        data-testid={`challan-card-${challan.challan_no}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b pb-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm" data-testid={`challan-no-${challan.challan_no}`}>
                              {t(lang, 'fees.challanNo', { no: challan.challan_no })}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-xs font-medium border ${cfg.badgeClass}`}
                              data-testid={`challan-status-${challan.challan_no}`}
                            >
                              {dues.get(challan.id)?.underReconciliation ? t(lang, 'fees.underReconciliation') : cfg.label.startsWith('fees.') ? t(lang, cfg.label as MessageKey) : cfg.label}
                            </span>
                            {isOverdue && (
                              <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-destructive text-destructive-foreground">
                                {t(lang, 'fees.overdue')}
                              </span>
                            )}
                          </div>

                          <div className="text-sm font-semibold">
                            {t(lang, 'fees.original')} <bdi>{formatPkr(challan.net_paisa)}</bdi>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs py-3 text-muted-foreground">
                          <div>
                            <span>{t(lang, 'fees.period')}</span>{' '}
                            <span dir="ltr" className="whitespace-nowrap font-medium text-foreground">{challan.billing_period}</span>
                          </div>
                          <div>
                            <span>{t(lang, 'fees.issueDate')}</span>{' '}
                            <span dir="ltr" className="whitespace-nowrap font-medium text-foreground">{challan.issue_date}</span>
                          </div>
                          <div>
                            <span>{t(lang, 'fees.dueDate')}</span>{' '}
                            <span dir="ltr" className={`whitespace-nowrap font-medium ${isOverdue ? 'text-destructive font-bold' : 'text-foreground'}`}>
                              {challan.due_date}
                            </span>
                          </div>
                          <div>
                            <span>{t(lang, 'fees.concession')}</span>{' '}
                            <span className="font-medium text-foreground">
                              {challan.concession_paisa > 0 ? `-${formatPkr(challan.concession_paisa)}` : 'PKR 0'}
                            </span>
                          </div>
                        </div>

                        {due && due.paid > 0 && (
                          <p className="pb-2 text-sm font-semibold text-success">
                            {t(lang, 'fees.applied')} <bdi>{formatPkr(due.paid)}</bdi>
                          </p>
                        )}
                        {open && due && (
                          <div className="space-y-1 border-t py-3 text-sm" data-testid={`dues-${challan.challan_no}`}>
                            <div className="flex justify-between">
                              <span>{t(lang, 'fees.balance')}</span>
                              <span data-testid={`balance-${challan.challan_no}`}>{formatPkr(due.balance)}</span>
                            </div>
                            {due.lateFee > 0 && (
                              <div className="flex justify-between text-destructive">
                                <span>{t(lang, 'fees.lateFee')}</span>
                                <span data-testid={`late-fee-${challan.challan_no}`}>{formatPkr(due.lateFee)}</span>
                              </div>
                            )}
                            <div className="flex justify-between font-semibold">
                              <span>{t(lang, 'fees.totalDue')}</span>
                              <span data-testid={`total-due-${challan.challan_no}`}>{formatPkr(due.total)}</span>
                            </div>
                            {due.earlier > 0 && (
                              <>
                                <div className="flex justify-between text-muted-foreground">
                                  <span>{t(lang, 'fees.earlierDues')}</span>
                                  <span data-testid={`earlier-dues-${challan.challan_no}`}>{formatPkr(due.earlier)}</span>
                                </div>
                                <div className="flex justify-between font-semibold">
                                  <span>{t(lang, 'fees.payNow')}</span>
                                  <span data-testid={`pay-now-${challan.challan_no}`}>{formatPkr(due.payNow)}</span>
                                </div>
                              </>
                            )}
                            <PayPanel
                              challanId={challan.id}
                              challanNo={challan.challan_no}
                              status={challan.status}
                              balancePaisa={due.payNow}
                              underReconciliation={due.underReconciliation}
                              gateways={due.gateways}
                              lang={lang}
                            />
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                          <div className="text-[11px] text-muted-foreground">
                            {t(lang, 'fees.headItems', { count: String(linesByChallan[challan.id]?.length ?? 0) })}
                          </div>

                          <ChallanActionsClient
                            challan={{
                              id: challan.id,
                              challanNo: challan.challan_no,
                              billingPeriod: challan.billing_period,
                              issueDate: challan.issue_date,
                              dueDate: challan.due_date,
                              netPaisa: challan.net_paisa,
                              grossPaisa: challan.gross_paisa,
                              concessionPaisa: challan.concession_paisa,
                              arrearsPaisa: challan.arrears_paisa,
                              status: challan.status,
                              paid: due?.paid ?? 0,
                              payNow: settled ? 0 : open ? due?.payNow : undefined,
                              pending: due?.underReconciliation ?? false,
                              gateway: !!due?.gateways.length,
                              receipts: [...(receipts.get(challan.id) ?? [])],
                              lines: linesByChallan[challan.id] ?? [],
                              schoolName: lang === 'ur' && brand?.nameUr ? brand.nameUr : brand?.name,
                              studentName: child?.studentName ?? '',
                              sectionLabel: child?.sectionLabel ?? '',
                              bankName: template?.bank_name,
                              bankAccountTitle: template?.bank_account_title,
                              bankAccountNo: template?.bank_account_no?.trim(),
                            }}
                            lang={lang}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
