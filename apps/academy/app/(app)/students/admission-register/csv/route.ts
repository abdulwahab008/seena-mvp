import { NextRequest, NextResponse } from 'next/server';
import { toCsv } from '@/lib/csv';
import { recordReportRun } from '@/lib/reports/audit';
import { loadAdmissionRegister, parseRegisterFilters } from '../register';

const COLUMNS = ['gr_number', 'admitted_on', 'name_en', 'father_name_en', 'dob', 'class_admitted', 'session_name', 'status', 'withdrawn_on', 'withdrawal_reason'];
const HEADER = ['GR number', 'Admission date', 'Name', 'Father name', 'Date of birth', 'Class admitted to', 'Session', 'Status', 'Withdrawal date', 'Withdrawal reason'];

// The register leaves the system as a file here, with names and dates of birth, so the
// download asks for a reason and is written to the report audit before the file is sent.
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === 'string' ? v : null;
  };
  const filters = parseRegisterFilters({ session: text('session'), class: text('class') });
  const reason = (text('reason') ?? '').trim();
  if (reason.length < 20) {
    return NextResponse.json({ error: 'Give a reason of at least 20 characters for downloading the register. The reason is recorded.' }, { status: 400 });
  }

  const { data, error } = await loadAdmissionRegister(filters);
  if (error) {
    const forbidden = error.message.includes('FORBIDDEN');
    return NextResponse.json({ error: forbidden ? 'Not allowed.' : 'Could not load the register.' }, { status: forbidden ? 403 : 500 });
  }

  const audit = await recordReportRun({
    reportKey: 'admission_register',
    datasetKey: 'admission_register',
    columns: COLUMNS,
    filters: { session: filters.session ?? null, class: filters.class ?? null },
    rowCount: data.length,
    reason,
    destination: 'csv',
  });
  if (audit.error) return NextResponse.json({ error: audit.error }, { status: 400 });

  const rows = data.map((r) => [r.gr_number, r.admitted_on, r.name_en, r.father_name_en, r.dob, r.class_admitted, r.session_name, r.status, r.withdrawn_on, r.withdrawal_reason]);
  return new NextResponse(toCsv(HEADER, rows), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="admission-register.csv"', 'cache-control': 'private, no-store' },
  });
}

// A plain link no longer downloads the register: the file is only sent with a reason.
export function GET() {
  return NextResponse.json({ error: 'Download the register from the Admission register page, with a reason.' }, { status: 405, headers: { allow: 'POST' } });
}
