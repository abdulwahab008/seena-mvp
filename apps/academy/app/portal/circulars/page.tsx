import { supabaseServer } from '@/lib/supabase/server';
import { formatDatePk } from '@/lib/dates';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.circulars');

export default async function PortalCircularsPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();

  const client = supabase as any;

  // Queries circular table directly - RLS enforces status = 'published' AND publish_at <= now()
  // AND matches child's enrolled class/segment
  const { data: circulars, error } = await client
    .from('circular')
    .select(`
      id,
      title,
      body_en,
      body_ur,
      publish_at,
      expires_at,
      created_at,
      circular_attachment (
        id,
        file_name,
        mime_type,
        size_bytes,
        storage_path
      )
    `)
    .order('publish_at', { ascending: false });

  const activeCirculars = circulars || [];
  const paths = activeCirculars.flatMap((c: any) => (c.circular_attachment ?? []).map((a: any) => a.storage_path as string));
  const { data: signed } = paths.length ? await supabase.storage.from('circulars').createSignedUrls(paths, 3600) : { data: [] };
  const urlFor = new Map<string, string>((signed ?? []).flatMap((x) => (x.path && x.signedUrl ? [[x.path, x.signedUrl] as [string, string]] : [])));

  // AC 1: Automatically record circular read receipts for the viewing guardian, all of them in one call.
  // For someone who is not a guardian the function records nothing.
  if (activeCirculars.length > 0) {
    await client.rpc('mark_circulars_read', { p_circular_ids: activeCirculars.map((c: any) => c.id) });
  }

  return (
    <div className="space-y-6">
      <div className="border-b pb-4">
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'circulars.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'circulars.intro')}
        </p>
      </div>

      {activeCirculars.length === 0 ? (
        <div className="p-8 text-center rounded-lg border bg-card text-muted-foreground">
          <p className="text-sm font-medium">{t(lang, 'circulars.empty')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {activeCirculars.map((circ: any) => (
            <div
              key={circ.id}
              className="p-5 rounded-lg border bg-card text-card-foreground shadow-sm space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b pb-2">
                <h3 className="font-semibold text-base text-foreground">{circ.title}</h3>
                <span className="text-xs text-muted-foreground">
                  {t(lang, 'circulars.published', { date: formatDatePk(circ.publish_at) })}
                </span>
              </div>

              {/* Both texts are always shown; a parent reading in Urdu gets the Urdu one first. */}
              {lang === 'ur' && circ.body_ur && (
                <p className="text-sm text-foreground whitespace-pre-line bg-muted/30 p-3 rounded" dir="rtl" lang="ur">
                  {circ.body_ur}
                </p>
              )}

              {circ.body_en && (
                <p className="text-sm text-foreground whitespace-pre-line" dir="ltr" lang="en">{circ.body_en}</p>
              )}

              {lang !== 'ur' && circ.body_ur && (
                <p className="text-sm text-foreground whitespace-pre-line bg-muted/30 p-3 rounded" dir="rtl" lang="ur">
                  {circ.body_ur}
                </p>
              )}

              {circ.circular_attachment && circ.circular_attachment.length > 0 && (
                <div className="border-t pt-2 mt-2">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-2">
                    {t(lang, 'circulars.attachments', { count: String(circ.circular_attachment.length) })}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {circ.circular_attachment.map((att: any) => (
                      <a
                        key={att.id}
                        href={urlFor.get(att.storage_path) ?? undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-muted text-xs font-medium text-foreground hover:bg-muted/80 transition-colors"
                      >
                        <span>📎 {att.file_name}</span>
                        <span className="text-muted-foreground text-[10px]">
                          ({(att.size_bytes / 1024 / 1024).toFixed(2)} MB)
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
