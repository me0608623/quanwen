'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { DEFAULT_SURVEY_MODEL, SURVEY_MODELS, type SurveyModel } from '@/lib/survey-models';

// One initial choice only. A delayed request must not switch a restored draft or a manual choice.
export function useTaskModel(task: 'review' | 'check' | 'analysis' | 'draft') {
  const [choice, setChoice] = useState<SurveyModel>();
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(api.get('/ai/task-models', { timeout: 3500 }))
      .then((res) => {
        const value = res?.data?.[task];
        if (!cancelled && typeof value === 'string' && Object.hasOwn(SURVEY_MODELS, value))
          setChoice((current) => current ?? (value as SurveyModel));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [task]);
  return [choice ?? DEFAULT_SURVEY_MODEL, (v: SurveyModel) => setChoice(v)] as const;
}
