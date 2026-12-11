'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk } from '@/lib/dates';
import { getCurrentActor, one } from '@/lib/hr/current-role';
import { parseOptionalRupees, parsePercent, parseRupees } from '@/lib/money';

// ─── Types ───────────────────────────────────────────────────────────────────

export type SalaryComponentRow = {
  id: string;
  tenant_id: string;
  code: string;
  name_en: string;
  name_ur: string | null;
  component_type: 'earning' | 'deduction' | 'employer_contribution';
  calc_method: 'fixed_paisa' | 'pct_of_basic' | 'pct_of_gross';
  calc_value_paisa: number;
  calc_pct: number;
  is_taxable: boolean;
  exemption_cap_pct: number;
  prorates_on_absence: boolean;
  effective_from: string;
  effective_to: string | null;
};

export type EmployeeSalaryStructureRow = {
  id: string;
  tenant_id: string;
  campus_id: string;
  staff_id: string;
  staff_name: string;
  employee_code: string;
  validity: string;
  start_date: string;
  end_date: string | null;
  basic_paisa: number;
  component_overrides: Record<string, number>;
  approved_at: string | null;
  pay_scale_code: string | null;
};

export type StaffLoanSummaryRow = {
  id: string;
  tenant_id: string;
  campus_id: string;
  staff_id: string;
  staff_name: string;
  employee_code: string;
  loan_type: 'loan' | 'salary_advance';
  principal_paisa: number;
  installment_paisa: number;
  disbursed_at: string;
  repayment_start_month: string;
  total_repaid_paisa: number;
  outstanding_paisa: number;
  status: 'pending' | 'active' | 'paused' | 'closed' | 'written_off' | 'rejected';
  notes: string | null;
  decision_note?: string | null;
};

export type TaxSlabRow = {
  id: string;
  version_id: string;
  lower_bound_paisa: number;
  upper_bound_paisa: number | null;
  fixed_amount_paisa: number;
  rate_pct: number;
  rebate_pct: number;
  sort_order: number;
};

export type PayrollRunRow = {
  id: string;
  tenant_id: string;
  campus_id: string;
  campus_name?: string;
  period_month: string;
  status: 'draft' | 'pending_approval' | 'locked' | 'paid' | 'cancelled';
  total_gross_paisa: number;
  total_deductions_paisa: number;
  total_net_paisa: number;
  employee_count: number;
  generated_at: string;
  approved_at: string | null;
  locked_at: string | null;
  paid_on?: string | null;
  payment_reference?: string | null;
};

export type PayrollRunLineRow = {
  id: string;
  payroll_run_id: string;
  staff_id: string;
  staff_name: string;
  employee_code: string;
  bank: { bank_name: string; account_title: string; account_no: string } | null;
  basic_paisa: number;
  gross_paisa: number;
  attendance_deduction_paisa: number;
  tax_withholding_paisa: number;
  loan_recovery_paisa: number;
  other_deductions_paisa: number;
  net_paisa: number;
  unpaid_days: number;
  payable_days: number;
  status: string;
  components?: Array<{
    id: string;
    code: string;
    name_en: string;
    component_type: string;
    amount_paisa: number;
    is_taxable: boolean;
  }>;
};

export type ActionState = { error: string | null; success?: boolean; waiting?: boolean };

// ─── Helpers ─────────────────────────────────────────────────────────────────

