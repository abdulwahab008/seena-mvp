'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { markCurrent, type SwitchCheck } from './actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { TermEditor } from './term-editor';

export type SessionRow = {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  status: string;
  is_current: boolean;
  campus_name: string;
  terms: Array<{ name: string; starts_on: string; ends_on: string; weightage: string | number }>;
};

export function SessionList({ sessions }: { sessions: SessionRow[] }) {
  const [pending, startTransition] = useTransition();
  const [openTermsFor, setOpenTermsFor] = useState<string | null>(null);
  // The switch that is waiting for a yes: which year, and what it would leave behind.
  const [confirmFor, setConfirmFor] = useState<{ id: string; name: string; check: SwitchCheck } | null>(null);

  const onMakeCurrent = (id: string, name: string, confirm: boolean) =>
    startTransition(async () => {
      const result = await markCurrent(id, confirm);
      if (result.error) toast.error(result.error);
      else if (result.check) setConfirmFor({ id, name, check: result.check });
      else {
        setConfirmFor(null);
        toast.success(`${name} is now the current school year.`);
      }
    });

  if (sessions.length === 0) {
    return <p className="text-sm text-muted-foreground">No school years yet. Add one above.</p>;
  }

  return (
    <div className="space-y-2">
      {sessions.map((s) => (
        <Card key={s.id} data-testid={`session-card-${s.name}`}>
          <CardContent className="space-y-2 p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium">
                  {s.name} <span className="text-muted-foreground">({s.campus_name})</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {s.starts_on} → {s.ends_on} · {s.status}
                  {s.is_current && ' · current'}
                </p>
                {s.terms.length > 0 && (
                  <ul className="mt-1 text-sm" data-testid={`session-terms-${s.name}`}>
                    {[...s.terms]
                      .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
                      .map((t) => (
                        <li key={t.name}>
                          {t.name}: {t.starts_on} → {t.ends_on} · {Number(t.weightage)}%
                        </li>
                      ))}
                  </ul>
                )}
              </div>
              <div className="flex gap-2">
                {!s.is_current && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => onMakeCurrent(s.id, s.name, false)}
                    data-testid={`session-make-current-${s.name}`}
                  >
                    Make current
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setOpenTermsFor(openTermsFor === s.id ? null : s.id)}>
                  {openTermsFor === s.id ? 'Hide terms' : s.terms.length ? 'Edit terms' : 'Add terms'}
                </Button>
              </div>
            </div>
            {confirmFor?.id === s.id && (
              <div className="space-y-2 rounded-lg border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="session-switch-warning">
                <p className="font-medium">Before {s.name} becomes the current school year</p>
                <ul className="list-disc space-y-1 ps-5">
                  {confirmFor.check.studentsNotMoved > 0 && (
                    <li data-testid="session-switch-not-moved">
                      {confirmFor.check.studentsNotMoved} active student{confirmFor.check.studentsNotMoved === 1 ? ' is' : 's are'} still in{' '}
                      {confirmFor.check.currentSessionName ?? 'the current year'} and not yet in {s.name}. Promote them first under Students, Promotion; until then they will
                      not appear in this year&apos;s registers, fees or exams.
                    </li>
                  )}
                  {confirmFor.check.openRuns > 0 && <li>A promotion run from {confirmFor.check.currentSessionName ?? 'the current year'} is still in progress.</li>}
                  {confirmFor.check.targetSections === 0 && <li>{s.name} has no sections yet. Copy the classes and sections forward under Academic Setup first.</li>}
                </ul>
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" disabled={pending} onClick={() => onMakeCurrent(s.id, s.name, true)} data-testid="session-switch-confirm">
                    Switch anyway
                  </Button>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirmFor(null)}>
                    Not now
                  </Button>
                </div>
              </div>
            )}
            {openTermsFor === s.id && <TermEditor sessionId={s.id} existingTerms={s.terms} onSaved={() => setOpenTermsFor(null)} />}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
