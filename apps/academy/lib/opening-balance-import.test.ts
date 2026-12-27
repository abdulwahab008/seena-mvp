import { describe, expect, it } from 'vitest';
import { buildOpeningBalanceTemplateCsv, parseOpeningBalances } from './opening-balance-import';

describe('parseOpeningBalances', () => {
  it('reads the template it publishes', () => {
    expect(parseOpeningBalances(buildOpeningBalanceTemplateCsv())).toEqual({
      error: null,
      rows: [
        { row: 2, gr_number: 'MAIN-000123', amount_paisa: 1_250_000 },
        { row: 3, gr_number: 'MAIN-000124', amount_paisa: 300_000 },
      ],
      problems: [],
    });
  });

  it('skips zero balances and blank lines, and names every other problem', () => {
    const r = parseOpeningBalances('GR No,Balance\nA1,Rs 1500.50\nA2,0\n,\nA3,-200\nA4,lots\n,900\nA1,100\n');
    if (r.error !== null) throw new Error(r.error);
    expect(r.rows).toEqual([{ row: 2, gr_number: 'A1', amount_paisa: 150_050 }]);
    expect(r.problems.map((p) => `${p.row}:${p.message.split(' ')[0]}`)).toEqual(['5:Advance', '6:The', '7:GR', '8:Same']);
  });

  it('asks for the two columns when they are missing', () => {
    expect(parseOpeningBalances('Name,Fees\nAli,100\n').error).toContain('"GR number" and "Amount owed"');
  });
});
