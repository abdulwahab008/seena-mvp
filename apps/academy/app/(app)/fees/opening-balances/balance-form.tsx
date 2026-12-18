'use client';

import { useState, useTransition } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { checkOpeningBalances, importOpeningBalances, type BalanceCheck } from './actions';
import { pkr } from '@/lib/rpc-action';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Label } from '@/components/ui/label';
import { SHEET_ACCEPT } from '@/lib/spreadsheet-file';

const schema = z.object({
  file: z.custom<FileList>((v) => v instanceof FileList && v.length === 1, 'Choose an Excel or CSV file.'),
  asOf: z.string().min(1, 'Pick the switch-over date.'),
});
type Values = z.infer<typeof schema>;

const monthOf = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-PK', { month: 'long', year: 'numeric' });

export function OpeningBalanceForm({ today }: { today: string }) {
  const [pending, startTransition] = useTransition();
  const [check, setCheck] = useState<(BalanceCheck & { asOf: string }) | null>(null);
  const [done, setDone] = useState<{ created: number; totalPaisa: number } | null>(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { asOf: today } });

  const onCheck = handleSubmit((v) =>
    startTransition(async () => {
      setDone(null);
      const fd = new FormData();
      fd.set('file', v.file[0]!);
      fd.set('asOf', v.asOf);
      const r = await checkOpeningBalances(fd);
      if (r.error || !r.check) {
        setCheck(null);
        return void toast.error(r.error ?? 'Could not check the file.');
      }
      setCheck({ ...r.check, asOf: v.asOf });
    }),
  );

  const onImport = () =>
    startTransition(async () => {
      if (!check) return;
      const r = await importOpeningBalances(check.asOf, check.rows);
      if (r.error) return void toast.error(r.error);
      setDone({ created: r.created ?? 0, totalPaisa: r.totalPaisa ?? 0 });
      setCheck(null);
      toast.success('Previous dues brought over.');
    });

  return (
    <div className="space-y-4">
      <form onSubmit={onCheck} className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-5" noValidate>
        <div className="space-y-1">
          <Label htmlFor="balance-file">Your Excel or CSV file</Label>
          <input id="balance-file" type="file" accept={SHEET_ACCEPT} className="block text-sm" {...register('file')} data-testid="balance-file" />
          {errors.file && <p className="text-xs text-destructive">{String(errors.file.message)}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="balance-as-of">Switch-over date</Label>
          <Controller control={control} name="asOf" render={({ field }) => <DatePicker id="balance-as-of" value={field.value} onChange={field.onChange} onBlur={field.onBlur} />} />
          {errors.asOf && <p className="text-xs text-destructive">{errors.asOf.message}</p>}
        </div>
        <Button type="submit" disabled={pending} data-testid="check-balances">
          {pending && !check ? 'Checking…' : 'Check file'}
        </Button>
      </form>

      {check && (
        <div className="space-y-3 rounded-lg border bg-card p-5" data-testid="balance-preview">
          <p className="text-sm" data-testid="balance-summary">
            <span className="font-medium">{check.ready}</span> {check.ready === 1 ? 'student owes' : 'students owe'} <span className="font-medium">{pkr(check.totalPaisa)}</span>
            {check.problems.length > 0 && (
              <>
                {' · '}
                <span className="font-medium text-destructive">{check.problems.length}</span> skipped
              </>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            Each balance becomes one unpaid &quot;Previous dues&quot; challan for {monthOf(check.billingPeriod)}, due on the switch-over date. The next monthly challan shows it as arrears.
          </p>
          {check.problems.length > 0 && (
            <ul className="max-h-72 space-y-0.5 overflow-y-auto rounded-md border p-3 text-sm text-destructive" data-testid="balance-problems">
              {check.problems.map((p) => (
                <li key={`${p.row}-${p.message}`}>
                  Row {p.row}
                  {p.gr_number ? ` (${p.gr_number})` : ''}: {p.message}
                </li>
              ))}
            </ul>
          )}
          <Button type="button" onClick={onImport} disabled={pending || check.ready === 0} data-testid="import-balances">
            {pending ? 'Bringing over…' : `Bring over ${check.ready} ${check.ready === 1 ? 'balance' : 'balances'}`}
          </Button>
        </div>
      )}

      {done && (
        <p className="rounded-lg border bg-card p-5 text-sm" data-testid="balance-result">
          Brought over {done.created} {done.created === 1 ? 'balance' : 'balances'} totalling {pkr(done.totalPaisa)}. They are on{' '}
          <a href="/fees/challans" className="font-medium underline">
            Challans
          </a>{' '}
          and the defaulters list, and can be paid at the cash counter.
        </p>
      )}
    </div>
  );
}
