import type { BOARD_LABEL } from '@/lib/validation/common';

type Family = keyof typeof BOARD_LABEL;
export type PakistanBoard = {
  code: string;
  name: string;
  /** The rules (grading scale, forms) the app already has for this board's family. */
  family: Family;
  /** True when the board has its own grading the app does not model yet, so the family's is used meanwhile. */
  borrowedRules?: boolean;
};

// Every board a Pakistani school sits Matric/Inter (or equivalent) with, by province.
// All nine Punjab boards share one grading scale and form layout, and likewise within the
// other provinces, so a board carries its family for the rules and its own name for display.
export const PROVINCES: { name: string; boards: PakistanBoard[] }[] = [
  { name: 'Federal (Islamabad)', boards: [{ code: 'FBISE', name: 'Federal Board (FBISE), Islamabad', family: 'FBISE' }] },
  {
    name: 'Punjab',
    boards: ['Lahore', 'Rawalpindi', 'Gujranwala', 'Faisalabad', 'Multan', 'Sargodha', 'Bahawalpur', 'D.G. Khan', 'Sahiwal'].map((city) => ({
      code: `BISE_${city.toUpperCase().replace(/[^A-Z]/g, '')}`,
      name: `BISE ${city}`,
      family: 'PUNJAB' as const,
    })),
  },
  {
    name: 'Khyber Pakhtunkhwa',
    boards: ['Peshawar', 'Mardan', 'Abbottabad', 'Swat', 'Kohat', 'Bannu', 'D.I. Khan', 'Malakand'].map((city) => ({
      code: `BISE_${city.toUpperCase().replace(/[^A-Z]/g, '')}`,
      name: `BISE ${city}`,
      family: 'KPK' as const,
    })),
  },
  {
    name: 'Sindh',
    boards: [
      { code: 'BSEK', name: 'Board of Secondary Education Karachi', family: 'SINDH' },
      { code: 'BIEK', name: 'Board of Intermediate Education Karachi', family: 'SINDH' },
      ...['Hyderabad', 'Sukkur', 'Larkana', 'Mirpurkhas', 'Shaheed Benazirabad'].map((city) => ({
        code: `BISE_${city.toUpperCase().replace(/[^A-Z]/g, '')}`,
        name: `BISE ${city}`,
        family: 'SINDH' as const,
      })),
    ],
  },
  { name: 'Balochistan', boards: [{ code: 'BBISE_QUETTA', name: 'BBISE Quetta', family: 'BALOCHISTAN' }] },
  { name: 'Azad Jammu & Kashmir', boards: [{ code: 'BISE_MIRPUR', name: 'BISE Mirpur (AJK)', family: 'FBISE', borrowedRules: true }] },
  { name: 'Gilgit-Baltistan', boards: [{ code: 'FBISE_GB', name: 'Federal Board (FBISE), for Gilgit-Baltistan', family: 'FBISE' }] },
  {
    name: 'Private and international',
    boards: [
      { code: 'AKU_EB', name: 'Aga Khan University Examination Board', family: 'AKU_EB' },
      { code: 'ZIAUDDIN', name: 'Ziauddin University Examination Board', family: 'FBISE', borrowedRules: true },
      { code: 'CAMBRIDGE', name: 'Cambridge (O Level / A Level)', family: 'CAMBRIDGE' },
    ],
  },
  {
    name: 'Madaris (religious boards)',
    boards: [
      { code: 'WAFAQ_ARABIA', name: 'Wafaq-ul-Madaris Al-Arabia', family: 'FBISE', borrowedRules: true },
      { code: 'TANZEEM', name: 'Tanzeem-ul-Madaris Ahle Sunnat', family: 'FBISE', borrowedRules: true },
      { code: 'WAFAQ_SALAFIA', name: 'Wafaq-ul-Madaris Al-Salafia', family: 'FBISE', borrowedRules: true },
      { code: 'RABITA', name: 'Rabita-tul-Madaris Al-Islamia', family: 'FBISE', borrowedRules: true },
      { code: 'WAFAQ_SHIA', name: 'Wafaq-ul-Madaris Al-Shia', family: 'FBISE', borrowedRules: true },
    ],
  },
];

export const ALL_BOARDS = PROVINCES.flatMap((p) => p.boards.map((b) => ({ ...b, province: p.name })));
export const boardByCode = (code: string) => ALL_BOARDS.find((b) => b.code === code);
