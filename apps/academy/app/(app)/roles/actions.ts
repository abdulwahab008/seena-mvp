'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';

export type RoleActionState = { error: string | null; holderCount?: number };

/**
 * Audit HR-07: custom roles can no longer be created or edited from the app (they never changed
 * what anyone could open). What is left is removing the ones made earlier.
 */
function rpcMessage(message: string, details?: string | null): string {
  if (message.includes('ROLE_IN_USE')) return `This role is still given to ${details ?? 'some'} ${details === '1' ? 'person' : 'people'}. Take it off them first.`;
  if (message.includes('ROLE_IMMUTABLE')) return 'Built-in roles cannot be removed.';
  if (message.includes('ROLE_NOT_FOUND')) return 'That role no longer exists.';
  if (message.includes('FORBIDDEN')) return 'Only the owner or the principal can remove a role.';
  return unexpected(message, 'roles', 'Could not remove the role. Please try again.');
}

export async function deleteRole(_prev: RoleActionState, formData: FormData): Promise<RoleActionState> {
  const supabase = await supabaseServer();
  const roleId = String(formData.get('roleId') ?? '');
  const { error } = await supabase.rpc('delete_custom_role', { p_role_id: roleId });
  if (error) {
    const holderCount = error.message.includes('ROLE_IN_USE') ? Number(error.details) : undefined;
    return { error: rpcMessage(error.message, error.details), holderCount };
  }
  revalidatePath('/roles');
  return { error: null };
}

export async function reassignHolders(_prev: RoleActionState, formData: FormData): Promise<RoleActionState> {
  const supabase = await supabaseServer();
  const to = String(formData.get('toRoleId') ?? '');
  const { error } = await supabase.rpc('reassign_role_holders', {
    p_from_role_id: String(formData.get('fromRoleId') ?? ''),
    p_to_role_id: to === '' ? undefined : to,
  });
  if (error) return { error: rpcMessage(error.message, error.details) };
  revalidatePath('/roles');
  return { error: null };
}
