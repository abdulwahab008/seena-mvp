import { LinkChildForm } from './link-child-form';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';

export default async function LinkChildPage() {
  const lang = await getLang();
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{t(lang, 'link.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'link.intro')}
        </p>
      </div>
      <LinkChildForm lang={lang} />
    </div>
  );
}