function parseDbError(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as Record<string, unknown>;
    const msg = (err.message as string) || (err.error_description as string) || 'Database operation failed';
    if (msg.includes('BASIC_OUTSIDE_PAY_SCALE')) return 'The basic salary is outside the chosen pay scale.';
    if (msg.includes('ex_salary_structure_no_overlap')) return 'This employee already has an active salary structure in that date range.';
    if (msg.includes('PAYROLL_RUN_ALREADY_LOCKED') || msg.includes('PAYROLL_RUN_LOCKED')) return 'This payroll run is locked and cannot be recalculated or modified.';
    if (msg.includes('uq_salary_component_tenant_code')) return 'A salary component with that code already exists.';
    if (msg.includes('row-level security')) return 'Your role cannot make this change.';
    if (msg.includes('RUN_NOT_APPROVED')) return 'Submit the run and approve it before locking.';
    if (msg.includes('RUN_ALREADY_PAID')) return 'This payroll run is already marked paid.';
    if (msg.includes('RUN_NOT_LOCKED')) return 'Approve and lock the run before recording its payment.';
    if (msg.includes('PAID_DATE_IN_FUTURE')) return 'The payment date cannot be in the future.';
    if (msg.includes('PAID_DATE_BEFORE_PERIOD')) return 'The payment date cannot be before the month the run is for.';
    if (msg.includes('LOAN_OVERPAID')) return 'That is more than is still owed on this loan.';
    if (msg.includes('LOAN_NOT_OPEN')) return 'This loan is not open: it is waiting for approval, closed or rejected.';
    if (msg.includes('LOAN_NOT_PENDING')) return 'This loan has already been decided.';
    if (msg.includes('LOAN_SELF_APPROVAL')) return 'You asked for this loan, so someone else has to decide it.';
    if (msg.includes('LOAN_NOT_FOUND')) return 'Loan not found.';
    if (msg.includes('INSTALLMENT_TOO_LARGE')) return 'The monthly installment cannot be more than the amount lent.';
    if (msg.includes('REPAYMENT_BEFORE_DISBURSAL')) return 'Recovery cannot start before the month the money is paid out.';
    if (msg.includes('DISBURSAL_DATE_INVALID')) return 'The payout date is too far ahead.';
    if (msg.includes('DECISION_NOTE_REQUIRED')) return 'Say why it is rejected, in a few words.';
    if (msg.includes('STAFF_NOT_FOUND')) return 'That member of staff was not found.';
    if (msg.includes('FORBIDDEN')) return 'Your role cannot do this.';
    if (msg.includes('calc_pct_check') || msg.includes('exemption_cap_pct_check')) return 'Percentages must be between 0 and 100.';
    if (msg.includes('calc_value_paisa_check')) return 'The amount cannot be negative.';
    if (msg.includes('check constraint')) return 'One of the values is out of range.';
    return msg;
  }
  return String(e);
}

// ─── 1. Salary Component Catalogue (FR-L01) ──────────────────────────────────

export async function getSalaryComponents(): Promise<SalaryComponentRow[]> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('salary_component')
    .select('*')
    .order('component_type', { ascending: true })
    .order('code', { ascending: true });

  if (error) {
    console.error('getSalaryComponents error:', error);
    return [];
  }
  return (data as SalaryComponentRow[]) || [];
}

