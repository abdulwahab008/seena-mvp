import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { NoChild } from '../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { localeFor, t, type Lang } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.datesheet');

/**
 * FR-I04. The published datesheet for a child: only the papers that child sits,
 * the current version, and (when it has been revised) a banner with the changed
 * papers highlighted. Earlier versions stay retrievable so a parent holding an
 * older screenshot can see what was published when. A datesheet still in draft
 * is not listed: fn_portal_datesheet() answers has_datesheet = false.
 */
type SearchParams = { child?: string; enrolment?: string; datesheet?: string; version?: string };

type PortalRow = {
  subject_name_en: string;
  subject_name_ur: string | null;
  start_at: string;
  end_at: string;
  hall_name: string | null;
  change_kind: string;
  previous_start_at: string | null;
  changed: boolean;
};
type PortalDatesheet = {
  has_datesheet: boolean;
  datesheet_id?: string;
  version_id?: string;
  title?: string;
  version_no?: number;
  published_at?: string;
  is_latest?: boolean;
  revised?: boolean;
  note?: string | null;
  versions?: { id: string; version_no: number; status: string; published_at: string }[];
  datesheets?: { id: string; title: string }[];
  rows?: PortalRow[];
};

const TZ = 'Asia/Karachi';
// English dates stay as they were (day first); Urdu gets Urdu day and month names, Latin figures.
const dateLocale = (lang: Lang) => (lang === 'ur' ? localeFor(lang) : 'en-GB');
const dateIn = (lang: Lang) => (iso: string) => new Date(iso).toLocaleDateString(dateLocale(lang), { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

export default async function PortalDatesheetPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const lang = await getLang();
  const fmtDate = dateIn(lang);
  const supabase = await supabaseServer();

  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);
  const children = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return { enrolmentId: e.id, studentId: student.id, studentName: student.name_en, sectionLabel: `${level?.name_en ?? ''} · ${section.name}` };
    })
    .filter((c): c is { enrolmentId: string; studentId: string; studentName: string; sectionLabel: string } => !!c);
  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId }, await rememberedChildId());

  const { data } = child
    ? await supabase.rpc('fn_portal_datesheet', {
        p_enrolment_id: child.enrolmentId,
        p_datesheet_id: params.datesheet || undefined,
        p_version_no: params.version ? Number(params.version) : undefined,
      })
    : { data: null };
  const sheet = data as unknown as PortalDatesheet | null;
  const base = childHref('/portal/datesheet', child?.studentId);

  return (
    <div className="space-y-6">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'datesheet.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'datesheet.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild />
      ) : (
        <>
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="datesheet-child-selector">
              {children.map((c) => (
                <Link
                  key={c.enrolmentId}
                  href={childHref('/portal/datesheet', c.studentId)}
                  className={`rounded-full border px-3 py-1 text-sm ${c.enrolmentId === child?.enrolmentId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {!sheet?.has_datesheet ? (
            <p className="text-sm text-muted-foreground" data-testid="portal-datesheet-empty">
              {t(lang, 'datesheet.empty')}
            </p>
          ) : (
            <>
              {(sheet.datesheets?.length ?? 0) > 1 && (
                <div className="flex flex-wrap gap-2">
                  {sheet.datesheets!.map((d) => (
                    <Link key={d.id} href={`${base}&datesheet=${d.id}`} className={`rounded-full border px-3 py-1 text-sm ${d.id === sheet.datesheet_id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
                      {d.title}
                    </Link>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-medium" data-testid="portal-datesheet-title">
                  {t(lang, 'datesheet.titleVersion', { title: sheet.title ?? '', no: String(sheet.version_no) })}
                </h3>
                <a className="text-sm underline" href={`/api/datesheets/${sheet.version_id}/pdf`} data-testid="portal-datesheet-pdf">
                  {t(lang, 'datesheet.downloadPdf')}
                </a>
              </div>

              {sheet.revised && sheet.is_latest && (
                <p className="rounded bg-warning-muted p-2 text-sm font-medium text-foreground" role="status" data-testid="datesheet-revised-banner">
                  {t(lang, 'datesheet.revised', { date: fmtDate(sheet.published_at!), note: sheet.note ? ` ${sheet.note}` : '' })}
                </p>
              )}
              {!sheet.is_latest && (
                <p className="rounded bg-muted p-2 text-sm" role="status" data-testid="datesheet-old-version">
                  {t(lang, 'datesheet.oldVersion', { date: fmtDate(sheet.published_at!) })} <Link className="underline" href={`${base}&datesheet=${sheet.datesheet_id}`}>{t(lang, 'datesheet.seeCurrent')}</Link>{t(lang, 'common.stop')}
                </p>
              )}

              <Table data-testid="portal-datesheet-table">
                <TableHeader className="text-start">
                  <TableRow>
                    <TableHead className="text-start">{t(lang, 'datesheet.col.date')}</TableHead>
                    <TableHead className="text-start">{t(lang, 'datesheet.col.time')}</TableHead>
                    <TableHead className="text-start">{t(lang, 'datesheet.col.subject')}</TableHead>
                    <TableHead className="text-start">{t(lang, 'datesheet.col.hall')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(sheet.rows ?? []).map((r) => (
                    <TableRow key={`${r.subject_name_en}-${r.start_at}`} className={r.changed ? 'bg-warning-muted font-medium' : ''} data-testid="portal-datesheet-row" data-changed={r.changed ? 'true' : 'false'}>
                      <TableCell>
                        {fmtDate(r.start_at)}
                        {r.changed && r.previous_start_at && <span className="block text-xs text-muted-foreground">{t(lang, 'datesheet.was', { date: fmtDate(r.previous_start_at) })}</span>}
                      </TableCell>
                      <TableCell>
                        {fmtTime(r.start_at)} – {fmtTime(r.end_at)}
                      </TableCell>
                      <TableCell>
                        {r.subject_name_en}
                        {r.subject_name_ur && <span dir="rtl" className="block text-muted-foreground">{r.subject_name_ur}</span>}
                      </TableCell>
                      <TableCell>{r.hall_name ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {(sheet.versions?.length ?? 0) > 1 && (
                <div className="space-y-1 text-sm" data-testid="portal-datesheet-versions">
                  <p className="text-muted-foreground">{t(lang, 'datesheet.earlier')}</p>
                  {sheet.versions!.map((v) => (
                    <p key={v.id}>
                      <Link className="underline" href={`${base}&datesheet=${sheet.datesheet_id}&version=${v.version_no}`}>
                        {t(lang, 'datesheet.version', { no: String(v.version_no) })}
                      </Link>{' '}
                      — {fmtDate(v.published_at)} {v.status === 'published' ? t(lang, 'datesheet.current') : ''}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
