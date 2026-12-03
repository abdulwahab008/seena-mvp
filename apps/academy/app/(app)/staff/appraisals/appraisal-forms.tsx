'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  acknowledgeAppraisal, createCycle, disputeAppraisal, finaliseAppraisal, publishCycle, releaseAppraisal, saveCompetencies, saveScores,
  type AppraisalState,
} from './actions';
import { appraisalScore, parseCompetencies } from '@/lib/appraisal/scoring';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';

const initial: AppraisalState = { error: null };

function useSuccess(state: AppraisalState, then?: (s: AppraisalState) => void) {
  const router = useRouter();
  useEffect(() => {
    if (state.message) {
      toast.success(state.message);
      router.refresh();
      then?.(state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, router]);
}

const DEFAULT_COMPETENCIES = 'Subject knowledge | 25\nLesson planning | 20\nClassroom management | 20\nAssessment and feedback | 15\nProfessionalism | 10\nCommunication | 10';

type Row = { name: string; weight: string };

function toRows(text: string): Row[] {
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(.+?)\s*[|,:]\s*([\d.]+)\s*%?$/.exec(l);
      return m ? { name: m[1]!.trim(), weight: m[2]! } : { name: l, weight: '' };
    });
  return rows.length ? rows : [{ name: '', weight: '' }];
}