export async function saveSalaryComponent(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  const supabase = await supabaseServer();
  const id = formData.get('id')?.toString() || null;
  const code = formData.get('code')?.toString()?.trim().toUpperCase() || '';
  const nameEn = formData.get('name_en')?.toString()?.trim() || '';
  const nameUr = formData.get('name_ur')?.toString()?.trim() || null;
  const componentType = formData.get('component_type')?.toString() || 'earning';
  const calcMethod = formData.get('calc_method')?.toString() || 'fixed_paisa';
  // Read as text, digit by digit: an amount never passes through a floating-point number.
  const calcValuePaisa = parseOptionalRupees(formData.get('calc_value_pkr')?.toString());
  const calcPct = parsePercent(formData.get('calc_pct')?.toString());
  const isTaxable = formData.get('is_taxable') === 'true';
  const exemptionCapPct = parsePercent(formData.get('exemption_cap_pct')?.toString());
  const proratesOnAbsence = formData.get('prorates_on_absence') === 'true';
  const effectiveFrom = formData.get('effective_from')?.toString() || todayPk();

  if (!code || !nameEn) {
    return { error: 'Component code and English name are required.' };
  }
  if (calcValuePaisa === null) return { error: 'Enter the amount as a plain number with at most two decimals, for example 2500 or 2500.50.' };
  if (calcPct === null || exemptionCapPct === null) return { error: 'Percentages must be between 0 and 100, with at most two decimals.' };

  try {
    const actor = await getCurrentActor();
    if (!actor) return { error: 'Sign in again.' };
    const userId = actor.userId;

    const payload = {
      tenant_id: actor.tenantId,
      code,
      name_en: nameEn,
      name_ur: nameUr,
      component_type: componentType,
      calc_method: calcMethod,
      calc_value_paisa: calcValuePaisa,
      calc_pct: calcPct,
      is_taxable: isTaxable,
      exemption_cap_pct: exemptionCapPct,
      prorates_on_absence: proratesOnAbsence,
      effective_from: effectiveFrom,
      created_by: userId,
    };

    if (id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from('salary_component')
        .update(payload)
        .eq('id', id);
      if (error) throw error;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from('salary_component')
        .insert(payload);
      if (error) throw error;
    }

    revalidatePath('/payroll/components');
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

// ─── 2. Employee Salary Structures (FR-L02) ──────────────────────────────────

export async function getEmployeeSalaryStructures(campusId: string | null): Promise<EmployeeSalaryStructureRow[]> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any)
    .from('employee_salary_structure')
    .select(`
      id,
      tenant_id,
      campus_id,
      staff_id,
      validity,
      basic_paisa,
      component_overrides,
      approved_at,
      staff:staff_id (id, full_name, employee_code),
      pay_scale:pay_scale_id (code)
    `)
    .order('created_at', { ascending: false });

  if (campusId) {
    query = query.eq('campus_id', campusId);
  }

  const { data, error } = await query;
  if (error) {
    console.error('getEmployeeSalaryStructures error:', error);
    return [];
  }

  // Format records
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data || []).map((row: any) => {
    // Postgres returns daterange as [start,end) with end exclusive; show the last day it covers.
    const val = row.validity || '';
    const clean = val.replace(/[[\]()]/g, '');
    const [start, upper] = clean.split(',');
    const end = upper && upper !== 'infinity' && val.endsWith(')') ? new Date(Date.parse(upper) - 86_400_000).toISOString().slice(0, 10) : upper;
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      campus_id: row.campus_id,
      staff_id: row.staff_id,
      staff_name: row.staff?.full_name || 'Unknown Staff',
      employee_code: row.staff?.employee_code || '',
      validity: row.validity,
      start_date: start || '',
      end_date: end && end !== 'infinity' ? end : null,
      basic_paisa: row.basic_paisa,
      component_overrides: row.component_overrides || {},
      approved_at: row.approved_at,
      pay_scale_code: row.pay_scale?.code ?? null,
    };
  });
}

export async function saveEmployeeSalaryStructure(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  const supabase = await supabaseServer();
  const staffId = formData.get('staff_id')?.toString() || '';
  const campusId = formData.get('campus_id')?.toString() || '';
  const basicPaisa = parseRupees(formData.get('basic_pkr')?.toString());
  const startDate = formData.get('start_date')?.toString() || '';
  const endDate = formData.get('end_date')?.toString() || null;
  const overridesJson = formData.get('component_overrides')?.toString() || '{}';
  const payScaleId = formData.get('pay_scale_id')?.toString() || null;

  if (!staffId || !startDate || basicPaisa === null || basicPaisa <= 0) {
    return { error: 'Staff member, start date, and a positive basic salary are required. Enter the salary as a plain number, for example 45000.' };
  }
  if (endDate && endDate < startDate) return { error: 'The end date must be on or after the start date.' };

  let componentOverrides = {};
  try {
    componentOverrides = JSON.parse(overridesJson);
  } catch {
    // fallback empty
  }

  // Format range: [start, end] or [start, )
  const validityRange = endDate ? `[${startDate},${endDate}]` : `[${startDate},)`;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const userRes = await (supabase as any).auth.getUser();
    const userId = userRes.data?.user?.id;

    // Get tenant id from staff
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: staffData } = await (supabase as any)
      .from('staff')
      .select('tenant_id, campus_id')
      .eq('id', staffId)
      .single();

    const tenantId = staffData?.tenant_id;
    const finalCampusId = campusId || staffData?.campus_id;

    // A revision starting later ends the structure that is running on that date.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: existing } = await (supabase as any).from('employee_salary_structure').select('id, validity').eq('staff_id', staffId);
    const running = ((existing ?? []) as { id: string; validity: string }[]).find((r) => {
      const [lo, hi] = r.validity.replace(/[[\]()]/g, '').split(',');
      return !!lo && lo < startDate && (!hi || hi === 'infinity' || hi > startDate);
    });
    if (running) {
      const lo = running.validity.replace(/[[\]()]/g, '').split(',')[0];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: closeError } = await (supabase as any).from('employee_salary_structure').update({ validity: `[${lo},${startDate})` }).eq('id', running.id);
      if (closeError) throw closeError;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from('employee_salary_structure')
      .insert({
        tenant_id: tenantId,
        campus_id: finalCampusId,
        staff_id: staffId,
        validity: validityRange,
        basic_paisa: basicPaisa,
        component_overrides: componentOverrides,
        pay_scale_id: payScaleId,
        approved_by: userId,
        approved_at: new Date().toISOString(),
        created_by: userId,
      });

    if (error) {
      if (running) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase as any).from('employee_salary_structure').update({ validity: running.validity }).eq('id', running.id);
      }
      throw error;
    }

    revalidatePath('/payroll/structures');
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

