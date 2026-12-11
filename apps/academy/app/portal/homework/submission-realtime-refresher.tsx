'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadSupabaseBrowser } from '@/lib/supabase/client-lazy';

// FR-H06: when the teacher checks a submission the student's page updates on
// its own. Subscribes only once a session is confirmed (same timing reason as
// HomeworkRealtimeRefresher); RLS limits the events to the student's own rows.
export function SubmissionRealtimeRefresher({ enrolmentId }: { enrolmentId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState('connecting');

  useEffect(() => {
    // Loaded after the page is on screen: see lib/supabase/client-lazy.ts.
    let left = false;
    let disconnect: (() => void) | undefined;
    void loadSupabaseBrowser()
      .then((supabase) => {
        if (left) return;
        let channel: ReturnType<typeof supabase.channel> | undefined;
        let subscribed = false;
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((_event, session) => {
          if (!session) return;
          supabase.realtime.setAuth(session.access_token);
          if (subscribed) return;
          subscribed = true;
          channel = supabase
            .channel(`homework-submission-${enrolmentId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'homework_submission', filter: `enrolment_id=eq.${enrolmentId}` }, () => router.refresh())
            .subscribe((s) => setStatus(s));
        });
        disconnect = () => {
          subscription.unsubscribe();
          if (channel) supabase.removeChannel(channel);
        };
      })
      .catch(() => setStatus('UNAVAILABLE'));
    return () => {
      left = true;
      disconnect?.();
    };
  }, [router, enrolmentId]);

  return <span hidden data-testid="submission-realtime-status" data-status={status} />;
}
