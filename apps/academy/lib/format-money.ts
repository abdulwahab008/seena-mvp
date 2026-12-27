// Latin digits in every language: amounts are read off paper by bank tellers.
export function formatPkrCompact(paisa: number): string {
  const pkr = paisa / 100;
  const abs = Math.abs(pkr);
  const sign = pkr < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}PKR ${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}PKR ${(abs / 100_000).toFixed(2)} L`;
  return `${sign}PKR ${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
}

export function formatPct(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

export type PkrOptions = {
  /**
   * `auto` (the default) shows paisa only on an amount that has some: PKR 12,500 and
   * PKR 12,500.50. `always` shows them on every amount, for a bank statement or a wallet where
   * the columns must line up. `never` rounds to whole rupees.
   */
  paisa?: 'auto' | 'always' | 'never';
  /** Leave "PKR" off, for a column whose heading already says it. */
  bare?: boolean;
  /** What to show when there is no amount at all. */
  empty?: string;
};

/**
 * An exact amount of money, from paisa: "PKR 12,500".
 *
 * This is the one way the app writes a sum that is not shortened (see formatPkrCompact for the
 * "PKR 1.25 L" form on dashboards). The grouping and digits are fixed here rather than taken
 * from the device: a number written by the server and read again in the browser must come out
 * the same, and a teller must be able to read it off a printout whatever the phone is set to.
 */
export function formatPkr(paisa: number | null | undefined, options: PkrOptions = {}): string {
  if (paisa === null || paisa === undefined || Number.isNaN(paisa)) return options.empty ?? '—';
  const mode = options.paisa ?? 'auto';
  const rupees = Math.abs(paisa) / 100;
  const digits = mode === 'always' ? 2 : mode === 'never' ? 0 : Math.round(Math.abs(paisa)) % 100 === 0 ? 0 : 2;
  const text = rupees.toLocaleString('en-PK', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  // A sum that rounds to nothing is not a debt of minus nothing.
  const sign = paisa < 0 && Number(text.replace(/,/g, '')) !== 0 ? '-' : '';
  // The minus sits with the figure ("PKR -500"), as these screens have always written a shortfall.
  return options.bare ? `${sign}${text}` : `PKR ${sign}${text}`;
}

/** Whole rupees with no "PKR", for a table column headed "Amount (PKR)": "12,500". */
export function formatRupees(paisa: number | null | undefined, empty = '—'): string {
  return formatPkr(paisa, { paisa: 'never', bare: true, empty });
}
