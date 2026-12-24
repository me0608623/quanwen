'use client';

import { ArrowDown, CornerDownRight, Flag, GitBranch, TriangleAlert } from 'lucide-react';
import type { SurveyQuestion, SkipLogicRule } from '@/hooks/use-surveys';
import {metricLabels} from '../../../../../packages/shared-types/survey-fields';
import { questionKind } from './question-types';
import { cn } from '@/lib/utils';

type Rule = SkipLogicRule & { selectedOptionLabel?: string };

function condition(q: SurveyQuestion, rule: Rule) {
  if(rule.hasFile) return '已上傳圖片';
  if(rule.metric!=null) {
    const key=metricLabels(q.config??{})[rule.metric];
    return key && rule.threshold!=null ? key+' '+(rule.ratingOperator==='eq'?'=':rule.ratingOperator==='lte'?'≤':'≥')+' '+rule.threshold:'';
  }
  if (typeof rule.selectedRating === 'number') {
    const op = rule.ratingOperator === 'eq' ? '=' : rule.ratingOperator === 'lte' ? '≤' : '≥';
    return '評分 ' + op + ' ' + rule.selectedRating;
  }
  const id = rule.selectedOptionId;
  if (q.config?.variant === 'yes_no' && (id === 'yes' || id === 'no')) return id === 'yes' ? '是' : '否';
  const label = id ? q.options?.find((o, i) => (o.id ?? 'option-' + i) === id)?.label : rule.selectedOptionLabel;
  return label?.trim() ? (q.config?.variant === 'ranking' ? '第一名為 ' : q.type === 'multiple_choice' ? '包含 ' : '') + label : '';
}

export function QuestionFlow({ questions, onSelect, compact = false, current }: {
  questions: SurveyQuestion[];
  onSelect: (index: number) => void;
  compact?: boolean;
  current?: number;
}) {
  let page = 0;
  const name = (i: number) => 'Q' + (i + 1) + ' ' + (questions[i].title?.trim() || '未命名題目');
  return <nav aria-label={compact ? '題目導覽' : '跳題流程圖'} className="min-w-0 p-3 text-sm">
    {!compact && <p className="mb-3 text-xs leading-5 text-muted-foreground">沿線依序填答，符合條件時走藍色分支。點選題目可返回編輯。</p>}
    {questions.map((q, i) => {
      const section = q.config?.sectionBreak as { name?: string } | undefined;
      const rules: Rule[] = Array.isArray(q.config?.skipLogic) ? q.config.skipLogic : [];
      const { icon: Icon, label } = questionKind(q);
      return <div key={q.id ?? i}>
        {(!i || section) && <div className="mb-1 mt-2 break-words text-xs font-semibold text-muted-foreground">
          第 {++page} 頁 {section?.name}
        </div>}
        <div className={cn(!compact && 'relative ml-2 border-l-2 border-border pl-4 pb-2')}>
          {!compact && <span className="absolute -left-[7px] top-4 size-3 rounded-full border-2 border-primary bg-card" />}
          <button type="button" data-select-question aria-current={i === current ? 'step' : undefined}
            onClick={() => onSelect(i)} className={cn('flex min-h-11 w-full items-center gap-2 rounded-lg border p-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary',
              i === current ? 'border-primary bg-primary/5' : compact ? 'border-transparent' : 'border-border bg-card')}>
            <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{name(i)}</span>
              <span className="block text-xs text-muted-foreground">{label}{q.isRequired && ' · 必填'}</span>
            </span>
            {rules.length > 0 && <GitBranch aria-label="有跳題" className="size-4 shrink-0 text-primary" />}
          </button>
          {!compact && rules.map((rule, j) => {
            const target = rule.skipToQuestionIndex;
            const valid = typeof target === 'number' && Number.isInteger(target) && target > i && target < questions.length;
            const test = condition(q, rule);
            const error = !test || (!rule.skipToEnd && !valid);
            return <button key={j} type="button" data-select-question
              onClick={() => onSelect(!error && !rule.skipToEnd && valid ? target : i)}
              className={cn('mt-1 flex min-h-11 w-full items-start gap-1 rounded-lg p-2 text-left text-xs leading-5 focus-visible:ring-2 focus-visible:ring-primary',
                error ? 'bg-destructive/10 text-destructive' : 'bg-primary/5 text-primary hover:bg-primary/10')}>
              {error ? <TriangleAlert className="size-4 shrink-0" /> : <CornerDownRight className="size-4 shrink-0" />}
              <span className="min-w-0 break-words">{test || '請重選條件'} → {rule.skipToEnd ? '結束問卷' : valid ? name(target) : '請重選目標'}</span>
            </button>;
          })}
          {!compact && i < questions.length - 1 && <div className="mt-1 flex gap-1 text-xs text-muted-foreground"><ArrowDown className="size-4" />{rules.length ? '未符合時繼續' : '下一題'}</div>}
        </div>
      </div>;
    })}
    {!questions.length && <p className="text-muted-foreground">尚未新增題目</p>}
    {!compact && <div className="mt-2 flex items-center gap-2 font-medium"><Flag className="size-4" />結束問卷</div>}
  </nav>;
}