/** One row per thing being rated, with its share of the total; sent to the server in the "name | weight" form it parses. */
function CompetencyRows({ initialText }: { initialText: string }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(initialText));
  const text = rows
    .filter((r) => r.name.trim() || r.weight)
    .map((r) => `${r.name.trim()} | ${r.weight}`)
    .join('\n');
  const patch = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const total = rows.reduce((n, r) => n + (Number(r.weight) || 0), 0);
  return (
    <div className="space-y-2">
      <input type="hidden" name="competencies" value={text} />
      <div className="divide-y rounded-md border">
        <div className="grid grid-cols-[1fr_7rem_2.5rem] gap-2 px-3 py-2 text-xs text-muted-foreground">
          <span>What is rated</span>
          <span className="text-right">Share of score</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_7rem_2.5rem] items-center gap-2 px-3 py-2">
            <Input aria-label={`Competency ${i + 1}`} value={r.name} placeholder="e.g. Lesson planning" onChange={(e) => patch(i, { name: e.target.value })} />
            <div className="relative">
              <Input aria-label={`Weight ${i + 1}`} type="number" min={0} max={100} value={r.weight} onChange={(e) => patch(i, { weight: e.target.value })} className="pr-7 text-right" />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
            </div>
            <Button type="button" variant="ghost" size="sm" aria-label={`Remove competency ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              ✕
            </Button>
          </div>
        ))}
        <div className="grid grid-cols-[1fr_7rem_2.5rem] items-center gap-2 px-3 py-2 text-sm">
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setRows([...rows, { name: '', weight: '' }])}>
            + Add another
          </Button>
          <span className={`text-right font-semibold tabular-nums ${Math.abs(total - 100) < 0.005 ? 'text-success' : 'text-warning'}`}>{total}%</span>
          <span />
        </div>
      </div>
      <WeightsHint text={text} />
    </div>
  );
}

function WeightsHint({ text }: { text: string }) {
  const parsed = useMemo(() => parseCompetencies(text), [text]);
  return (
    <p className={`text-xs ${parsed.errors.length ? 'text-destructive' : 'text-muted-foreground'}`} data-testid="weights-hint">
      {parsed.errors.length ? parsed.errors[0] : `Weights add up to 100 across ${parsed.items.length} competencies.`}
    </p>
  );
}

export function CreateCycleForm({ sessions }: { sessions: { id: string; name: string }[] }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(createCycle, initial);
  useSuccess(state, (s) => {
    if (s.id) router.push(`/staff/appraisals/cycles/${s.id}`);
  });
  return (
    <form action={action} className="space-y-5" data-testid="create-cycle-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cycleName">Name</Label>
          <Input id="cycleName" name="name" required placeholder="e.g. 2026 annual appraisal" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sessionId">Session</Label>
          <select id="sessionId" name="sessionId" required className="h-10 w-full rounded-md border bg-background px-2 text-sm">
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="opensOn">Opens</Label>
          <DatePicker id="opensOn" name="opensOn" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="closesOn">Closes</Label>
          <DatePicker id="closesOn" name="closesOn" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="minServiceDays">Minimum days in the job</Label>
          <Input id="minServiceDays" name="minServiceDays" type="number" min={0} defaultValue={90} required />
          <p className="text-xs text-muted-foreground">Newer staff are left out of this cycle.</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>What each person is rated on</Label>
        <CompetencyRows initialText={DEFAULT_COMPETENCIES} />
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive" data-testid="cycle-error">{state.error}</p>}
      <Button type="submit" disabled={pending} data-testid="create-cycle">
        Create cycle
      </Button>
    </form>
  );
}

export function CompetenciesForm({ cycleId, initialText }: { cycleId: string; initialText: string }) {
  const [state, action, pending] = useActionState(saveCompetencies, initial);
  useSuccess(state);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="cycleId" value={cycleId} />
      <CompetencyRows initialText={initialText} />
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <Button type="submit" variant="outline" disabled={pending} data-testid="save-competencies">
        Save
      </Button>
    </form>
  );
}

export function PublishButton({ cycleId }: { cycleId: string }) {
  const [state, action, pending] = useActionState(publishCycle, initial);
  useSuccess(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="cycleId" value={cycleId} />
      <Button type="submit" disabled={pending} data-testid="publish-cycle">
        Publish cycle and open appraisals
      </Button>
      {state.error && <p role="alert" className="text-sm text-destructive" data-testid="publish-error">{state.error}</p>}
    </form>
  );
}

export function ScoreForm({ appraisalId, competencies, existing }: { appraisalId: string; competencies: { id: string; name: string; weight_pct: number }[]; existing: Record<string, number> }) {
  const [saveState, saveAction, saving] = useActionState(saveScores, initial);
  const [releaseState, releaseAction, releasing] = useActionState(releaseAppraisal, initial);
  const [ratings, setRatings] = useState<Record<string, number | null>>(() => Object.fromEntries(competencies.map((c) => [c.id, existing[c.id] ?? null])));
  useSuccess(saveState);
  useSuccess(releaseState);
  const preview = appraisalScore(competencies.map((c) => c.weight_pct), competencies.map((c) => ratings[c.id] ?? null));
  return (
    <div className="space-y-4">
      <form action={saveAction} className="space-y-3" data-testid="score-form">
        <input type="hidden" name="appraisalId" value={appraisalId} />
        {competencies.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <Label htmlFor={`r-${c.id}`}>
              {c.name} <span className="text-xs text-muted-foreground">({c.weight_pct}%)</span>
            </Label>
            <select
              id={`r-${c.id}`}
              name={`rating:${c.id}`}
              value={ratings[c.id] ?? ''}
              onChange={(e) => setRatings((r) => ({ ...r, [c.id]: e.target.value === '' ? null : Number(e.target.value) }))}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              aria-label={c.name}
            >
              <option value="">Not rated</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        ))}
        <p className="text-sm" data-testid="score-preview">
          {preview === null ? 'Rate every competency to see the score.' : `Score: ${preview.toFixed(2)} of 100`}
        </p>
        {saveState.error && <p role="alert" className="text-sm text-destructive">{saveState.error}</p>}
        <Button type="submit" variant="outline" disabled={saving} data-testid="save-scores">
          Save ratings
        </Button>
      </form>
      <form action={releaseAction} className="space-y-2">
        <input type="hidden" name="appraisalId" value={appraisalId} />
        <p className="text-xs text-muted-foreground">Releasing shows the scores to the staff member and locks them. Save your ratings first.</p>
        <Button type="submit" disabled={releasing} data-testid="release-appraisal">
          Release to the staff member
        </Button>
        {releaseState.error && <p role="alert" className="text-sm text-destructive" data-testid="release-error">{releaseState.error}</p>}
      </form>
    </div>
  );
}

export function AckForm({ appraisalId, canAcknowledge }: { appraisalId: string; canAcknowledge: boolean }) {
  const [ackState, ackAction, acking] = useActionState(acknowledgeAppraisal, initial);
  const [disputeState, disputeAction, disputing] = useActionState(disputeAppraisal, initial);
  useSuccess(ackState);
  useSuccess(disputeState);
  return (
    <div className="space-y-4">
      {canAcknowledge && (
        <form action={ackAction}>
          <input type="hidden" name="appraisalId" value={appraisalId} />
          <Button type="submit" disabled={acking} data-testid="acknowledge-appraisal">
            I acknowledge this appraisal
          </Button>
          {ackState.error && <p role="alert" className="mt-1 text-sm text-destructive">{ackState.error}</p>}
        </form>
      )}
      <form action={disputeAction} className="space-y-2" data-testid="dispute-form">
        <input type="hidden" name="appraisalId" value={appraisalId} />
        <Label htmlFor="disputeComment">Or record your response (up to 2000 characters)</Label>
        <textarea id="disputeComment" name="comment" rows={4} maxLength={2000} required className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
        {disputeState.error && <p role="alert" className="text-sm text-destructive" data-testid="dispute-error">{disputeState.error}</p>}
        <Button type="submit" variant="outline" disabled={disputing} data-testid="dispute-appraisal">
          Send my response
        </Button>
      </form>
    </div>
  );
}

export function FinaliseButton({ appraisalId }: { appraisalId: string }) {
  const [state, action, pending] = useActionState(finaliseAppraisal, initial);
  useSuccess(state);
  return (
    <form action={action}>
      <input type="hidden" name="appraisalId" value={appraisalId} />
      <Button type="submit" variant="outline" disabled={pending} data-testid="finalise-appraisal">
        Close this appraisal
      </Button>
      {state.error && <p role="alert" className="mt-1 text-sm text-destructive">{state.error}</p>}
    </form>
  );
}
