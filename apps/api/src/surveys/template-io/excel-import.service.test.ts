import { describe, expect, it, vi } from 'vitest';
import { Workbook } from 'exceljs';
import { ExcelImportService } from './excel-import.service';
import { ExcelTemplateService } from './excel-template.service';
import type { SurveyImportService } from './survey-import.service';

async function workbookWithMinutes(value?: string | number) {
  const wb = new Workbook();
  const survey = wb.addWorksheet('Survey');
  survey.addRow(value === undefined ? ['title'] : ['title', 'estimatedMinutes']);
  survey.addRow(['活動回饋', value]);
  // Display rounding must not turn fractional minutes into valid integers.
  survey.getCell('B2').numFmt = '0';
  const questions = wb.addWorksheet('Questions');
  questions.addRow(['type', 'title']);
  questions.addRow(['text', '建議']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Excel completion time', () => {
  it('provides a blank estimatedMinutes column and instructions', async () => {
    const wb = new Workbook();
    await wb.xlsx.load(await new ExcelTemplateService().generate() as unknown as ArrayBuffer);
    const survey = wb.getWorksheet('Survey')!;
    const column = (survey.getRow(1).values as unknown[]).indexOf('estimatedMinutes');
    expect(column).toBeGreaterThan(0);
    expect(survey.getRow(2).getCell(column).text).toBe('');
    expect(JSON.stringify(wb.getWorksheet('_Help')!.getSheetValues())).toContain('estimatedMinutes');
  });

  it.each([
    [undefined, undefined], ['', undefined], [1, 1], [' 6 ', 6], [180, 180],
  ] as const)('passes %j to the shared importer without inventing a default', async (value, expected) => {
    const importFromJson = vi.fn();
    const service = new ExcelImportService({ importFromJson } as unknown as SurveyImportService);
    await service.importFromXlsx('author', await workbookWithMinutes(value));
    expect(importFromJson.mock.calls[0][1].survey.estimatedMinutes).toBe(expected);
  });

  it.each([0, 1.5, 181, '6分鐘'])('reports the cell for %j before creating a draft', async value => {
    const importFromJson = vi.fn();
    const service = new ExcelImportService({ importFromJson } as unknown as SurveyImportService);
    await expect(service.importFromXlsx('author', await workbookWithMinutes(value))).rejects.toMatchObject({
      response: { error: { code: 'EXCEL_PARSE_ERROR', details: [
        expect.objectContaining({ sheet: 'Survey', row: 2, column: 'estimatedMinutes' }),
      ] } },
    });
    expect(importFromJson).not.toHaveBeenCalled();
  });
});
