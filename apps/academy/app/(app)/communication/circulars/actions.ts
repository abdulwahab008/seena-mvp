'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { getCurrentActor } from '@/lib/hr/current-role';
import { contentMatchesType } from '@/lib/uploads/sniff';
import { unexpected } from '@/lib/observability/unexpected';

const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB = 10,485,760 bytes
const MAX_ATTACHMENTS_PER_CIRCULAR = 5;

function friendly(message: string | undefined): string {
  if (!message) return 'Could not save the circular. Please try again.';
  if (message.includes('ck_circular_expiry')) return 'The expiry time must be after the publish time.';
  if (/permission|row-level security|FORBIDDEN/i.test(message)) return 'You are not allowed to do this.';
  return unexpected(message, 'communication/circulars', 'Could not save the circular. Please try again.');
}

export interface CircularAttachmentInput {
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

export interface CreateCircularPayload {
  title: string;
  body_en?: string;
  body_ur?: string;
  campus_id?: string;
  publish_at?: string;
  expires_at?: string;
  status?: 'draft' | 'published';
  segment_ids?: string[];
  attachments?: CircularAttachmentInput[];
}

export async function fetchCircularsDashboardData() {
  const supabase = await supabaseServer();

  const client = supabase;

  const [circularsRes, segmentsRes, campusesRes, statsRes] = await Promise.all([
    client
      .from('circular')
      .select(`
        id,
        tenant_id,
        campus_id,
        title,
        body_en,
        body_ur,
        publish_at,
        expires_at,
        status,
        created_at,
        circular_attachment (
          id,
          storage_path,
          file_name,
          mime_type,
          size_bytes,
          created_at
        ),
        circular_audience (
          id,
          segment_id,
          message_segment (
            id,
            name,
            segment_type
          )
        )
      `)
      .order('publish_at', { ascending: false }),
    client
      .from('message_segment')
      .select('id, name, segment_type, is_active')
      .eq('is_active', true)
      .order('name'),
    client
      .from('campus')
      .select('id, name')
      .eq('status', 'active')
      .order('name'),
    client
      .from('v_circular_read_stats')
      .select('*'),
  ]);

  const statsMap = new Map((statsRes.data || []).map((s: any) => [s.circular_id, s]));
  const circularsWithStats = (circularsRes.data || []).map((c: any) => ({
    ...c,
    stats: statsMap.get(c.id) || null,
  }));

  return {
    circulars: circularsWithStats,
    segments: segmentsRes.data || [],
    campuses: campusesRes.data || [],
  };
}

// Stores one attachment under the school's own folder; the storage policy enforces the folder and the role.
export async function uploadCircularFile(formData: FormData): Promise<{ error: string | null; storagePath?: string }> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to attach.' };
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) return { error: `"${file.name}" is over the 10 MB limit.` };
  if (!(await contentMatchesType(file))) return { error: `"${file.name}" isn't a PDF, image, Office or text file.` };
  const actor = await getCurrentActor();
  if (!actor) return { error: 'Sign in again.' };
  const storagePath = `${actor.tenantId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
  const supabase = await supabaseServer();
  const { error } = await supabase.storage.from('circulars').upload(storagePath, file, { contentType: file.type, upsert: false });
  if (error) return { error: friendly(error.message) };
  return { error: null, storagePath };
}

export async function createCircularAction(payload: CreateCircularPayload) {
  const supabase = await supabaseServer();

  // Validate title
  if (!payload.title || !payload.title.trim()) {
    return { success: false, error: 'Circular title is required.' };
  }
  if (payload.title.trim().length > 200) return { success: false, error: 'Keep the title under 200 characters.' };

  // Validate bilingual body (at least one must be provided)
  const hasEn = payload.body_en && payload.body_en.trim().length > 0;
  const hasUr = payload.body_ur && payload.body_ur.trim().length > 0;
  if (!hasEn && !hasUr) {
    return { success: false, error: 'At least one body content (English or Urdu) is required.' };
  }

  if (payload.expires_at && new Date(payload.expires_at) <= new Date(payload.publish_at || Date.now())) {
    return { success: false, error: 'The expiry time must be after the publish time.' };
  }

  // AC 1: Validate attachments count
  const attachments = payload.attachments || [];
  if (attachments.length > MAX_ATTACHMENTS_PER_CIRCULAR) {
    return {
      success: false,
      error: `MAX_ATTACHMENTS_EXCEEDED: A circular can have at most ${MAX_ATTACHMENTS_PER_CIRCULAR} attachments.`,
    };
  }

  // AC 1: Validate attachment file sizes
  for (const att of attachments) {
    if (att.size_bytes > MAX_ATTACHMENT_SIZE_BYTES) {
      return {
        success: false,
        error: `Attachment "${att.file_name}" (${(att.size_bytes / 1024 / 1024).toFixed(2)} MB) exceeds the maximum allowed limit of 10 MB.`,
      };
    }
  }

  // One database call saves the circular, its attachments and its audience together: a circular
  // published from this form is never visible to parents without its audience, and a failure
  // part-way leaves nothing behind.
  const client = supabase;
  const { data: circularId, error: circError } = await client.rpc('create_circular', {
    p_title: payload.title.trim(),
    p_body_en: payload.body_en?.trim() || null,
    p_body_ur: payload.body_ur?.trim() || null,
    p_campus_id: payload.campus_id || null,
    p_publish_at: payload.publish_at || null,
    p_expires_at: payload.expires_at || null,
    p_status: payload.status || 'draft',
    p_attachments: attachments.map((att) => ({
      storage_path: att.storage_path,
      file_name: att.file_name,
      mime_type: att.mime_type,
      size_bytes: att.size_bytes,
    })),
    p_segment_ids: payload.segment_ids ?? [],
  });
  if (circError || !circularId) {
    return { success: false, error: friendly(circError?.message) };
  }
  const { data: circData } = await client.from('circular').select().eq('id', circularId).maybeSingle();

  revalidatePath('/communication/circulars');
  revalidatePath('/portal/circulars');
  return { success: true, circular: circData ?? { id: circularId } };
}

export async function publishCircularAction(circularId: string, publishAt?: string) {
  const supabase = await supabaseServer();

  const { data, error } = await supabase.rpc('publish_circular', {
    p_circular_id: circularId,
    p_publish_at: publishAt || new Date().toISOString(),
  });

  if (error) {
    return { success: false, error: friendly(error.message) };
  }

  revalidatePath('/communication/circulars');
  revalidatePath('/portal/circulars');
  return { success: true, circular: data };
}

export async function unpublishCircularAction(circularId: string) {
  const supabase = await supabaseServer();

  const { data, error } = await supabase.rpc('unpublish_circular', {
    p_circular_id: circularId,
  });

  if (error) {
    return { success: false, error: friendly(error.message) };
  }

  revalidatePath('/communication/circulars');
  revalidatePath('/portal/circulars');
  return { success: true, circular: data };
}

export async function fetchCircularStatsAction(circularId: string) {
  const supabase = await supabaseServer();
  const client = supabase;

  const [statsRes, unreadRes] = await Promise.all([
    client
      .from('v_circular_read_stats')
      .select('*')
      .eq('circular_id', circularId)
      .single(),
    client
      .from('v_circular_unread_guardians')
      .select('*')
      .eq('circular_id', circularId),
  ]);

  return {
    stats: statsRes.data || null,
    unreadGuardians: unreadRes.data || [],
  };
}

export async function exportUnreadSegmentAction(circularId: string, segmentName: string) {
  const supabase = await supabaseServer();

  if (!segmentName || !segmentName.trim()) {
    return { success: false, error: 'Segment name is required.' };
  }

  const { data, error } = await supabase.rpc('export_circular_unread_segment', {
    p_circular_id: circularId,
    p_segment_name: segmentName.trim(),
  });

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/communication/segments');
  revalidatePath('/communication/circulars');
  return { success: true, segmentId: data };
}

export async function recordCircularReadAction(circularId: string, guardianId?: string) {
  const supabase = await supabaseServer();

  const { data, error } = await supabase.rpc('mark_circular_read', {
    p_circular_id: circularId,
    p_guardian_id: guardianId || null,
  });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, receipt: data };
}

