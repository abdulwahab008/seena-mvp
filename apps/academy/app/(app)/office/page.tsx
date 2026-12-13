import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDatePk, todayPk } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ContactForm, DoneButton, TaskForm } from './office-forms';
import { CATEGORY_LABEL, type ContactInput } from './schema';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Tasks and contacts' };

export const dynamic = 'force-dynamic';

// Two lists, each with its own page in the address: ?tpage= for tasks, ?cpage= for contacts.
export default async function OfficePage({ searchParams }: { searchParams: Promise<{ q?: string; tpage?: string; cpage?: string }> }) {
  const actor = await frameActor();
  if (!actor || ['parent', 'student'].includes(actor.role)) notFound();
  const sp = await searchParams;
  const q = (sp.q ?? '').trim();
  const supabase = await supabaseServer();
  const readContacts = (from: number, to: number) => {
    let contacts = supabase.from('office_contact').select('id, name, organisation, category, phone, email', { count: 'exact' }).order('name').order('id');
    if (q) contacts = contacts.or(`name.ilike.%${q.replace(/[%,()]/g, '')}%,organisation.ilike.%${q.replace(/[%,()]/g, '')}%`);
    return contacts.range(from, to);
  };
  const [{ rows: tasks, window: taskWindow }, { data: staff }, { rows: contactRows, window: contactWindow }] = await Promise.all([
    readPage((from, to) => supabase.from('team_task').select('id, title, due_on, assigned_to, created_by', { count: 'exact' }).is('done_at', null).order('due_on', { ascending: true, nullsFirst: false }).order('id').range(from, to), sp.tpage),
    supabase.from('app_user').select('user_id, full_name').not('app_role', 'in', '(parent,student)').order('full_name'),
    readPage(readContacts, sp.cpage),
  ]);
  const names = new Map((staff ?? []).map((s) => [s.user_id, s.full_name]));
  const today = todayPk();

  return (
    <>
      <PageHeader title="Tasks and contacts" description="The office's shared to-do list and phone book." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Team tasks</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <TaskForm staff={(staff ?? []).map((s) => ({ id: s.user_id, name: s.full_name }))} />
            {tasks.length === 0 ? (
              <p className="border-t pt-4 text-sm text-muted-foreground">Nothing to do.</p>
            ) : (
              <ul className="space-y-2 border-t pt-4">
                {tasks.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm" data-testid="team-task">
                    <span>
                      {t.title}
                      <span className={cn('block text-xs text-muted-foreground', t.due_on && t.due_on < today && 'font-medium text-destructive')}>
                        {t.assigned_to ? `For ${names.get(t.assigned_to) ?? 'a colleague'}` : 'For anyone'}
                        {t.due_on ? ` · due ${formatDatePk(t.due_on)}` : ''}
                      </span>
                    </span>
                    {(t.assigned_to === actor.userId || t.created_by === actor.userId || ['super_admin', 'owner', 'principal', 'vice_principal'].includes(actor.role)) && <DoneButton id={t.id} />}
                  </li>
                ))}
              </ul>
            )}
            <Pager window={taskWindow} what="open tasks, soonest due first" hrefFor={(p) => listHref('/office', sp, { tpage: p > 1 ? String(p) : undefined })} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Contacts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ContactForm />
            <form method="get" className="flex gap-2 border-t pt-4">
              {sp.tpage && <input type="hidden" name="tpage" value={sp.tpage} />}
              <Input name="q" defaultValue={q} placeholder="Search name or organisation" aria-label="Search contacts" className="flex-1" />
              <Button type="submit" variant="outline">
                Search
              </Button>
              <AutoSubmit />
            </form>
            {contactRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{q ? 'No contact matches.' : 'No contacts yet.'}</p>
            ) : (
              <ul className="divide-y text-sm">
                {contactRows.map((c) => (
                  <li key={c.id} className="py-2" data-testid="office-contact">
                    <span className="font-medium">{c.name}</span>
                    {c.organisation ? ` · ${c.organisation}` : ''}
                    <span className="block text-xs text-muted-foreground">
                      {CATEGORY_LABEL[c.category as ContactInput['category']] ?? c.category}
                      {c.phone ? ` · ${c.phone}` : ''}
                      {c.email ? ` · ${c.email}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Pager window={contactWindow} what="contacts" hrefFor={(p) => listHref('/office', sp, { cpage: p > 1 ? String(p) : undefined })} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
