'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';

const CHANNEL = { phone: 'by phone', in_person: 'in person', letter: 'by letter', other: 'outside the parent app' } as const;

const logSchema = z.object({
  campusId: z.string().uuid(),
  studentId: z.string().uuid().optional(),
  category: z.enum(['fee', 'transport', 'teaching', 'discipline', 'other']),
  channel: z.enum(['phone', 'in_person', 'letter', 'other']),
  from: z.string().trim().max(120),
  subject: z.string().trim().min(3, 'Write a short subject.').max(200),
  details: z.string().trim().min(1, 'Write what the complaint is about.').max(4000),
});

export async function logComplaint(input: unknown): Promise<{ error: string | null; id?: string }> {
  const p = logSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(p.error) };
  const v = p.data;
  const supabase = await supabaseServer();
  const intro = `Received ${CHANNEL[v.channel]}${v.from ? ` from ${v.from}` : ''}.`;
  const { data, error } = await supabase.rpc('create_support_ticket', {
    p_campus_id: v.campusId,
    p_category: v.category,
    p_subject: v.subject,
    p_description: `${intro}\n\n${v.details}`,
    p_student_id: v.studentId,
  });
  if (error) return { error: error.message.includes('FORBIDDEN') ? 'You can only log complaints for your own campus.' : 'Could not log the complaint. Try again.' };
  revalidatePath('/staff/tickets');
  const id = (data as { id?: string } | null)?.id;
  return { error: null, id };
}

export async function assignTicket(ticketId: string, assignee: string | null): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(ticketId).success || (assignee && !z.string().uuid().safeParse(assignee).success)) return { error: 'Choose a staff member.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('assign_support_ticket', { p_ticket_id: ticketId, p_assignee: assignee });
  if (error) return { error: 'Could not assign the complaint. Try again.' };
  revalidatePath('/staff/tickets');
  revalidatePath(`/staff/tickets/${ticketId}`);
  return { error: null };
}
