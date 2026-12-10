'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createTicketAction } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Modal } from '@/components/ui/modal';
import { AlertCircle, Plus } from 'lucide-react';
import { t, type Lang } from '@/lib/i18n/messages';

interface StudentOption {
  id: string;
  name_en: string;
  gr_number: string;
}

interface NewTicketDialogProps {
  campusId: string;
  students: StudentOption[];
  lang: Lang;
}

export function NewTicketDialog({ campusId, students, lang }: NewTicketDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<string>('transport');
  const [studentId, setStudentId] = useState<string>(students[0]?.id || '');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const formData = new FormData();
    formData.append('campus_id', campusId);
    formData.append('category', category);
    formData.append('student_id', studentId);
    formData.append('subject', subject);
    formData.append('description', description);

    const res = await createTicketAction(formData);
    setLoading(false);

    if (res.error) {
      setError(res.error);
    } else {
      setOpen(false);
      setSubject('');
      setDescription('');
      router.refresh();
    }
  }

  return (
    <>
      <Button className="gap-2" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        {t(lang, 'tickets.new.button')}
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t(lang, 'tickets.new.title')}
        description={t(lang, 'tickets.new.description')}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              {t(lang, 'common.cancel')}
            </Button>
            <Button type="submit" form="new-ticket-form" disabled={loading}>
              {loading ? t(lang, 'tickets.new.submitting') : t(lang, 'tickets.new.submit')}
            </Button>
          </div>
        }
      >
        <form id="new-ticket-form" onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="flex items-center gap-2 rounded-md bg-destructive/15 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="category">{t(lang, 'tickets.new.category')}</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="category">
                <SelectValue placeholder={t(lang, 'tickets.new.categoryPick')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="transport">{t(lang, 'tickets.new.cat.transport')}</SelectItem>
                <SelectItem value="fee">{t(lang, 'tickets.new.cat.fee')}</SelectItem>
                <SelectItem value="teaching">{t(lang, 'tickets.new.cat.teaching')}</SelectItem>
                <SelectItem value="discipline">{t(lang, 'tickets.new.cat.discipline')}</SelectItem>
                <SelectItem value="other">{t(lang, 'tickets.new.cat.other')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {students.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="student">{t(lang, 'tickets.new.child')}</Label>
              <Select value={studentId} onValueChange={setStudentId}>
                <SelectTrigger id="student">
                  <SelectValue placeholder={t(lang, 'tickets.new.childPick')} />
                </SelectTrigger>
                <SelectContent>
                  {students.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name_en} ({s.gr_number})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="subject">{t(lang, 'tickets.new.subject')}</Label>
            <Input
              id="subject"
              placeholder={t(lang, 'tickets.new.subjectHint')}
              dir="auto"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              minLength={3}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">{t(lang, 'tickets.new.details')}</Label>
            <Textarea
              id="description"
              placeholder={t(lang, 'tickets.new.detailsHint')}
              dir="auto"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>
        </form>
      </Modal>
    </>
  );
}