// ─── 3. Staff Loans & Advances (FR-L03) ───────────────────────────────────────

export async function getStaffLoans(campusId: string | null): Promise<StaffLoanSummaryRow[]> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any)
    .from('v_staff_loan_summary')
    .select('*')
    .neq('loan_type', 'security_deposit')
    .order('created_at', { ascending: false });

  if (campusId) {
    query = query.eq('campus_id', campusId);
  }

  const { data, error } = await query;
  if (error) {
    console.error('getStaffLoans error:', error);
    return [];
  }
  return (data as StaffLoanSummaryRow[]) || [];
}

export async function createStaffLoan(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  const supabase = await supabaseServer();
  const staffId = formData.get('staff_id')?.toString() || '';
  const loanType = formData.get('loan_type')?.toString() || 'loan';
  // Read as text, digit by digit: an amount never passes through a floating-point number.
  const principalPaisa = parseRupees(formData.get('principal_pkr')?.toString());
  const installmentPaisa = parseRupees(formData.get('installment_pkr')?.toString());
  const disbursedAt = formData.get('disbursed_at')?.toString() || todayPk();
  const repaymentMonth = formData.get('repayment_start_month')?.toString() || disbursedAt.slice(0, 7) + '-01';
  const notes = formData.get('notes')?.toString()?.trim() || null;

  if (!staffId || principalPaisa === null || principalPaisa <= 0 || installmentPaisa === null || installmentPaisa <= 0) {
    return { error: 'Staff, principal amount, and monthly installment are required. Enter amounts as plain numbers, for example 50000.' };
  }
  if (installmentPaisa > principalPaisa) {
    return { error: 'The monthly installment cannot be more than the amount lent.' };
  }
  if (repaymentMonth.slice(0, 7) < disbursedAt.slice(0, 7)) {
    return { error: 'Recovery cannot start before the month the money is paid out.' };
  }

  // The database decides who may lend and whether the owner has to approve it first: a loan
  // entered by the accountant or HR manager waits, and nothing is posted until it is approved.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: loanId, error } = await (supabase as any).rpc('request_staff_loan', {
    p_staff_id: staffId,
    p_loan_type: loanType,
    p_principal_paisa: principalPaisa,
    p_installment_paisa: installmentPaisa,
    p_disbursed_at: disbursedAt,
    p_repayment_start_month: repaymentMonth,
    p_notes: notes,
  });
  if (error) return { error: parseDbError(error) };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: loan } = await (supabase as any).from('staff_loan').select('status').eq('id', loanId).maybeSingle();
  revalidatePath('/payroll/loans');
  return { error: null, success: true, waiting: loan?.status === 'pending' };
}

/** The owner's yes or no on a loan someone else entered. */
export async function decideStaffLoan(loanId: string, approve: boolean, note?: string): Promise<ActionState> {
  if (!loanId) return { error: 'Loan not found.' };
  if (!approve && (note ?? '').trim().length < 5) return { error: 'Say why it is rejected, in a few words.' };
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc('decide_staff_loan', { p_loan_id: loanId, p_approve: approve, p_note: note?.trim() || null });
  if (error) return { error: parseDbError(error) };
  revalidatePath('/payroll/loans');
  return { error: null, success: true };
}

export async function recordLoanPayoff(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  const supabase = await supabaseServer();
  const loanId = formData.get('loan_id')?.toString() || '';
  const amountPaisa = parseRupees(formData.get('amount_pkr')?.toString());
  const notes = formData.get('notes')?.toString() || 'Manual lump sum payment';

  if (!loanId || amountPaisa === null || amountPaisa <= 0) {
    return { error: 'Enter the amount as a plain number, for example 15000.' };
  }

  // The database locks the loan, checks what is still owed and records the repayment in one step,
  // so two people paying off the same loan at the same moment cannot take more than is owed.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc('record_loan_payoff', { p_loan_id: loanId, p_amount_paisa: amountPaisa, p_notes: notes });
  if (error) return { error: parseDbError(error) };

  revalidatePath('/payroll/loans');
  return { error: null, success: true };
}

