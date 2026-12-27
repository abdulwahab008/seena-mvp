import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { splitLinked } from '@/lib/portal/children';

/**
 * Shown where a portal page has no current student to show.
 *
 * Three different parents reach it. One has not linked a child yet, and is pointed at "Link my
 * child". One has a child who has left or passed out: telling that parent "no child is linked"
 * is wrong and sends them to link a child who is already linked, so they are told the child is no
 * longer enrolled and to ask the office for anything from the past. One has a child the school
 * has not placed in a class yet, who will appear here without the parent doing anything.
 *
 * The parent's own access rules let them read their children's records, current or not, and
 * nobody else's, so the names shown here are only ever their own children.
 */
export async function NoChild({ testId }: { testId?: string }) {
  const [lang, supabase] = await Promise.all([getLang(), supabaseServer()]);
  // Lookup: the parent's own children, read to explain why none is shown.
  const { data: linked } = await supabase.from('student').select('name_en, name_ur, status').order('name_en').limit(10);
  const { gone, waiting } = splitLinked(linked ?? []);
  const names = (list: typeof gone) => list.map((s) => (lang === 'ur' && s.name_ur ? s.name_ur : s.name_en)).join(lang === 'ur' ? '، ' : ', ');

  if (gone.length > 0 || waiting.length > 0) {
    return (
      <div className="space-y-3 rounded-lg border border-dashed p-6 text-center text-sm" data-testid={testId} data-reason={waiting.length > 0 ? 'waiting' : 'left'}>
        {waiting.length > 0 && (
          <div className="space-y-1">
            <p className="font-medium" data-testid="no-child-waiting">
              {t(lang, 'noChild.waitingTitle', { names: names(waiting) })}
            </p>
            <p className="text-muted-foreground">{t(lang, 'noChild.waitingHelp')}</p>
          </div>
        )}
        {gone.length > 0 && (
          <div className="space-y-1">
            <p className="font-medium" data-testid="no-child-left">
              {t(lang, 'noChild.leftTitle', { names: names(gone) })}
            </p>
            <p className="text-muted-foreground">{t(lang, 'noChild.leftHelp')}</p>
          </div>
        )}
        <Button asChild size="sm" variant="outline">
          <Link href="/portal/link-child">{t(lang, 'noChild.linkAnother')}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed p-6 text-center text-sm" data-testid={testId} data-reason="not-linked">
      <p className="font-medium">{t(lang, 'noChild.title')}</p>
      <p className="text-muted-foreground">{t(lang, 'noChild.help')}</p>
      <Button asChild size="sm">
        <Link href="/portal/link-child">{t(lang, 'noChild.link')}</Link>
      </Button>
    </div>
  );
}
