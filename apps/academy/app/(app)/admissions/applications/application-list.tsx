'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  issueOffer,
  respondToOffer,
  joinWaitlist,
  removeFromWaitlist,
  checkChecklistCompleteness,
  setDocumentSubmission,
  uploadAdmissionDocument,
  verifyDocument,
  rejectDocument,
  deleteDocument,
  getDocumentSignedUrl,
  recordAdmissionFeePayment,
  reconcileAdmissionFeePayment,
  waiveAdmissionFee,
  enrolFromOffer,
  extendOffer,
  reinstateOffer,
  rejectApplication,
  withdrawApplication,
  type MissingItem,
} from './actions';
import { OFFER_DECLINE_REASONS, DOC_STATUSES, DOCUMENT_TYPES } from '@/lib/validation/admissions';
import { COUNTER_PAYMENT_MODES, GUARDIAN_RELATIONSHIPS } from '@/lib/validation/common';
import { GUARDIAN_RELATIONSHIP_LABELS, canRejectApplication, canWithdrawApplication } from '@/lib/admissions/labels';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { ConfirmDialog } from '@/components/ui/modal';
import { Field, FieldErrorsForm, FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { formatDatePk } from '@/lib/dates';
import { formatPkr } from '@/lib/format-money';

export type DocumentRow = {
  id: string;
  docType: string;
  status: string;
  rejectReason: string | null;
  bFormNo: string | null;
};

export type PaymentRow = { id: string; amountPaisa: number; mode: string; status: string; consumed: boolean };
export type WaiverRow = { id: string; reason: string; consumed: boolean };
export type SectionOption = { id: string; name: string };

export type ApplicationRow = {
  id: string;
  applicationNo: string | null;
  status: string;
  closeReason: string | null;
  childName: string;
  parentName: string | null;
  className: string;
  offer: {
    id: string;
    status: string;
    expires_at: string;
    admission_fee_amount: number;
    expiry_paused_at: string | null;
    expiry_pause_reason: string | null;
  } | null;
  availableSeats: number | null;
  defaultAdmissionFee: number | null;
  waitlist: { id: string; position: number | null; status: string } | null;
  checklistSnapshot: { doc_type: string; is_mandatory: boolean; min_count: number }[];
  documents: DocumentRow[];
  savedStatuses: Record<string, string>;
  payments: PaymentRow[];
  waivers: WaiverRow[];
  sections: SectionOption[];
};

function ChecklistPanel({ applicationId, docTypes, savedStatuses }: { applicationId: string; docTypes: string[]; savedStatuses: Record<string, string> }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ complete: boolean; missing: MissingItem[] } | null>(null);
  const [docType, setDocType] = useState(docTypes[0] ?? '');
  const [status, setStatus] = useState(savedStatuses[docTypes[0] ?? ''] ?? 'uploaded');
  const [count, setCount] = useState('');
  const [deadline, setDeadline] = useState('');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const onCheck = () => {
    startTransition(async () => {
      const r = await checkChecklistCompleteness(applicationId);
      if (r.error) toast.error(r.error);
      else setResult({ complete: r.complete!, missing: r.missing! });
    });
  };

  const onSave = () => {
    const fd = new FormData();
    fd.set('applicationId', applicationId);
    fd.set('docType', docType);
    fd.set('status', status);
    if (count) fd.set('uploadedCount', count);
    if (deadline) fd.set('promisedDeadline', deadline);
    startTransition(async () => {
      const r = await setDocumentSubmission({ error: null }, fd);
      if (r.error) {
        const rest = fields.take(r);
        if (rest) toast.error(rest);
      } else {
        toast.success('Document status saved.');
        onCheck();
      }
    });
  };

  if (docTypes.length === 0) return null;

  return (
    <div className="mt-2 space-y-2 border-t pt-2" data-testid={`checklist-panel-${applicationId}`}>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCheck}>
          Check checklist
        </Button>
        {result && (
          <span className="text-xs" data-testid={`checklist-result-${applicationId}`}>
            {result.complete
              ? 'Complete'
              : `Incomplete — missing: ${result.missing.map((m) => `${m.doc_type.replace(/_/g, ' ')} (${m.missing})`).join(', ')}`}
          </span>
        )}
      </div>
      <FieldErrorsScope fields={fields}>
        <div className="flex flex-wrap items-end gap-2">
          <Select name="docType" value={docType} onValueChange={(v) => { setDocType(v); setStatus(savedStatuses[v] ?? 'uploaded'); }}>
            <SelectTrigger aria-label="Document type" className="h-8 w-40" data-testid={`checklist-doctype-trigger-${applicationId}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {docTypes.map((d) => (
                <SelectItem key={d} value={d}>
                  {d.replace(/_/g, ' ')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select name="status" value={status} onValueChange={setStatus}>
            <SelectTrigger aria-label="Document status" className="h-8 w-32" data-testid={`checklist-status-trigger-${applicationId}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DOC_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {status === 'uploaded' && (
            <Input aria-label="Count" name="uploadedCount" placeholder="Count" type="number" className="h-8 w-20" value={count} onChange={(e) => setCount(e.target.value)} />
          )}
          {status === 'promised' && (
            <DatePicker aria-label="Deadline" name="promisedDeadline" className="w-40" value={deadline} onChange={setDeadline} placeholder="Deadline" />
          )}
          <Button type="button" size="sm" disabled={pending} onClick={onSave}>
            Save
          </Button>
        </div>
      </FieldErrorsScope>
    </div>
  );
}