// ─── 4. Tax Slabs (FR-L05) ───────────────────────────────────────────────────

export async function getTaxSlabs(): Promise<TaxSlabRow[]> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('tax_slab')
    .select(`
      id,
      version_id,
      lower_bound_paisa,
      upper_bound_paisa,
      fixed_amount_paisa,
      rate_pct,
      rebate_pct,
      sort_order,
      version:version_id (tax_year, is_active)
    `)
    .order('sort_order', { ascending: true });

  if (error) {
    console.error('getTaxSlabs error:', error);
    return [];
  }
  return (data as TaxSlabRow[]) || [];
}

export async function simulateTaxCalculation(monthlySalaryPkr: number): Promise<{
  annualGrossPkr: number;
  annualTaxPkr: number;
  monthlyWithholdingPkr: number;
  monthlyNetPkr: number;
  effectiveRatePct: number;
}> {
  const supabase = await supabaseServer();
  const monthlyPaisa = Math.round(monthlySalaryPkr * 100);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc('fn_monthly_withholding_paisa', {
    p_staff_id: '00000000-0000-0000-0000-000000000000',
    p_monthly_taxable_paisa: monthlyPaisa,
  });

  if (error) {
    console.error('simulateTaxCalculation error:', error);
    return {
      annualGrossPkr: monthlySalaryPkr * 12,
      annualTaxPkr: 0,
      monthlyWithholdingPkr: 0,
      monthlyNetPkr: monthlySalaryPkr,
      effectiveRatePct: 0,
    };
  }

  const monthlyWithholdingPkr = (data || 0) / 100;
  const annualTaxPkr = monthlyWithholdingPkr * 12;
  const annualGrossPkr = monthlySalaryPkr * 12;
  const effectiveRatePct = annualGrossPkr > 0 ? (annualTaxPkr / annualGrossPkr) * 100 : 0;

  return {
    annualGrossPkr,
    annualTaxPkr,
    monthlyWithholdingPkr,
    monthlyNetPkr: monthlySalaryPkr - monthlyWithholdingPkr,
    effectiveRatePct: Math.round(effectiveRatePct * 100) / 100,
  };
}

// ─── 5. Payroll Runs (FR-L06 + FR-L07) ───────────────────────────────────────

export async function getPayrollRuns(campusId: string | null): Promise<PayrollRunRow[]> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any)
    .from('payroll_run')
    .select(`
      id,
      tenant_id,
      campus_id,
      period_month,
      status,
      total_gross_paisa,
      total_deductions_paisa,
      total_net_paisa,
      employee_count,
      generated_at,
      approved_at,
      locked_at,
      paid_on,
      payment_reference,
      campus:campus_id (name)
    `)
    .order('period_month', { ascending: false });

  if (campusId) {
    query = query.eq('campus_id', campusId);
  }

  const { data, error } = await query;
  if (error) {
    console.error('getPayrollRuns error:', error);
    return [];
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data || []).map((row: any) => ({
    id: row.id,
    tenant_id: row.tenant_id,
    campus_id: row.campus_id,
    campus_name: row.campus?.name || 'Main Campus',
    period_month: row.period_month,
    status: row.status,
    total_gross_paisa: row.total_gross_paisa,
    total_deductions_paisa: row.total_deductions_paisa,
    total_net_paisa: row.total_net_paisa,
    employee_count: row.employee_count,
    generated_at: row.generated_at,
    approved_at: row.approved_at,
    locked_at: row.locked_at,
    paid_on: row.paid_on ?? null,
    payment_reference: row.payment_reference ?? null,
  }));
}

