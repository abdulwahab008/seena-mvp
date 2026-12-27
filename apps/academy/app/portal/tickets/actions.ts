'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { Constants, type Database } from '@/lib/database.types';
import { unexpected } from '@/lib/observability/unexpected';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

type TicketCategory = Database['public']['Enums']['ticket_category'];
const isTicketCategory = (v: string): v is TicketCategory => (Constants.public.Enums.ticket_category as readonly string[]).includes(v);

// The database's refusal as a sentence in the reader's language (a parent's choice in the portal;
// English for staff, who share these actions). Its own wording used to be shown as it came.
function ticketError(lang: Lang, message: string): string {
  if (message.includes('Ticket not found')) return t(lang, 'tickets.errNotFound');
  if (message.includes('already open or in progress')) return t(lang, 'tickets.errAlreadyOpen');
  if (message.includes('more than 7 days ago')) return t(lang, 'tickets.errTooOld');
  if (message.includes('cannot be empty')) return t(lang, 'tickets.errEmptyMessage');
  if (message.includes('reason for reopening')) return t(lang, 'tickets.errReopenReason');
  if (message.includes('FORBIDDEN') || message.includes('Internal notes')) return t(lang, 'tickets.errForbidden');
  return unexpected(message, 'tickets', t(lang, 'common.tryAgain'));
}

export async function createTicketAction(formData: FormData) {
  const supabase = await supabaseServer();
  const lang = await getLang();

  const campusId = formData.get('campus_id') as string;
  const category = formData.get('category') as string;
  const subject = (formData.get('subject') as string)?.trim();
  const description = (formData.get('description') as string)?.trim();
  const studentId = (formData.get('student_id') as string) || undefined;

  if (!campusId || !category || !subject || !description) {
    return { error: t(lang, 'tickets.errRequired') };
  }

  if (!isTicketCategory(category)) {
    return { error: t(lang, 'tickets.errCategory') };
  }

  if (subject.length < 3) {
    return { error: t(lang, 'tickets.errSubjectShort') };
  }

  const { data, error } = await supabase.rpc('create_support_ticket', {
    p_campus_id: campusId,
    p_category: category,
    p_subject: subject,
    p_description: description,
    p_student_id: studentId,
    p_sla_hours: 48,
  });

  if (error) {
    return { error: ticketError(lang, error.message) };
  }

  revalidatePath('/portal/tickets');
  revalidatePath('/staff/tickets');
  return { success: true, ticket: data };
}

export async function addTicketMessageAction(formData: FormData) {
  const supabase = await supabaseServer();
  const lang = await getLang();

  const ticketId = formData.get('ticket_id') as string;
  const body = (formData.get('body') as string)?.trim();
  const isInternal = formData.get('is_internal') === 'true';

  if (!ticketId || !body) {
    return { error: t(lang, 'tickets.errEmptyMessage') };
  }

  const { data, error } = await supabase.rpc('add_ticket_message', {
    p_ticket_id: ticketId,
    p_body: body,
    p_is_internal: isInternal,
  });

  if (error) {
    return { error: ticketError(lang, error.message) };
  }

  revalidatePath(`/portal/tickets/${ticketId}`);
  revalidatePath(`/staff/tickets/${ticketId}`);
  revalidatePath('/portal/tickets');
  revalidatePath('/staff/tickets');
  return { success: true, messageId: data };
}

export async function resolveTicketAction(formData: FormData) {
  const supabase = await supabaseServer();
  const lang = await getLang();

  const ticketId = formData.get('ticket_id') as string;
  const resolutionNote = (formData.get('resolution_note') as string)?.trim();

  if (!ticketId) {
    return { error: t(lang, 'tickets.errNotFound') };
  }

  const { error } = await supabase.rpc('resolve_ticket', {
    p_ticket_id: ticketId,
    p_resolution_note: resolutionNote || undefined,
  });

  if (error) {
    return { error: ticketError(lang, error.message) };
  }

  revalidatePath(`/portal/tickets/${ticketId}`);
  revalidatePath(`/staff/tickets/${ticketId}`);
  revalidatePath('/portal/tickets');
  revalidatePath('/staff/tickets');
  return { success: true };
}

export async function reopenTicketAction(formData: FormData) {
  const supabase = await supabaseServer();
  const lang = await getLang();

  const ticketId = formData.get('ticket_id') as string;
  const reason = (formData.get('reason') as string)?.trim();

  if (!ticketId || !reason) {
    return { error: t(lang, 'tickets.errReopenReason') };
  }

  const { error } = await supabase.rpc('reopen_ticket', {
    p_ticket_id: ticketId,
    p_reason: reason,
  });

  if (error) {
    return { error: ticketError(lang, error.message) };
  }

  revalidatePath(`/portal/tickets/${ticketId}`);
  revalidatePath(`/staff/tickets/${ticketId}`);
  revalidatePath('/portal/tickets');
  revalidatePath('/staff/tickets');
  return { success: true };
}
