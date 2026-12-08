import { describe, expect, it } from 'vitest';
import { nationalStageOf, subjectKey } from './subject-templates';

const cls = (code: string, name_en: string, board_stage: string | null = null) => ({ code, name_en, board_stage });

describe('national scheme starting point', () => {
  it('puts each class in its stage, with that stage’s subjects', () => {
    expect(nationalStageOf(cls('NUR', 'Nursery', 'pre_primary'))?.name).toBe('Pre-primary');
    expect(nationalStageOf(cls('PG', 'Playgroup'))?.name).toBe('Pre-primary');
    expect(nationalStageOf(cls('3', 'Class 3'))?.subjects['General Knowledge']).toBeGreaterThan(0);
    expect(nationalStageOf(cls('5', 'Class 5'))?.subjects.Drawing).toBeGreaterThan(0);
    expect(nationalStageOf(cls('7', 'Class 7'))?.subjects.Drawing).toBeUndefined();
    expect(nationalStageOf(cls('G9', 'Grade 9'))?.subjects.Physics).toBeGreaterThan(0);
    expect(nationalStageOf(cls('10', 'Class 10'))?.subjects['Pakistan Studies']).toBeGreaterThan(0);
    expect(nationalStageOf(cls('11', 'Class 11'))).toBeNull();
  });

  it('matches the names schools use for the same subject', () => {
    expect(subjectKey('Maths')).toBe(subjectKey('Mathematics'));
    expect(subjectKey(' islamiat ')).toBe(subjectKey('Islamiyat'));
    expect(subjectKey('Art')).toBe(subjectKey('Drawing'));
    expect(subjectKey('Arabic')).not.toBe(subjectKey('Urdu'));
  });
});
