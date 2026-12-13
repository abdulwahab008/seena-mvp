// Audit FIN-13: one PDF takes at most this many challans (one A4 page each). A campus with more
// is printed as several files, one per class, or one per section where a class is itself too big.
export const MAX_CHALLANS_PER_FILE = 400;

export type PrintGroup = {
  classLevelId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  challans: number;
};

export type PrintFile = {
  label: string;
  challans: number;
  classLevelId?: string;
  sectionId?: string;
  /** A single section with more challans than one file takes: cannot be printed in one go. */
  tooLarge?: boolean;
};

export type PrintPick = { classLevelId?: string; sectionId?: string };

/**
 * The files to print for a month. `groups` is one row per class and section with its number of
 * challans, in the order they should be printed. `pick` narrows to one class or one section.
 */
export function planChallanPrint(groups: PrintGroup[], pick: PrintPick = {}, max = MAX_CHALLANS_PER_FILE): PrintFile[] {
  const inScope = groups.filter(
    (g) => g.challans > 0 && (!pick.classLevelId || g.classLevelId === pick.classLevelId) && (!pick.sectionId || g.sectionId === pick.sectionId),
  );
  const total = inScope.reduce((n, g) => n + g.challans, 0);
  if (total === 0) return [];

  const sectionFile = (g: PrintGroup): PrintFile => ({
    label: `${g.className} · ${g.sectionName}`,
    challans: g.challans,
    classLevelId: g.classLevelId,
    sectionId: g.sectionId,
    ...(g.challans > max ? { tooLarge: true } : {}),
  });

  if (pick.sectionId) return inScope.map(sectionFile);
  if (total <= max) {
    return [
      pick.classLevelId
        ? { label: inScope[0]!.className, challans: total, classLevelId: pick.classLevelId }
        : { label: 'Every class', challans: total },
    ];
  }

  const files: PrintFile[] = [];
  const classIds = [...new Set(inScope.map((g) => g.classLevelId))];
  for (const classLevelId of classIds) {
    const ofClass = inScope.filter((g) => g.classLevelId === classLevelId);
    const classTotal = ofClass.reduce((n, g) => n + g.challans, 0);
    if (classTotal <= max) files.push({ label: ofClass[0]!.className, challans: classTotal, classLevelId });
    else files.push(...ofClass.map(sectionFile));
  }
  return files;
}

/** `period` is YYYY-MM. */
export function challanPdfHref(campusId: string, period: string, file: Pick<PrintFile, 'classLevelId' | 'sectionId'> = {}): string {
  const q = new URLSearchParams({ campus: campusId, period: `${period}-01` });
  if (file.classLevelId) q.set('class', file.classLevelId);
  if (file.sectionId) q.set('section', file.sectionId);
  return `/api/challans/batch/pdf?${q.toString()}`;
}
