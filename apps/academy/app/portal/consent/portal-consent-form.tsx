'use client';

import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { toast } from 'sonner';
import { recordPortalConsent } from './actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDatePk } from '@/lib/dates';
import { t, tCode, type Lang } from '@/lib/i18n/messages';

export type PortalPurpose = {
  code: string;
  descriptionEn: string;
  descriptionUr: string | null;
  bodyEn: string;
  myDecision: string | null;
  myDecisionAt: string | null;
  effective: boolean;
  hasConflict: boolean;
};

export function PortalConsentForm({
  childOptions,
  selectedId,
  guardianId,
  purposes,
  lang,
}: {
  // Not named `children`: React treats that prop specially, and a list of
  // students is not a render tree.
  childOptions: Array<{ id: string; name: string }>;
  selectedId: string;
  guardianId: string;
  purposes: PortalPurpose[];
  lang: Lang;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const submit = (purposeCode: string, decision: 'granted' | 'denied' | 'withdrawn') => {
    const fd = new FormData();
    fd.set('studentId', selectedId);
    fd.set('purposeCode', purposeCode);
    fd.set('guardianId', guardianId);
    fd.set('decision', decision);
    fd.set('channel', 'portal');

    startTransition(async () => {
      const result = await recordPortalConsent({ error: null }, fd);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success(t(lang, 'consent.recorded'));
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      {childOptions.length > 1 && (
        <div className="flex flex-wrap gap-2" data-testid="portal-consent-child-selector">
          {childOptions.map((c) => (
            <Link
              key={c.id}
              href={`/portal/consent?child=${c.id}`}
              data-testid={`portal-consent-child-${c.name}`}
              className={`rounded-full border px-3 py-1 text-sm ${
                c.id === selectedId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
              }`}
            >
              {c.name}
            </Link>
          ))}
        </div>
      )}

      {purposes.map((p) => (
        <Card key={p.code} data-testid={`portal-consent-${p.code}`}>
          <CardContent className="space-y-3 p-4">
            <div>
              <p className="font-medium">{p.code.replace(/_/g, ' ')}</p>
              {/* Both texts are always shown; a parent reading in Urdu gets the Urdu one first. */}
              {lang === 'ur' && p.descriptionUr && <p dir="rtl" lang="ur" className="text-sm text-muted-foreground">{p.descriptionUr}</p>}
              <p dir="ltr" lang="en" className="text-sm text-muted-foreground">{p.bodyEn}</p>
              {lang !== 'ur' && p.descriptionUr && <p dir="rtl" lang="ur" className="text-sm text-muted-foreground">{p.descriptionUr}</p>}
            </div>

            <p className="text-sm" data-testid={`portal-consent-status-${p.code}`}>
              {t(lang, 'consent.yourAnswer')}{' '}
              <span className="font-medium">
                {p.myDecision ? tCode(lang, 'consent.decision', p.myDecision) : t(lang, 'consent.notAnswered')}
                {p.myDecisionAt ? ` (${formatDatePk(p.myDecisionAt)})` : ''}
              </span>
              {' · '}
              {t(lang, 'consent.inForce')} <span className="font-medium">{p.effective ? t(lang, 'common.yes') : t(lang, 'common.no')}</span>
            </p>

            {/* AC4, from the parent's side: their own "yes" can be overridden
                by the other guardian's "no", and hiding that would make the
                page lie about what the school will actually do. */}
            {p.hasConflict && (
              <p className="text-xs text-destructive" data-testid={`portal-consent-conflict-${p.code}`}>
                {t(lang, 'consent.conflict')}
              </p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={pending}
                data-testid={`portal-consent-grant-${p.code}`}
                onClick={() => submit(p.code, 'granted')}
              >
                {t(lang, 'consent.agree')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                data-testid={`portal-consent-deny-${p.code}`}
                onClick={() => submit(p.code, 'denied')}
              >
                {t(lang, 'consent.disagree')}
              </Button>
              {p.myDecision === 'granted' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  data-testid={`portal-consent-withdraw-${p.code}`}
                  onClick={() => submit(p.code, 'withdrawn')}
                >
                  {t(lang, 'consent.withdraw')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
