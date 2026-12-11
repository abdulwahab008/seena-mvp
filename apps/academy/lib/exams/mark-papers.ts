import type { MarkSectionOption, MarkSubjectOption } from './mark-query';

/**
 * Audit UX-03. A paper is one subject of one section. A subject teacher marks a handful of them
 * out of the hundred or more a school has, so mark entry puts their own first and walks them
 * from one to the next. Kept here, away from the grid, because the order is the whole point and
 * is easier to check as plain data.
 */
export type MarkPaper = { sectionId: string; subjectId: string };

export type NextMarkPaper = MarkPaper & {
  /** What the "Next" button says after "Next: ". */
  label: string;
};

const sameClass = (section: MarkSectionOption, subject: MarkSubjectOption) =>
  subject.classLevelId === section.classLevelId;

/**
 * The teacher's own papers in the order the pickers show them: sections as listed, then subjects
 * as listed. An allocation whose section is closed or whose subject has no paper to mark is left
 * out, and one that was recorded twice (a primary and an assistant row) counts once.
 */
export function ownPapersInOrder(
  sections: MarkSectionOption[],
  subjects: MarkSubjectOption[],
  own: MarkPaper[],
): MarkPaper[] {
  const mine = new Set(own.map((p) => `${p.sectionId}:${p.subjectId}`));
  const out: MarkPaper[] = [];
  for (const section of sections) {
    for (const subject of subjects) {
      if (!sameClass(section, subject)) continue;
      if (mine.has(`${section.id}:${subject.subjectId}`)) out.push({ sectionId: section.id, subjectId: subject.subjectId });
    }
  }
  return out;
}

/**
 * The paper to open after the one on screen.
 *
 * For somebody working through their own papers it is their next one, which may be in another
 * section. For anybody else (the exam office, a class teacher entering a colleague's marks) it
 * is the next subject of the same section. Nothing after the last one: the button goes away
 * instead of starting again from the top, so "no button" means "you are done".
 */
export function nextPaper(
  sections: MarkSectionOption[],
  subjects: MarkSubjectOption[],
  ownInOrder: MarkPaper[],
  current: MarkPaper,
): NextMarkPaper | null {
  const section = sections.find((s) => s.id === current.sectionId);
  if (!section) return null;

  const at = ownInOrder.findIndex((p) => p.sectionId === current.sectionId && p.subjectId === current.subjectId);
  if (at >= 0) {
    const next = ownInOrder[at + 1];
    if (!next) return null;
    const nextSection = sections.find((s) => s.id === next.sectionId);
    const nextSubject = subjects.find((s) => s.subjectId === next.subjectId && nextSection && sameClass(nextSection, s));
    if (!nextSection || !nextSubject) return null;
    return {
      ...next,
      label: next.sectionId === current.sectionId ? nextSubject.subjectName : `${nextSection.label} · ${nextSubject.subjectName}`,
    };
  }

  const ofSection = subjects.filter((s) => sameClass(section, s));
  const here = ofSection.findIndex((s) => s.subjectId === current.subjectId);
  const next = here >= 0 ? ofSection[here + 1] : undefined;
  return next ? { sectionId: section.id, subjectId: next.subjectId, label: next.subjectName } : null;
}
