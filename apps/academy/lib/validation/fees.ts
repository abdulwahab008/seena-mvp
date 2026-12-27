/**
 * Form and input rules for fees: structures, challans, concessions, refunds and the fee counter.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import { todayPk } from '../dates';
import './error-map';
import { COUNTER_PAYMENT_MODES } from './common';

// Mirrors public.fee_frequency in supabase/migrations/20260731050000_fee_heads.sql.
export const FEE_FREQUENCIES = ['monthly', 'quarterly', 'annual', 'one_time'] as const;

// Mirrors create_fee_head()'s own shape — the fee_head_tenant_code_uq
// case-insensitive uniqueness check is the DB's job, not duplicated here.
export const createFeeHeadSchema = z.object({
  code: z
    .string()
    .min(1, 'Required')
    .max(50)
    .regex(/^[A-Za-z0-9_]+$/, 'Letters, numbers and underscores only'),
  nameEn: z.string().min(1, 'Required').max(200),
  nameUr: z.string().min(1, 'Urdu name is required').max(200),
  isRefundable: z.boolean(),
  defaultFrequency: z.enum(FEE_FREQUENCIES),
});
export type CreateFeeHeadInput = z.infer<typeof createFeeHeadSchema>;

export const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

// Mirrors add_structure_line()'s own checks in
// supabase/migrations/20260731060000_fee_structure.sql — amountRupees is
// converted to paisa (amount * 100) only at the server-action boundary,
// never carried as a float through the schema itself.

// A quarterly or annual line billed in every month charged the full amount each month.
const monthsFitFrequency = (v: { frequency: string; months: number[] }) =>
  (v.frequency !== 'quarterly' || v.months.length <= 4) && (v.frequency !== 'annual' || v.months.length <= 2);
const monthsFitFrequencyError = { message: 'A quarterly fee is billed in at most 4 months, an annual fee in at most 2', path: ['months'] };

export const addStructureLineSchema = z
  .object({
  structureId: z.string().uuid(),
  // From/To class, in class order; the line is set for every class in the range. To defaults to From.
  classFromId: z.string().uuid('Choose a class'),
  classToId: z.string().uuid().optional().or(z.literal('')),
  groupCode: z.string().max(50).optional(),
  feeHeadId: z.string().uuid('Choose a fee head'),
  amountRupees: z.coerce.number().nonnegative('Enter an amount'),
  frequency: z.enum(FEE_FREQUENCIES),
  // Checkbox groups hand React Hook Form an array of string values
  // ("0".."11") — coerce rather than expect numbers already.
  months: z.array(z.coerce.number<number>().int().min(0).max(11)).min(1, 'Choose at least one month'),
  })
  .refine(monthsFitFrequency, monthsFitFrequencyError);
export type AddStructureLineInput = z.infer<typeof addStructureLineSchema>;

export const createDraftStructureSchema = z.object({ campusId: z.string().uuid(), sessionId: z.string().uuid() });
export type CreateDraftStructureInput = z.infer<typeof createDraftStructureSchema>;

// Mirrors bulk_propose_fee_plan_override(): the same change for many students' fee plan lines.
export const bulkFeePlanOverrideSchema = z.object({
  lineIds: z.array(z.string().uuid()).min(1, 'Select at least one student').max(2000),
  amountRupees: z.coerce.number().nonnegative('Enter an amount'),
  reason: z.string().trim().min(1, 'A reason is required').max(500),
  approve: z.boolean(),
});
export type BulkFeePlanOverrideInput = z.infer<typeof bulkFeePlanOverrideSchema>;

export const CONCESSION_CALC_TYPES = ['percentage', 'fixed_amount'] as const;

// Mirrors create_concession_scheme()'s own checks in
// supabase/migrations/20260731080000_concession_schemes.sql — the DB's
// ck_concession_value_range and ck_concession_applicable_heads_not_empty
// constraints are the real gate, this is the earlier UX floor.
export const createConcessionSchemeSchema = z
  .object({
    code: z
      .string()
      .min(1, 'Required')
      .max(50)
      .regex(/^[A-Za-z0-9_]+$/, 'Letters, numbers and underscores only'),
    nameEn: z.string().min(1, 'Required').max(200),
    nameUr: z.string().min(1, 'Urdu name is required').max(200),
    calcType: z.enum(CONCESSION_CALC_TYPES),
    value: z.coerce.number().nonnegative('Enter a value'),
    applicableHeadIds: z.array(z.string().uuid()).min(1, 'Choose at least one fee head'),
    requiresDocument: z.boolean(),
  })
  .refine((v) => v.calcType !== 'percentage' || v.value <= 100, {
    message: 'A percentage cannot exceed 100',
    path: ['value'],
  });
export type CreateConcessionSchemeInput = z.infer<typeof createConcessionSchemeSchema>;

// Mirrors generate_challans()'s own checks in
// supabase/migrations/20260731120000_bulk_challan_generation.sql. period is
// a plain "YYYY-MM" month picker value — the '-01' day is appended at the
// server-action boundary before it reaches the p_period date parameter.
export const generateChallansSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  period: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM'),
  dryRun: z.boolean(),
  // Audit FIN-13: optionally one class, or one section of it.
  classLevelId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
});
export type GenerateChallansInput = z.infer<typeof generateChallansSchema>;

// Mirrors public.late_fee_basis and create_late_fee_rule()'s own
// PERCENTAGE_REQUIRED / AMOUNT_REQUIRED checks in
// supabase/migrations/20260731130000_late_fee_rules.sql.
export const LATE_FEE_BASES = ['flat', 'per_day', 'percentage'] as const;

// A blank number input reaches RHF as '', which z.coerce turns into 0.
const optNum = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === '' || v == null ? undefined : v), schema.optional());

export const createLateFeeRuleSchema = z
  .object({
    campusId: z.string().uuid(),
    sessionId: z.string().uuid(),
    basis: z.enum(LATE_FEE_BASES),
    graceDays: z.coerce.number().int().nonnegative(),
    amountRupees: optNum(z.coerce.number().nonnegative()),
    percentage: optNum(z.coerce.number().min(0).max(100)),
    capRupees: optNum(z.coerce.number().nonnegative()),
  })
  .refine((v) => v.basis !== 'percentage' || v.percentage !== undefined, {
    message: 'Enter a percentage',
    path: ['percentage'],
  })
  .refine((v) => v.basis === 'percentage' || v.amountRupees !== undefined, {
    message: 'Enter an amount',
    path: ['amountRupees'],
  });
export type CreateLateFeeRuleInput = z.infer<typeof createLateFeeRuleSchema>;

// Mirrors compute_late_fee()'s own signature — a read-only preview, no
// state changes, so there's nothing here to mirror beyond "both fields
// are required".
export const previewLateFeeSchema = z.object({
  challanId: z.string().uuid('Choose a challan'),
  asOf: z.string().min(1, 'Required'),
});
export type PreviewLateFeeInput = z.infer<typeof previewLateFeeSchema>;

// Mirrors set_fee_policy()'s own signature in
// supabase/migrations/20260731170000_concession_stacking_cap.sql.
export const setFeePolicySchema = z.object({
  maxStackedConcessionPct: optNum(z.coerce.number().min(0).max(100)),
  allowNegativeNet: z.boolean(),
});
export type SetFeePolicyInput = z.infer<typeof setFeePolicySchema>;

// Mirrors set_sibling_discount_scheme()'s own check constraint
// (sibling_rank >= 2 — rank 1 is the eldest, who never gets a discount)
// in supabase/migrations/20260731180000_sibling_discount_detection.sql.
export const setSiblingDiscountSchemeSchema = z.object({
  siblingRank: z.coerce.number().int().min(2, 'Rank 1 is the eldest — they never get a sibling discount'),
  schemeId: z.string().uuid('Choose a scheme'),
});
export type SetSiblingDiscountSchemeInput = z.infer<typeof setSiblingDiscountSchemeSchema>;

export const detectSiblingGroupsSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
});
export type DetectSiblingGroupsInput = z.infer<typeof detectSiblingGroupsSchema>;

// Mirrors create_next_structure_version()'s own signature in
// supabase/migrations/20260731190000_fee_structure_versioning.sql.
export const createNextStructureVersionSchema = z.object({
  priorStructureId: z.string().uuid(),
  effectiveFrom: z.string().min(1, 'Required'),
});
export type CreateNextStructureVersionInput = z.infer<typeof createNextStructureVersionSchema>;

export const updateStructureLineSchema = z
  .object({
    lineId: z.string().uuid(),
    amountRupees: z.coerce.number().nonnegative('Enter an amount'),
    frequency: z.enum(FEE_FREQUENCIES),
    months: z.array(z.coerce.number().int().min(0).max(11)).min(1, 'Choose at least one month'),
  })
  .refine(monthsFitFrequency, monthsFitFrequencyError);
export type UpdateStructureLineInput = z.infer<typeof updateStructureLineSchema>;

// Mirrors publish_fee_structure()'s own REGULATOR_REFERENCE_REQUIRED
// check — required only when the DB rejects a publish for exceeding the
// tenant's configured increase cap, so this stays optional here too.
export const publishStructureSchema = z.object({
  structureId: z.string().uuid(),
  regulatorReference: z.string().max(200).optional(),
});
export type PublishStructureInput = z.infer<typeof publishStructureSchema>;

// Mirrors set_challan_template()'s own signature in
// supabase/migrations/20260731200000_challan_pdf_data_layer.sql.
export const setChallanTemplateSchema = z.object({
  campusId: z.string().uuid(),
  bankName: z.string().min(1, 'Required').max(200),
  bankAccountTitle: z.string().min(1, 'Required').max(200),
  bankAccountNo: z.string().min(1, 'Required').max(50),
  footerNoteEn: z.string().max(500).optional(),
  footerNoteUr: z.string().max(500).optional(),
});
export type SetChallanTemplateInput = z.infer<typeof setChallanTemplateSchema>;

// Mirrors lookup_challan_for_counter()'s own signature in
// supabase/migrations/20260731270000_cash_counter_receipt.sql.
export const lookupChallanSchema = z.object({
  challanNo: z.string().min(1, 'Scan or enter a challan number'),
});
export type LookupChallanInput = z.infer<typeof lookupChallanSchema>;

// Mirrors collect_cash_payment()'s own checks — the client idempotency
// key is generated once per lookup and reused across retries of the
// same attempt, never regenerated on its own.
export const collectCashPaymentSchema = z.object({
  challanId: z.string().uuid(),
  amountRupees: z.coerce.number().positive('Enter an amount'),
  mode: z.enum(COUNTER_PAYMENT_MODES),
  clientIdempotencyKey: z.string().min(1),
  referenceNo: z.string().max(100).optional(),
});
export type CollectCashPaymentInput = z.infer<typeof collectCashPaymentSchema>;

export const printReceiptSchema = z.object({ receiptId: z.string().uuid() });
export type PrintReceiptInput = z.infer<typeof printReceiptSchema>;

// FR-K18: counter shifts. Mirrors supabase/migrations/20260806001100_cash_counter_shift_close.sql.
export const COUNTER_DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1] as const;

export const createCashCounterSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  name: z.string().trim().min(1, 'Name the counter').max(60),
  thresholdPkr: z.number({ message: 'Enter the variance threshold' }).min(0, 'The threshold cannot be negative').max(1_000_000, 'At most PKR 1,000,000'),
});
export type CreateCashCounterInput = z.infer<typeof createCashCounterSchema>;

export const openCounterSessionSchema = z.object({
  counterId: z.string().uuid('Choose a counter'),
  openingFloatPkr: z.number({ message: 'Enter the opening float' }).min(0).max(10_000_000),
});
export type OpenCounterSessionInput = z.infer<typeof openCounterSessionSchema>;

export const closeCounterSessionSchema = z.object({
  sessionId: z.string().uuid(),
  counts: z.record(z.string(), z.number({ message: 'Enter a whole number' }).int('Enter a whole number').min(0, 'Cannot be negative').max(1_000_000)),
});
export type CloseCounterSessionInput = z.infer<typeof closeCounterSessionSchema>;

export const countersignCounterSessionSchema = z.object({
  sessionId: z.string().uuid(),
  remark: z.string().trim().min(10, 'Give a remark of at least 10 characters').max(500),
});
export type CountersignCounterSessionInput = z.infer<typeof countersignCounterSessionSchema>;

// Mirrors build_collection_report_payload()'s own signature in
// supabase/migrations/20260731280000_daily_collection_report.sql /
// 20260731760000_per_campus_role_scoping.sql. campusId is '' for FR-A12
// AC2's "All campuses" filter option, converted to a null p_campus_id
// (aggregate across the caller's whole campus scope) before the RPC call.
export const collectionReportSchema = z
  .object({
    campusId: z.union([z.string().uuid(), z.literal('')]),
    from: z.string().min(1, 'Required'),
    to: z.string().min(1, 'Required'),
  })
  .refine((v) => v.to >= v.from, { message: 'End date must be on or after the start date', path: ['to'] });
export type CollectionReportInput = z.infer<typeof collectionReportSchema>;

export const finaliseCashBookDaySchema = z.object({
  campusId: z.string().uuid(),
  bookDate: z.string().min(1, 'Required'),
});
export type FinaliseCashBookDayInput = z.infer<typeof finaliseCashBookDaySchema>;

// FR-K21: a gateway is configured with the NAME of the env var holding its
// signing secret — the secret value itself is never accepted or stored.
export const paymentGatewayConfigSchema = z.object({
  gateway: z.enum(['jazzcash', 'easypaisa', 'onelink']),
  merchantId: z.string().trim().min(1, 'Required').max(100),
  // Only names under this prefix are read by the server (lib/payments/secret.ts).
  secretRef: z.string().trim().regex(/^PAY_SECRET_[A-Z0-9_]{1,52}$/, 'The name starts with PAY_SECRET_, in capitals, for example PAY_SECRET_JAZZCASH'),
  isLive: z.boolean(),
  isEnabled: z.boolean(),
});
export type PaymentGatewayConfigInput = z.infer<typeof paymentGatewayConfigSchema>;

export const campusBankAccountSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  bankName: z.string().trim().min(1, 'Enter the bank name').max(100),
  title: z.string().trim().min(1, 'Enter the account title').max(150),
  accountNo: z.string().trim().min(1, 'Enter the account number').max(40),
});
export type CampusBankAccountInput = z.infer<typeof campusBankAccountSchema>;

export const bankMappingProfileSchema = z
  .object({
    bankAccountId: z.string().uuid('Choose a bank account'),
    name: z.string().trim().min(1, 'Required').max(100),
    dateFormat: z.enum(['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DD-Mon-YYYY']),
    amountSignRule: z.enum(['credit_positive', 'separate_columns', 'absolute']),
    txnDate: z.string().min(1, 'Choose the date column'),
    challanRef: z.string().min(1, 'Choose the challan reference column'),
    bankRef: z.string().min(1, 'Choose the bank reference column'),
    amount: z.string().optional(),
    debit: z.string().optional(),
    credit: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.amountSignRule === 'separate_columns') {
      if (!v.debit) ctx.addIssue({ code: 'custom', path: ['debit'], message: 'Choose the debit column' });
      if (!v.credit) ctx.addIssue({ code: 'custom', path: ['credit'], message: 'Choose the credit column' });
    } else if (!v.amount) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Choose the amount column' });
    }
  });
export type BankMappingProfileInput = z.infer<typeof bankMappingProfileSchema>;

export const resolveBankExceptionSchema = z.object({
  exceptionId: z.string().uuid(),
  action: z.enum(['post', 'dismiss']),
  note: z.string().trim().min(5, 'Write a short note (at least 5 characters)').max(500),
  challanNo: z
    .string()
    .trim()
    .regex(/^\d{12}$|^$/, 'A challan number is 12 digits')
    .optional(),
});
export type ResolveBankExceptionInput = z.infer<typeof resolveBankExceptionSchema>;

// FR-K27: withdrawal settlement.
export const proposeSettlementSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number').max(30),
  leavingDate: z.string().min(1, 'Choose the leaving date'),
  basis: z.enum(['full_month', 'half_month', 'daily']),
  note: z.string().trim().max(500).optional(),
});
export type ProposeSettlementInput = z.infer<typeof proposeSettlementSchema>;

export const disburseSettlementSchema = z
  .object({
    settlementId: z.string().uuid(),
    instrumentType: z.enum(['cash', 'cheque', 'transfer']),
    instrumentRef: z.string().trim().max(100).optional(),
  })
  .refine((v) => v.instrumentType === 'cash' || Boolean(v.instrumentRef), { path: ['instrumentRef'], message: 'A cheque or transfer needs its reference number' });
export type DisburseSettlementInput = z.infer<typeof disburseSettlementSchema>;

// FR-K28: security deposit and no-dues clearance.
export const startClearanceSchema = z.object({ grNumber: z.string().trim().min(1, 'Enter the GR number').max(30) });
export type StartClearanceInput = z.infer<typeof startClearanceSchema>;

export const recordDepositSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number').max(30),
  amountPkr: z.number({ message: 'Enter the amount' }).positive('Amount must be above zero').max(10_000_000),
  receivedOn: z.string().min(1, 'Choose the date received').refine((v) => v <= todayPk(), 'The date received cannot be in the future'),
  mode: z.enum(['cash', 'cheque', 'transfer', 'bank_challan']),
  receiptRef: z.string().trim().max(60).optional(),
});
export type RecordDepositInput = z.infer<typeof recordDepositSchema>;

export const noDuesItemSchema = z.object({
  itemId: z.string().uuid(),
  outstandingPkr: z.number({ message: 'Enter the amount' }).min(0).max(10_000_000),
  note: z.string().trim().max(200).optional(),
});
export type NoDuesItemInput = z.infer<typeof noDuesItemSchema>;

export const decisionReasonSchema = z.object({ reason: z.string().trim().min(20, 'Give a reason of at least 20 characters').max(500) });
export type DecisionReasonInput = z.infer<typeof decisionReasonSchema>;

export const disburseDepositSchema = z
  .object({
    enrolmentId: z.string().uuid(),
    instrumentType: z.enum(['cash', 'cheque', 'transfer']),
    instrumentRef: z.string().trim().max(100).optional(),
  })
  .refine((v) => v.instrumentType === 'cash' || Boolean(v.instrumentRef), { path: ['instrumentRef'], message: 'A cheque or transfer needs its reference number' });
export type DisburseDepositInput = z.infer<typeof disburseDepositSchema>;

// FR-K23: gateway settlement reconciliation.
export const unsettledDaysSchema = z.object({ days: z.number({ message: 'Enter a number of days' }).int('Whole days only').min(1, 'At least 1 day').max(30, 'At most 30 days') });
export type UnsettledDaysInput = z.infer<typeof unsettledDaysSchema>;

// FR-G17: attendance-linked concession eligibility.
export const schemeThresholdSchema = z.object({
  schemeId: z.string().uuid(),
  minPct: z.number({ message: 'Enter a percentage, or clear the threshold' }).gt(0, 'Above 0').max(100, 'At most 100').nullable(),
});
export type SchemeThresholdInput = z.infer<typeof schemeThresholdSchema>;
