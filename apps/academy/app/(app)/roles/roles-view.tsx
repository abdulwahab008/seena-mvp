'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { deleteRole, reassignHolders, type RoleActionState } from './actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Modal } from '@/components/ui/modal';

export type CustomRole = { id: string; code: string; name: string; permissions: number };

/**
 * Custom roles a school created before they were withdrawn (audit finding HR-07). They can be
 * removed here; they can no longer be created or edited, because they never changed what anyone
 * could open.
 */
export function EarlierCustomRoles({ roles, holderCounts }: { roles: CustomRole[]; holderCounts: Record<string, number> }) {
  const [blocked, setBlocked] = React.useState<{ role: CustomRole; holders: number } | null>(null);
  const [pending, startTransition] = React.useTransition();

  const run = (action: (prev: RoleActionState, fd: FormData) => Promise<RoleActionState>, fd: FormData, onOk: () => void, onFail?: (s: RoleActionState) => void) =>
    startTransition(async () => {
      const result = await action({ error: null }, fd);
      if (result.error) {
        toast.error(result.error);
        onFail?.(result);
      } else {
        onOk();
      }
    });

  const onDelete = (role: CustomRole) => {
    const fd = new FormData();
    fd.set('roleId', role.id);
    run(
      deleteRole,
      fd,
      () => toast.success('Role removed.'),
      (s) => {
        if (s.holderCount) setBlocked({ role, holders: s.holderCount });
      },
    );
  };

  const onReassign = (role: CustomRole) => {
    const fd = new FormData();
    fd.set('fromRoleId', role.id);
    fd.set('toRoleId', '');
    run(reassignHolders, fd, () => {
      toast.success('Their built-in role now applies on its own. You can remove the custom role.');
      setBlocked(null);
    });
  };

  return (
    <Card data-testid="earlier-custom-roles">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Custom roles made earlier</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Custom roles are no longer offered. A custom role had a name and a list of permissions, but what a person can open has always come from their built-in role, so
          a custom role changed nothing. Removing one below changes nobody&apos;s access.
        </p>
        <ul className="divide-y rounded-md border">
          {roles.map((role) => (
            <li key={role.id} className="flex items-center justify-between gap-3 p-3" data-testid={`role-${role.code}`}>
              <span>
                <span className="font-medium">{role.name}</span>
                <span className="block text-xs text-muted-foreground" data-testid={`role-holders-${role.code}`}>
                  {holderCounts[role.id] ?? 0} {(holderCounts[role.id] ?? 0) === 1 ? 'person' : 'people'} · {role.permissions} {role.permissions === 1 ? 'permission' : 'permissions'} listed
                </span>
              </span>
              <Button variant="outline" size="sm" onClick={() => onDelete(role)} disabled={pending} data-testid={`delete-role-${role.code}`}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>

      <Modal
        open={blocked !== null}
        onClose={() => setBlocked(null)}
        title="This role is still given to someone"
        description={blocked ? `${blocked.holders} ${blocked.holders === 1 ? 'person has' : 'people have'} ${blocked.role.name}. Take it off them first; their built-in role and their access stay as they are.` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBlocked(null)}>
              Cancel
            </Button>
            <Button onClick={() => blocked && onReassign(blocked.role)} disabled={pending} data-testid="reassign-holders">
              Take it off them
            </Button>
          </div>
        }
      />
    </Card>
  );
}
