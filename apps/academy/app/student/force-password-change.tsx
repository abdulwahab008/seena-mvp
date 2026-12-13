'use client';

import { useActionState, useEffect } from 'react';
import { changeStudentPasswordAction, PasswordChangeState } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { t, type Lang } from '@/lib/i18n/messages';

const MIN_LENGTH = '10';

const initialState: PasswordChangeState = {
  error: null,
  success: false,
};

export function ForcePasswordChange({ studentName, lang }: { studentName?: string; lang: Lang }) {
  const [state, formAction, isPending] = useActionState(changeStudentPasswordAction, initialState);

  useEffect(() => {
    if (state.success) {
      window.location.href = '/student/timetable';
    }
  }, [state.success]);

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6 rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3 text-warning">
          <ShieldAlert className="h-8 w-8 flex-shrink-0" />
          <div>
            <h1 className="text-xl font-bold text-foreground">{t(lang, 'student.pw.title')}</h1>
            <p className="text-sm text-muted-foreground">
              {studentName ? `${t(lang, 'student.pw.welcome', { name: studentName })} ` : ''}
              {t(lang, 'student.pw.intro')}
            </p>
          </div>
        </div>

        <form action={formAction} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="newPassword">{t(lang, 'student.pw.new')}</Label>
            <div className="relative">
              <Input
                id="newPassword"
                name="newPassword"
                type="password"
                placeholder={t(lang, 'student.pw.newHint', { min: MIN_LENGTH })}
                required
                minLength={10}
                disabled={isPending}
                autoFocus
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">{t(lang, 'student.pw.confirm')}</Label>
            <Input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              placeholder={t(lang, 'student.pw.confirmHint')}
              required
              minLength={10}
              disabled={isPending}
            />
          </div>

          {state.error && (
            <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive" role="alert">
              {state.error}
            </div>
          )}

          {state.success && (
            <div className="rounded-md bg-success/15 p-3 text-sm text-success" role="status">
              {t(lang, 'student.pw.done')}
            </div>
          )}

          <Button type="submit" className="w-full gap-2" disabled={isPending}>
            <KeyRound className="h-4 w-4" />
            {isPending ? t(lang, 'student.pw.saving') : t(lang, 'student.pw.submit')}
          </Button>
        </form>
      </div>
    </div>
  );
}
