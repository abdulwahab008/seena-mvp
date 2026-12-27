'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { sendGuardianPortalInvite, setGuardianPortalAccess, setGuardianProfession, unlinkGuardianFromStudent } from '../actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useConfirm } from '@/components/use-confirm';

export type GuardianLink = {
  guardian_id: string;
  relationship: string;
  is_primary: boolean;
  receives_billing: boolean;
  may_collect_child: boolean;
  portal_access: boolean;
  portal_blocked_at: string | null;
  guardian:
    | GuardianSummary
    | GuardianSummary[];
};

type GuardianSummary = { name_en: string; phone_e164: string | null; auth_user_id: string | null; profession_id: string | null };
type Option = { id: string; label: string };

function ProfessionSelect({ guardianId, value, options }: { guardianId: string; value: string | null; options: Option[] }) {
  const [pending, startTransition] = useTransition();
  return (
    <select
      aria-label="Profession"
      defaultValue={value ?? ''}
      disabled={pending}
      data-testid={`guardian-profession-${guardianId}`}
      className="h-8 rounded-md border bg-background px-2 text-sm"
      onChange={(e) => {
        const next = e.target.value;
        startTransition(async () => {
          const r = await setGuardianProfession(guardianId, next || null);
          if (r.error) toast.error(r.error);
          else toast.success('Profession saved.');
        });
      }}
    >
      <option value="">Profession not set</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// What the office sees for one parent and one child:
//   active      the parent sees this child in the portal
//   blocked     the office switched it off; only the office switches it back on
//   not_linked  the parent has a portal login but has not added this child yet
//   not_started the parent has no portal login yet (an invite can be sent)
type PortalState = 'active' | 'blocked' | 'not_linked' | 'not_started';

const PORTAL_STATE_LABEL: Record<PortalState, string | null> = {
  active: 'portal active',
  blocked: 'portal blocked for this child',
  not_linked: 'not linked to this child yet',
  not_started: null,
};

function PortalAccessButtons({ studentId, guardianId, state }: { studentId: string; guardianId: string; state: PortalState }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [ask, confirmDialog] = useConfirm();

  const change = (allow: boolean) =>
    startTransition(async () => {
      const r = await setGuardianPortalAccess(studentId, guardianId, allow);
      if (r.error) toast.error(r.error);
      else {
        toast.success(allow ? 'Portal access allowed.' : 'Portal access blocked for this child.');
        router.refresh();
      }
    });

  const block = async () => {
    const ok = await ask({
      title: 'Stop this parent seeing this child in the parent portal?',
      description:
        state === 'not_started'
          ? 'They will not see this child when they start using the portal. Only the office can switch this back on.'
          : 'Only the office can switch this back on. The parent cannot add the child again themselves.',
      confirmLabel: 'Block access',
      destructive: true,
    });
    if (ok) change(false);
  };

  const allowButton = (
    <Button type="button" size="sm" variant="ghost" disabled={pending} data-testid={`guardian-portal-toggle-${guardianId}`} onClick={() => change(true)}>
      Allow portal access
    </Button>
  );
  // The block button is the main action when it is the only one, and a second one beside "Allow".
  const blockButton = (testId: string) => (
    <Button type="button" size="sm" variant="ghost" disabled={pending} data-testid={testId} onClick={block}>
      Block portal access
    </Button>
  );

  return (
    <>
      {confirmDialog}
      {state === 'blocked' && allowButton}
      {(state === 'active' || state === 'not_started') && blockButton(`guardian-portal-toggle-${guardianId}`)}
      {state === 'not_linked' && (
        <div className="flex items-center gap-1">
          {allowButton}
          {blockButton(`guardian-portal-block-${guardianId}`)}
        </div>
      )}
    </>
  );
}

function UnlinkButton({ studentId, guardianId, name }: { studentId: string; guardianId: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [ask, confirmDialog] = useConfirm();
  return (
    <>
      {confirmDialog}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        data-testid={`guardian-unlink-${guardianId}`}
        onClick={async () => {
          if (!(await ask({ title: `Remove ${name} from this student's guardians?`, description: 'Past messages stay on record.', confirmLabel: 'Remove', destructive: true }))) return;
          startTransition(async () => {
            const r = await unlinkGuardianFromStudent(studentId, guardianId);
            if (r.error) toast.error(r.error);
            else {
              toast.success(`${name} removed.`);
              router.refresh();
            }
          });
        }}
      >
        Remove
      </Button>
    </>
  );
}

type Channel = 'whatsapp' | 'sms' | 'print';

function InvitePanel({ guardianId, phone }: { guardianId: string; phone: string | null }) {
  const [channel, setChannel] = useState<Channel>('whatsapp');
  const [link, setLink] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const onSend = () => {
    startTransition(async () => {
      const result = await sendGuardianPortalInvite(guardianId, channel, { error: null, result: null }, new FormData());
      if (result.error) {
        toast.error(result.error);
        return;
      }
      const r = result.result!;
      setLink(r.link);
      if (channel === 'print') setNote('Print or hand this link to the parent. It works once and expires in 72 hours.');
      else if (r.queued) {
        setNote(`Queued for ${channel === 'sms' ? 'SMS' : 'WhatsApp'} in the message outbox. It goes out when the messaging provider sends the queue. You can also share the link yourself.`);
        toast.success(`Invite queued for ${channel === 'sms' ? 'SMS' : 'WhatsApp'}.`);
      } else setNote('No message could be queued for this guardian. Share this link with the parent yourself.');
    });
  };

  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={channel} onValueChange={(v) => setChannel(v as Channel)}>
          <SelectTrigger aria-label="Invite by" data-testid={`guardian-invite-channel-${guardianId}`} className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="whatsapp">WhatsApp</SelectItem>
            <SelectItem value="sms">SMS</SelectItem>
            <SelectItem value="print">Print slip</SelectItem>
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending || !phone}
          onClick={onSend}
          data-testid={`guardian-invite-send-${guardianId}`}
        >
          {pending ? 'Sending…' : 'Send portal invite'}
        </Button>
        {!phone && <p className="text-xs text-destructive">No phone on file.</p>}
      </div>
      {link && (
        <div className="space-y-1" data-testid={`guardian-invite-result-${guardianId}`}>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
          <p className="select-all break-all rounded border bg-muted p-2 text-xs" data-testid={`guardian-invite-link-${guardianId}`}>
            {link}
          </p>
        </div>
      )}
    </div>
  );
}

export function GuardianList({
  studentId,
  links,
  professions,
  canEditProfession,
  canManagePortal,
  canUnlink = false,
}: {
  studentId: string;
  links: GuardianLink[];
  professions: Option[];
  canEditProfession: boolean;
  canManagePortal: boolean;
  canUnlink?: boolean;
}) {
  if (links.length === 0) {
    return <p className="text-sm text-muted-foreground">No guardians linked yet.</p>;
  }

  return (
    <div className="space-y-2">
      {links.map((l) => {
        const guardian = Array.isArray(l.guardian) ? l.guardian[0] : l.guardian;
        if (!guardian) return null;
        const flags = [
          l.is_primary && 'primary',
          l.receives_billing && 'billing',
          l.may_collect_child ? 'may collect' : 'may NOT collect',
        ].filter(Boolean);
        const portalState: PortalState = l.portal_blocked_at ? 'blocked' : !guardian.auth_user_id ? 'not_started' : l.portal_access ? 'active' : 'not_linked';
        const portalLabel = PORTAL_STATE_LABEL[portalState];

        return (
          <Card key={l.guardian_id} data-testid={`guardian-row-${guardian.name_en}`}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">
                    {guardian.name_en} <span className="text-muted-foreground">({l.relationship})</span>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {guardian.phone_e164 ?? 'no phone'} · {flags.join(', ')}
                    {!canEditProfession && guardian.profession_id && ` · ${professions.find((p) => p.id === guardian.profession_id)?.label ?? ''}`}
                  </p>
                  {canEditProfession && professions.length > 0 && (
                    <ProfessionSelect guardianId={l.guardian_id} value={guardian.profession_id} options={professions} />
                  )}
                </div>
                {canUnlink && <UnlinkButton studentId={studentId} guardianId={l.guardian_id} name={guardian.name_en} />}
                {(portalLabel || canManagePortal) && (
                  <div className="flex flex-col items-end gap-1">
                    {portalLabel && (
                      <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground" data-testid={`guardian-portal-state-${l.guardian_id}`}>
                        {portalLabel}
                      </span>
                    )}
                    {canManagePortal && <PortalAccessButtons studentId={studentId} guardianId={l.guardian_id} state={portalState} />}
                  </div>
                )}
              </div>
              {!guardian.auth_user_id && <InvitePanel guardianId={l.guardian_id} phone={guardian.phone_e164} />}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