export async function getPayrollRunDetails(runId: string): Promise<{
  run: PayrollRunRow | null;
  lines: PayrollRunLineRow[];
}> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: run, error: runError } = await (supabase as any)
    .from('payroll_run')
    .select('*, campus:campus_id(name)')
    .eq('id', runId)
    .single();

  if (runError || !run) {
    return { run: null, lines: [] };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: lines, error: lineError } = await (supabase as any)
    .from('payroll_run_line')
    .select(`
      *,
      staff:staff_id (id, full_name, employee_code, bank:staff_bank_account (bank_name, account_title, account_no)),
      components:payroll_run_line_component (*)
    `)
    .eq('payroll_run_id', runId)
    .order('staff_id');

  if (lineError) {
    console.error('getPayrollRunDetails lines error:', lineError);
    return { run, lines: [] };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const formattedLines: PayrollRunLineRow[] = (lines || []).map((l: any) => ({
    id: l.id,
    payroll_run_id: l.payroll_run_id,
    staff_id: l.staff_id,
    staff_name: l.staff?.full_name || 'Staff Member',
    employee_code: l.staff?.employee_code || '',
    bank: one(l.staff?.bank) ?? null,
    basic_paisa: l.basic_paisa,
    gross_paisa: l.gross_paisa,
    attendance_deduction_paisa: l.attendance_deduction_paisa,
    tax_withholding_paisa: l.tax_withholding_paisa,
    loan_recovery_paisa: l.loan_recovery_paisa,
    other_deductions_paisa: l.other_deductions_paisa,
    net_paisa: l.net_paisa,
    unpaid_days: l.unpaid_days,
    payable_days: l.payable_days,
    status: l.status,
    components: l.components || [],
  }));

  return {
    run: {
      id: run.id,
      tenant_id: run.tenant_id,
      campus_id: run.campus_id,
      campus_name: run.campus?.name,
      period_month: run.period_month,
      status: run.status,
      total_gross_paisa: run.total_gross_paisa,
      total_deductions_paisa: run.total_deductions_paisa,
      total_net_paisa: run.total_net_paisa,
      employee_count: run.employee_count,
      generated_at: run.generated_at,
      approved_at: run.approved_at,
      locked_at: run.locked_at,
    },
    lines: formattedLines,
  };
}

export async function generatePayrollRunAction(
  campusId: string,
  periodMonth: string
): Promise<{ error: string | null; runId?: string }> {
  const supabase = await supabaseServer();

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('generate_payroll_run', {
      p_campus_id: campusId,
      p_period_date: periodMonth,
    });

    if (error) throw error;

    revalidatePath('/payroll/runs');
    return { error: null, runId: data };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

export async function submitPayrollRunForApproval(runId: string): Promise<ActionState> {
  const supabase = await supabaseServer();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('fn_submit_payroll_for_approval', {
      p_run_id: runId,
    });
    if (error) throw error;
    revalidatePath('/payroll/runs');
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

export async function approvePayrollRun(runId: string): Promise<ActionState> {
  const supabase = await supabaseServer();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('fn_approve_payroll_run', {
      p_run_id: runId,
    });
    if (error) throw error;
    revalidatePath('/payroll/runs');
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

export async function lockPayrollRun(runId: string): Promise<ActionState> {
  const supabase = await supabaseServer();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('fn_lock_payroll_run', {
      p_run_id: runId,
    });
    if (error) throw error;
    revalidatePath('/payroll/runs');
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

// Audit FIN-07: a locked run is marked paid once the salaries have left the bank or the cash
// box. The accounts then clear salaries payable against the bank.
export async function markPayrollRunPaid(runId: string, paidOn: string, reference: string): Promise<ActionState> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { error: 'Choose the date the salaries were paid.' };
  const supabase = await supabaseServer();
  try {
    const { error } = await supabase.rpc('mark_payroll_run_paid', {
      p_run_id: runId,
      p_paid_on: paidOn,
      p_reference: reference.trim() || undefined,
    });
    if (error) throw error;
    revalidatePath('/payroll/runs');
    revalidatePath(`/payroll/runs/${runId}`);
    return { error: null, success: true };
  } catch (e) {
    return { error: parseDbError(e) };
  }
}

// ─── 6. Staff Options Helper ─────────────────────────────────────────────────

export async function getStaffOptions(campusId?: string | null): Promise<Array<{ id: string; name: string; code: string }>> {
  const supabase = await supabaseServer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any)
    .from('staff')
    .select('id, full_name, employee_code')
    .eq('employment_status', 'active')
    .order('full_name');

  if (campusId) {
    query = query.eq('campus_id', campusId);
  }

  const { data, error } = await query;
  if (error) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data || []).map((s: any) => ({
    id: s.id,
    name: s.full_name,
    code: s.employee_code,
  }));
}
