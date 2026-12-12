'use client';

import * as React from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Zap,
  UserCheck,
  Building2,
  Plus,
  ArrowRight,
  CheckCircle2,
  RotateCcw,
  Printer,
  Receipt,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DatePicker } from '@/components/ui/date-picker';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldError, FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { quickAdmission } from '@/app/(app)/admissions/applications/actions';
import { loadWalkInChecklist, type WalkInChecklistItem } from './actions';
import { GUARDIAN_RELATIONSHIPS } from '@/lib/validation/common';
import {
  DOCUMENTS_DUE_DEFAULT_DAYS,
  DOCUMENTS_DUE_MAX_DAYS,
  GUARDIAN_RELATIONSHIP_LABELS,
  documentTypeLabel,
  pkDateInDays,
} from '@/lib/admissions/labels';
import { PrintableReceiptModal } from '@/components/admissions/printable-receipt-modal';
import { formatDatePk, formatDateTimePk, todayPk } from '@/lib/dates';
import { admissionFeeKey } from '@/lib/admissions/admission-fee-defaults';
import { LatestOnly } from '@/components/ui/list-controls';

export interface WalkInFormProps {
  campuses: { id: string; name: string; code: string }[];
  sessions: { id: string; name: string; campus_id: string | null }[];
  classLevels: { id: string; name_en: string; code: string }[];
  sections: { id: string; class_level_id: string; campus_id: string; session_id: string; name: string }[];
  admissionFeeDefaults: Record<string, number>;
  /** How many students were admitted today in all; `recentAdmissions` holds the latest seven. */
  admittedToday?: number;
  recentAdmissions: {
    id: string;
    gr_number: string;
    name_en: string;
    created_at: string;
  }[];
}