function DocumentUploadForm({ applicationId }: { applicationId: string }) {
  const [pending, startTransition] = useTransition();
  const [docType, setDocType] = useState<string>(DOCUMENT_TYPES[0]);
  const [bFormNo, setBFormNo] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const onSubmit = (formData: FormData) => {
    const file = formData.get('file') as File | null;
    if (file && file.size > 5 * 1024 * 1024) {
      setFileError(fields.take({ error: 'Maximum file size 5 MB', fieldErrors: { file: 'Maximum file size 5 MB' } }));
      return;
    }
    setFileError(null);
    formData.set('applicationId', applicationId);
    formData.set('docType', docType);
    if (bFormNo) formData.set('bFormNo', bFormNo);

    startTransition(async () => {
      const result = await uploadAdmissionDocument({ error: null }, formData);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Document uploaded.');
        fields.reset();
        setBFormNo('');
        if (inputRef.current) inputRef.current.value = '';
      }
    });
  };

  return (
    <FieldErrorsForm fields={fields} action={onSubmit} className="flex flex-wrap items-end gap-2" data-testid={`document-upload-form-${applicationId}`}>
      <Select name="docType" value={docType} onValueChange={setDocType}>
        <SelectTrigger aria-label="Document type" className="h-8 w-40" data-testid={`document-doctype-trigger-${applicationId}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DOCUMENT_TYPES.map((d) => (
            <SelectItem key={d} value={d}>
              {d.replace(/_/g, ' ')}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {docType === 'b_form' && (
        <Input aria-label="B-Form number"
          name="bFormNo"
          placeholder="42101-1234567-8"
          className="h-8 w-40"
          value={bFormNo}
          onChange={(e) => setBFormNo(e.target.value)}
          data-testid={`document-bform-no-${applicationId}`}
        />
      )}
      <Field>
        <input aria-label="Document file"
          ref={inputRef}
          name="file"
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          className="h-8 text-xs"
          data-testid={`document-file-input-${applicationId}`}
        />
      </Field>
      <Button type="submit" size="sm" disabled={pending} data-testid={`document-upload-submit-${applicationId}`}>
        {pending ? 'Uploading…' : 'Upload'}
      </Button>
      {fileError && <p className="w-full text-xs text-destructive">{fileError}</p>}
    </FieldErrorsForm>
  );
}

function DocumentRejectControl({ documentId }: { documentId: string }) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);

  const onReject = () => {
    const fd = new FormData();
    fd.set('documentId', documentId);
    fd.set('reason', reason);
    startTransition(async () => {
      const result = await rejectDocument({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Document rejected.');
        setOpen(false);
        setReason('');
      }
    });
  };

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        Reject
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <Input aria-label="Reason"
        placeholder="Reason"
        className="h-7 w-32"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        data-testid={`document-reject-reason-${documentId}`}
      />
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={onReject} data-testid={`document-reject-submit-${documentId}`}>
        Confirm
      </Button>
    </div>
  );
}

function DocumentsPanel({ applicationId, documents }: { applicationId: string; documents: DocumentRow[] }) {
  const [pending, startTransition] = useTransition();
  const [previewUrl, setPreviewUrl] = useState<Record<string, string>>({});
  const [documentToDelete, setDocumentToDelete] = useState<DocumentRow | null>(null);

  const onVerify = (documentId: string) => {
    startTransition(async () => {
      const result = await verifyDocument(documentId);
      if (result.error) toast.error(result.error);
      else toast.success('Document verified.');
    });
  };

  const confirmDelete = () => {
    if (!documentToDelete) return;
    startTransition(async () => {
      const result = await deleteDocument(documentToDelete.id);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Document deleted.');
        setDocumentToDelete(null);
      }
    });
  };

  const onPreview = (documentId: string) => {
    startTransition(async () => {
      const result = await getDocumentSignedUrl(documentId);
      if (result.error) toast.error(result.error);
      else if (result.url) setPreviewUrl((p) => ({ ...p, [documentId]: result.url! }));
    });
  };

  return (
    <div className="mt-2 space-y-2 border-t pt-2" data-testid={`documents-panel-${applicationId}`}>
      <DocumentUploadForm applicationId={applicationId} />
      {documents.length > 0 && (
        <ul className="space-y-1 text-xs">
          {documents.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-2" data-testid={`document-row-${d.id}`}>
              <span className="w-32 shrink-0">{d.docType.replace(/_/g, ' ')}</span>
              <span data-testid={`document-status-${d.id}`}>{d.status}</span>
              {d.status === 'rejected' && d.rejectReason && <span className="text-muted-foreground">({d.rejectReason})</span>}
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => onPreview(d.id)}>
                Preview
              </Button>
              {previewUrl[d.id] && (
                <a href={previewUrl[d.id]} target="_blank" rel="noreferrer" className="text-info underline" data-testid={`document-preview-link-${d.id}`}>
                  Open
                </a>
              )}
              {d.status !== 'verified' && (
                <Button type="button" size="sm" disabled={pending} onClick={() => onVerify(d.id)}>
                  Verify
                </Button>
              )}
              {d.status !== 'rejected' && <DocumentRejectControl documentId={d.id} />}
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setDocumentToDelete(d)} data-testid={`document-delete-${d.id}`}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(documentToDelete)}
        onClose={() => setDocumentToDelete(null)}
        onConfirm={confirmDelete}
        title="Delete Application Document"
        description={
          documentToDelete
            ? `Are you sure you want to delete this ${documentToDelete.docType.replace(/_/g, ' ')} document? This cannot be undone.`
            : undefined
        }
        confirmLabel={pending ? 'Deleting…' : 'Delete Document'}
        destructive
        pending={pending}
      />
    </div>
  );
}

function JoinWaitlistButton({ applicationId }: { applicationId: string }) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    startTransition(async () => {
      const result = await joinWaitlist(applicationId);
      if (result.error) toast.error(result.error);
      else toast.success('Added to the waitlist.');
    });
  };

  return (
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClick}>
      {pending ? 'Adding…' : 'Join waitlist'}
    </Button>
  );
}

function WaitlistBadge({ waitlist }: { waitlist: { id: string; position: number | null; status: string } }) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');

  const onRemove = () => {
    if (!reason.trim()) {
      toast.error('Enter a reason for removing this applicant.');
      return;
    }
    startTransition(async () => {
      const result = await removeFromWaitlist(waitlist.id, reason);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Removed from the waitlist.');
        setReason('');
      }
    });
  };

  if (waitlist.status === 'offer_pending') {
    return (
      <span className="text-xs text-muted-foreground" data-testid={`waitlist-status-${waitlist.id}`}>
        Promoted — ready for an offer
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2" data-testid={`waitlist-status-${waitlist.id}`}>
      <span className="text-xs text-muted-foreground">Waitlist position {waitlist.position}</span>
      <Input aria-label="Removal reason"
        placeholder="Removal reason"
        className="h-8 w-40"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onRemove}>
        Remove
      </Button>
    </div>
  );
}

function IssueOfferForm({
  applicationId,
  availableSeats,
  defaultFee,
}: {
  applicationId: string;
  availableSeats: number;
  defaultFee: number | null;
}) {
  const [pending, startTransition] = useTransition();
  const [fee, setFee] = useState(defaultFee !== null ? String(defaultFee) : '');

  const onClick = () => {
    const amount = Number(fee);
    if (!fee || !(amount > 0)) {
      toast.error('Enter a fee amount.');
      return;
    }
    const fd = new FormData();
    fd.set('feeAmount', fee);
    startTransition(async () => {
      const result = await issueOffer(applicationId, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Offer issued.');
        setFee('');
      }
    });
  };

  return (
    <div className="flex items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor={`fee-${applicationId}`}>Admission fee</Label>
        <Input
          id={`fee-${applicationId}`}
          type="number"
          step="0.01"
          placeholder="PKR"
          className="w-28"
          value={fee}
          onChange={(e) => setFee(e.target.value)}
        />
      </div>
      <Button type="button" size="sm" disabled={pending || availableSeats <= 0} onClick={onClick}>
        {availableSeats <= 0 ? 'No seats' : pending ? 'Issuing…' : 'Issue offer'}
      </Button>
    </div>
  );
}

function AcceptButton({ offerId }: { offerId: string }) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    const fd = new FormData();
    fd.set('offerId', offerId);
    fd.set('response', 'accepted');
    startTransition(async () => {
      const result = await respondToOffer({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else toast.success('Offer accepted.');
    });
  };

  return (
    <Button type="button" size="sm" disabled={pending} onClick={onClick}>
      Accept
    </Button>
  );
}

function DeclineControl({ offerId }: { offerId: string }) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');

  const onClick = () => {
    if (!reason) {
      toast.error('Choose a decline reason.');
      return;
    }
    const fd = new FormData();
    fd.set('offerId', offerId);
    fd.set('response', 'declined');
    fd.set('declineReason', reason);
    startTransition(async () => {
      const result = await respondToOffer({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else toast.success('Offer declined.');
    });
  };

  return (
    <div className="flex items-center gap-1">
      <Select value={reason} onValueChange={setReason}>
        <SelectTrigger aria-label="Reason for declining" className="h-9 w-40" data-testid={`decline-reason-trigger-${offerId}`}>
          <SelectValue placeholder="Reason" />
        </SelectTrigger>
        <SelectContent>
          {OFFER_DECLINE_REASONS.map((r) => (
            <SelectItem key={r} value={r}>
              {r.replace(/_/g, ' ')}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={onClick}>
        Decline
      </Button>
    </div>
  );
}

function RecordPaymentForm({ offerId }: { offerId: string }) {
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<(typeof COUNTER_PAYMENT_MODES)[number]>('cash');
  const [referenceNo, setReferenceNo] = useState('');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const onSubmit = () => {
    const fd = new FormData();
    fd.set('offerId', offerId);
    fd.set('amountRupees', amount);
    fd.set('mode', mode);
    if (referenceNo) fd.set('referenceNo', referenceNo);
    startTransition(async () => {
      const result = await recordAdmissionFeePayment({ error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Payment recorded.');
        fields.reset();
        setAmount('');
        setReferenceNo('');
      }
    });
  };

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-end gap-2" data-testid={`record-payment-form-${offerId}`}>
        <div className="space-y-1">
          <Label htmlFor={`payment-amount-${offerId}`}>Amount (PKR)</Label>
          <Input
            id={`payment-amount-${offerId}`}
            name="amountRupees"
            type="number"
            step="0.01"
            className="h-8 w-28"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid={`payment-amount-${offerId}`}
          />
        </div>
        <Select name="mode" value={mode} onValueChange={(v) => setMode(v as (typeof COUNTER_PAYMENT_MODES)[number])}>
          <SelectTrigger aria-label="Payment mode" className="h-8 w-32" data-testid={`payment-mode-trigger-${offerId}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNTER_PAYMENT_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {m.replace(/_/g, ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input aria-label="Reference no."
          name="referenceNo"
          placeholder="Reference no."
          className="h-8 w-32"
          value={referenceNo}
          onChange={(e) => setReferenceNo(e.target.value)}
        />
        <Button type="button" size="sm" disabled={pending} onClick={onSubmit} data-testid={`record-payment-submit-${offerId}`}>
          Record payment
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

function ReconcileButton({ paymentId }: { paymentId: string }) {
  const [pending, startTransition] = useTransition();

  const onClick = () => {
    startTransition(async () => {
      const result = await reconcileAdmissionFeePayment(paymentId);
      if (result.error) toast.error(result.error);
      else toast.success('Payment reconciled.');
    });
  };

  return (
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClick} data-testid={`reconcile-payment-${paymentId}`}>
      Reconcile
    </Button>
  );
}

function WaiveFeeForm({ offerId }: { offerId: string }) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);

  const onSubmit = () => {
    const fd = new FormData();
    fd.set('offerId', offerId);
    fd.set('reason', reason);
    startTransition(async () => {
      const result = await waiveAdmissionFee({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Fee waived.');
        setOpen(false);
        setReason('');
      }
    });
  };

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`waive-fee-open-${offerId}`}>
        Waive fee
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <Input aria-label="Waiver reason (min 10 chars)"
        placeholder="Waiver reason (min 10 chars)"
        className="h-8 w-56"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        data-testid={`waive-fee-reason-${offerId}`}
      />
      <Button type="button" size="sm" disabled={pending} onClick={onSubmit} data-testid={`waive-fee-submit-${offerId}`}>
        Confirm waiver
      </Button>
    </div>
  );
}

