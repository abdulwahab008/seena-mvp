import { parseCsv } from '@/lib/student-import';
import { toCsv } from '@/lib/csv';

export type OpeningBalanceRow = { row: number; gr_number: string; amount_paisa: number };
export type OpeningBalanceProblem = { row: number; gr_number: string; message: string };

const GR_HEADERS = ['gr number', 'gr_number', 'gr', 'gr no', 'gr no.'];
const AMOUNT_HEADERS = ['amount owed', 'amount', 'balance', 'dues', 'amount_owed'];

export const OPENING_BALANCE_MESSAGES: Record<string, string> = {
  STUDENT_NOT_FOUND: 'No student with this GR number is enrolled in this campus this session. Import the students first.',
  ALREADY_HAS_OPENING_BALANCE: 'Already has previous dues brought over.',
  PERIOD_ALREADY_BILLED: 'Already has a challan for that month.',
  AMOUNT_INVALID: 'The amount should be more than zero.',
};

export function buildOpeningBalanceTemplateCsv(): string {
  return toCsv(['GR number', 'Amount owed'], [['MAIN-000123', '12500'], ['MAIN-000124', '3,000']]);
}

/** Reads "GR number, Amount owed". A zero balance is skipped: there is nothing to bring over. */
export function parseOpeningBalances(file: string | string[][]): { error: string } | { error: null; rows: OpeningBalanceRow[]; problems: OpeningBalanceProblem[] } {
  const matrix = typeof file === 'string' ? parseCsv(file) : file;
  const header = (matrix[0] ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
  const gr = header.findIndex((h) => GR_HEADERS.includes(h));
  const amount = header.findIndex((h) => AMOUNT_HEADERS.includes(h));
  if (gr < 0 || amount < 0) return { error: 'The file needs two columns: "GR number" and "Amount owed". Download the template.' };

  const rows: OpeningBalanceRow[] = [];
  const problems: OpeningBalanceProblem[] = [];
  const seen = new Map<string, number>();
  matrix.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const grNumber = (cells[gr] ?? '').trim();
    const raw = (cells[amount] ?? '').replace(/rs\.?|pkr|,|\s/gi, '');
    if (!grNumber && !raw) return;
    const value = Number(raw);
    if (!grNumber) return void problems.push({ row, gr_number: '', message: 'GR number is missing.' });
    if (raw === '' || !Number.isFinite(value)) return void problems.push({ row, gr_number: grNumber, message: 'The amount should be a number of rupees, like 12500.' });
    if (value < 0) return void problems.push({ row, gr_number: grNumber, message: 'Advance payments are not brought over here. Leave this row out.' });
    if (value === 0) return;
    if (seen.has(grNumber)) return void problems.push({ row, gr_number: grNumber, message: `Same GR number as row ${seen.get(grNumber)}. Put each student's whole balance on one row.` });
    seen.set(grNumber, row);
    rows.push({ row, gr_number: grNumber, amount_paisa: Math.round(value * 100) });
  });
  return { error: null, rows, problems };
}
