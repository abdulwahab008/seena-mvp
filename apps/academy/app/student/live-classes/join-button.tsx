'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { joinLiveClass } from './actions';
import { t, type Lang } from '@/lib/i18n/messages';

export function JoinButton({ id, lang }: { id: string; lang: Lang }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const r = await joinLiveClass(id);
          if (r.error || !r.url) return void toast.error(r.error ?? t(lang, 'student.live.unavailable'));
          toast.success(t(lang, 'student.live.marked'));
          window.open(r.url, '_blank', 'noopener,noreferrer');
        })
      }
    >
      {t(lang, 'student.live.join')}
    </Button>
  );
}