export function WalkInForm({
  campuses,
  sessions,
  classLevels,
  sections: initialSections,
  admissionFeeDefaults,
  recentAdmissions,
  admittedToday = recentAdmissions.length,
}: WalkInFormProps) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const allSections = initialSections;

  // Form states
  const [campusId, setCampusId] = React.useState(campuses[0]?.id ?? '');
  // Each campus runs its own sessions, often with the same name ("2026-27"): offer only this campus's,
  // current first, or the class list comes up empty for a session the campus doesn't run.
  const sessionsFor = (id: string) => sessions.filter((s) => s.campus_id === null || s.campus_id === id);
  const campusSessions = sessionsFor(campusId);
  const [sessionId, setSessionId] = React.useState(sessionsFor(campuses[0]?.id ?? '')[0]?.id ?? '');
  const changeCampus = (id: string) => {
    setCampusId(id);
    setSessionId(sessionsFor(id)[0]?.id ?? '');
  };
  const [classLevelId, setClassLevelId] = React.useState(
    () =>
      classLevels.find((c) => initialSections.some((x) => x.class_level_id === c.id && x.campus_id === campusId && x.session_id === sessionId))?.id ??
      classLevels[0]?.id ??
      '',
  );
  const [sectionId, setSectionId] = React.useState('');
  const [childName, setChildName] = React.useState('');
  const [dob, setDob] = React.useState('');
  const [gender, setGender] = React.useState<'male' | 'female' | 'other' | ''>('');
  const [parentName, setParentName] = React.useState('');
  // Who the adult at the desk is to the child. When it is the father, his name is the father's name
  // on the student's record; anyone else is asked for it, so it is not typed again on a later screen.
  const [relationship, setRelationship] = React.useState<(typeof GUARDIAN_RELATIONSHIPS)[number]>('father');
  const [fatherName, setFatherName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  // The documents this class asks for, and the ones the officer actually saw today. Nothing is ticked
  // to begin with: the record says "verified" only for a document someone looked at.
  const [checklist, setChecklist] = React.useState<WalkInChecklistItem[]>([]);
  const [docsSeen, setDocsSeen] = React.useState<string[]>([]);
  const [docsDue, setDocsDue] = React.useState(() => pkDateInDays(DOCUMENTS_DUE_DEFAULT_DAYS));
  const [bFormNo, setBFormNo] = React.useState('');
  const [admissionFee, setAdmissionFee] = React.useState('');
  const [paymentMode, setPaymentMode] = React.useState('cash');
  const [paymentReference, setPaymentReference] = React.useState('');

  // Successful admission record
  const [admittedRecord, setAdmittedRecord] = React.useState<{
    grNumber: string;
    studentId: string;
    applicationNo: string;
    receiptNo: string;
    name: string;
    className: string;
    sectionName: string;
    fee: number;
    mode: string;
    outstandingDocs: string[];
    docsDue: string;
  } | null>(null);

  // Printable receipt modal state
  const [receiptModalOpen, setReceiptModalOpen] = React.useState(false);
  // Each problem goes under its own field (audit UX-08); the rest stays in the toast.
  const fields = useFieldErrors();

  // Available sections filtered by campus, session, and class
  const availableSections = React.useMemo(() => {
    return allSections.filter(
      (s) =>
        (!campusId || s.campus_id === campusId) &&
        (!sessionId || s.session_id === sessionId) &&
        (!classLevelId || s.class_level_id === classLevelId)
    );
  }, [allSections, campusId, sessionId, classLevelId]);

  // Auto-select section when list changes
  React.useEffect(() => {
    if (availableSections.length > 0) {
      if (!sectionId || !availableSections.some((s) => s.id === sectionId)) {
        setSectionId(availableSections[0]!.id);
      }
    } else {
      setSectionId('');
    }
  }, [availableSections, sectionId]);

  // The fee follows the published fee structure's ADMISSION line for the chosen class; staff can still edit it.
  React.useEffect(() => {
    const fee = admissionFeeDefaults[admissionFeeKey(campusId, sessionId, classLevelId)];
    setAdmissionFee(fee !== undefined ? String(fee) : '');
  }, [admissionFeeDefaults, campusId, sessionId, classLevelId]);

  // The checklist depends on the campus and the class; a new one starts with nothing ticked.
  React.useEffect(() => {
    let stale = false;
    setChecklist([]);
    setDocsSeen([]);
    if (!campusId || !classLevelId) return;
    loadWalkInChecklist(campusId, classLevelId).then((res) => {
      if (stale) return;
      if (res.error) toast.error(res.error);
      setChecklist(res.items);
    });
    return () => {
      stale = true;
    };
  }, [campusId, classLevelId]);

  const outstandingDocs = checklist.filter((d) => d.isMandatory && !docsSeen.includes(d.docType)).map((d) => d.docType);
  const needsFatherName = relationship !== 'father';

  const selectedClass = classLevels.find((c) => c.id === classLevelId);
  const selectedSection = availableSections.find((s) => s.id === sectionId);
  const selectedCampus = campuses.find((c) => c.id === campusId);
  const selectedSession = sessions.find((s) => s.id === sessionId);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!gender) {
      const rest = fields.take({ error: "Choose the child's gender.", fieldErrors: { gender: "Choose the child's gender." } });
      if (rest) toast.error(rest);
      return;
    }
    if (needsFatherName && !fatherName.trim()) {
      const rest = fields.take({ error: "Enter the father's name.", fieldErrors: { fatherNameEn: "Enter the father's name." } });
      if (rest) toast.error(rest);
      return;
    }
    if (outstandingDocs.length > 0 && !docsDue) {
      const rest = fields.take({ error: 'Choose the date the remaining documents are due.', fieldErrors: { documentsDue: 'Choose the date the remaining documents are due.' } });
      if (rest) toast.error(rest);
      return;
    }
    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('sessionId', sessionId);
    fd.set('classLevelId', classLevelId);
    fd.set('sectionId', sectionId);
    fd.set('childName', childName);
    fd.set('dob', dob);
    fd.set('gender', gender);
    fd.set('parentName', parentName);
    fd.set('guardianRelationship', relationship);
    if (needsFatherName) fd.set('fatherNameEn', fatherName);
    fd.set('phone', phone);
    fd.set('bFormNo', bFormNo);
    for (const d of docsSeen) fd.append('documentsSeen', d);
    if (outstandingDocs.length > 0) fd.set('documentsDue', docsDue);
    fd.set('admissionFee', admissionFee);
    fd.set('paymentMode', paymentMode);
    if (paymentMode !== 'cash') fd.set('paymentReference', paymentReference);

    startTransition(async () => {
      const res = await quickAdmission(
        { error: null, grNumber: null, studentId: null, applicationNo: null, receiptNo: null },
        fd
      );
      if (res.error) {
        const rest = fields.take(res);
        if (rest) toast.error(rest);
      } else {
        toast.success(`Enrolled! GR: ${res.grNumber} · Receipt: ${res.receiptNo}`);
        setAdmittedRecord({
          grNumber: res.grNumber ?? '',
          studentId: res.studentId ?? '',
          applicationNo: res.applicationNo ?? '',
          receiptNo: res.receiptNo ?? '',
          name: childName,
          className: selectedClass?.name_en ?? '',
          sectionName: selectedSection?.name ?? '',
          fee: Number(admissionFee) || 0,
          mode: paymentMode,
          outstandingDocs,
          docsDue,
        });
        router.refresh();
      }
    });
  };

  const handleResetForNext = () => {
    setAdmittedRecord(null);
    fields.reset();
    setChildName('');
    setDob('');
    setGender('');
    setParentName('');
    setRelationship('father');
    setFatherName('');
    setPhone('');
    setBFormNo('');
    setPaymentReference('');
    setDocsSeen([]);
    setDocsDue(pkDateInDays(DOCUMENTS_DUE_DEFAULT_DAYS));
  };



  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Minimal Context */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b pb-3">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-primary flex items-center justify-center text-primary-foreground shadow-sm shrink-0">
            <Zap className="h-5 w-5 fill-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">Walk-in Admission Desk</h1>
              <Badge variant="outline" className="text-[11px] font-normal border-primary/30 text-primary ">
                Counter POS
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Direct spot enrolment: generates official GR#, auto-reconciles payment, and creates student record.
            </p>
          </div>
        </div>

        {/* Compact Campus & Session Selector */}
        <div className="flex items-center gap-2">
          <Select value={campusId} onValueChange={changeCampus}>
            <SelectTrigger aria-label="Campus" className="h-8 text-xs w-[180px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {campuses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sessionId} onValueChange={setSessionId}>
            <SelectTrigger aria-label="Session" className="h-8 text-xs w-[140px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {campusSessions.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Link
            href="/admissions/enquiries"
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 border px-2.5 py-1 rounded-md hover:bg-muted transition-colors shrink-0"
          >
            <span>Enquiries</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {/* Success banner if just admitted */}
      {admittedRecord && (
        <Card className="border-success/30 bg-success-muted/70 shadow-sm animate-in fade-in-50 zoom-in-95">
          <CardContent className="p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-success-muted flex items-center justify-center shrink-0 text-success">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-success text-base">
                      {admittedRecord.name} Admitted Successfully!
                    </h3>
                    <Badge className="bg-success text-success-foreground hover:bg-success/90 font-mono text-xs">
                      GR: {admittedRecord.grNumber}
                    </Badge>
                  </div>
                  <p className="text-xs text-success mt-0.5">
                    Placed in <strong>{admittedRecord.className} · Section {admittedRecord.sectionName}</strong> · Receipt: <span className="font-mono">{admittedRecord.receiptNo}</span>
                    {admittedRecord.mode === 'cash' ? ' (cash received)' : ' (pending bank clearance)'}
                  </p>
                  {admittedRecord.outstandingDocs.length > 0 && (
                    <p className="text-xs text-foreground mt-0.5" data-testid="walkin-outstanding-docs">
                      Still to bring by {formatDatePk(admittedRecord.docsDue)}: {admittedRecord.outstandingDocs.map(documentTypeLabel).join(', ')}. A
                      follow-up call is in the diary for that day.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-center">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReceiptModalOpen(true)}
                  className="gap-1.5 border-success text-success hover:bg-success-muted"
                  data-testid="print-receipt-btn"
                >
                  <Printer className="h-4 w-4" />
                  Print Fee Receipt
                </Button>

                {admittedRecord.studentId && (
                  <Button size="sm" asChild variant="outline" className="gap-1 border-success/30 hover:bg-success-muted ">
                    <Link href={`/students/${admittedRecord.studentId}`}>
                      <UserCheck className="h-4 w-4" />
                      View Profile
                    </Link>
                  </Button>
                )}

                <Button size="sm" onClick={handleResetForNext} className="gap-1 bg-success hover:bg-success/90 text-success-foreground">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Next Student
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main Clean Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: The Clean, Streamlined Intake Form */}
        <div className="lg:col-span-2">
          <Card className="shadow-sm border">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-base font-semibold">
                Student Enrolment Form
              </CardTitle>
              <CardDescription className="text-xs">
                Enter child and guardian details. Submitting assigns a permanent GR Number and records the fee.
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-5">
              <FieldErrorsForm fields={fields} onSubmit={handleSubmit} className="space-y-5">
                {/* 1. Student Particulars */}
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="walkin-childName" className="text-xs font-medium">
                        Student Full Name <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="walkin-childName"
                        name="childName"
                        value={childName}
                        onChange={(e) => setChildName(e.target.value)}
                        required
                        placeholder="e.g. Muhammad Ayaan"
                        className="h-9"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-medium">
                        Date of Birth <span className="text-destructive">*</span>
                      </Label>
                      <DatePicker aria-label="Date of Birth"
                        name="dob"
                        value={dob}
                        onChange={setDob}
                        placeholder="Select DOB"
                        className="h-9"
                        data-testid="walkin-dob"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Gender</Label>
                      <div id="walkin-gender" role="group" aria-label="Gender" className="flex items-center gap-1" {...fields.aria('gender', 'walkin-gender')}>
                        {(['male', 'female', 'other'] as const).map((g) => (
                          <Button
                            key={g}
                            type="button"
                            size="sm"
                            variant={gender === g ? 'default' : 'outline'}
                            onClick={() => {
                              setGender(g);
                              fields.clear('gender');
                            }}
                            aria-pressed={gender === g}
                            data-testid={`walkin-gender-${g}`}
                            className={`flex-1 h-8 text-xs capitalize ${
                              gender === g ? 'bg-primary text-primary-foreground' : ''
                            }`}
                          >
                            {g}
                          </Button>
                        ))}
                      </div>
                      <FieldError name="gender" forId="walkin-gender" />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="walkin-bFormNo" className="text-xs font-medium">
                        B-Form / Child CRC (Optional)
                      </Label>
                      <Input
                        id="walkin-bFormNo"
                        name="bFormNo"
                        value={bFormNo}
                        onChange={(e) => setBFormNo(e.target.value)}
                        placeholder="37405-1234567-1"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t pt-4 space-y-3">
                  {/* 2. Academic Placement with + Add Section Button */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">
                        Class Level <span className="text-destructive">*</span>
                      </Label>
                      <Select name="classLevelId" value={classLevelId} onValueChange={setClassLevelId}>
                        <SelectTrigger aria-label="Class Level" className="h-9">
                          <SelectValue placeholder="Choose class" />
                        </SelectTrigger>
                        <SelectContent>
                          {classLevels.map((cl) => (
                            <SelectItem key={cl.id} value={cl.id}>
                              {cl.name_en}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-medium">
                        Assigned Section <span className="text-destructive">*</span>
                      </Label>

                      {availableSections.length > 0 ? (
                        <Select name="sectionId" value={sectionId} onValueChange={setSectionId}>
                          <SelectTrigger aria-label="Assigned Section" className="h-9" data-testid="walkin-section-select">
                            <SelectValue placeholder="Choose section" />
                          </SelectTrigger>
                          <SelectContent>
                            {availableSections.map((sec) => (
                              <SelectItem key={sec.id} value={sec.id}>
                                Section {sec.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <p className="text-xs text-warning bg-warning-muted border border-warning/30 rounded-md p-2">
                          No sections configured for this class. Contact the academic coordinator or principal.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Guardian & Fee */}
                <div className="border-t pt-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="walkin-parentName" className="text-xs font-medium">
                        Parent / Guardian Name <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="walkin-parentName"
                        name="parentName"
                        value={parentName}
                        onChange={(e) => setParentName(e.target.value)}
                        required
                        placeholder="Parent name"
                        className="h-9"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="walkin-phone" className="text-xs font-medium">
                        Mobile Phone Number <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="walkin-phone"
                        name="phone"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                        placeholder="03001234567"
                        className="h-9"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">
                        This person is the child&apos;s <span className="text-destructive">*</span>
                      </Label>
                      <Select name="guardianRelationship" value={relationship} onValueChange={(v) => setRelationship(v as (typeof GUARDIAN_RELATIONSHIPS)[number])}>
                        <SelectTrigger aria-label="This person is the child's" className="h-9" data-testid="walkin-relationship">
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

                    {needsFatherName ? (
                      <div className="space-y-1">
                        <Label htmlFor="walkin-fatherName" className="text-xs font-medium">
                          Father&apos;s Name <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="walkin-fatherName"
                          name="fatherNameEn"
                          value={fatherName}
                          onChange={(e) => setFatherName(e.target.value)}
                          required
                          placeholder="As on the B-Form"
                          className="h-9"
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground sm:pt-6" data-testid="walkin-father-note">
                        {parentName.trim() ? `${parentName.trim()} is recorded as the father's name.` : "This name is recorded as the father's name."}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                    <div className="space-y-1">
                      <Label htmlFor="walkin-admissionFee" className="text-xs font-medium">
                        Admission Fee (PKR)
                      </Label>
                      <Input
                        id="walkin-admissionFee"
                        name="admissionFee"
                        type="number"
                        value={admissionFee}
                        onChange={(e) => setAdmissionFee(e.target.value)}
                        min="0"
                        step="100"
                        required
                        className="h-9 font-semibold"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Payment Mode</Label>
                      <Select name="paymentMode" value={paymentMode} onValueChange={setPaymentMode}>
                        <SelectTrigger aria-label="Payment Mode" className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cash">Cash</SelectItem>
                          <SelectItem value="online">Online Transfer</SelectItem>
                          <SelectItem value="cheque">Cheque</SelectItem>
                          <SelectItem value="pay_order">Pay Order</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {paymentMode === 'cash' ? (
                      <div className="text-xs text-muted-foreground pb-2 flex items-center gap-1">
                        <Receipt className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span>Receipt # auto-generated</span>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <Label htmlFor="walkin-paymentReference" className="text-xs font-medium">
                          {paymentMode === 'cheque' ? 'Cheque number' : 'Transaction / reference no.'} <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="walkin-paymentReference"
                          name="paymentReference"
                          value={paymentReference}
                          onChange={(e) => setPaymentReference(e.target.value)}
                          required
                          className="h-9 font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* 4. Documents seen at the desk */}
                {checklist.length > 0 && (
                  <div className="border-t pt-4 space-y-2" data-testid="walkin-documents">
                    <div>
                      <p className="text-xs font-medium">Documents seen at the desk</p>
                      <p className="text-xs text-muted-foreground">
                        Tick only what you have looked at. A required document left unticked is recorded as still to bring.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {checklist.map((d) => {
                        const seen = docsSeen.includes(d.docType);
                        return (
                          <div key={d.docType} className="flex items-center gap-2 text-xs">
                            <Checkbox
                              checked={seen}
                              onCheckedChange={(v) => setDocsSeen((cur) => (v ? [...cur, d.docType] : cur.filter((x) => x !== d.docType)))}
                              aria-label={`${documentTypeLabel(d.docType)} seen`}
                              data-testid={`walkin-doc-${d.docType}`}
                            />
                            <span>
                              {documentTypeLabel(d.docType)}
                              <span className="text-muted-foreground"> · {d.isMandatory ? 'required' : 'optional'}</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {outstandingDocs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/30 bg-warning-muted p-2 text-xs text-foreground">
                        <span data-testid="walkin-docs-outstanding">Still to bring: {outstandingDocs.map(documentTypeLabel).join(', ')}.</span>
                        <span>Due by</span>
                        <DatePicker aria-label="Documents due by"
                          name="documentsDue"
                          value={docsDue}
                          onChange={setDocsDue}
                          min={todayPk()}
                          max={pkDateInDays(DOCUMENTS_DUE_MAX_DAYS)}
                          className="h-8 w-40"
                          data-testid="walkin-docs-due"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Submit Action */}
                <div className="flex items-center justify-end gap-3 pt-3 border-t">
                  <Button
                    type="submit"
                    disabled={pending || !sectionId || !dob || !childName || !parentName || !phone || admissionFee === '' || (paymentMode !== 'cash' && !paymentReference.trim()) || (needsFatherName && !fatherName.trim())}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground min-w-[220px]"
                    data-testid="walkin-submit-btn"
                  >
                    {pending ? (
                      'Enrolling & Issuing GR…'
                    ) : (
                      <>
                        <Zap className="h-4 w-4 mr-1.5" />
                        Complete Spot Admission
                      </>
                    )}
                  </Button>
                </div>
              </FieldErrorsForm>
            </CardContent>
          </Card>
        </div>

        {/* Right 1 Col: Compact Recent Counter Log */}
        <div className="space-y-4">
          <Card className="border shadow-sm">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm font-semibold flex items-center justify-between">
                <span>Admitted today</span>
                <Badge variant="outline" className="text-[10px]">
                  {admittedToday}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              {recentAdmissions.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  No students admitted yet today.
                </p>
              ) : (
                <div className="divide-y text-xs">
                  {recentAdmissions.map((adm) => (
                    <div key={adm.id} className="py-2.5 flex items-center justify-between">
                      <div className="space-y-0.5">
                        <p className="font-medium text-foreground truncate max-w-[140px]">{adm.name_en}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {formatDateTimePk(adm.created_at)}
                        </p>
                      </div>
                      <Badge variant="outline" className="font-mono text-[10px] bg-muted/40">
                        {adm.gr_number}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              <LatestOnly shown={recentAdmissions.length} limit={7} what="admissions" className="pt-2" />
            </CardContent>
          </Card>
        </div>
      </div>



      {/* Official Printable Receipt Modal */}
      <PrintableReceiptModal
        open={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        receiptData={
          admittedRecord
            ? {
                receiptNo: admittedRecord.receiptNo,
                studentName: admittedRecord.name,
                grNumber: admittedRecord.grNumber,
                applicationNo: admittedRecord.applicationNo,
                className: admittedRecord.className,
                sectionName: admittedRecord.sectionName,
                campusName: selectedCampus?.name ?? 'Your school',
                sessionName: selectedSession?.name ?? '2027-2028',
                parentName,
                feeAmount: admittedRecord.fee,
                paymentMode: admittedRecord.mode,
                date: formatDatePk(new Date()),
              }
            : null
        }
      />
    </div>
  );
}
