// Typical subjects for each stage and how they are weighed against each other, from the National
// Curriculum Council's Scheme of Studies 2024. Only a starting point: periods are scaled to each class's
// own week, and every box stays editable. Classes 11–12 differ too much by group to guess.

type Template = Record<string, number>;

const PRE_PRIMARY: Template = { English: 5, Urdu: 5, Mathematics: 5, 'General Knowledge': 3, Drawing: 3 };
const CLASS_1_3: Template = { English: 6, Urdu: 6, Mathematics: 5, Islamiyat: 5, 'Nazra Quran': 3, 'General Knowledge': 4, Computer: 2, Drawing: 2 };
const CLASS_4_5: Template = { English: 6, Urdu: 6, Mathematics: 6, Islamiyat: 4, 'Nazra Quran': 3, 'General Science': 6, 'Social Studies': 5, Computer: 2, Drawing: 2 };
const CLASS_6_8: Template = { English: 5, Urdu: 5, Mathematics: 5, Islamiyat: 3, 'Translation of Quran': 2, 'General Science': 5, 'Social Studies': 6, Computer: 4 };
const SECONDARY: Template = { English: 4, Urdu: 4, Mathematics: 6, 'Translation of Quran': 3, Physics: 6, Chemistry: 6, Biology: 6 };
const CLASS_9: Template = { ...SECONDARY, Islamiyat: 4 };
const CLASS_10: Template = { ...SECONDARY, 'Pakistan Studies': 4 };

// What schools commonly call the same subject.
const ALIASES: Record<string, string> = {
  maths: 'Mathematics',
  math: 'Mathematics',
  numeracy: 'Mathematics',
  science: 'General Science',
  'computer science': 'Computer',
  ict: 'Computer',
  art: 'Drawing',
  'art and drawing': 'Drawing',
  'art & drawing': 'Drawing',
  'pak studies': 'Pakistan Studies',
  'pakistan study': 'Pakistan Studies',
  gk: 'General Knowledge',
  islamiat: 'Islamiyat',
  quran: 'Nazra Quran',
  'tarjuma tul quran': 'Translation of Quran',
};

export const templateName = (subjectName: string) => {
  const n = subjectName.trim().toLowerCase();
  return ALIASES[n] ?? ALL_NAMES.find((x) => x.toLowerCase() === n) ?? null;
};

type ClassLevel = { code: string; name_en: string; board_stage?: string | null };

// Class number from the code or name ("9", "Class 9", "Grade 9"); pre-primary by stage or name.
export function subjectTemplate(c: ClassLevel): Template | null {
  const n = Number(c.code.match(/^\d+$/)?.[0] ?? c.name_en.match(/\b(\d{1,2})\b/)?.[1]);
  if (n >= 1 && n <= 3) return CLASS_1_3;
  if (n === 4 || n === 5) return CLASS_4_5;
  if (n >= 6 && n <= 8) return CLASS_6_8;
  if (n === 9) return CLASS_9;
  if (n === 10) return CLASS_10;
  if (n) return null;
  if (c.board_stage === 'pre_primary' || /nursery|kg|kinder|prep|play|montessori|pre/i.test(`${c.code} ${c.name_en}`)) return PRE_PRIMARY;
  return null;
}

const ALL_NAMES = [...new Set([PRE_PRIMARY, CLASS_1_3, CLASS_4_5, CLASS_6_8, CLASS_9, CLASS_10].flatMap(Object.keys))];

// The template subjects a school's classes need that it has no subject for yet.
export function missingSubjects(classes: ClassLevel[], subjectNames: string[]): string[] {
  const have = new Set(subjectNames.map(templateName).filter(Boolean));
  const need = new Set(classes.flatMap((c) => Object.keys(subjectTemplate(c) ?? {})));
  return ALL_NAMES.filter((n) => need.has(n) && !have.has(n));
}
