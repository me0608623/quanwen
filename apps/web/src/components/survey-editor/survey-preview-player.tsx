'use client';

import { memo, useState } from 'react';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import type { SurveyQuestion, SurveyTheme } from '@/hooks/use-surveys';
import dynamic from 'next/dynamic';
import { resolveAssetUrl } from '@/lib/resolve-asset-url';

const Renderer = dynamic(() => import('./SurveyRendererSurveyJS').then(m => m.SurveyRendererSurveyJS), {
  ssr: false, loading: () => <p className="text-sm text-muted-foreground">載入預覽中…</p>,
});

interface Props {
  title: string;
  description?: string;
  coverImageUrl?: string;
  questions: SurveyQuestion[];
  logicRules?: import('@/hooks/use-responses').PublicSurvey['logicRules'];
  theme?: SurveyTheme;
}

export const SurveyPreviewPlayer = memo(function SurveyPreviewPlayer(props: Props) {
  // Do not accept answers on the previous model while a new draft is pending.
  const draft = JSON.stringify(props);
  const readyDraft = useDebouncedValue(draft, 300);
  if (draft !== readyDraft) {
    return <p role="status" className="min-h-32 p-4 text-sm text-muted-foreground">正在更新預覽…</p>;
  }
  return <Preview key={draft} {...props} />;
});

function Preview({ title, description, coverImageUrl, questions, logicRules, theme }: Props) {
  const [completed, setCompleted] = useState(false);
  if (!questions.length) return <p>請新增題目以查看預覽。</p>;
  if (completed) return <div className="space-y-3 p-4">
    <h3>預覽完成</h3>
    <p className="text-sm text-muted-foreground">本次試填沒有送出或儲存答案。</p>
    <button type="button" className="text-primary" onClick={() => setCompleted(false)}>重新預覽</button>
  </div>;

  const fields = questions.map((q, i) => ({
    ...q, id: q.id || 'preview-' + i, title: q.title || '第 ' + (i + 1) + ' 題',
    options: (q.options ?? []).map((o, j) => ({ ...o, id: o.id || 'option-' + j, label: o.label || '選項 ' + (j + 1) })),
  }));
  const cover = resolveAssetUrl(coverImageUrl);
  return <div className="min-w-0">
    {cover && <img src={cover} alt="問卷封面" className="max-h-56 w-full rounded-lg object-cover" />}
    <Renderer survey={{ title, description, questions: fields, logicRules, theme }} preview onSubmit={async () => setCompleted(true)} />
  </div>;
}
