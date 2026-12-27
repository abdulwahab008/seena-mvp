import { buildStaffImportTemplateCsv } from '@/lib/staff-import';

export function GET() {
  return new Response(buildStaffImportTemplateCsv(), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="staff-import-template.csv"',
    },
  });
}
