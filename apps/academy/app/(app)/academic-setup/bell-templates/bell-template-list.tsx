'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { setBellTemplateDefault, setTimingDay } from './actions';
import { dayName } from '@/lib/school-days';
import { cn } from '@/lib/utils';
import { CreateBellTemplateForm } from './create-bell-template-form';
import type { CreateBellTemplateInput } from '@/lib/validation/academic-setup';
import { KIND_LABELS, SHIFT_LABELS } from './labels';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

type Segment = CreateBellTemplateInput['segments'][number];

export type BellPeriodRow = {
  id: string;
  segment_ordinal: number;
  period_no: number | null;
  kind: string;
  start_time: string;
  end_time: string;
};

export type BellTemplateRow = {
  id: string;
  shift: string;
  code: string;
  name: string;
  is_default: boolean;
  is_locked: boolean;
  bell_period: BellPeriodRow[];
};

function SetDefaultButton({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    startTransition(async () => {
      const result = await setBellTemplateDefault(id, { error: null }, new FormData());
      if (result.error) toast.error(result.error);
      else toast.success('Main timing set.');
    });
  };

  return (
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClick} data-testid={`set-default-${id}`}>
      Make main timing
    </Button>
  );
}

function PeriodRow({ period }: { period: BellPeriodRow }) {
  const label = period.period_no ? `Period ${period.period_no}` : (KIND_LABELS[period.kind] ?? period.kind);
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <span className={period.period_no ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">
        {period.start_time.slice(0, 5)} – {period.end_time.slice(0, 5)}
      </span>
    </li>
  );
}

export type DayRule = { bell_template_id: string; weekday: number };

/** "Use on" buttons: which school days this timing is used on instead of the main timing. */
function UseOnDays({ t, campusId, canEdit, days, dayRules }: { t: BellTemplateRow; campusId: string; canEdit: boolean; days: number[]; dayRules: DayRule[] }) {
  const [pending, startTransition] = useTransition();
  if (t.is_default) {
    const elsewhere = days.filter((d) => dayRules.some((r) => r.weekday === d));
    return (
      <p className="text-xs text-muted-foreground" data-testid={`used-on-${t.code}`}>
        Used on {elsewhere.length ? `every school day except ${elsewhere.map(dayName).join(', ')}` : 'every school day'}
      </p>
    );
  }
  const toggle = (d: number, on: boolean) =>
    startTransition(async () => {
      const r = await setTimingDay(campusId, t.id, t.shift, d, on);
      if (r.error) toast.error(r.error);
      else toast.success(on ? `${t.name} is used on ${dayName(d)}.` : `${dayName(d)} uses the main timing again.`);
    });
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs" data-testid={`used-on-${t.code}`}>
      <span className="mr-1 text-muted-foreground">Use on:</span>
      {days.map((d) => {
        const on = dayRules.some((r) => r.bell_template_id === t.id && r.weekday === d);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            disabled={!canEdit || pending}
            onClick={() => toggle(d, !on)}
            data-testid={`use-on-${t.code}-${d}`}
            className={cn('rounded border px-2 py-0.5', on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
          >
            {dayName(d).slice(0, 3)}
          </button>
        );
      })}
    </div>
  );
}

function TimingCard({ t, campusId, canEdit, days, dayRules }: { t: BellTemplateRow; campusId: string; canEdit: boolean; days: number[]; dayRules: DayRule[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const periods = [...t.bell_period].sort((a, b) => a.segment_ordinal - b.segment_ordinal);

  return (
    <Card data-testid={`bell-template-row-${t.code}`} className={editing ? 'lg:col-span-2' : undefined}>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium">{t.name}</p>
            <p className="text-xs text-muted-foreground">
              {SHIFT_LABELS[t.shift] ?? t.shift} shift
              {t.is_default && (
                <span data-testid={`is-default-${t.id}`} className="text-emerald-700">
                  {' '}· Main timing
                </span>
              )}
              {t.is_locked && <span className="text-amber-700"> · Locked: a published timetable uses it</span>}
            </p>
            <UseOnDays t={t} campusId={campusId} canEdit={canEdit} days={days} dayRules={dayRules} />
          </div>
          {!editing && (
            <div className="flex gap-2">
              {!t.is_default && <SetDefaultButton id={t.id} />}
              {canEdit && !t.is_locked && (
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)} data-testid={`edit-timing-${t.code}`}>
                  Edit
                </Button>
              )}
            </div>
          )}
        </div>
        {editing ? (
          <CreateBellTemplateForm
            campusId={campusId}
            makeDefault={false}
            editing={{
              id: t.id,
              name: t.name,
              segments: periods.map((p) => ({
                kind: p.kind as Segment['kind'],
                startTime: p.start_time.slice(0, 5),
                endTime: p.end_time.slice(0, 5),
              })),
              onDone: () => {
                setEditing(false);
                router.refresh();
              },
            }}
          />
        ) : (
          <ul className="divide-y rounded-md border text-sm">
            {periods.map((p) => (
              <PeriodRow key={p.id} period={p} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function BellTemplateList({
  templates,
  campusId,
  canEdit,
  days,
  dayRules,
}: {
  templates: BellTemplateRow[];
  campusId: string;
  canEdit: boolean;
  days: number[];
  dayRules: (DayRule & { shift: string })[];
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {templates.map((t) => (
        <TimingCard key={t.id} t={t} campusId={campusId} canEdit={canEdit} days={days} dayRules={dayRules.filter((r) => r.shift === t.shift)} />
      ))}
    </div>
  );
}
