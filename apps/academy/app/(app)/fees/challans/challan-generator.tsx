'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { generateChallans, type GenerateResult } from './actions';
import { challanPdfHref, MAX_CHALLANS_PER_FILE, type PrintFile } from '@/lib/challan/print-plan';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatPkr } from '@/lib/format-money';
import { todayPk } from '@/lib/dates';

export type { ChallanRow } from './challan-list';

export type BatchErrorRow = { id: string; reason: string };

export type ClassChoice = { id: string; name: string; sections: { id: string; name: string }[] };

/** Set when the print link found more challans than one file takes: the files to print instead. */
export type PrintPlan = { period: string; classLevelId?: string; sectionId?: string; files: PrintFile[] } | null;

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

export type BatchRow = {
  id: string;
  billingPeriod: string;
  generatedCount: number;
  skippedCount: number;
  failedCount: number;
} | null;

function ResultSummary({ result }: { result: GenerateResult }) {
  if (result.error !== null || result.generated === undefined) return null;
  return (
    <div data-testid="generate-result" className="space-y-1 rounded-lg border p-3 text-sm">
      <p>
        {result.dryRun ? 'Preview only, nothing saved' : 'Generated'}: {result.generated} · Skipped: {result.skipped} · Failed: {result.failed}
      </p>
      {result.dryRun && result.previewByClass && Object.keys(result.previewByClass).length > 0 && (
        <ul className="text-muted-foreground">
          {Object.entries(result.previewByClass).map(([className, netPaisa]) => (
            <li key={className}>
              {className}: {formatPkr(netPaisa)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChallanGenerator({
  campusId,
  sessionId,
  batch,
  batchErrors,
  classes = [],
  printPlan = null,
  initialClassId,
  initialSectionId,
}: {
  campusId: string;
  sessionId: string;
  batch: BatchRow;
  batchErrors: BatchErrorRow[];
  classes?: ClassChoice[];
  printPlan?: PrintPlan;
  /** From a link: the class, and optionally the section, the generator starts on. */
  initialClassId?: string;
  initialSectionId?: string;
}) {
  const [pending, startTransition] = useTransition();
  // Starts on this month (school time): the month being billed nine times out of ten.
  const [period, setPeriod] = useState(printPlan?.period ?? todayPk().slice(0, 7));
  const [result, setResult] = useState<GenerateResult>({ error: null });
  // Audit FIN-13: '' means every class / every section of the chosen class.
  const [classId, setClassId] = useState(printPlan?.classLevelId ?? initialClassId ?? '');
  const [sectionId, setSectionId] = useState(printPlan?.sectionId ?? initialSectionId ?? '');
  // The list of files belongs to the month and scope it was worked out for.
  const printFiles =
    printPlan && printPlan.period === period && (printPlan.classLevelId ?? '') === classId && (printPlan.sectionId ?? '') === sectionId
      ? printPlan.files
      : null;
  const sections = classes.find((c) => c.id === classId)?.sections ?? [];
  const scopeLabel = classId
    ? [classes.find((c) => c.id === classId)?.name, sections.find((s) => s.id === sectionId)?.name].filter(Boolean).join(' · ')
    : 'every class';

  const run = (dryRun: boolean) => {
    if (!period) {
      toast.error('Choose a billing month.');
      return;
    }
    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('sessionId', sessionId);
    fd.set('period', period);
    if (classId) fd.set('classLevelId', classId);
    if (sectionId) fd.set('sectionId', sectionId);
    if (dryRun) fd.set('dryRun', 'on');

    startTransition(async () => {
      const outcome = await generateChallans({ error: null }, fd);
      if (outcome.error) toast.error(outcome.error);
      else {
        toast.success(dryRun ? 'Preview ready. Nothing was saved.' : 'Challans generated.');
        setResult(outcome);
      }
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="period">Billing month</Label>
          <Input
            id="period"
            type="month"
            data-testid="challan-period-input"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
        </div>
        {classes.length > 0 && (
          <>
            <div className="space-y-1">
              <Label htmlFor="challan-class">Class</Label>
              <select
                id="challan-class"
                className={selectClass}
                data-testid="challan-class-select"
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setSectionId('');
                }}
              >
                <option value="">Every class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {classId && sections.length > 1 && (
              <div className="space-y-1">
                <Label htmlFor="challan-section">Section</Label>
                <select
                  id="challan-section"
                  className={selectClass}
                  data-testid="challan-section-select"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                >
                  <option value="">Every section</option>
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}
        <Button type="button" variant="outline" disabled={pending} onClick={() => run(true)} data-testid="dry-run-button">
          {pending ? 'Working…' : 'Preview first'}
        </Button>
        <Button type="button" disabled={pending} onClick={() => run(false)} data-testid="generate-button">
          {pending ? 'Working…' : 'Generate challans'}
        </Button>
      </div>
      {classes.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="challan-scope">
          Generate and print work on {scopeLabel}.
        </p>
      )}

      <ResultSummary result={result} />

      {period && (
        <a
          href={challanPdfHref(campusId, period, { classLevelId: classId || undefined, sectionId: sectionId || undefined })}
          className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
          data-testid="challan-batch-pdf"
        >
          Print the challans of {scopeLabel} for {period} (one PDF)
        </a>
      )}

      {printFiles && printFiles.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="challan-print-none">
          No challans for {period} in {scopeLabel}. Generate them first.
        </p>
      )}

      {printFiles && printFiles.length > 0 && (
        <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="challan-print-files">
          <p>
            {period} has more challans than one file takes ({MAX_CHALLANS_PER_FILE}). Print these {printFiles.length} files:
          </p>
          <ul className="space-y-1">
            {printFiles.map((f) => (
              <li key={`${f.classLevelId ?? 'all'}-${f.sectionId ?? 'all'}`}>
                {f.tooLarge ? (
                  <span className="text-destructive">
                    {f.label}: {f.challans} challans is too many for one file. Print these from each student’s page.
                  </span>
                ) : (
                  <a
                    href={challanPdfHref(campusId, period, f)}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    data-testid={`challan-print-file-${f.sectionId ?? f.classLevelId ?? 'all'}`}
                  >
                    {f.label} ({f.challans} challans, PDF)
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {batch && (
        <p className="text-sm text-muted-foreground" data-testid="last-batch-summary">
          Last batch ({batch.billingPeriod}): {batch.generatedCount} generated, {batch.skippedCount} skipped, {batch.failedCount} failed
        </p>
      )}

      {batchErrors.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">Batch errors</p>
          {batchErrors.map((e) => (
            <p key={e.id} className="text-xs text-destructive">
              {e.reason}
            </p>
          ))}
        </div>
      )}

    </div>
  );
}
