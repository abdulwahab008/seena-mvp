'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { MAX_IMPORT_FILE_SIZE, OPTIONAL_IMPORT_COLUMNS, REQUIRED_IMPORT_COLUMNS } from '@/lib/student-import';
import { validateStudentImport } from './actions';
import { SHEET_ACCEPT } from '@/lib/spreadsheet-file';

export type CampusChoice = { id: string; code: string; name: string };
export type SessionChoice = { id: string; name: string };

export function ImportForm({ campuses, sessions }: { campuses: CampusChoice[]; sessions: SessionChoice[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [campusId, setCampusId] = useState(campuses[0]?.id ?? '');
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // A problem with the file goes under the file field (audit UX-08); the rest stays under the form.
  const fields = useFieldErrors();

  const onSubmit = (formData: FormData) => {
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError(fields.take({ error: 'Choose an Excel or CSV file to validate.', fieldErrors: { file: 'Choose an Excel or CSV file to validate.' } }));
      return;
    }
    if (file.size > MAX_IMPORT_FILE_SIZE) {
      setError(fields.take({ error: 'Maximum file size 10 MB.', fieldErrors: { file: 'Maximum file size 10 MB.' } }));
      return;
    }
    formData.set('campusId', campusId);
    formData.set('sessionId', sessionId);
    setError(null);

    startTransition(async () => {
      const result = await validateStudentImport({ error: null, batchId: null }, formData);
      if (result.error) {
        setError(fields.take(result));
        return;
      }
      toast.success('Dry run finished — nothing was imported.');
      if (fileRef.current) fileRef.current.value = '';
      fields.reset();
      router.push(`/students/import?batch=${result.batchId}`);
    });
  };

  return (
    <FieldErrorsForm fields={fields} action={onSubmit} className="space-y-4 rounded-lg border p-4" data-testid="import-form">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="import-campus">Campus</Label>
          <Select value={campusId} onValueChange={setCampusId}>
            <SelectTrigger id="import-campus" className="w-56" data-testid="import-campus-trigger">
              <SelectValue placeholder="Choose a campus" />
            </SelectTrigger>
            <SelectContent>
              {campuses.map((c) => (
                <SelectItem key={c.id} value={c.id} data-testid={`import-campus-option-${c.code}`}>
                  {c.name} ({c.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="import-session">Academic session</Label>
          <Select value={sessionId} onValueChange={setSessionId}>
            <SelectTrigger id="import-session" className="w-56" data-testid="import-session-trigger">
              <SelectValue placeholder="Choose a session" />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((s) => (
                <SelectItem key={s.id} value={s.id} data-testid={`import-session-option-${s.id}`}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="import-file">Student file (Excel or CSV)</Label>
          <Input id="import-file" ref={fileRef} name="file" type="file" accept={SHEET_ACCEPT} data-testid="import-file-input" />
        </div>
      </div>

      <div className="flex items-center gap-4">
        <Button type="submit" disabled={pending || !campusId || !sessionId} data-testid="import-submit">
          {pending ? 'Validating…' : 'Validate (dry run)'}
        </Button>
        <a href="/students/import/template" className="text-sm underline" download data-testid="import-template-link">
          Download the template
        </a>
      </div>

      <div className="space-y-1 text-sm" data-testid="import-columns">
        <p>
          <span className="font-medium">Required:</span> <span className="font-mono text-xs">{REQUIRED_IMPORT_COLUMNS.join(', ')}</span>
        </p>
        <p className="text-muted-foreground">
          <span className="font-medium">Optional:</span> <span className="font-mono text-xs">{OPTIONAL_IMPORT_COLUMNS.join(', ')}</span>. A blank
          section places the student in the least-filled section of the class. The father&apos;s CNIC links siblings for
          the sibling discount; the phone is used for fee and absence messages.
          Write dates day first (25/04/2016) or as 2016-04-25.
        </p>
      </div>

      {error && (
        <p className="text-sm text-destructive" data-testid="import-error">
          {error}
        </p>
      )}
    </FieldErrorsForm>
  );
}
