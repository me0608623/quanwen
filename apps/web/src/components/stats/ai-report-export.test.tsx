import { fireEvent, render, screen } from '@testing-library/react';
import { jsPDF } from 'jspdf';
import { afterEach, expect, it, vi } from 'vitest';
import type { SurveyAiInsights } from '@/hooks/use-surveys';
import { AiReportExport } from './ai-report-export';

afterEach(() => { vi.restoreAllMocks(); });

function captureExport(insights: SurveyAiInsights, title?: string) {
  let filename = '';
  const painted: string[] = [];
  const context = {
    measureText: (line: string) => ({ width: Array.from(line).length * 30 }),
    fillRect: vi.fn(),
    fillText: (line: string) => painted.push(line),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');
  const images = vi.fn();
  let output = '';
  let pages = 0;
  // Capture the real PDF without downloading a file.
  jsPDF.API.events.push(['initialized', function (this: jsPDF) {
    vi.spyOn(this, 'addImage').mockImplementation(() => {
      images();
      return this;
    });
    vi.spyOn(this, 'save').mockImplementation((name?: string) => {
      filename = name ?? '';
      pages = this.getNumberOfPages();
      output = this.output();
      return this;
    });
  }]);
  try {
    render(<AiReportExport surveyTitle={title} insights={insights} />);
    fireEvent.click(screen.getByRole('button', { name: '匯出 PDF' }));
    return { filename, pages, output, painted, images };
  } finally {
    jsPDF.API.events.pop();
  }
}

it('renders Traditional Chinese as readable lines and preserves Unicode text across PDF pages', () => {
  const title = '券問滿意度調查';
  const summary = '填答者希望保留繁體中文和選項設定。'.repeat(9);
  const { pages, output, painted, images } = captureExport({
    reportType: 'detailed', sampleSize: 8, generatedAt: '2026-12-22T00:00:00Z',
    summary, keyFindings: Array(55).fill('受訪者回饋'), concerns: [], recommendations: [],
    methodology: '末頁分析方法',
  }, title);
  expect(pages).toBeGreaterThan(1);
  expect(output).toContain('2026-12-22T00:00:00Z');
  expect(painted[0]).toBe(title);
  expect(painted.join('')).toContain(summary);
  expect(painted).not.toContain(summary);
  expect(painted.at(-1)).toBe('末頁分析方法');
  expect(images).toHaveBeenCalledTimes(painted.length);
  const extracted = Array.from(output.matchAll(/\/ActualText <FEFF([0-9a-f]+)>/gi),
    ([, hex]) => Buffer.from(hex, 'hex').swap16().toString('utf16le'));
  expect(extracted).toEqual(painted);
});

const base = {
  reportType: 'simple' as const, sampleSize: 2, generatedAt: '2026-12-22T00:00:00Z',
  summary: '測試摘要', keyFindings: [], concerns: [], recommendations: [],
};

it.each(['low_sample', 'unavailable'] as const)('labels %s exports as basic statistics', fallbackReason => {
  const { filename, output, painted } = captureExport({ ...base, fallbackReason });
  expect.soft(filename).not.toContain('AI');
  expect.soft(output).not.toContain('AI Insights Report');
  expect(painted.join('')).toContain('基本統計摘要');
});

it('identifies the actual backup and requested model in the exported report', () => {
  const { filename, painted } = captureExport({
    ...base, model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash', sampleSize: 8,
  }, '問卷');
  expect(filename).toBe('問卷_AI_Report.pdf');
  expect(painted.join('')).toContain('分析模型 GLM-4.5-Flash（原選模型 GLM-4.7-Flash）');
});
