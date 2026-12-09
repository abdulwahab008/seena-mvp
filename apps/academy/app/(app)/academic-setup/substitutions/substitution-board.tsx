'use client';

import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
  loadAbsentTeachers,
  loadPeriodsForTeacher,
  loadCandidates,
  loadReviewWorklist,
  assignSubstitution,
  coverAllPeriods,
  loadCampusTeachers,
  markTeacherAbsent,
  setCoverOutcome,
  type AbsentTeacher,
  type TeacherOption,
  type PeriodRow,
  type Candidate,
  type ReviewRow,
} from './actions';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import { todayPk } from '@/lib/dates';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function todayIso() {
  return todayPk();
}

// AC's own Notes: leave -> 'leave', suspension has no attendance-status
// equivalent so it's never auto-picked, only 'other'/'official_duty' are
// reachable from a manual absence mark.
function defaultReason(status: string): 'leave' | 'suspension' | 'other' {
  if (status === 'suspended') return 'suspension'; // FR-D15
  return status === 'on_leave' ? 'leave' : 'other';
}

function CandidateRow({ candidate, onPick, disabled }: { candidate: Candidate; onPick: () => void; disabled: boolean }) {
  const slug = candidate.fullName.replace(/\s+/g, '-');
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      data-testid={`sub-candidate-${slug}`}
      className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
    >
      <span>{candidate.fullName}</span>
      <span className="flex gap-1 text-xs text-muted-foreground">
        {candidate.canTeachSubject && <span className="rounded bg-blue-100 px-1.5 py-0.5 text-blue-800">qualified</span>}
        <span>{candidate.periodsCoveredToday} covered today</span>
      </span>
    </button>
  );
}

