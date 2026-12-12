import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('transcripts.title');

/**
 * FR-J13 for parents: the cumulative transcripts the school has issued for
 * their child. transcript_issue's parent policy shows only an issued
 * (sealed) transcript, and the download route re-checks its digest.
 */
export default async function PortalTranscriptsPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();
  const { data: issued } = await supabase
    .from('transcript_issue')
    .select('id, serial_no, purpose, issued_on, student:student_id(name_en)')
    .eq('status', 'issued')
    .order('issued_at', { ascending: false });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'transcripts.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'transcripts.intro')}{' '}
          <Link href="/portal/results" className="underline">
            {t(lang, 'common.backToResults')}
          </Link>
        </p>
      </div>
      {(issued ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="portal-transcripts-empty">
          {t(lang, 'transcripts.empty')}
        </p>
      ) : (
        <ul className="space-y-2 text-sm" data-testid="portal-transcripts">
          {(issued ?? []).map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
              <span>
                <span dir="ltr" className="font-mono">{i.serial_no}</span> · {(Array.isArray(i.student) ? i.student[0] : i.student)?.name_en} · {i.purpose} · <span dir="ltr">{i.issued_on}</span>
              </span>
              <a href={`/api/transcripts/${i.id}/download`} className="underline" data-testid={`portal-transcript-${i.serial_no}`}>
                {t(lang, 'common.download')}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
