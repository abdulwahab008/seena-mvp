'use server';

import { jsonFields, text } from '@/lib/json-result';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';

const DepartmentSchema = z.object({
  id: z.string().uuid().optional().or(z.literal('')),
  code: z
    .string()
    .trim()
    .min(2, 'Code must be at least 2 characters (e.g. SCI, MATH)')
    .max(10, 'Code max 10 characters')
    .regex(/^[A-Za-z0-9_]+$/, 'Code can only contain letters, numbers, and underscores'),
  nameEn: z.string().min(2, 'English name must be at least 2 characters').max(100),
  nameUr: z.string().max(100).optional(),
});

function codeFromName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 10).replace(/_+$/, '');
}

export async function upsertDepartmentAction(formData: FormData): Promise<{
  error: string | null;
  data?: { id: string; code: string; name_en: string; name_ur?: string | null };
}> {
  const idVal = formData.get('id');
  const parsed = DepartmentSchema.safeParse({
    id: idVal ? String(idVal) : undefined,
    code: String(formData.get('code') ?? '').trim() || codeFromName(String(formData.get('nameEn') ?? '')),
    nameEn: formData.get('nameEn'),
    nameUr: formData.get('nameUr') || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid department input.', ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('upsert_department', {
    p_code: parsed.data.code.toUpperCase(),
    p_name_en: parsed.data.nameEn.trim(),
    p_name_ur: parsed.data.nameUr?.trim() || null,
    p_id: parsed.data.id || null,
  });

  if (error) {
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to manage academic departments.' };
    }
    if (error.message.includes('DEPARTMENT_CODE_EXISTS')) return { error: `The code "${parsed.data.code.toUpperCase()}" is already used by another department.` };
    if (error.message.includes('DEPARTMENT_NOT_FOUND')) return { error: 'That department no longer exists.' };
    return { error: 'Could not save the department. Try again.' };
  }

  revalidatePath('/staff/departments');
  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  // upsert_department answers { id, code, name_en, name_ur }.
  const saved = jsonFields(data);
  const id = text(saved.id);
  return { error: null, data: id ? { id, code: text(saved.code) ?? parsed.data.code, name_en: text(saved.name_en) ?? '', name_ur: text(saved.name_ur) ?? null } : undefined };
}

export async function deleteDepartmentAction(departmentId: string): Promise<{ error: string | null }> {
  if (!departmentId) return { error: 'Department ID is required.' };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_department', {
    p_id: departmentId,
  });

  if (error) {
    if (error.message.includes('DEPARTMENT_IN_USE')) {
      return { error: 'Cannot delete department with active assigned faculty. Reassign teachers first.' };
    }
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to delete academic departments.' };
    }
    return { error: 'Could not delete the department. Try again.' };
  }

  revalidatePath('/staff/departments');
  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  return { error: null };
}

export async function assignStaffDepartmentAction(
  staffId: string,
  departmentId: string | null,
): Promise<{ error: string | null }> {
  if (!staffId) return { error: 'Staff ID is required.' };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('assign_staff_department', {
    p_staff_id: staffId,
    p_department_id: departmentId || null,
  });

  if (error) {
    return { error: 'Could not assign the department. Try again.' };
  }

  revalidatePath('/staff/departments');
  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  return { error: null };
}

export async function setStaffDepartmentAction(
  staffId: string,
  departmentId: string,
  member: boolean,
): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc(member ? 'add_staff_department' : 'remove_staff_department', {
    p_staff_id: staffId,
    p_department_id: departmentId,
  });
  if (error) return { error: member ? 'Could not assign the department. Try again.' : 'Could not remove them from the department. Try again.' };

  revalidatePath('/staff/departments');
  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  return { error: null };
}
