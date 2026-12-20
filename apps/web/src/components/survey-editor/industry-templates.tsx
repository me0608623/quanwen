'use client';
import { useState } from 'react';
import { BookOpen, ChevronDown } from 'lucide-react';
import { INDUSTRIES, industryTemplate } from '@/lib/survey-templates';
import type { AiDraftResult } from '@/hooks/use-surveys';
import { AiDraftPanel } from './ai-draft-panel';

export function IndustryTemplates({
  onApply,
}: {
  onApply: (draft: Pick<AiDraftResult, 'title' | 'description' | 'questions'>) => boolean | void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState(INDUSTRIES[0]);
  const [subject, setSubject] = useState('');
  const [custom, setCustom] = useState(false);
  const template = industryTemplate(selected, subject);
  const apply = (draft: Parameters<typeof onApply>[0]) => {
    if (onApply(draft) === false) return false;
    setExpanded(false);
    setCustom(false);
  };
  return (
    <section className="rounded-xl border border-slate-200 bg-white text-sm text-slate-800">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="industry-picker"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 p-4 text-left font-semibold"
      >
        <BookOpen size={18} aria-hidden className="text-[#126b8a]" />
        企業問卷範本庫
        <span className="ml-auto text-xs font-normal text-slate-600">5 種產業 · 每份 5 題</span>
        <ChevronDown size={16} aria-hidden className={expanded ? 'rotate-180' : ''} />
      </button>
      <div id="industry-picker" hidden={!expanded} className="space-y-4 px-4 pb-4">
        <fieldset disabled={custom} className="min-w-0 space-y-3">
          <legend className="sr-only">選擇產業</legend>
          <div className="flex flex-wrap gap-2">
            {INDUSTRIES.map((entry) => (
              <button
                key={entry.name}
                type="button"
                aria-pressed={selected === entry}
                onClick={() => setSelected(entry)}
                className="min-h-11 rounded-lg border border-slate-200 px-3 font-medium aria-pressed:border-[#126b8a] aria-pressed:bg-[#126b8a] aria-pressed:text-white"
              >
                {entry.name}
              </button>
            ))}
          </div>
          <label className="block">
            品牌、店名或品名（選填）
            <input
              value={subject}
              maxLength={60}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="例如 晨光咖啡"
              className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base"
            />
          </label>
        </fieldset>
        <div className="rounded-lg bg-slate-50 p-4">
          <h3 className="break-words text-base font-semibold">{template.title}</h3>
          <p className="mt-1 text-slate-600">{template.description}</p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 leading-6">
            {selected.rows.map(([q, ...choices]) => (
              <li key={q}>
                {q}
                <span className="block text-xs leading-5 text-slate-600">
                  {choices.length ? choices.join(' ／ ') : '選填文字題'}
                </span>
              </li>
            ))}
          </ol>
        </div>
        {custom ? (
          <AiDraftPanel preset={template.prompt} onApply={apply} onClose={() => setCustom(false)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-11 rounded-lg bg-[#126b8a] px-4 font-semibold text-white"
              onClick={() =>
                apply({
                  title: template.title,
                  description: template.description,
                  questions: template.build(),
                })
              }
            >
              套用 5 題
            </button>
            <button
              type="button"
              className="min-h-11 rounded-lg border border-slate-300 px-4 font-semibold text-[#126b8a]"
              onClick={() => setCustom(true)}
            >
              用 AI 客製化
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
