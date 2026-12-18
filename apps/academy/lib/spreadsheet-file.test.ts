// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OLD_EXCEL_MESSAGE, UNREADABLE_EXCEL_MESSAGE, readSheetFile } from './spreadsheet-file';
import { validateImportHeader } from './student-import';

const workbook = readFileSync(join(__dirname, '__fixtures__', 'students.xlsx'));

describe('readSheetFile', () => {
  it('reads an Excel workbook into the same rows a CSV file gives', async () => {
    const sheet = await readSheetFile(new File([workbook], 'students.xlsx'));
    if (sheet.error !== null) throw new Error(sheet.error);
    expect(validateImportHeader(sheet.matrix[0]!).ok).toBe(true);
    expect(sheet.matrix.slice(1)).toEqual([
      ['Ayesha & Co <Khan>', 'Imran Khan', 'F', 'Class 5', 'B', '2016-12-04', '3520212345671', '0300 1234567'],
      ['Bilal Ahmed', 'Ahmed Raza', 'M', 'Class 5', '', '', '', '3001234567'],
    ]);
  });

  it('still reads a CSV file', async () => {
    const sheet = await readSheetFile(new File(['﻿a,b\n1,"x,y"\n'], 'file.csv'));
    expect(sheet).toEqual({ error: null, matrix: [['a', 'b'], ['1', 'x,y']] });
  });

  it('says what to do with an old .xls file or a broken workbook', async () => {
    expect(await readSheetFile(new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1])], 'old.xls'))).toEqual({ error: OLD_EXCEL_MESSAGE });
    expect(await readSheetFile(new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0])], 'broken.xlsx'))).toEqual({ error: UNREADABLE_EXCEL_MESSAGE });
  });
});
