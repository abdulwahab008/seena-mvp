import { describe, expect, it } from 'vitest';
import { missingSubjects, subjectTemplate, templateName } from './subject-templates';

const cls = (code: string, name_en: string, board_stage: string | null = null) => ({ code, name_en, board_stage });

describe('subject templates', () => {
  it('gives each stage its own subjects', () => {
    expect(Object.keys(subjectTemplate(cls('NUR', 'Nursery', 'pre_primary'))!)).toContain('Drawing');
    expect(subjectTemplate(cls('3', 'Class 3'))!['General Knowledge']).toBeGreaterThan(0);
    expect(subjectTemplate(cls('5', 'Class 5'))!.Drawing).toBeGreaterThan(0);
    expect(subjectTemplate(cls('7', 'Class 7'))!.Drawing).toBeUndefined();
    expect(subjectTemplate(cls('9', 'Class 9'))!.Physics).toBeGreaterThan(0);
    expect(subjectTemplate(cls('10', 'Class 10'))!['Pakistan Studies']).toBeGreaterThan(0);
    expect(subjectTemplate(cls('G9', 'Grade 9'))!.Chemistry).toBeGreaterThan(0);
    expect(subjectTemplate(cls('PG', 'Playgroup'))).not.toBeNull();
    expect(subjectTemplate(cls('11', 'Class 11'))).toBeNull();
  });

  it('matches the names schools use, and lists only what the school lacks', () => {
    expect(templateName('Maths')).toBe('Mathematics');
    expect(templateName('art')).toBe('Drawing');
    expect(templateName('Arabic')).toBeNull();
    expect(missingSubjects([cls('1', 'Class 1'), cls('2', 'Class 2')], ['Maths', 'english', 'Urdu', 'Islamiat'])).toEqual([
      'General Knowledge',
      'Drawing',
      'Nazra Quran',
      'Computer',
    ]);
  });
});
