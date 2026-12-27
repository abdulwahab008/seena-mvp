'use client';

import Link from '@/components/app-link';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { SetupPart, SetupStep } from '@/lib/setup-guide';
import { applyClassPreset, markOnboardingStep } from './actions';

export type PresetOption = { code: string; label: string };
type ClassContext = { tenantId: string; campusId: string; sessionId: string; presets: PresetOption[] } | null;

function QuickClasses({ ctx }: { ctx: NonNullable<ClassContext> }) {
  const [code, setCode] = useState(ctx.presets[0]?.code ?? '');
  const [pending, startTransition] = useTransition();
  const apply = () =>
    startTransition(async () => {
      const r = await applyClassPreset(ctx.tenantId, ctx.campusId, ctx.sessionId, code, { error: null }, new FormData());
      if (r.error) return void toast.error(r.error);
      toast.success('Classes added, each with section A.');
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">Quick start:</span>
      <Select value={code} onValueChange={setCode}>
        <SelectTrigger aria-label="Quick start class set" className="w-64" data-testid="onboarding-preset-trigger">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ctx.presets.map((p) => (
            <SelectItem key={p.code} value={p.code}>
              {p.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" disabled={pending || !code} onClick={apply} data-testid="onboarding-apply-preset">
        {pending ? 'Adding…' : 'Add these classes'}
      </Button>
    </div>
  );
}

function ConfirmButton({ step }: { step: SetupStep }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      data-testid={`setup-confirm-${step.key}`}
      onClick={() =>
        startTransition(async () => {
          const r = await markOnboardingStep(step.confirmKey!, 'done', { error: null }, new FormData());
          if (r.error) return void toast.error(r.error);
        })
      }
    >
      <Check className="me-1 h-4 w-4" aria-hidden />
      It&apos;s correct
    </Button>
  );
}

export function SetupGuideView({ parts, classCtx }: { parts: SetupPart[]; classCtx: ClassContext }) {
  const all = parts.flatMap((p) => p.steps);
  const required = all.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;
  const next = required.find((s) => !s.done) ?? all.find((s) => !s.done) ?? null;
  const pct = Math.round((doneCount / required.length) * 100);
  let number = 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium" data-testid="setup-progress">
            {doneCount} of {required.length} steps done
          </p>
          <p className="text-sm text-muted-foreground">{pct}%</p>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Required school setup steps completed" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {next && (
        <section className="rounded-xl border-2 border-primary/40 bg-primary/5 p-5" data-testid="setup-next">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">{doneCount === required.length ? 'Optional next' : 'Do this next'}</p>
          <h2 className="mt-1 text-lg font-semibold">{next.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{next.why}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button asChild data-testid="setup-next-go">
              <Link href={next.href}>
                {next.confirmKey ? 'Open and check' : 'Start'} <ArrowRight className="ms-1 h-4 w-4" aria-hidden />
              </Link>
            </Button>
            {next.confirmKey && <ConfirmButton step={next} />}
            {next.also && (
              <Button asChild variant="outline" data-testid="setup-next-also">
                <Link href={next.also.href}>{next.also.label}</Link>
              </Button>
            )}
          </div>
          {next.key === 'classes' && classCtx && (
            <div className="mt-4 border-t pt-4">
              <QuickClasses ctx={classCtx} />
            </div>
          )}
        </section>
      )}

      {!next || doneCount === required.length ? (
        <p className="rounded-lg border border-success/40 bg-success-muted p-4 text-sm text-success" data-testid="setup-finished">
          Your school is set up. You can come back here any time.
        </p>
      ) : null}

      <ol className="space-y-6">
        {parts.map((part) => (
          <li key={part.title} className="space-y-2">
            <h3 className="text-sm font-semibold text-muted-foreground">
              {part.title}
              <span className="ms-2 font-normal">
                {part.steps.filter((s) => s.done).length} / {part.steps.length}
              </span>
            </h3>
            <ul className="divide-y rounded-lg border bg-card">
              {part.steps.map((s) => {
                number += 1;
                const isNext = s.key === next?.key;
                return (
                  <li key={s.key} data-testid={`setup-step-${s.key}`} data-done={s.done} className={cn('flex items-center gap-3 px-4 py-3', isNext && 'bg-primary/5')}>
                    <span
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                        s.done ? 'bg-success text-success-foreground' : isNext ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                      )}
                      aria-hidden
                    >
                      {s.done ? <Check className="h-4 w-4" /> : number}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn('text-sm font-medium', s.done && 'text-muted-foreground')}>
                        {s.title}
                        {s.optional && <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">Optional</span>}
                      </p>
                      {!s.done && <p className="text-xs text-muted-foreground">{s.why}</p>}
                    </div>
                    {s.also && (
                      <Link href={s.also.href} className="shrink-0 text-sm text-muted-foreground hover:underline" data-testid={`setup-also-${s.key}`}>
                        {s.also.label}
                      </Link>
                    )}
                    <Link href={s.href} className={cn('shrink-0 text-sm', s.done ? 'text-muted-foreground hover:underline' : 'font-medium text-primary hover:underline')}>
                      {s.done ? 'Open' : 'Set up'}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