function PeriodCard({ campusId, period, subDate, reason, onAssigned }: { campusId: string; period: PeriodRow; subDate: string; reason: 'leave' | 'suspension' | 'other'; onAssigned: () => void }) {
  const [pending, startTransition] = useTransition();
  const [expanded, setExpanded] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);

  const onFill = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    startTransition(async () => {
      const result = await loadCandidates(period.slotId, subDate);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setCandidates(result.candidates);
      setExpanded(true);
    });
  };

  const onRemove = () => {
    startTransition(async () => {
      const result = await setCoverOutcome(period.substitutionId!, false);
      if (result.error) return void toast.error(result.error);
      toast.success('Cover removed.');
      onAssigned();
    });
  };

  const onPick = (staffId: string) => {
    startTransition(async () => {
      const result = await assignSubstitution({ slotId: period.slotId, subDate, substituteStaffId: staffId, reason });
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success('Substitute assigned.');
      setExpanded(false);
      onAssigned();
    });
  };

  return (
    <Card data-testid={`sub-period-${period.periodNo}`}>
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">
              Period {period.periodNo}
              {period.time && <span className="font-normal text-muted-foreground"> ({period.time})</span>} — {period.subjectCode} — {period.sectionName}
            </p>
            {period.substituteName ? (
              <p className="text-sm text-muted-foreground" data-testid={`sub-status-${period.periodNo}`}>
                Covered by {period.substituteName}
                {period.substitutionStatus === 'review' ? ' — needs review (leave was cancelled)' : ''}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground" data-testid={`sub-status-${period.periodNo}`}>
                Uncovered
              </p>
            )}
          </div>
          <div className="flex gap-2">
            {period.substitutionId && !expanded && (
              <Button type="button" variant="ghost" size="sm" onClick={onRemove} disabled={pending} data-testid={`sub-remove-${period.periodNo}`}>
                Remove cover
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={onFill} disabled={pending} data-testid={`sub-fill-${period.periodNo}`}>
              {expanded ? 'Close' : period.substituteName ? 'Change' : 'Choose teacher'}
            </Button>
          </div>
        </div>
        {expanded && (
          <div className="space-y-1 border-t pt-2">
            {candidates.filter((c) => c.isFree).length === 0 ? (
              <p className="text-sm text-muted-foreground">No teacher is free this period.</p>
            ) : (
              candidates.filter((c) => c.isFree).map((c) => <CandidateRow key={c.staffId} candidate={c} onPick={() => onPick(c.staffId)} disabled={pending} />)
            )}
            {candidates.some((c) => !c.isFree) && (
              <p className="text-xs text-muted-foreground" data-testid="sub-busy-hidden">
                {plural(candidates.filter((c) => !c.isFree).length, 'teacher')} with a class this period not shown.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SubstitutionBoard({ campusId }: { campusId: string }) {
  const [pending, startTransition] = useTransition();
  const [subDate, setSubDate] = useState(todayIso());
  const [teachers, setTeachers] = useState<AbsentTeacher[]>([]);
  const [selectedTeacher, setSelectedTeacher] = useState<AbsentTeacher | null>(null);
  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [reviewRows, setReviewRows] = useState<ReviewRow[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [allTeachers, setAllTeachers] = useState<TeacherOption[]>([]);
  const [toMark, setToMark] = useState('');

  const refreshReview = () => {
    startTransition(async () => {
      const result = await loadReviewWorklist(campusId);
      if (result.error) toast.error(result.error);
      else setReviewRows(result.rows);
    });
  };

  useEffect(() => {
    refreshReview();
    loadCampusTeachers(campusId).then(setAllTeachers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campusId]);

  const loadTeachers = async (select?: string) => {
    const result = await loadAbsentTeachers(campusId, subDate);
    if (result.error) return void toast.error(result.error);
    setTeachers(result.teachers);
    setLoadedOnce(true);
    const chosen = result.teachers.find((t) => t.staffUserId === select) ?? null;
    setSelectedTeacher(chosen);
    setPeriods(chosen ? (await loadPeriodsForTeacher(campusId, chosen.staffUserId, subDate)).periods : []);
  };

  useEffect(() => {
    startTransition(() => loadTeachers());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campusId, subDate]);

  const coverAll = (teacher: AbsentTeacher) =>
    startTransition(async () => {
      const r = await coverAllPeriods({ campusId, staffUserId: teacher.staffUserId, subDate, reason: defaultReason(teacher.status) });
      if (r.error) return void toast.error(r.error);
      if (r.left > 0) toast.warning(`Covered ${plural(r.covered, 'period')}. ${plural(r.left, 'period')} had no free teacher.`);
      else toast.success(`Covered ${plural(r.covered, 'period')}.`);
      await loadTeachers(teacher.staffUserId);
    });

  const onMarkAbsent = () => {
    const t = allTeachers.find((x) => x.userId === toMark);
    if (!t) return;
    startTransition(async () => {
      const r = await markTeacherAbsent(campusId, subDate, t.staffId);
      if (r.error) return void toast.error(r.error);
      toast.success(`${t.fullName} marked absent.`);
      setToMark('');
      await loadTeachers(t.userId);
    });
  };

  const onSelectTeacher = (teacher: AbsentTeacher) => {
    startTransition(async () => {
      const result = await loadPeriodsForTeacher(campusId, teacher.staffUserId, subDate);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setSelectedTeacher(teacher);
      setPeriods(result.periods);
    });
  };

  const refreshPeriods = () => {
    if (!selectedTeacher) return;
    startTransition(async () => {
      const result = await loadPeriodsForTeacher(campusId, selectedTeacher.staffUserId, subDate);
      if (!result.error) setPeriods(result.periods);
    });
    refreshReview();
  };

  const onOutcome = (id: string, keep: boolean) =>
    startTransition(async () => {
      const r = await setCoverOutcome(id, keep);
      if (r.error) return void toast.error(r.error);
      toast.success(keep ? 'Cover kept.' : 'Cover removed.');
      refreshReview();
      if (selectedTeacher) refreshPeriods();
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="sub-date">Date</Label>
          <DatePicker id="sub-date" value={subDate} onChange={setSubDate} data-testid="sub-date-input" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sub-mark-absent">Someone else is away?</Label>
          <select
            id="sub-mark-absent"
            data-testid="sub-mark-absent-select"
            className="h-9 min-w-48 rounded-md border px-3 text-sm"
            value={toMark}
            onChange={(e) => setToMark(e.target.value)}
          >
            <option value="">Choose a teacher…</option>
            {allTeachers
              .filter((t) => !teachers.some((a) => a.staffUserId === t.userId))
              .map((t) => (
                <option key={t.userId} value={t.userId}>
                  {t.fullName}
                </option>
              ))}
          </select>
        </div>
        <Button type="button" variant="outline" onClick={onMarkAbsent} disabled={pending || !toMark} data-testid="sub-mark-absent">
          Mark absent
        </Button>
      </div>

      {loadedOnce && (
        <div className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">Away this day</h2>
          {teachers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No teacher is marked absent or on leave for this date.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {teachers.map((t) => (
                <Button
                  key={t.staffUserId}
                  type="button"
                  variant={selectedTeacher?.staffUserId === t.staffUserId ? 'default' : 'outline'}
                  onClick={() => onSelectTeacher(t)}
                  data-testid={`absent-teacher-${t.fullName.replace(/\s+/g, '-')}`}
                >
                  {t.fullName}
                  {t.status === 'suspended' ? ' (suspended)' : ''}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {selectedTeacher && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-muted-foreground">{selectedTeacher.fullName}&apos;s periods</h2>
            {periods.some((p) => !p.substituteName) && (
              <Button type="button" size="sm" onClick={() => coverAll(selectedTeacher)} disabled={pending} data-testid="sub-cover-all">
                Cover all periods
              </Button>
            )}
          </div>
          {periods.length === 0 ? (
            <p className="text-sm text-muted-foreground">No timetabled periods on this weekday.</p>
          ) : (
            <div className="space-y-2">
              {periods.map((p) => (
                <PeriodCard key={p.slotId} campusId={campusId} period={p} subDate={subDate} reason={defaultReason(selectedTeacher.status)} onAssigned={refreshPeriods} />
              ))}
            </div>
          )}
        </div>
      )}

      {reviewRows.length > 0 && (
        <div className="space-y-2" data-testid="sub-review-worklist">
          <h2 className="text-sm font-medium text-muted-foreground">The teacher&apos;s leave was cancelled. Keep these covers?</h2>
          {reviewRows.map((r) => (
            <Card key={r.id} data-testid={`sub-review-row-${r.id}`}>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <span>
                  {r.subDate} · Period {r.periodNo} · {r.subjectCode} · {r.sectionName} — {r.absentName} covered by {r.substituteName}
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => onOutcome(r.id, true)} disabled={pending} data-testid={`sub-review-keep-${r.id}`}>
                    Keep
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onOutcome(r.id, false)} disabled={pending} data-testid={`sub-review-remove-${r.id}`}>
                    Remove
                  </Button>
                </span>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
