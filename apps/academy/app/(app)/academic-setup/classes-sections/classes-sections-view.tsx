'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as React from 'react';
import { toast } from 'sonner';
import {
  BookOpen,
  Layers,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Modal } from '@/components/ui/modal';
import { DatePicker } from '@/components/ui/date-picker';
import { createSection, assignClassTeacher, createClassLevel, renameClassLevel, setSectionCapacity, setClassLastPeriod, setClassTaughtHere, moveClassLevel } from './actions';
import { SameSectionsModal } from './same-sections-modal';
import { CreateTeacherLogins } from '../timetable-teachers/create-logins';
import { SectionActions } from './section-actions';
import { todayPk } from '@/lib/dates';
import { roleLabel } from '@/lib/staff-roles';
import { useRouter } from 'next/navigation';
import { PersonPicker } from '@/components/ui/person-picker';
import { Field, FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';

export interface ClassesSectionsViewProps {
  campus: { id: string; name: string; code: string } | null;
  campuses: { id: string; name: string; code: string }[];
  currentSession: { id: string; name: string } | null;
  sessions: { id: string; name: string }[];
  classLevels: { id: string; name_en: string; name_ur: string | null; code: string; ordinal: number; last_period: number | null }[];
  sections: {
    id: string;
    name: string;
    capacity: number;
    medium: string;
    shift: string;
    home_room_id: string | null;
    class_level_id: string;
    campus_id: string;
    session_id: string;
  }[];
  studentCountMap: Record<string, number>;
  teacherAssignmentMap: Record<string, string>;
  staffList: { user_id: string; full_name: string; app_role: string }[];
  teachersWithoutLogin: number;
  rooms: { id: string; code: string; name: string }[];
  hiddenClasses: { id: string; name_en: string; last_period: number | null }[];
  multiCampus: boolean;
}

export function ClassesSectionsView({
  campus,
  currentSession,
  classLevels,
  sections,
  studentCountMap,
  teacherAssignmentMap,
  staffList,
  teachersWithoutLogin,
  rooms,
  hiddenClasses,
  multiCampus,
}: ClassesSectionsViewProps) {
  const taughtHere = async (cl: { id: string; name_en: string; last_period: number | null }, offered: boolean) => {
    if (!campus) return;
    const r = await setClassTaughtHere(campus.id, cl.id, cl.last_period, offered);
    if (r.error) return void toast.error(r.error);
    toast.success(offered ? `${cl.name_en} is taught at ${campus.name} again.` : `${cl.name_en} hidden at ${campus.name}.`);
    router.refresh();
  };
  const [search, setSearch] = React.useState('');
  const [selectedClassId, setSelectedClassId] = React.useState<string | null>(null);

  // Add Section Modal State
  const [addModalOpen, setAddModalOpen] = React.useState(false);
  const [targetClassId, setTargetClassId] = React.useState(classLevels[0]?.id ?? '');
  const [newSectionName, setNewSectionName] = React.useState('');
  // Kept as typed text: a number state turns a cleared box into 0, and typing then shows 030.
  const [newCapacity, setNewCapacity] = React.useState('40');
  const [newMedium, setNewMedium] = React.useState('ENGLISH');
  const [newShift, setNewShift] = React.useState('MORNING');
  const [isCreating, startCreateTransition] = React.useTransition();

  const [sameSectionsOpen, setSameSectionsOpen] = React.useState(false);
  const [classModalOpen, setClassModalOpen] = React.useState(false);
  const [newClassName, setNewClassName] = React.useState('');
  const [newClassCode, setNewClassCode] = React.useState('');
  const [newClassPosition, setNewClassPosition] = React.useState<'start' | 'end'>('end');
  const [isCreatingClass, startCreateClassTransition] = React.useTransition();

  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [dayEnd, setDayEnd] = React.useState<{ id: string; name: string; lastPeriod: string } | null>(null);
  const [isSavingDayEnd, startDayEndTransition] = React.useTransition();
  const [isRenaming, startRenameTransition] = React.useTransition();
  const [capacityEdit, setCapacityEdit] = React.useState<{ id: string; name: string; capacity: string } | null>(null);
  const [isSavingCapacity, startCapacityTransition] = React.useTransition();

  // Assign Class Teacher Modal State
  const [assignModalOpen, setAssignModalOpen] = React.useState(false);
  const [targetSection, setTargetSection] = React.useState<{ id: string; name: string; className: string } | null>(null);
  const [selectedStaffId, setSelectedStaffId] = React.useState('');
  const [effectiveDate, setEffectiveDate] = React.useState(todayPk());
  const [isAssigning, startAssignTransition] = React.useTransition();

  // Each form's problems go under their own fields (audit UX-08); the database's refusals stay in the toast.
  const sectionFields = useFieldErrors();
  const classFields = useFieldErrors();
  const teacherFields = useFieldErrors();

  // Filter classes
  const filteredClasses = classLevels.filter((cl) =>
    cl.name_en.toLowerCase().includes(search.toLowerCase()) ||
    cl.code.toLowerCase().includes(search.toLowerCase())
  );

  // KPI calculations
  const totalClasses = classLevels.length;
  const totalSections = sections.length;
  const totalCapacity = sections.reduce((sum, s) => sum + (s.capacity || 40), 0);
  const totalEnrolled = Object.values(studentCountMap).reduce((sum, c) => sum + c, 0);
  const overallOccupancyPct = totalCapacity > 0 ? Math.round((totalEnrolled / totalCapacity) * 100) : 0;

  // Staff lookup map
  const staffMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    staffList.forEach((s) => {
      map[s.user_id] = s.full_name;
    });
    return map;
  }, [staffList]);

  // Handlers
  const router = useRouter();

  const handleOpenAddModal = (classId?: string, suggestedName = '') => {
    if (classId) setTargetClassId(classId);
    setNewSectionName(suggestedName);
    setNewCapacity('40');
    sectionFields.reset();
    setAddModalOpen(true);
  };

  const handleCreateSection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!campus || !currentSession || !targetClassId || !newSectionName.trim()) {
      const message = !currentSession ? 'First mark a school year as current, on the School Years page.' : 'Type a section name.';
      const rest = sectionFields.take({ error: message, fieldErrors: currentSession ? { name: message } : {} });
      if (rest) toast.error(rest);
      return;
    }

    const fd = new FormData();
    fd.set('campusId', campus.id);
    fd.set('sessionId', currentSession.id);
    fd.set('classLevelId', targetClassId);
    fd.set('name', newSectionName.trim().toUpperCase());
    fd.set('capacity', newCapacity);
    fd.set('medium', newMedium);
    fd.set('shift', newShift);

    startCreateTransition(async () => {
      const result = await createSection(fd);
      if (result.error) {
        const rest = sectionFields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success(`Section ${newSectionName.trim().toUpperCase()} added.`);
        setAddModalOpen(false);
        router.refresh();
      }
    });
  };

  const handleCreateClass = (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    fd.set('name', newClassName);
    fd.set('code', newClassCode);
    fd.set('position', newClassPosition);
    startCreateClassTransition(async () => {
      const result = await createClassLevel(fd);
      if (result.error) {
        const rest = classFields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success(`Class ${newClassName.trim()} added.`);
        setClassModalOpen(false);
        setNewClassName('');
        setNewClassCode('');
        classFields.reset();
        router.refresh();
      }
    });
  };

  const handleRenameClass = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming) return;
    startRenameTransition(async () => {
      const result = await renameClassLevel(renaming.id, renaming.name);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(`Class renamed to ${renaming.name.trim()}.`);
        setRenaming(null);
        router.refresh();
      }
    });
  };

  const handleSaveDayEnd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dayEnd) return;
    startDayEndTransition(async () => {
      const lastPeriod = dayEnd.lastPeriod === 'full' ? null : Number(dayEnd.lastPeriod);
      if (!campus) return;
      const result = await setClassLastPeriod(campus.id, dayEnd.id, lastPeriod);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(lastPeriod === null ? `${dayEnd.name} stays the full school day.` : `${dayEnd.name} goes home after period ${lastPeriod}.`);
        setDayEnd(null);
        router.refresh();
      }
    });
  };

  const handleSaveCapacity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!capacityEdit) return;
    startCapacityTransition(async () => {
      const result = await setSectionCapacity(capacityEdit.id, capacityEdit.capacity);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(`Section ${capacityEdit.name} now has ${capacityEdit.capacity} seats.`);
        setCapacityEdit(null);
        router.refresh();
      }
    });
  };

  const handleOpenAssignModal = (sec: { id: string; name: string }, className: string) => {
    setTargetSection({ id: sec.id, name: sec.name, className });
    setSelectedStaffId(teacherAssignmentMap[sec.id] ?? '');
    setEffectiveDate(todayPk());
    teacherFields.reset();
    setAssignModalOpen(true);
  };

  const handleAssignTeacher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetSection || !selectedStaffId) {
      const rest = teacherFields.take({ error: 'Choose a teacher first.', fieldErrors: { staffId: 'Choose a teacher first.' } });
      if (rest) toast.error(rest);
      return;
    }

    const fd = new FormData();
    fd.set('sectionId', targetSection.id);
    fd.set('staffId', selectedStaffId);
    fd.set('effectiveFrom', effectiveDate);

    startAssignTransition(async () => {
      const result = await assignClassTeacher(fd);
      if (result.error) {
        const rest = teacherFields.take(result);
        if (rest) toast.error(rest);
      } else {
        if (result.warning === 'DUAL_CLASS_TEACHER') {
          toast.warning('Class teacher saved. This teacher already has another section.');
        } else {
          toast.success('Class teacher saved.');
        }
        setAssignModalOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes & Sections"
        description={`Add your classes and sections, and choose each class teacher${campus ? ` · ${campus.name}` : ''}${currentSession ? ` · School year ${currentSession.name}` : ''}.`}
        actions={
          <>
            <Button variant="outline" onClick={() => setClassModalOpen(true)} className="gap-1.5" data-testid="create-class-btn">
              <Plus className="h-4 w-4" />
              Add class
            </Button>
            {campus && currentSession && (
              <Button variant="outline" onClick={() => setSameSectionsOpen(true)} className="gap-1.5" data-testid="same-sections-btn">
                <Layers className="h-4 w-4" />
                Same sections for all classes
              </Button>
            )}
            <Button onClick={() => handleOpenAddModal()} className="gap-1.5" data-testid="create-section-btn">
              <Plus className="h-4 w-4" />
              Add section
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground" data-testid="classes-summary">
          <span className="font-medium text-foreground">{totalClasses}</span> classes ·{' '}
          <span className="font-medium text-foreground">{totalSections}</span> sections ·{' '}
          <span className="font-medium text-foreground">{totalEnrolled}</span> of {totalCapacity} seats filled ({overallOccupancyPct}%)
        </p>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search classes" placeholder="Search classes" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9 h-9" />
        </div>
      </div>

      {hiddenClasses.length > 0 && campus && (
        <p className="text-sm text-muted-foreground" data-testid="hidden-classes">
          Not taught at {campus.name}:{' '}
          {hiddenClasses.map((cl, i) => (
            <React.Fragment key={cl.id}>
              {i > 0 && ', '}
              {cl.name_en}{' '}
              <button type="button" className="underline hover:text-foreground" onClick={() => taughtHere(cl, true)}>
                (teach here)
              </button>
            </React.Fragment>
          ))}
        </p>
      )}

      {/* Class & Section Listing */}
      <div className="space-y-4">
        {filteredClasses.length === 0 ? (
          <Card className="p-8 text-center text-muted-foreground">
            No class matches &ldquo;{search}&rdquo;.
          </Card>
        ) : (
          filteredClasses.map((cl) => {
            const classSections = sections.filter((s) => s.class_level_id === cl.id);
            const classEnrolment = classSections.reduce((acc, s) => acc + (studentCountMap[s.id] ?? 0), 0);
            const classCapacity = classSections.reduce((acc, s) => acc + (s.capacity || 40), 0);

            return (
              <Card key={cl.id} className="overflow-hidden border-border/80 shadow-sm" data-testid={`class-card-${cl.code}`}>
                <div className="bg-muted/40 px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded bg-primary/10 text-primary font-bold flex items-center justify-center text-xs">
                      {cl.code}
                    </div>
                    <div>
                      <h2 className="font-semibold text-sm leading-tight text-foreground">{cl.name_en}</h2>
                      <span className="text-xs text-muted-foreground">
                        {classSections.length} {classSections.length === 1 ? 'Section' : 'Sections'} •{' '}
                        {classEnrolment} / {classCapacity || 0} students
                        {cl.last_period !== null && ` • Home after period ${cl.last_period}`}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-2 self-start sm:self-auto">
                  {/* Order sets promotion and every class list, so Prep can go between KG and Class 1. */}
                  {!search &&
                    ([
                      ['up', classLevels[classLevels.indexOf(cl) - 1], '↑', 'Move up'],
                      ['down', classLevels[classLevels.indexOf(cl) + 1], '↓', 'Move down'],
                    ] as const).map(([dir, neighbour, arrow, title]) =>
                      neighbour ? (
                        <Button
                          key={dir}
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-xs"
                          title={title}
                          aria-label={`${title}: ${cl.name_en}`}
                          data-testid={`move-class-${dir}-${cl.code}`}
                          onClick={async () => {
                            const r = await moveClassLevel(cl.id, neighbour.id);
                            if (r.error) toast.error(r.error);
                            else router.refresh();
                          }}
                        >
                          {arrow}
                        </Button>
                      ) : null,
                    )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRenaming({ id: cl.id, name: cl.name_en })}
                    className="h-7 text-xs"
                    data-testid={`rename-class-${cl.code}`}
                  >
                    Rename
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDayEnd({ id: cl.id, name: cl.name_en, lastPeriod: cl.last_period === null ? 'full' : String(cl.last_period) })}
                    className="h-7 text-xs"
                    data-testid={`day-end-${cl.code}`}
                  >
                    School day
                  </Button>
                  {classSections.length === 0 && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => taughtHere(cl, false)} data-testid={`hide-class-${cl.code}`}>
                      Not taught here
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleOpenAddModal(cl.id)}
                    className="h-7 text-xs gap-1 self-start sm:self-auto"
                    data-testid={`add-section-to-${cl.code}`}
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add section</span>
                  </Button>
                  </div>
                </div>

                <CardContent className="p-4">
                  {classSections.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No sections yet.{' '}
                      <button type="button" onClick={() => handleOpenAddModal(cl.id, 'A')} className="font-medium text-foreground underline">
                        Add section A
                      </button>
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Section</TableHead>
                          <TableHead>Students</TableHead>
                          <TableHead>Class teacher</TableHead>
                          <TableHead />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {classSections.map((sec) => {
                          const enrolled = studentCountMap[sec.id] ?? 0;
                          const capacity = sec.capacity || 40;
                          const occupancy = Math.round((enrolled / capacity) * 100);
                          const teacherId = teacherAssignmentMap[sec.id];
                          const teacherName = teacherId ? staffMap[teacherId] : null;

                          return (
                            <TableRow key={sec.id} data-testid={`section-card-${sec.name}`}>
                              <TableCell>
                                <span className="font-medium text-foreground">{sec.name}</span>
                                {sec.shift === 'AFTERNOON' && <span className="ml-2 text-xs text-muted-foreground">Afternoon</span>}
                                {sec.medium === 'URDU' && <span className="ml-2 text-xs text-muted-foreground">Urdu medium</span>}
                                {sec.home_room_id && (
                                  <span className="ml-2 text-xs text-muted-foreground">Room {rooms.find((r) => r.id === sec.home_room_id)?.code}</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <span className="tabular-nums">
                                    {enrolled} / {capacity}
                                  </span>
                                  <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:block" title={`${occupancy}% full`}>
                                    <div
                                      className={occupancy >= 100 ? 'h-full bg-destructive' : occupancy >= 80 ? 'h-full bg-warning' : 'h-full bg-success'}
                                      style={{ width: `${Math.min(occupancy, 100)}%` }}
                                    />
                                  </div>
                                  {occupancy >= 100 && <span className="text-xs text-destructive">Full</span>}
                                </div>
                              </TableCell>
                              <TableCell>
                                {teacherName ? (
                                  <span className="text-foreground">{teacherName}</span>
                                ) : (
                                  <span className="text-muted-foreground">None yet</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right whitespace-nowrap">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleOpenAssignModal(sec, cl.name_en)}
                                  className="h-7 text-xs"
                                  data-testid={`assign-teacher-${sec.id}`}
                                >
                                  {teacherName ? 'Change teacher' : 'Choose teacher'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setCapacityEdit({ id: sec.id, name: sec.name, capacity: String(capacity) })}
                                  className="h-7 text-xs"
                                  data-testid={`edit-capacity-${sec.name}`}
                                >
                                  Seats
                                </Button>
                                <SectionActions section={sec} className={cl.name_en} rooms={rooms} />
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {/* Modal: Add New Section */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add section"
        description="Choose the class, then name the section and set its seats."
      >
        <FieldErrorsForm fields={sectionFields} onSubmit={handleCreateSection} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="target-class">Class</Label>
            <Select name="classLevelId" value={targetClassId} onValueChange={setTargetClassId}>
              <SelectTrigger id="target-class">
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

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sec-name">Section name</Label>
              <Input
                id="sec-name"
                name="name"
                placeholder="e.g. B, C, Green"
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                required
                maxLength={10}
                data-testid="input-section-name"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sec-cap">Seats</Label>
              <Input
                id="sec-cap"
                name="capacity"
                type="number"
                min={1}
                max={200}
                value={newCapacity}
                onChange={(e) => setNewCapacity(e.target.value)}
                required
                data-testid="input-section-capacity"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sec-medium">Medium</Label>
              <Select name="medium" value={newMedium} onValueChange={setNewMedium}>
                <SelectTrigger id="sec-medium">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ENGLISH">English</SelectItem>
                  <SelectItem value="URDU">Urdu</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sec-shift">Shift</Label>
              <Select name="shift" value={newShift} onValueChange={setNewShift}>
                <SelectTrigger id="sec-shift">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MORNING">Morning</SelectItem>
                  <SelectItem value="AFTERNOON">Afternoon</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setAddModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isCreating}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
              data-testid="submit-create-section"
            >
              {isCreating ? 'Adding…' : 'Add section'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>

      <Modal
        open={classModalOpen}
        onClose={() => setClassModalOpen(false)}
        title="Add class"
        description="Add a class your school teaches, such as Playgroup or Hifz."
      >
        <FieldErrorsForm fields={classFields} onSubmit={handleCreateClass} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="class-name">Class name</Label>
              <Input id="class-name" name="name" placeholder="e.g. Playgroup" value={newClassName} onChange={(e) => setNewClassName(e.target.value)} required maxLength={60} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="class-code">Code</Label>
              <Input id="class-code" name="code" placeholder="e.g. PG" value={newClassCode} onChange={(e) => setNewClassCode(e.target.value.toUpperCase())} required maxLength={10} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="class-position">Place it</Label>
            {/* Native select: the Radix one portals beneath this <dialog> when the page loaded with it closed. */}
            <Field>
              <select
                id="class-position"
                name="position"
                value={newClassPosition}
                onChange={(e) => setNewClassPosition(e.target.value as 'start' | 'end')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="start">Before {classLevels[0]?.name_en ?? 'the first class'}</option>
                <option value="end">After {classLevels[classLevels.length - 1]?.name_en ?? 'the last class'}</option>
              </select>
            </Field>
            <p className="text-xs text-muted-foreground">Students are promoted in this order at year end.</p>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setClassModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreatingClass} className="bg-primary hover:bg-primary/90 text-primary-foreground">
              {isCreatingClass ? 'Adding…' : 'Add class'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>

      {campus && currentSession && sameSectionsOpen && (
        <SameSectionsModal
          open
          onClose={() => setSameSectionsOpen(false)}
          campusId={campus.id}
          sessionId={currentSession.id}
          classLevels={classLevels}
          sections={sections}
        />
      )}

      <Modal open={renaming !== null} onClose={() => setRenaming(null)} title="Rename class" description="The class code stays the same.">
        <form onSubmit={handleRenameClass} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="rename-class">Class name</Label>
            <Input
              id="rename-class"
              value={renaming?.name ?? ''}
              onChange={(e) => setRenaming((r) => (r ? { ...r, name: e.target.value } : r))}
              required
              maxLength={60}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isRenaming} className="bg-primary hover:bg-primary/90 text-primary-foreground">
              {isRenaming ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={dayEnd !== null}
        onClose={() => setDayEnd(null)}
        title={`When ${dayEnd?.name ?? ''} goes home`}
        description={`For classes that leave early, like Pre-primary. They follow the school timings and leave after this period.${multiCampus && campus ? ` Applies to ${campus.name} only.` : ''}`}
      >
        <form onSubmit={handleSaveDayEnd} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="class-last-period">Last period</Label>
            <select
              id="class-last-period"
              data-testid="select-last-period"
              value={dayEnd?.lastPeriod ?? 'full'}
              onChange={(e) => setDayEnd((d) => (d ? { ...d, lastPeriod: e.target.value } : d))}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            >
              <option value="full">Full school day</option>
              {Array.from({ length: 15 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  After period {n}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setDayEnd(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingDayEnd} className="bg-primary hover:bg-primary/90 text-primary-foreground" data-testid="save-last-period">
              {isSavingDayEnd ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={capacityEdit !== null}
        onClose={() => setCapacityEdit(null)}
        title={`Seats in Section ${capacityEdit?.name ?? ''}`}
        description="It can't be less than the students already in it."
      >
        <form onSubmit={handleSaveCapacity} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="section-capacity-edit">Seats</Label>
            <Input
              id="section-capacity-edit"
              data-testid="input-edit-capacity"
              type="number"
              min={1}
              max={200}
              value={capacityEdit?.capacity ?? ''}
              onChange={(e) => setCapacityEdit((c) => (c ? { ...c, capacity: e.target.value } : c))}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setCapacityEdit(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingCapacity} className="bg-primary hover:bg-primary/90 text-primary-foreground" data-testid="save-capacity">
              {isSavingCapacity ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Assign Class Teacher */}
      <Modal
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title="Choose class teacher"
        description={
          targetSection
            ? `This teacher takes daily attendance for ${targetSection.className} - Section ${targetSection.name}.`
            : 'Choose class teacher'
        }
      >
        {/* Unmounted on close: the slips' one-time passwords must not come back on the next open. */}
        {assignModalOpen && <CreateTeacherLogins count={teachersWithoutLogin} />}
        <FieldErrorsForm fields={teacherFields} onSubmit={handleAssignTeacher} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="teacher-select">Teacher</Label>
            <PersonPicker
              id="teacher-select"
              name="staffId"
              data-testid="select-teacher-trigger"
              value={selectedStaffId}
              onValueChange={setSelectedStaffId}
              placeholder="Choose a teacher"
              options={staffList.map((staff) => ({ value: staff.user_id, label: `${staff.full_name} (${roleLabel(staff.app_role)})` }))}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="effective-date">Starting from</Label>
            <DatePicker
              id="effective-date"
              name="effectiveFrom"
              value={effectiveDate}
              onChange={setEffectiveDate}
              required
              data-testid="effective-date-picker"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button type="button" variant="outline" onClick={() => setAssignModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isAssigning}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
              data-testid="submit-assign-teacher"
            >
              {isAssigning ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </FieldErrorsForm>
      </Modal>
    </div>
  );
}