function EnrolForm({
  offerId,
  sections,
  fundingOptions,
  isFullyCovered,
  parentName,
}: {
  offerId: string;
  sections: SectionOption[];
  fundingOptions: { value: string; label: string }[];
  isFullyCovered?: boolean;
  parentName: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '');
  const [gender, setGender] = useState<'male' | 'female' | 'other' | ''>('');
  // Who the parent on the enquiry is to the child. The father's name on the student's record comes
  // from here, so it is not left empty to be typed on the profile later.
  const [relationship, setRelationship] = useState<(typeof GUARDIAN_RELATIONSHIPS)[number]>('father');
  const [fatherName, setFatherName] = useState('');
  const [funding, setFunding] = useState(fundingOptions[0]?.value ?? '');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  useEffect(() => {
    if (!funding && fundingOptions.length > 0) {
      setFunding(fundingOptions[0]!.value);
    }
  }, [fundingOptions, funding]);

  const onSubmit = () => {
    const selectedFunding = funding || fundingOptions[0]?.value;
    if (!selectedFunding) {
      const rest = fields.take({ error: 'Record a payment or waive the fee before enrolling.', fieldErrors: { paymentId: 'Record a payment or waive the fee before enrolling.' } });
      if (rest) toast.error(rest);
      return;
    }
    if (!gender) {
      const rest = fields.take({ error: "Choose the student's gender.", fieldErrors: { gender: "Choose the student's gender." } });
      if (rest) toast.error(rest);
      return;
    }
    if (relationship !== 'father' && !fatherName.trim()) {
      const rest = fields.take({ error: "Enter the father's name.", fieldErrors: { fatherNameEn: "Enter the father's name." } });
      if (rest) toast.error(rest);
      return;
    }
    const [kind, ...idParts] = selectedFunding.split(':');
    const id = idParts.join(':');
    const fd = new FormData();
    fd.set('offerId', offerId);
    fd.set('sectionId', sectionId);
    fd.set('gender', gender);
    fd.set('guardianRelationship', relationship);
    if (relationship !== 'father') fd.set('fatherNameEn', fatherName);
    if (kind === 'payment') fd.set('paymentId', id);
    else fd.set('waiverId', id);
    startTransition(async () => {
      const result = await enrolFromOffer({ error: null, grNumber: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else toast.success(`Enrolled — GR ${result.grNumber}.`);
    });
  };

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-end gap-2 border-t pt-2" data-testid={`enrol-form-${offerId}`}>
        <Select name="sectionId" value={sectionId} onValueChange={setSectionId}>
          <SelectTrigger aria-label="Section" className="h-8 w-32" data-testid={`enrol-section-trigger-${offerId}`}>
            <SelectValue placeholder="Section" />
          </SelectTrigger>
          <SelectContent>
            {sections.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                Section {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select name="gender" value={gender || undefined} onValueChange={(v) => setGender(v as 'male' | 'female' | 'other')}>
          <SelectTrigger className="h-8 w-24" aria-label="Gender" data-testid={`enrol-gender-trigger-${offerId}`}>
            <SelectValue placeholder="Gender" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="male">Male</SelectItem>
            <SelectItem value="female">Female</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>{parentName ? `${parentName} is the child's` : "The parent is the child's"}</span>
          <Select name="guardianRelationship" value={relationship} onValueChange={(v) => setRelationship(v as (typeof GUARDIAN_RELATIONSHIPS)[number])}>
            <SelectTrigger className="h-8 w-36" aria-label="Relationship to the child" data-testid={`enrol-relationship-trigger-${offerId}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GUARDIAN_RELATIONSHIPS.map((r) => (
                <SelectItem key={r} value={r}>
                  {GUARDIAN_RELATIONSHIP_LABELS[r] ?? r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {relationship !== 'father' && (
          <Input
            name="fatherNameEn"
            placeholder="Father's name"
            aria-label="Father's name"
            className="h-8 w-44"
            value={fatherName}
            onChange={(e) => setFatherName(e.target.value)}
            data-testid={`enrol-father-name-${offerId}`}
          />
        )}
        {/* The payment or waiver it is paid with: its message comes back under paymentId. */}
        <Select name="paymentId" value={funding || fundingOptions[0]?.value || ''} onValueChange={setFunding}>
          <SelectTrigger aria-label="Fee funding" className="h-8 w-56" data-testid={`enrol-funding-trigger-${offerId}`}>
            <SelectValue placeholder="Fund with…" />
          </SelectTrigger>
          <SelectContent>
            {fundingOptions.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          disabled={pending || !sectionId || (!funding && fundingOptions.length === 0)}
          onClick={onSubmit}
          className={cn(isFullyCovered && 'bg-success hover:bg-success/90 text-success-foreground shadow-sm')}
          data-testid={`enrol-submit-${offerId}`}
        >
          {pending ? 'Enrolling…' : 'Enrol'}
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

function EnrolmentPanel({
  applicationId,
  offer,
  payments,
  waivers,
  sections,
  enrolled,
  parentName,
}: {
  applicationId: string;
  offer: NonNullable<ApplicationRow['offer']>;
  payments: PaymentRow[];
  waivers: WaiverRow[];
  sections: SectionOption[];
  enrolled: boolean;
  parentName: string | null;
}) {
  const feeRupees = (offer.admission_fee_amount).toLocaleString('en-PK');
  const totalReconciledRupees = payments
    .filter((p) => p.status === 'reconciled')
    .reduce((sum, p) => sum + p.amountPaisa / 100, 0);
  const isFullyCovered = totalReconciledRupees >= offer.admission_fee_amount || waivers.length > 0;

  const fundingOptions = [
    ...payments
      .filter((p) => !p.consumed && p.status === 'reconciled')
      .map((p) => ({ value: `payment:${p.id}`, label: `Payment ${formatPkr(p.amountPaisa)} (${p.mode}, reconciled)` })),
    ...payments
      .filter((p) => !p.consumed && p.status !== 'reconciled')
      .map((p) => ({ value: `payment:${p.id}`, label: `Payment ${formatPkr(p.amountPaisa)} (${p.mode}, ${p.status})` })),
    ...waivers.filter((w) => !w.consumed).map((w) => ({ value: `waiver:${w.id}`, label: `Waiver — ${w.reason}` })),
  ];

  return (
    <div className="mt-2 space-y-2 border-t pt-2" data-testid={`enrolment-panel-${applicationId}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">Admission fee: PKR {feeRupees}</p>
        {isFullyCovered ? (
          <span className="inline-flex items-center gap-1 rounded bg-success-muted px-2 py-0.5 text-xs font-semibold text-success">
            ✓ Fee Covered ({totalReconciledRupees >= offer.admission_fee_amount ? `Paid ${formatPkr(totalReconciledRupees * 100)}` : 'Waived'})
          </span>
        ) : (
          <span className="text-xs text-warning">
            Outstanding: {formatPkr(Math.max(0, offer.admission_fee_amount - totalReconciledRupees) * 100)}
          </span>
        )}
      </div>
      {offer.expiry_paused_at && (
        <p className="text-xs text-warning" data-testid={`offer-paused-${offer.id}`}>
          Expiry paused — {offer.expiry_pause_reason}
        </p>
      )}
      {payments.length > 0 && (
        <ul className="space-y-1 text-xs">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center gap-2" data-testid={`payment-row-${p.id}`}>
              <span>
                {formatPkr(p.amountPaisa)} · {p.mode} ·{' '}
                <span data-testid={`payment-status-${p.id}`}>{p.status}</span>
                {p.consumed && ' · used'}
              </span>
              {p.status === 'provisional' && !p.consumed && <ReconcileButton paymentId={p.id} />}
            </li>
          ))}
        </ul>
      )}
      {/* Once the student is enrolled the fee is settled and consumed: taking another payment, waiving
          it or enrolling again would only invite a refusal, so the controls go away. */}
      {!enrolled && (
        <>
          {/* A fully covered fee takes no further payment or waiver: a second one would be taken in error. */}
          {!isFullyCovered && (
            <div className="flex flex-wrap items-center gap-2">
              <RecordPaymentForm offerId={offer.id} />
              <WaiveFeeForm offerId={offer.id} />
            </div>
          )}
          <EnrolForm offerId={offer.id} sections={sections} fundingOptions={fundingOptions} isFullyCovered={isFullyCovered} parentName={parentName} />
        </>
      )}
    </div>
  );
}

function ExtendOfferControl({ offerId }: { offerId: string }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();
  if (!open) {
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid={`extend-offer-${offerId}`}>
        Extend
      </Button>
    );
  }
  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-center gap-1">
        <DatePicker name="newExpiry" value={date} onChange={setDate} aria-label="New expiry date" className="w-44" />
        <Field>
          <input name="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason for extension" maxLength={200} className="h-9 w-40 rounded-md border bg-background px-2 text-sm" />
        </Field>
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const r = await extendOffer(offerId, date, reason);
              if (r.error) {
                const rest = fields.take(r);
                if (rest) toast.error(rest);
              } else {
                toast.success('Offer extended.');
                setOpen(false);
              }
            })
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

