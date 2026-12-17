// FR-C14: the file layer of the bulk student import dry run.
//
// CSV, not XLSX — see the header of
// supabase/migrations/20260731820000_bulk_student_import_dry_run.sql for
// why. Everything here is pure: no Supabase client, no fetch, no Date
// other than the injectable `today`, so the whole rule set is unit
// testable and nothing in it can write a student row.
//
// The rules below mirror real constraints in the schema. Keep them in
// sync with:
//   * student.chk_dob_reasonable  (dob in the last 25 years, not future)
//   * student.chk_bform_format    (#####-#######-#)
//   * create_student()'s B-Form normalisation (13 digits, any punctuation)
//   * public.gender enum
// The database is the gate; these are what make the dry-run report useful
// before anything reaches it.

import { toIsoDate } from './staff-import';

// Required columns must be in the file and filled on every row; optional ones may be left out entirely.
export const REQUIRED_IMPORT_COLUMNS = ['name_en', 'father_name_en', 'gender', 'class'] as const;
export const OPTIONAL_IMPORT_COLUMNS = [
  'dob',
  'gr_number',
  'section',
  'father_cnic',
  'father_phone',
  'name_ur',
  'father_name_ur',
  'b_form_no',
  'religion',
  'nationality',
  'blood_group',
] as const;
export const STUDENT_IMPORT_COLUMNS = [...REQUIRED_IMPORT_COLUMNS, ...OPTIONAL_IMPORT_COLUMNS] as const;

export type StudentImportColumn = (typeof STUDENT_IMPORT_COLUMNS)[number];

export const IMPORT_CHUNK_SIZE = 500;
export const MAX_IMPORT_FILE_SIZE = 10 * 1024 * 1024;

// Mirrors student.chk_dob_reasonable.
const MAX_AGE_YEARS = 25;

export type ImportIssueSeverity = 'error' | 'warning';
export type ImportRowSeverity = 'ok' | 'warning' | 'error';

export type ImportIssue = {
  column: string;
  code: string;
  severity: ImportIssueSeverity;
  message: string;
};

export type RawImportRow = { rowNo: number; raw: Record<string, string> };

export type NormalisedStudentRow = {
  gr_number: string | null;
  name_en: string | null;
  name_ur: string | null;
  father_name_en: string | null;
  father_name_ur: string | null;
  dob: string | null;
  gender: string | null;
  class_level_id: string | null;
  section_id: string | null;
  /** A section the file names that does not exist yet; commit_import_batch() makes it first. */
  new_section: string | null;
  /** A class the file names that the school does not have yet; commit_import_batch() makes it first. */
  new_class: string | null;
  father_cnic: string | null;
  father_phone: string | null;
  b_form_no: string | null;
  religion: string | null;
  nationality: string | null;
  blood_group: string | null;
};

export type ValidatedImportRow = RawImportRow & {
  normalised: NormalisedStudentRow;
  errors: ImportIssue[];
  severity: ImportRowSeverity;
};

export type ClassOption = { id: string; code: string; name_en: string };
/** `seats_free` (capacity minus active students) lets the dry run catch a full section before commit does. */
export type SectionOption = { id: string; class_level_id: string; name: string; seats_free?: number };

// ── parsing ──────────────────────────────────────────────────────────────

/**
 * RFC 4180-shaped CSV: quoted fields may contain commas, newlines and
 * doubled quotes. Line endings are normalised up front so the state
 * machine only ever sees '\n'.
 */
