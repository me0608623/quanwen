'use client';

import { FileDown } from 'lucide-react';
import { InlineIcon } from '@/components/icons/inline-icon';
import { jsPDF } from 'jspdf';
import { modelLabel } from '@/lib/survey-models';
import type { SurveyAiInsights } from '@/hooks/use-surveys';

interface AiReportExportProps {
  insights: SurveyAiInsights;
  surveyTitle?: string;
}

/**
 * AI 洞察報告 PDF 匯出按鈕
 * 使用 jspdf 將 AI 報告文字內容產出為 PDF 並下載
 */
export function AiReportExport({ insights, surveyTitle }: AiReportExportProps) {
  const handleExport = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 15;
    const contentWidth = pageWidth - margin * 2;
    let y = margin;
    const canvas = document.createElement('canvas');
    const scale = doc.internal.scaleFactor * 3;
    canvas.width = Math.floor(contentWidth * scale);

    const addText = (text: string, fontSize: number, isBold = false) => {
      doc.setFontSize(fontSize);
      if (isBold) {
        doc.setFont('helvetica', 'bold');
      } else {
        doc.setFont('helvetica', 'normal');
      }
      const lineHeight = fontSize * 0.5;
      const nextLine = () => {
        if (y + lineHeight > doc.internal.pageSize.getHeight() - margin) {
          doc.addPage();
          y = margin;
        }
      };
      if (!/[^\x20-\x7e]/.test(text)) {
        for (const line of doc.splitTextToSize(text, contentWidth)) {
          nextLine();
          doc.text(line, margin, y);
          y += lineHeight;
        }
        return;
      }

      // Helvetica cannot encode Chinese. Use local font fallback at 216 dpi,
      // keeping only a single line in the canvas even for long reports.
      const height = Math.ceil(lineHeight * scale);
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法建立 PDF 文字畫布');
      ctx.font = (isBold ? 'bold ' : '') + fontSize * 3 + 'px "Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
      ctx.textBaseline = 'middle';
      const draw = (line: string) => {
        nextLine();
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'black';
        ctx.fillText(line, 1, canvas.height / 2);
        doc.addImage(canvas.toDataURL('image/png'), 'PNG', margin, y - fontSize * 0.36,
          contentWidth, lineHeight, undefined, 'FAST');

        // Attach UTF-16BE replacement text for PDF readers that support ActualText.
        // Hex encoding keeps survey text outside the PDF command syntax.
        const hex = line.split('').map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
        const stream = doc.internal as typeof doc.internal & { write(command: string): void };
        stream.write('/Span << /ActualText <FEFF' + hex + '> >> BDC');
        const width = ctx.measureText(line).width / scale;
        doc.text(' '.repeat(Math.max(1, Math.round(width / doc.getTextWidth(' ')))), margin, y);
        stream.write('EMC');
        y += lineHeight;
      };
      for (const paragraph of text.split(/\r?\n/)) {
        let line = '';
        // Keep closing punctuation with the preceding character.
        for (const chunk of paragraph.match(/[\s\S][，。、；：！？）】》」』]?/gu) ?? []) {
          if (line && ctx.measureText(line + chunk).width > canvas.width - 2) {
            draw(line);
            line = '';
          }
          line += chunk;
        }
        if (line) draw(line);
        else y += lineHeight;
      }
    };

    // 標題
    const basic = Boolean(insights.fallbackReason);
    const title = surveyTitle ?? (basic ? 'Survey Report' : 'AI Insights Report');
    addText(title, 16, true);
    y += 4;

    // Meta
    addText(`Report Type: ${insights.reportType} | Sample Size: ${insights.sampleSize} | Generated: ${insights.generatedAt}`, 9);
    if (basic) {
      addText('基本統計摘要（未產生 AI 洞察）', 9);
    } else if (insights.model) {
      const original = insights.requestedModel && insights.requestedModel !== insights.model
        ? '（原選模型 ' + modelLabel(insights.requestedModel) + '）' : '';
      addText('分析模型 ' + modelLabel(insights.model) + original, 9);
    } else {
      addText('舊版報告未記錄模型', 9);
    }
    y += 6;

    // Summary
    addText('Summary', 13, true);
    y += 2;
    addText(insights.summary, 10);
    y += 6;

    // Key Findings
    if (insights.keyFindings.length > 0) {
      addText('Key Findings', 13, true);
      y += 2;
      for (const finding of insights.keyFindings) {
        addText(`• ${finding}`, 10);
      }
      y += 4;
    }

    // Concerns
    if (insights.concerns.length > 0) {
      addText('Concerns', 13, true);
      y += 2;
      for (const concern of insights.concerns) {
        addText(`• ${concern}`, 10);
      }
      y += 4;
    }

    // Recommendations
    if (insights.recommendations.length > 0) {
      addText('Recommendations', 13, true);
      y += 2;
      for (const rec of insights.recommendations) {
        addText(`• ${rec}`, 10);
      }
      y += 4;
    }

    // Question Breakdown (detailed)
    if (insights.questionBreakdown && insights.questionBreakdown.length > 0) {
      addText('Question Breakdown', 13, true);
      y += 2;
      for (const qb of insights.questionBreakdown) {
        addText(`Q: ${qb.question}`, 10, true);
        addText(qb.insight, 10);
        y += 2;
      }
    }

    // Cross Findings (detailed)
    if (insights.crossFindings && insights.crossFindings.length > 0) {
      addText('Cross Findings', 13, true);
      y += 2;
      for (const cf of insights.crossFindings) {
        addText(`• ${cf}`, 10);
      }
      y += 4;
    }

    // Methodology (detailed)
    if (insights.methodology) {
      addText('Methodology', 13, true);
      y += 2;
      addText(insights.methodology, 10);
    }

    const suffix = basic ? 'Statistics' : 'AI_Report';
    doc.save(`${title.replace(/\s+/g, '_')}_${suffix}.pdf`);
  };

  return (
    <button
      type="button"
      onClick={handleExport}
      className="inline-flex items-center gap-1.5 rounded-md bg-[#126b8a] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e5a73] transition-colors"
    >
      <InlineIcon icon={FileDown} />
      匯出 PDF
    </button>
  );
}
