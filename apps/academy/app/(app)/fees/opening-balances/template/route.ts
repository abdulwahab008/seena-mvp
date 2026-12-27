import { buildOpeningBalanceTemplateCsv } from '@/lib/opening-balance-import';

export function GET() {
  return new Response(buildOpeningBalanceTemplateCsv(), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="previous-dues-template.csv"',
    },
  });
}
