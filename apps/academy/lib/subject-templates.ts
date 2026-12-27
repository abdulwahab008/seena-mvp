// The National Curriculum Council's Scheme of Studies 2024, offered once as a starting point for a
// school's own stages. After that the stages, their classes and their subjects are the school's to change.

type Subjects = Record<string, number>;
type ClassLevel = { code: string; name_en: string; board_stage?: string | null };

const SECONDARY: Subjects = { English: 4, Urdu: 4, Mathematics: 6, 'Translation of Quran': 3, Physics: 6, Chemistry: 6, Biology: 6 };

export const NATIONAL_STAGES: { name: string; subjects: Subjects; holds: (n: number | null, c: ClassLevel) => boolean }[] = [
  {
    name: 'Pre-primary',
    subjects: { English: 5, Urdu: 5, Mathematics: 5, 'General Knowledge': 3, Drawing: 3 },
    holds: (n, c) => n === null && (c.board_stage === 'pre_primary' || /nursery|kg|kinder|prep|play|montessori|pre/i.test(`${c.code} ${c.name_en}`)),
  },
  {
    name: 'Classes 1–3',
    subjects: { English: 6, Urdu: 6, Mathematics: 5, Islamiyat: 5, 'Nazra Quran': 3, 'General Knowledge': 4, Computer: 2, Drawing: 2 },
    holds: (n) => n !== null && n >= 1 && n <= 3,
  },
  {
    name: 'Classes 4–5',
    subjects: { English: 6, Urdu: 6, Mathematics: 6, Islamiyat: 4, 'Nazra Quran': 3, 'General Science': 6, 'Social Studies': 5, Computer: 2, Drawing: 2 },
    holds: (n) => n === 4 || n === 5,
  },
  {
    name: 'Classes 6–8',
    subjects: { English: 5, Urdu: 5, Mathematics: 5, Islamiyat: 3, 'Translation of Quran': 2, 'General Science': 5, 'Social Studies': 6, Computer: 4 },
    holds: (n) => n !== null && n >= 6 && n <= 8,
  },
  { name: 'Class 9', subjects: { ...SECONDARY, Islamiyat: 4 }, holds: (n) => n === 9 },
  { name: 'Class 10', subjects: { ...SECONDARY, 'Pakistan Studies': 4 }, holds: (n) => n === 10 },
];

// Class number from the code or name ("9", "Class 9", "Grade 9").
const classNumber = (c: ClassLevel) => {
  const n = Number(c.code.match(/^\d+$/)?.[0] ?? c.name_en.match(/\b(\d{1,2})\b/)?.[1]);
  return Number.isFinite(n) ? n : null;
};

export const nationalStageOf = (c: ClassLevel) => NATIONAL_STAGES.find((s) => s.holds(classNumber(c), c)) ?? null;

// What schools commonly call the same subject, so the scheme reuses a school's own "Maths" or "Islamiat".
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

export const subjectKey = (subjectName: string) => {
  const n = subjectName.trim().toLowerCase();
  return (ALIASES[n] ?? n).toLowerCase();
};
