import { describe, expect, it } from 'vitest';
import { nextPaper, ownPapersInOrder } from './mark-papers';

const sections = [
  { id: 's5a', label: 'Class 5 — A', classLevelId: 'c5', streamId: null },
  { id: 's5b', label: 'Class 5 — B', classLevelId: 'c5', streamId: null },
  { id: 's6a', label: 'Class 6 — A', classLevelId: 'c6', streamId: null },
];
const subjects = [
  { subjectId: 'eng', subjectName: 'English', classLevelId: 'c5' },
  { subjectId: 'eng', subjectName: 'English', classLevelId: 'c6' },
  { subjectId: 'mat', subjectName: 'Mathematics', classLevelId: 'c5' },
  { subjectId: 'mat', subjectName: 'Mathematics', classLevelId: 'c6' },
  { subjectId: 'urd', subjectName: 'Urdu', classLevelId: 'c5' },
];

describe('ownPapersInOrder', () => {
  it('lists own papers in picker order, whatever order they were allocated in', () => {
    const own = [
      { sectionId: 's6a', subjectId: 'mat' },
      { sectionId: 's5a', subjectId: 'mat' },
      { sectionId: 's5b', subjectId: 'eng' },
    ];
    expect(ownPapersInOrder(sections, subjects, own)).toEqual([
      { sectionId: 's5a', subjectId: 'mat' },
      { sectionId: 's5b', subjectId: 'eng' },
      { sectionId: 's6a', subjectId: 'mat' },
    ]);
  });

  it('leaves out a closed section, a subject with no paper, and counts a double allocation once', () => {
    const own = [
      { sectionId: 'gone', subjectId: 'mat' },
      { sectionId: 's6a', subjectId: 'urd' },
      { sectionId: 's5a', subjectId: 'eng' },
      { sectionId: 's5a', subjectId: 'eng' },
    ];
    expect(ownPapersInOrder(sections, subjects, own)).toEqual([{ sectionId: 's5a', subjectId: 'eng' }]);
  });
});

describe('nextPaper', () => {
  const own = ownPapersInOrder(sections, subjects, [
    { sectionId: 's5a', subjectId: 'eng' },
    { sectionId: 's5a', subjectId: 'mat' },
    { sectionId: 's6a', subjectId: 'mat' },
  ]);

  it('walks own papers, naming the section only when it changes', () => {
    expect(nextPaper(sections, subjects, own, { sectionId: 's5a', subjectId: 'eng' })).toEqual({
      sectionId: 's5a',
      subjectId: 'mat',
      label: 'Mathematics',
    });
    expect(nextPaper(sections, subjects, own, { sectionId: 's5a', subjectId: 'mat' })).toEqual({
      sectionId: 's6a',
      subjectId: 'mat',
      label: 'Class 6 — A · Mathematics',
    });
  });

  it('offers nothing after the last own paper', () => {
    expect(nextPaper(sections, subjects, own, { sectionId: 's6a', subjectId: 'mat' })).toBeNull();
  });

  it('moves to the next subject of the same section for a paper that is not the person’s own', () => {
    expect(nextPaper(sections, subjects, own, { sectionId: 's5b', subjectId: 'eng' })).toEqual({
      sectionId: 's5b',
      subjectId: 'mat',
      label: 'Mathematics',
    });
    expect(nextPaper(sections, subjects, [], { sectionId: 's5b', subjectId: 'urd' })).toBeNull();
  });

  it('offers nothing for a section that is not on the list', () => {
    expect(nextPaper(sections, subjects, own, { sectionId: 'gone', subjectId: 'eng' })).toBeNull();
  });
});