export function parseCsv(text: string): string[][] {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch !== '"') {
        field += ch;
      } else if (src[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** An Excel workbook is a zip (PK) or, in the old .xls format, an OLE file; either way it is not CSV. */
export function isExcelFile(text: string): boolean {
  return text.startsWith('PK\u0003\u0004') || text.startsWith('\ufffd\ufffd\u0011');
}

export const EXCEL_FILE_MESSAGE = 'This is an Excel file. In Excel choose File > Save As, pick CSV as the type, and upload that file.';

/** The template marks its headings "name_en (required)"; the mark is not part of the name. */
export function headerName(cell: string): string {
  return cell.trim().toLowerCase().replace(/\s*\((required|optional)\)$/, '');
}

function normaliseHeaderCell(cell: string): string {
  return headerName(cell).replace(/\s+/g, '_');
}

export type HeaderCheckResult =
  | { ok: true; columns: string[] }
  | { ok: false; missing: string[]; unexpected: string[]; duplicated: string[]; message: string };

/**
 * AC: a header set that does not match the published template is rejected
 * BEFORE any row is parsed — no batch row, no upload, no report. Column
 * order and letter case do not matter; the set does.
 */
export function validateImportHeader(cells: string[]): HeaderCheckResult {
  const seen = cells.map(normaliseHeaderCell).filter((c) => c.length > 0);
  const expected = new Set<string>(STUDENT_IMPORT_COLUMNS);

  const missing = REQUIRED_IMPORT_COLUMNS.filter((c) => !seen.includes(c));
  const unexpected = [...new Set(seen.filter((c) => !expected.has(c)))];
  const duplicated = [...new Set(seen.filter((c, i) => seen.indexOf(c) !== i))];

  if (missing.length === 0 && unexpected.length === 0 && duplicated.length === 0) {
    return { ok: true, columns: seen };
  }

  const parts: string[] = [];
  if (missing.length) parts.push(`missing ${missing.join(', ')}`);
  if (unexpected.length) parts.push(`unexpected ${unexpected.join(', ')}`);
  if (duplicated.length) parts.push(`repeated ${duplicated.join(', ')}`);

  return {
    ok: false,
    missing,
    unexpected,
    duplicated,
    message: `This file's columns do not match the student import template (${parts.join('; ')}). Required: ${REQUIRED_IMPORT_COLUMNS.join(', ')}. Optional: ${OPTIONAL_IMPORT_COLUMNS.join(', ')}. Download the template, copy your data into it, and upload again.`,
  };
}

/**
 * Maps the data lines onto the header's column names. `rowNo` is the
 * source line number in the file — line 1 is the header, so the first
 * data row is 2, matching Excel's own row gutter. Fully blank lines are
 * skipped without disturbing the numbering of the rows after them.
 */
export function toRawRows(matrix: string[][], columns: string[]): RawImportRow[] {
  const out: RawImportRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i]!;
    if (cells.every((c) => c.trim() === '')) continue;
    const raw: Record<string, string> = {};
    columns.forEach((col, idx) => {
      raw[col] = (cells[idx] ?? '').trim();
    });
    out.push({ rowNo: i + 1, raw });
  }
  return out;
}

// ── validation ───────────────────────────────────────────────────────────

const GENDER_ALIASES: Record<string, string> = {
  m: 'male',
  male: 'male',
  f: 'female',
  female: 'female',
  o: 'other',
  other: 'other',
};

function key(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
  i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12',
};

/** "Class 5", "class-V", "Grade five", "5th" and "5" all become "5"; other names are just lower-cased. */
export function classKey(value: string): string {
  const k = key(value)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(class|grade|std|standard|level)\b/g, ' ')
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return NUMBER_WORDS[k] ?? k;
}

/** "section b" and "b" become "B"; longer names keep their own spelling. */
function sectionName(value: string): string {
  const v = value.trim().replace(/^section\s+/i, '').trim();
  return v.length <= 2 ? v.toUpperCase() : v;
}

/**
 * Renders the configured classes for an error message, collapsing runs of
 * three or more consecutive numeric codes: `NUR, KG, 1..12`.
 */
