'use server';

import { revalidatePath } from 'next/cache';
import { createRoomSchema } from '@/lib/validation/academic-setup';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

export type ActionState = { error: string | null };

// FR-E10: create a room. Capacity and per-campus code uniqueness are the
// DB's own job (create_room's CAPACITY_MUST_BE_POSITIVE and
// ROOM_CODE_DUPLICATE) — this action only shapes the client-facing error.
function roomErrorText(message: string): string {
  if (message.includes('FORBIDDEN')) return 'You do not have permission to create rooms.';
  return unexpected(message, 'academic-setup/rooms', 'Could not create the rooms. Try again.');
}

export async function createRoom(campusId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = createRoomSchema.safeParse({
    code: formData.get('code'),
    name: formData.get('name'),
    roomType: formData.get('roomType'),
    capacity: formData.get('capacity'),
    blockLabel: formData.get('blockLabel') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('create_room', {
    p_campus_id: campusId,
    p_code: parsed.data.code,
    p_name: parsed.data.name,
    p_room_type: parsed.data.roomType,
    p_capacity: parsed.data.capacity,
    p_block_label: parsed.data.blockLabel,
  });
  if (error) {
    if (error.message.includes('ROOM_CODE_DUPLICATE')) return { error: `A room coded "${parsed.data.code}" already exists at this campus.` };
    if (error.message.includes('CAPACITY_MUST_BE_POSITIVE')) return { error: 'Capacity must be at least 1.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to create rooms.' };
    return { error: 'Could not create the room.' };
  }

  revalidatePath('/academic-setup/rooms');
  return { error: null };
}

// Update existing room details (name, code, room type, capacity, block)
export async function updateRoom(roomId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = createRoomSchema.safeParse({
    code: formData.get('code'),
    name: formData.get('name'),
    roomType: formData.get('roomType'),
    capacity: formData.get('capacity'),
    blockLabel: formData.get('blockLabel') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('update_room', {
    p_id: roomId,
    p_code: parsed.data.code,
    p_name: parsed.data.name,
    p_room_type: parsed.data.roomType,
    p_capacity: parsed.data.capacity,
    p_block_label: parsed.data.blockLabel ?? undefined,
  });
  if (error) {
    if (error.message.includes('ROOM_CODE_DUPLICATE')) return { error: `A room coded "${parsed.data.code}" already exists at this campus.` };
    if (error.message.includes('CAPACITY_MUST_BE_POSITIVE')) return { error: 'Capacity must be at least 1.' };
    if (error.message.includes('ROOM_NOT_FOUND')) return { error: 'Room not found.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to modify rooms.' };
    return { error: 'Could not update the room.' };
  }

  revalidatePath('/academic-setup/rooms');
  return { error: null };
}

// FR-E10: activate/deactivate a room — never deletes (preserves historical timetable records)
export async function setRoomActive(id: string, isActive: boolean, _prev: ActionState, _formData: FormData): Promise<ActionState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_room_active', { p_id: id, p_is_active: isActive });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to change rooms.' };
    if (error.message.includes('ROOM_NOT_FOUND')) return { error: 'Room not found.' };
    return { error: 'Could not update the room.' };
  }

  revalidatePath('/academic-setup/rooms');
  return { error: null };
}

// Batch generate classrooms for a class (e.g. Class 10 -> Jinnah, Iqbal, Fatima)
export async function batchCreateClassrooms(
  campusId: string,
  data: {
    classLevelId?: string;
    classCode: string;
    className: string;
    sectionNames: string[];
    capacity: number;
    blockLabel?: string;
    linkHomeroom?: boolean;
  }
): Promise<{ error: string | null; count?: number; unlinked?: number }> {
  if (!data.sectionNames || data.sectionNames.length === 0) {
    return { error: 'Please specify at least one section name.' };
  }
  if (!data.capacity || data.capacity < 1) {
    return { error: 'Capacity must be at least 1.' };
  }

  const supabase = await supabaseServer();

  // This session's sections of the class: a new session copies them and leaves last year's active.
  const { data: currentSession } = await supabase
    .from('academic_session')
    .select('id')
    .or(`campus_id.eq.${campusId},campus_id.is.null`)
    .eq('is_current', true)
    .order('campus_id', { nullsFirst: false })
    .limit(1)
    .maybeSingle();
  let existingSections: Array<{ id: string; name: string; home_room_id: string | null }> = [];
  if (data.classLevelId && currentSession) {
    const { data: secs } = await supabase
      .from('class_section')
      .select('id, name, home_room_id')
      .eq('campus_id', campusId)
      .eq('session_id', currentSession.id)
      .eq('class_level_id', data.classLevelId);
    if (secs) existingSections = secs;
  }

  let createdCount = 0;
  let unlinked = 0;
  for (const rawName of data.sectionNames) {
    const secName = rawName.trim();
    if (!secName) continue;

    // Generate room code: e.g. 10-JIN, 10-IQB, 10-A
    const cleanSecCode = secName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
    const cleanClassCode = (data.classCode || 'CR').replace(/[^A-Za-z0-9]/g, '');
    const roomCode = `${cleanClassCode}-${cleanSecCode}`;
    const roomName = `${data.className} - Section ${secName}`;

    // Attempt room creation
    const { data: roomId, error: roomError } = await supabase.rpc('create_room', {
      p_campus_id: campusId,
      p_code: roomCode,
      p_name: roomName,
      p_room_type: 'CLASSROOM',
      p_capacity: data.capacity,
      p_block_label: data.blockLabel || undefined,
    });

    let finalRoomId: string | null = (roomId as string) || null;

    if (roomError) {
      // Running the generator again reuses the room it made last time instead of adding a copy.
      if (!roomError.message.includes('ROOM_CODE_DUPLICATE')) return { error: roomErrorText(roomError.message), count: createdCount, unlinked };
      const { data: existing } = await supabase.from('room').select('id').eq('campus_id', campusId).eq('code', roomCode).maybeSingle();
      finalRoomId = existing?.id ?? null;
    } else if (roomId) {
      createdCount++;
    }

    // Link homeroom if requested and matched
    if (finalRoomId && data.linkHomeroom) {
      const matchSec = existingSections.find((s) => s.name.toLowerCase() === secName.toLowerCase());
      if (matchSec) {
        const { error: linkError } = await supabase.rpc('set_section_home_room', { p_section_id: matchSec.id, p_room_id: finalRoomId });
        if (linkError) unlinked++;
      }
    }
  }

  revalidatePath('/academic-setup/rooms');
  revalidatePath('/academic-setup/classes-sections');
  return { error: null, count: createdCount, unlinked };
}

// 1-Click Standard Facilities Seeding (Physics, Chemistry, Biology, Computer Labs, Library, Exam Hall, Prayer Area)
export async function seedStandardFacilities(campusId: string): Promise<{ error: string | null; count?: number }> {
  const supabase = await supabaseServer();

  const standardFacilities = [
    { code: 'SL-PHY', name: 'Physics Laboratory', type: 'SCIENCE_LAB' as const, capacity: 30, block: 'Science Wing' },
    { code: 'SL-CHM', name: 'Chemistry Laboratory', type: 'SCIENCE_LAB' as const, capacity: 30, block: 'Science Wing' },
    { code: 'SL-BIO', name: 'Biology Laboratory', type: 'SCIENCE_LAB' as const, capacity: 30, block: 'Science Wing' },
    { code: 'CL-1', name: 'Central Computer Lab', type: 'COMPUTER_LAB' as const, capacity: 35, block: 'IT Block' },
    { code: 'LIB-1', name: 'Main School Library', type: 'LIBRARY' as const, capacity: 50, block: 'Academic Block' },
    { code: 'HALL-1', name: 'Examination & Event Hall', type: 'HALL' as const, capacity: 120, block: 'Main Block' },
    { code: 'PR-1', name: 'Prayer Area / Mosque', type: 'PRAYER_AREA' as const, capacity: 100, block: null },
  ];

  let added = 0;
  for (const fac of standardFacilities) {
    const { error } = await supabase.rpc('create_room', {
      p_campus_id: campusId,
      p_code: fac.code,
      p_name: fac.name,
      p_room_type: fac.type,
      p_capacity: fac.capacity,
      p_block_label: fac.block || undefined,
    });
    if (!error) added++;
    else if (!error.message.includes('ROOM_CODE_DUPLICATE')) return { error: roomErrorText(error.message), count: added };
  }

  revalidatePath('/academic-setup/rooms');
  return { error: null, count: added };
}

/** A classroom for every section of this session, each made its home room. Running it again reuses the rooms. */
export async function classroomsForAllSections(campusId: string): Promise<{ error: string | null; count?: number; classes?: number }> {
  const supabase = await supabaseServer();
  const { data: session } = await supabase
    .from('academic_session')
    .select('id')
    .or(`campus_id.eq.${campusId},campus_id.is.null`)
    .eq('is_current', true)
    .order('campus_id', { nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!session) return { error: 'Set a current session first.' };
  const { data: sections } = await supabase
    .from('class_section')
    .select('name, capacity, class_level_id, class_level(code, name_en)')
    .eq('campus_id', campusId)
    .eq('session_id', session.id)
    .eq('is_active', true);
  const byClass = new Map<string, { code: string; name: string; names: string[]; capacity: number }>();
  for (const s of sections ?? []) {
    const cl = Array.isArray(s.class_level) ? s.class_level[0] : s.class_level;
    const entry = byClass.get(s.class_level_id) ?? { code: cl?.code ?? 'CR', name: cl?.name_en ?? 'Class', names: [] as string[], capacity: 1 };
    entry.names.push(s.name);
    entry.capacity = Math.max(entry.capacity, s.capacity ?? 40);
    byClass.set(s.class_level_id, entry);
  }
  if (byClass.size === 0) return { error: 'Add classes and sections first.' };
  let count = 0;
  for (const [classLevelId, c] of byClass) {
    const r = await batchCreateClassrooms(campusId, { classLevelId, classCode: c.code, className: c.name, sectionNames: c.names, capacity: c.capacity, linkHomeroom: true });
    if (r.error) return { error: r.error, count };
    count += r.count ?? 0;
  }
  return { error: null, count, classes: byClass.size };
}