function ReinstateOfferButton({ offerId }: { offerId: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      data-testid={`reinstate-offer-${offerId}`}
      onClick={() =>
        startTransition(async () => {
          const r = await reinstateOffer(offerId);
          if (r.error) toast.error(r.error);
          else toast.success('Offer reinstated for 7 days.');
        })
      }
    >
      {pending ? 'Reinstating…' : 'Reinstate lapsed offer'}
    </Button>
  );
}

// Audit ACAD-13: an application that will not go ahead is closed here, with the reason, instead of
// staying "submitted" for good. Reject is the school's decision and is offered until an offer is
// made; withdraw is the family's and is offered until the child is enrolled.
function CloseApplicationControl({
  applicationId,
  applicationNo,
  status,
  hasOffer,
}: {
  applicationId: string;
  applicationNo: string | null;
  status: string;
  hasOffer: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<'reject' | 'withdraw' | null>(null);
  const [reason, setReason] = useState('');
  const canReject = canRejectApplication(status);
  const canWithdraw = canWithdrawApplication(status);
  if (!canReject && !canWithdraw) return null;

  const cancel = () => {
    setMode(null);
    setReason('');
  };

  const onConfirm = () => {
    if (reason.trim().length < 3) {
      toast.error('Give a reason.');
      return;
    }
    startTransition(async () => {
      const result = mode === 'reject' ? await rejectApplication(applicationId, reason) : await withdrawApplication(applicationId, reason);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (mode === 'reject') toast.success('Application rejected.');
      else if (result.feeReceivedRupees > 0)
        toast.success(
          `Application withdrawn. ${formatPkr(result.feeReceivedRupees * 100)} admission fee was already received: settle it with the family.`
        );
      else toast.success('Application withdrawn.');
      cancel();
    });
  };

  if (!mode) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
        {canReject && (
          <Button type="button" size="sm" variant="outline" onClick={() => setMode('reject')} data-testid={`reject-application-${applicationNo}`}>
            Reject
          </Button>
        )}
        {canWithdraw && (
          <Button type="button" size="sm" variant="outline" onClick={() => setMode('withdraw')} data-testid={`withdraw-application-${applicationNo}`}>
            Withdraw
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {canReject ? "Reject is the school's decision; withdraw is the family's." : 'Use withdraw if the family is no longer coming.'}
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2" data-testid={`close-application-form-${applicationNo}`}>
      <Input
        placeholder={mode === 'reject' ? 'Reason for rejecting' : 'Reason the family gave'}
        aria-label={mode === 'reject' ? 'Reason for rejecting' : 'Reason the family gave'}
        className="h-8 w-64"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        autoFocus
        data-testid={`close-application-reason-${applicationNo}`}
      />
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={onConfirm} data-testid={`close-application-confirm-${applicationNo}`}>
        {pending ? 'Saving…' : mode === 'reject' ? 'Reject application' : 'Withdraw application'}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={cancel}>
        Cancel
      </Button>
      {mode === 'withdraw' && hasOffer && <span className="text-xs text-muted-foreground">The offer is closed and its seat is released.</span>}
    </div>
  );
}

export function ApplicationList({ applications }: { applications: ApplicationRow[] }) {
  if (applications.length === 0) {
    return <p className="text-sm text-muted-foreground">No applications yet.</p>;
  }

  return (
    <div className="space-y-2">
      {applications.map((a) => (
        <Card key={a.id} data-testid={`application-row-${a.applicationNo}`}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium">
                  {a.childName} <span className="text-muted-foreground">({a.applicationNo})</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {a.className} · <span data-testid={`application-status-${a.applicationNo}`}>{a.status}</span>
                  {a.offer && a.offer.status === 'issued' && ` · offer expires ${formatDatePk(a.offer.expires_at)}`}
                </p>
                {a.closeReason && (
                  <p className="text-xs text-muted-foreground" data-testid={`application-close-reason-${a.applicationNo}`}>
                    Reason: {a.closeReason}
                  </p>
                )}
              </div>
              {a.offer && a.offer.status === 'issued' ? (
                <div className="flex items-center gap-2">
                  <AcceptButton offerId={a.offer.id} />
                  <DeclineControl offerId={a.offer.id} />
                  <ExtendOfferControl offerId={a.offer.id} />
                </div>
              ) : a.offer && a.offer.status === 'lapsed' ? (
                <ReinstateOfferButton offerId={a.offer.id} />
              ) : a.waitlist?.status === 'offer_pending' && !a.offer ? (
                <div className="flex items-center gap-3">
                  <WaitlistBadge waitlist={a.waitlist} />
                  <IssueOfferForm applicationId={a.id} availableSeats={1} defaultFee={a.defaultAdmissionFee} />
                </div>
              ) : a.waitlist ? (
                <WaitlistBadge waitlist={a.waitlist} />
              ) : (
                !a.offer &&
                a.availableSeats !== null && (
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground" data-testid={`available-seats-${a.applicationNo}`}>
                      {a.availableSeats} seat(s) left
                    </span>
                    {a.availableSeats > 0 ? (
                      <IssueOfferForm applicationId={a.id} availableSeats={a.availableSeats} defaultFee={a.defaultAdmissionFee} />
                    ) : (
                      <JoinWaitlistButton applicationId={a.id} />
                    )}
                  </div>
                )
              )}
            </div>
            <ChecklistPanel applicationId={a.id} docTypes={a.checklistSnapshot.map((d) => d.doc_type)} savedStatuses={a.savedStatuses} />
            <DocumentsPanel applicationId={a.id} documents={a.documents} />
            {a.offer && a.offer.status === 'accepted' && (
              <EnrolmentPanel
                applicationId={a.id}
                offer={a.offer}
                payments={a.payments}
                waivers={a.waivers}
                sections={a.sections}
                enrolled={a.status === 'enrolled'}
                parentName={a.parentName}
              />
            )}
            {a.status === 'withdrawn' && a.payments.length > 0 && (
              <p className="mt-2 border-t pt-2 text-xs text-warning" data-testid={`withdrawn-fee-${a.applicationNo}`}>
                {formatPkr(a.payments.reduce((sum, p) => sum + p.amountPaisa, 0))} admission fee was received before the
                withdrawal. It is still in the accounts as received: settle it with the family.
              </p>
            )}
            <CloseApplicationControl applicationId={a.id} applicationNo={a.applicationNo} status={a.status} hasOffer={a.offer !== null} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
