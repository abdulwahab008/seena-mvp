'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { BOARD_LABEL } from '@/lib/validation/common';
import { subjectBoardCodeSchema, homeworkLoadSchema, homeworkNotificationCapSchema, markPrecisionSchema, sectionStreamSchema, streamSchema } from '@/lib/validation/academic-setup';
import { parseValues, rpcError, type ActionResult } from '@/lib/transport/rpc';
import { boardByCode } from '@/lib/pakistan-boards';

const MESSAGES = {
  uq_stream_tenant_code: 'A stream with this code already exists.',
  STREAM_IN_USE: 'Sections use this stream. Deactivate it instead, or take it off those sections first.',
  STREAM_NOT_FOUND: 'That stream was not found.',
  SECTION_NOT_FOUND: 'That section was not found.',
};
const done = (message: string): ActionResult => {
  revalidatePath('/academic-setup/streams');
  return { error: null, message };
};

export async function createStream(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(streamSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('create_stream', {
    p_code: p.data.code,
    p_name_en: p.data.nameEn,
    p_name_ur: p.data.nameUr ?? '',
    p_board: p.data.board,
    p_applies_from_ordinal: p.data.fromOrdinal,
  });
  return error ? { error: rpcError(error.message, MESSAGES) } : done('Stream added.');
}

export async function setStreamActive(id: string, active: boolean): Promise<ActionResult> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_stream_active', { p_id: id, p_is_active: active });
  return error ? { error: rpcError(error.message, MESSAGES) } : done(active ? 'Stream active.' : 'Stream deactivated.');
}

export async function deleteStream(id: string): Promise<ActionResult> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_stream', { p_id: id });
  return error ? { error: rpcError(error.message, MESSAGES) } : done('Stream deleted.');
}

export async function setSectionStream(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(sectionStreamSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_section_stream', { p_section_id: p.data.sectionId, p_stream_id: p.data.streamId || null });
  if (error) {
    if (error.message.includes('STREAM_NOT_OFFERED_FOR_CLASS')) return { error: 'This stream does not start until a later class.' };
    return { error: rpcError(error.message, MESSAGES) };
  }
  return done('Section stream saved.');
}

export async function setCampusBoardByName(campusId: string, boardCode: string): Promise<ActionResult> {
  const board = boardByCode(boardCode);
  if (!board) return { error: 'Choose a board.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_campus_board_name', {
    p_campus_id: campusId,
    p_board: board.family,
    p_board_code: board.code,
    p_board_name: board.name,
  });
  return error ? { error: rpcError(error.message, MESSAGES) } : done(`Board saved: ${board.name}.`);
}

// Groups most Pakistani schools offer, so a new school adds them with one click.
const STANDARD_STREAMS = {
  matric: { fromCode: '9', streams: [{ code: 'SCI', nameEn: 'Science', nameUr: 'سائنس' }, { code: 'ARTS', nameEn: 'Arts', nameUr: 'آرٹس' }] },
  inter: {
    fromCode: '11',
    streams: [
      { code: 'PRE-MED', nameEn: 'Pre-Medical', nameUr: 'پری میڈیکل' },
      { code: 'PRE-ENG', nameEn: 'Pre-Engineering', nameUr: 'پری انجینئرنگ' },
      { code: 'ICS', nameEn: 'ICS', nameUr: 'آئی سی ایس' },
      { code: 'ICOM', nameEn: 'I.Com', nameUr: 'آئی کام' },
    ],
  },
} as const;

export async function addStandardStreams(kind: keyof typeof STANDARD_STREAMS, family: string): Promise<ActionResult> {
  const set = STANDARD_STREAMS[kind];
  if (!set || !(family in BOARD_LABEL)) return { error: 'Set the exam board first.' };
  const supabase = await supabaseServer();
  const { data: from } = await supabase.from('class_level').select('ordinal').eq('code', set.fromCode).maybeSingle();
  if (!from) return { error: `This school has no Class ${set.fromCode}. Add it in Classes & Sections first.` };
  const { data: existing } = await supabase.from('stream').select('code');
  const have = new Set((existing ?? []).map((s) => s.code));
  let added = 0;
  for (const s of set.streams) {
    if (have.has(s.code)) continue;
    const { error } = await supabase.rpc('create_stream', { p_code: s.code, p_name_en: s.nameEn, p_name_ur: s.nameUr, p_board: family as keyof typeof BOARD_LABEL, p_applies_from_ordinal: from.ordinal });
    if (error) return { error: rpcError(error.message, MESSAGES) };
    added++;
  }
  return done(added ? `Added ${added} ${added === 1 ? 'group' : 'groups'}.` : 'These groups are already there.');
}

export async function setSectionStreamTo(sectionId: string, streamId: string): Promise<ActionResult> {
  return setSectionStream({ sectionId, streamId });
}

export async function setMarkPrecision(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(markPrecisionSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_mark_precision', { p_campus_id: p.data.campusId, p_precision: Number(p.data.precision) });
  return error ? { error: rpcError(error.message) } : done('Mark entry rule saved.');
}

export async function setHomeworkLoad(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(homeworkLoadSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { data: session } = await supabase
    .from('academic_session')
    .select('id')
    .eq('is_current', true)
    .or(`campus_id.eq.${p.data.campusId},campus_id.is.null`)
    .order('campus_id', { nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!session) return { error: 'This campus has no current session.' };
  const { error } = await supabase.rpc('set_homework_load_policy', {
    p_campus_id: p.data.campusId,
    p_session_id: session.id,
    p_max_assignments_per_day: p.data.maxAssignments,
    p_max_minutes_per_day: p.data.maxMinutes,
  });
  return error ? { error: rpcError(error.message) } : done('Homework limit saved.');
}

export async function setHomeworkNotificationCap(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(homeworkNotificationCapSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_homework_notification_cap', { p_cap: p.data.cap });
  return error ? { error: rpcError(error.message) } : done('Daily message limit saved.');
}

export async function setClassOffered(classLevelId: string, active: boolean): Promise<ActionResult> {
  const supabase = await supabaseServer();
  if (!active) {
    const { count } = await supabase.from('enrolment').select('id', { count: 'exact', head: true }).eq('class_level_id', classLevelId).eq('status', 'active').is('deleted_at', null).eq('is_current', true);
    if ((count ?? 0) > 0) return { error: `${count} students are studying in this class. Move or promote them before hiding it.` };
  }
  const { error } = await supabase.rpc('set_class_level_active', { p_id: classLevelId, p_is_active: active });
  return error ? { error: rpcError(error.message) } : done(active ? 'Class offered again.' : 'Class hidden.');
}

export async function setSubjectBoardCode(values: Record<string, string>): Promise<ActionResult> {
  const p = parseValues(subjectBoardCodeSchema, values);
  if (!p.ok) return { error: p.error, fieldErrors: p.fieldErrors };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_subject_board_code', { p_subject_id: p.data.subjectId, p_board: p.data.board, p_board_code: p.data.code });
  return error ? { error: rpcError(error.message) } : done('Board code saved.');
}
