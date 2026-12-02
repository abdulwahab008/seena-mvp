'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { setBellTemplateDefault } from './actions';
import { CreateBellTemplateForm } from './create-bell-template-form';
import type { CreateBellTemplateInput } from '@/lib/validation';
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

function TimingCard({ t, campusId, canEdit }: { t: BellTemplateRow; campusId: string; canEdit: boolean }) {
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
              {t.is_locked && <span className="text-amber-700"> · Locked by a published timetable</span>}
            </p>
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

export function BellTemplateList({ templates, campusId, canEdit }: { templates: BellTemplateRow[]; campusId: string; canEdit: boolean }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {templates.map((t) => (
        <TimingCard key={t.id} t={t} campusId={campusId} canEdit={canEdit} />
      ))}
    </div>
  );
}
