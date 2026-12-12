import type { ZodError } from 'zod';
import { fieldErrorsOf, type FieldErrors } from '@/lib/field-errors';
import { unexpected } from '@/lib/observability/unexpected';

/** Shared helpers for server actions that wrap Postgres RPCs. */
export type ActionError = { error: string | null; fieldErrors?: FieldErrors };

/**
 * The answer to values zod refused: the first problem as the error, and each field's first problem
 * for the form to show under that field (audit UX-08).
 */
export function invalid(error: ZodError): ActionError {
  return { error: error.issues[0]?.message ?? 'Invalid input.', fieldErrors: fieldErrorsOf(error) };
}

export const toPaisa = (pkr: number): number => Math.round(pkr * 100);
export const pkr = (paisa: number | string | null | undefined): string => `PKR ${(Number(paisa ?? 0) / 100).toLocaleString('en-PK')}`;

/** First matching [needle, message] pair wins; the database raises stable upper-case codes. */
export function mapRpcError(message: string, table: [string, string][]): string {
  return table.find(([k]) => message.includes(k))?.[1] ?? unexpected(message, 'lib/rpc-action');
}
