import { useEffect, useState } from 'react';
import { CircleCheck, ListChecks } from 'lucide-react';
import { focusQuestion } from '@/lib/focus-question';
import { isQuestionAnswered, questionNumbers, type QuestionnaireModel } from '@/lib/question-progress';
import s from './feedback.module.css';

type Progress = ReturnType<QuestionnaireModel['getProgressInfo']>;

// Only counts cross this boundary. Neither the selected option nor its score
// can affect the copy, icon or colour.
export function progressHint(info: Progress) {
  const { questionCount: total, answeredQuestionCount: answered, requiredQuestionCount: required } = info;
  const missing = required - info.requiredAnsweredQuestionCount;
  if (total === 0) return '';
  if (answered === total) return '全數已填，尚未送出';
  if (!missing) return required ? '必答題已填，選答可略過' : '全為選答，可自由略過';
  if (answered * 2 === total) return '完成一半，還有 ' + missing + ' 題必答';
  if (answered * 2 > total) return '已過半，還有 ' + missing + ' 題必答';
  return '還有 ' + missing + ' 題必答';
}

export function FillProgress({ model, busy, estimatedMinutes, onFindRequired, preview }: {
  model: QuestionnaireModel;
  busy: boolean;
  estimatedMinutes?: number | null;
  preview?: boolean;
  onFindRequired?: () => void;
}) {
  const [info, setInfo] = useState(() => model.getProgressInfo());
  const [pending, setPending] = useState<{name:string;number:number}[]>([]);
  const [completed, setCompleted] = useState(() => model.state === 'completed');
  useEffect(() => {
    const refresh = () => {
      const next = model.getProgressInfo();
      const numbers = questionNumbers(model);
      const list = model.getAllQuestions(true)
        .filter(q => q.isRequired && numbers.has(q.name) && !isQuestionAnswered(q))
        .map(q => ({ name:q.name, number:numbers.get(q.name)! }));
      setPending(old => old.length === list.length && old.every((q,i) =>
        q.name === list[i].name && q.number === list[i].number) ? old : list);
      setInfo(old => old.questionCount === next.questionCount &&
        old.answeredQuestionCount === next.answeredQuestionCount &&
        old.requiredQuestionCount === next.requiredQuestionCount &&
        old.requiredAnsweredQuestionCount === next.requiredAnsweredQuestionCount ? old : next);
    };
    const onComplete = () => setCompleted(true);
    setCompleted(model.state === 'completed');
    refresh();
    model.onValueChanged.add(refresh);
    model.onQuestionVisibleChanged.add(refresh);
    model.onPageVisibleChanged.add(refresh);
    model.onCurrentPageChanged.add(refresh);
    model.onComplete.add(onComplete);
    return () => {
      model.onValueChanged.remove(refresh);
      model.onQuestionVisibleChanged.remove(refresh);
      model.onPageVisibleChanged.remove(refresh);
      model.onCurrentPageChanged.remove(refresh);
      model.onComplete.remove(onComplete);
    };
  }, [model]);
  const { questionCount: total, answeredQuestionCount: answered } = info;
  if (!total || completed) return null;
  const Mark = answered === total ? CircleCheck : ListChecks;
  const missing = info.requiredQuestionCount - info.requiredAnsweredQuestionCount;
  const known = typeof estimatedMinutes === 'number' && Number.isFinite(estimatedMinutes) && estimatedMinutes > 0;
  const remainingMinutes = known
    ? Math.ceil(estimatedMinutes * (total - answered) / total)
    : 0;
  const timeLabel = known && remainingMinutes > 0 ? `預估還需 ${remainingMinutes} 分鐘` : '';
  const showRow = !busy && missing > 0 && (timeLabel !== '' || !!onFindRequired);
  return (
    <div className={s.fill}>
      <div className={s.fillRow}>
        <strong><Mark aria-hidden size={17} />已答 {answered} / {total} 題</strong>
        <span role="status" aria-atomic="true">{busy ? '正在送出…' : preview && answered === total ? '全數已填，可完成預覽' : progressHint(info)}</span>
      </div>
      <div className={s.meter} role="progressbar" aria-label="目前可見題目的填答進度"
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered}
        aria-valuetext={`已答 ${answered} 題，共 ${total} 題`}>
        <span style={{ width: `${100 * answered / total}%` }} />
      </div>
      {showRow && (
        <div className={s.actions}>
          {timeLabel && <span>{timeLabel}</span>}
          {onFindRequired && (
            <button type="button" onClick={onFindRequired}>前往未答必填題</button>
          )}
        </div>
      )}
      {showRow && onFindRequired && pending.length > 1 && (
        <details className={s.unanswered}>
          <summary>查看未答必填題（{pending.length}）</summary>
          <div>
            {pending.map(item => <button key={item.name} type="button" onClick={event => {
              const details = event.currentTarget.closest('details');
              if (details) details.open = false;
              focusQuestion(model, item.name);
            }}>第 {item.number} 題</button>)}
          </div>
          <p>跨頁前會先檢查本頁必填題。</p>
        </details>
      )}
    </div>
  );
}