export function formatClassChoices(classes: ClassOption[]): string {
  const codes = classes.map((c) => c.code);
  const parts: string[] = [];
  let i = 0;
  while (i < codes.length) {
    if (!Number.isInteger(Number(codes[i])) || codes[i]!.trim() === '') {
      parts.push(codes[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < codes.length && Number(codes[j + 1]) === Number(codes[j]) + 1) j++;
    if (j - i >= 2) {
      parts.push(`${codes[i]}..${codes[j]}`);
      i = j + 1;
    } else {
      parts.push(codes[i]!);
      i++;
    }
  }
  return parts.join(', ');
}

function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

/** +92 form of a Pakistani mobile number, or null; the same forms import_guardian_contacts() accepts. */
export function toPkMobile(value: string): string | null {
  const d = value.replace(/[^0-9]/g, '');
  if (/^923\d{9}$/.test(d)) return `+${d}`;
  if (/^03\d{9}$/.test(d)) return `+92${d.slice(1)}`;
  if (/^3\d{9}$/.test(d)) return `+92${d}`;
  return null;
}

function severityOf(errors: ImportIssue[]): ImportRowSeverity {
  if (errors.some((e) => e.severity === 'error')) return 'error';
  if (errors.some((e) => e.severity === 'warning')) return 'warning';
  return 'ok';
}

/**
 * Validates every row against the configured class catalogue and against
 * the rest of the file. `today` is injectable so the date-range rule is
 * testable without freezing the clock.
 */
export function validateStudentImportRows(
  rows: RawImportRow[],
  classes: ClassOption[],
  today: Date = new Date(),
  sections?: SectionOption[],
): ValidatedImportRow[] {
  const classChoices = formatClassChoices(classes);
  const classByKey = new Map<string, ClassOption>();
  for (const c of classes) {
    for (const k of [key(c.code), key(c.name_en), classKey(c.code), classKey(c.name_en)]) if (!classByKey.has(k)) classByKey.set(k, c);
  }

  const latestDob = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const earliestDob = Date.UTC(today.getUTCFullYear() - MAX_AGE_YEARS, today.getUTCMonth(), today.getUTCDate());

  const validated: ValidatedImportRow[] = rows.map(({ rowNo, raw }) => {
    const errors: ImportIssue[] = [];
    const get = (column: StudentImportColumn) => (raw[column] ?? '').trim();
    const orNull = (v: string) => (v === '' ? null : v);

    const nameEn = get('name_en');
    if (nameEn === '') {
      errors.push({ column: 'name_en', code: 'REQUIRED', severity: 'error', message: 'Student name is required.' });
    }

    if (get('father_name_en') === '') {
      errors.push({ column: 'father_name_en', code: 'REQUIRED', severity: 'error', message: "Father's name is required." });
    }

    const dobRaw = get('dob');
    let dob: string | null = null;
    if (dobRaw === '') {
      errors.push({
        column: 'dob',
        code: 'DOB_MISSING',
        severity: 'warning',
        message: 'No date of birth - the student imports, but add it before issuing certificates or board forms.',
      });
    } else {
      const iso = toIsoDate(dobRaw);
      const parsed = iso ? parseIsoDate(iso) : null;
      if (!parsed) {
        errors.push({
          column: 'dob',
          code: 'INVALID_DATE',
          severity: 'error',
          message: `'${dobRaw}' is not a valid date - write it like 12/04/2016 or 2016-04-12.`,
        });
      } else if (parsed.getTime() > latestDob) {
        errors.push({ column: 'dob', code: 'DOB_OUT_OF_RANGE', severity: 'error', message: 'Date of birth is in the future.' });
      } else if (parsed.getTime() < earliestDob) {
        errors.push({
          column: 'dob',
          code: 'DOB_OUT_OF_RANGE',
          severity: 'error',
          message: `Date of birth implies an age over ${MAX_AGE_YEARS}.`,
        });
      } else {
        dob = iso;
      }
    }

    const genderRaw = get('gender');
    let gender: string | null = null;
    if (genderRaw === '') {
      errors.push({ column: 'gender', code: 'REQUIRED', severity: 'error', message: 'Gender is required.' });
    } else {
      const mapped = GENDER_ALIASES[key(genderRaw)];
      if (!mapped) {
        errors.push({
          column: 'gender',
          code: 'UNKNOWN_GENDER',
          severity: 'error',
          message: `Unknown gender '${genderRaw}' - expected one of male, female, other.`,
        });
      } else gender = mapped;
    }

    // AC: a class name that does not match a configured class blocks the
    // row, and the message names what the file said and what is allowed.
    const classRaw = get('class');
    let classLevelId: string | null = null;
    let newClass: string | null = null;
    if (classRaw === '') {
      errors.push({
        column: 'class',
        code: 'UNKNOWN_CLASS',
        severity: 'error',
        message: `Class is required - expected one of ${classChoices}`,
      });
    } else {
      const match = classByKey.get(key(classRaw)) ?? classByKey.get(classKey(classRaw));
      if (!match) {
        newClass = classRaw.replace(/\s+/g, ' ');
        errors.push({
          column: 'class',
          code: 'CLASS_WILL_BE_CREATED',
          severity: 'warning',
          message: `Class '${newClass}' does not exist yet; it is made when you import.`,
        });
      } else classLevelId = match.id;
    }

    const sectionRaw = get('section');
    let sectionId: string | null = null;
    let newSection: string | null = null;
    if (newClass || (classLevelId && sections)) {
      const ofClass = classLevelId && sections ? sections.filter((s) => s.class_level_id === classLevelId) : [];
      const wanted = sectionRaw === '' ? (ofClass.length ? null : 'A') : sectionName(sectionRaw);
      const match = wanted === null ? undefined : ofClass.find((s) => key(s.name) === key(wanted));
      if (match) sectionId = match.id;
      else if (wanted !== null) {
        newSection = wanted;
        errors.push({
          column: 'section',
          code: 'SECTION_WILL_BE_CREATED',
          severity: 'warning',
          message: `Section ${wanted} of ${classRaw} does not exist yet; it is made when you import.`,
        });
      }
    }

    const cnicRaw = get('father_cnic');
    const cnicDigits = cnicRaw.replace(/[^0-9]/g, '');
    let fatherCnic: string | null = null;
    if (cnicRaw !== '') {
      if (cnicDigits.length !== 13) {
        errors.push({ column: 'father_cnic', code: 'CNIC_INVALID', severity: 'error', message: `'${cnicRaw}' is not a valid CNIC - it must have 13 digits, e.g. 35202-1234567-1.` });
      } else fatherCnic = `${cnicDigits.slice(0, 5)}-${cnicDigits.slice(5, 12)}-${cnicDigits.slice(12)}`;
    }

    const phoneRaw = get('father_phone');
    const fatherPhone = phoneRaw === '' ? null : toPkMobile(phoneRaw);
    if (phoneRaw !== '' && !fatherPhone) {
      // Old registers are full of placeholders like "123"; the student still imports, without the number.
      errors.push({ column: 'father_phone', code: 'PHONE_INVALID', severity: 'warning', message: `'${phoneRaw}' is not a Pakistani mobile number, so it is left out. Add the right number later, e.g. 0300 1234567.` });
    }
    if (cnicRaw === '' && !fatherPhone) {
      errors.push({
        column: 'father_cnic',
        code: 'FATHER_CONTACT_MISSING',
        severity: 'warning',
        message: "No father's CNIC or phone - the student imports, but no parent is linked: no sibling discount, parent portal or SMS until one is added.",
      });
    }

    // AC: a missing B-Form number is a WARNING and the row stays
    // importable — it is only required downstream, at board registration.
    const bFormRaw = get('b_form_no');
    let bForm: string | null = null;
    if (bFormRaw === '') {
      errors.push({
        column: 'b_form_no',
        code: 'BFORM_MISSING',
        severity: 'warning',
        message: 'No B-Form number - the student can still be imported, but it is required before board registration.',
      });
    } else {
      const digits = bFormRaw.replace(/[^0-9]/g, '');
      if (digits.length !== 13) {
        errors.push({
          column: 'b_form_no',
          code: 'BFORM_INVALID_FORMAT',
          severity: 'error',
          message: `'${bFormRaw}' is not a valid B-Form number - it must have 13 digits, e.g. 42101-1234567-8.`,
        });
      } else {
        bForm = `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
      }
    }

    const normalised: NormalisedStudentRow = {
      gr_number: orNull(get('gr_number')),
      name_en: orNull(nameEn),
      name_ur: orNull(get('name_ur')),
      father_name_en: orNull(get('father_name_en')),
      father_name_ur: orNull(get('father_name_ur')),
      dob,
      gender,
      class_level_id: classLevelId,
      section_id: sectionId,
      new_section: newSection,
      new_class: newClass,
      father_cnic: fatherCnic,
      father_phone: fatherPhone,
      b_form_no: bForm,
      religion: orNull(get('religion')),
      nationality: orNull(get('nationality')) ?? 'PK',
      blood_group: orNull(get('blood_group')),
    };

    return { rowNo, raw, normalised, errors, severity: 'ok' };
  });

  markDuplicates(validated, 'gr_number', 'GR number');
  markDuplicates(validated, 'b_form_no', 'B-Form number');
  markSamePerson(validated);
  if (sections) markFullSections(validated, sections);

  for (const row of validated) row.severity = severityOf(row.errors);
  return validated;
}

/**
 * Places rows the way commit_import_batch() does (the named section, else the class's section with the
 * most free seats) and blocks the rows that would not fit, so the dry run does not promise rows the
 * commit then refuses. Skipped when seat counts were not supplied.
 */
function markFullSections(rows: ValidatedImportRow[], sections: SectionOption[]): void {
  if (sections.some((s) => s.seats_free === undefined)) return;
  const free = new Map(sections.map((s) => [s.id, s.seats_free!]));
  for (const row of rows) {
    const { class_level_id: classId, section_id: sectionId } = row.normalised;
    if (!classId || row.normalised.new_section || row.errors.some((e) => e.severity === 'error')) continue;
    const candidates = sections.filter((s) => (sectionId ? s.id === sectionId : s.class_level_id === classId));
    const best = candidates.reduce<SectionOption | null>((b, s) => (free.get(s.id)! > (b ? free.get(b.id)! : 0) ? s : b), null);
    if (best) {
      free.set(best.id, free.get(best.id)! - 1);
      continue;
    }
    const cls = row.raw.class ?? '';
    row.errors.push({
      column: sectionId ? 'section' : 'class',
      code: 'SECTION_FULL',
      severity: 'error',
      message: sectionId
        ? `Section '${row.raw.section}' of class '${cls}' is full - raise its capacity under Classes & Sections or choose another section.`
        : `Class '${cls}' has no free seats left in any section - raise a section's capacity or add a section under Classes & Sections.`,
    });
  }
}

/**
 * AC: the same GR number appearing twice WITHIN the file blocks BOTH
 * occurrences, not only the second. Rows that already carry an issue on
 * that column are left alone — one message per broken cell.
 */
function markDuplicates(rows: ValidatedImportRow[], column: 'gr_number' | 'b_form_no', label: string): void {
  const byValue = new Map<string, ValidatedImportRow[]>();
  for (const row of rows) {
    const value = row.normalised[column];
    if (!value) continue;
    const bucket = byValue.get(value);
    if (bucket) bucket.push(row);
    else byValue.set(value, [row]);
  }

  for (const [value, group] of byValue) {
    if (group.length < 2) continue;
    const where = group.map((r) => r.rowNo).join(', ');
    for (const row of group) {
      if (row.errors.some((e) => e.column === column)) continue;
      row.errors.push({
        column,
        code: 'DUPLICATE_IN_FILE',
        severity: 'error',
        message: `${label} '${value}' appears more than once in this file (rows ${where}) - every occurrence is blocked.`,
      });
    }
  }
}

/** lower(name)|lower(father name)|date of birth: how student_import_conflicts() spots a student already enrolled. */
export function personKey(n: NormalisedStudentRow): string | null {
  return n.name_en && n.father_name_en && n.dob ? `${key(n.name_en)}|${key(n.father_name_en)}|${n.dob}` : null;
}

/** Two rows with the same name, father and date of birth are probably one child typed twice. A warning: twins exist. */
function markSamePerson(rows: ValidatedImportRow[]): void {
  const first = new Map<string, number>();
  for (const row of rows) {
    const k = personKey(row.normalised);
    if (!k) continue;
    const seen = first.get(k);
    if (seen === undefined) first.set(k, row.rowNo);
    else
      row.errors.push({ column: 'name_en', code: 'POSSIBLE_DUPLICATE', severity: 'warning', message: `Same name, father and date of birth as row ${seen}. Is this the same student?` });
  }
}

export type StudentConflicts = { gr_numbers: string[]; bform_digits: string[]; people: string[] };

/** Marks rows matching students already in the school, as student_import_conflicts() reported them. */
export function markExistingStudents(rows: ValidatedImportRow[], existing: StudentConflicts): ValidatedImportRow[] {
  const gr = new Set(existing.gr_numbers);
  const bform = new Set(existing.bform_digits);
  const people = new Set(existing.people);
  for (const row of rows) {
    const n = row.normalised;
    if (n.gr_number && gr.has(n.gr_number))
      row.errors.push({ column: 'gr_number', code: 'GR_NUMBER_IN_USE', severity: 'error', message: `GR number '${n.gr_number}' already belongs to a student of this school.` });
    if (n.b_form_no && bform.has(n.b_form_no.replace(/\D/g, '')))
      row.errors.push({ column: 'b_form_no', code: 'ALREADY_A_STUDENT', severity: 'error', message: `A student with B-Form '${n.b_form_no}' is already in the school.` });
    const p = personKey(n);
    if (p && people.has(p))
      row.errors.push({ column: 'name_en', code: 'POSSIBLE_DUPLICATE', severity: 'warning', message: 'A student with the same name, father and date of birth is already in the school.' });
    row.severity = severityOf(row.errors);
  }
  return rows;
}

// ── staging payload ──────────────────────────────────────────────────────

export type StagedImportRow = {
  row_no: number;
  raw: Record<string, string>;
  normalised: NormalisedStudentRow;
  errors: ImportIssue[];
};

export function toStagePayload(rows: ValidatedImportRow[]): StagedImportRow[] {
  return rows.map((r) => ({ row_no: r.rowNo, raw: r.raw, normalised: r.normalised, errors: r.errors }));
}

export function chunkRows<T>(rows: T[], size: number = IMPORT_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

// ── failure report (FR-C15) ──────────────────────────────────────────────

export type FailureReportRow = {
  rowNo: number;
  raw: Record<string, string>;
  errors: ImportIssue[];
};

const FAILURE_REPORT_COLUMNS = ['row', 'gr_number', 'name_en', 'class', 'column', 'code', 'message'] as const;

/** RFC 4180 quoting. Exported because FR-T11's board export writes CSV too. */
export function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * FR-C15: the report a school takes away when a commit imports 4,882 of
 * 5,000 rows. One line per broken cell, not per row, so a row with two
 * problems produces two lines — the same shape the on-screen table has,
 * except the screen shows the first 200 and this is all of them.
 *
 * Only error-severity issues are listed: a warning did not block anything,
 * and a report full of rows that imported fine is a report nobody reads.
 */
export function buildFailureReportCsv(rows: FailureReportRow[]): string {
  const lines = [FAILURE_REPORT_COLUMNS.join(',')];
  for (const row of rows) {
    for (const issue of row.errors) {
      if (issue.severity !== 'error') continue;
      lines.push(
        [
          String(row.rowNo),
          row.raw.gr_number ?? '',
          row.raw.name_en ?? '',
          row.raw.class ?? '',
          issue.column,
          issue.code,
          issue.message,
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

export function buildStudentImportTemplateCsv(): string {
  const example: Record<StudentImportColumn, string> = {
    name_en: 'Ayesha Khan',
    father_name_en: 'Imran Khan',
    dob: '2016-04-12',
    gender: 'female',
    class: '1',
    gr_number: '', // blank: one is allocated at commit
    section: '', // blank: the least-filled section of the class
    father_cnic: '42101-1234567-1',
    father_phone: '0300 1234567',
    name_ur: '',
    father_name_ur: '',
    b_form_no: '42101-1234567-8',
    religion: '',
    nationality: 'PK',
    blood_group: '',
  };
  const headings = [...REQUIRED_IMPORT_COLUMNS.map((c) => `${c} (required)`), ...OPTIONAL_IMPORT_COLUMNS.map((c) => `${c} (optional)`)];
  return `${headings.join(',')}\n${STUDENT_IMPORT_COLUMNS.map((c) => example[c]).join(',')}\n`;
}
