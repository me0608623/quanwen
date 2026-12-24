'use client';

import './advanced-controls';
import { customFields } from '@/lib/advanced-fields';
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react';
import type { ImageItemValue, Question, QuestionImagePickerModel, QuestionRankingModel, QuestionSliderModel } from 'survey-core';
import { ReactQuestionFactory, SurveyQuestionElementBase } from 'survey-react-ui';

const action = 'inline-flex size-11 shrink-0 items-center justify-center rounded-lg border hover:bg-slate-100 disabled:opacity-30';

// Use SurveyJS for values, validation, branching and progress. All controls also work without drag gestures.
class Ranking extends SurveyQuestionElementBase {
  protected renderElement() {
    const q = this.questionBase as QuestionRankingModel;
    const order: string[] = q.value ?? [];
    const move = (from: number, to: number) => {
      const next = [...order];
      next.splice(to, 0, ...next.splice(from, 1));
      q.value = next;
    };
    return <fieldset disabled={q.isInputReadOnly} className="min-w-0 space-y-2">
      <legend className="pb-2 text-sm text-slate-600" aria-live="polite">
        {order.length === q.choices.length ? '已排好，可用箭頭調整名次' : '依喜好順序點選，最喜歡的排第一'}（{order.length}/{q.choices.length}）
      </legend>
      {order.map((id, index) => {
        const label = q.choices.find(c => c.value === id)?.text;
        return <div key={id} className="flex items-center gap-1 rounded-xl border bg-white p-1">
          <span className="w-6 text-center font-bold text-[var(--qw-accent)]">{index + 1}</span>
          <span className="min-w-0 flex-1 break-words text-sm">{label}</span>
          <button type="button" aria-label={'上移' + label} className={action} disabled={!index}
            onClick={() => move(index, index - 1)}><ArrowUp size={16} /></button>
          <button type="button" aria-label={'下移' + label} className={action} disabled={index === order.length - 1}
            onClick={() => move(index, index + 1)}><ArrowDown size={16} /></button>
          <button type="button" aria-label={'取消排名' + label} className={action}
            onClick={() => { q.value = order.filter(v => v !== id); }}><X size={16} /></button>
        </div>;
      })}
      {q.choices.filter(c => !order.includes(c.value)).map(c =>
        <button type="button" key={c.value} className="block min-h-12 w-full break-words rounded-xl border border-dashed border-slate-300 bg-white px-4 py-2 text-left hover:border-[var(--qw-accent)]"
          onClick={() => { q.value = [...order, c.value]; }}>{c.text}</button>)}
    </fieldset>;
  }
}

class Slider extends SurveyQuestionElementBase {
  protected renderElement() {
    const q = this.questionBase as QuestionSliderModel;
    const value = q.value ?? q.min;
    return <fieldset disabled={q.isInputReadOnly} className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <output className="text-lg font-semibold tabular-nums text-[var(--qw-accent)]">{q.isEmpty() ? '尚未選擇' : value}</output>
        <button type="button" className="min-h-11 rounded-lg border px-3 text-sm hover:bg-slate-100"
          onClick={() => { q.value = q.isEmpty() ? q.min : undefined; }}>
          {q.isEmpty() ? '選擇 ' + q.min : '清除'}
        </button>
      </div>
      <input type="range" min={q.min} max={q.max} step={q.step} value={value} aria-label={q.title}
        className="h-11 w-full cursor-pointer accent-[var(--qw-accent)]"
        onChange={event => { q.value = Number(event.target.value); }}
        onClick={event => { if (q.isEmpty()) q.value = Number(event.currentTarget.value); }} />
      <div className="flex justify-between text-sm tabular-nums text-slate-600">
        <span>{q.min}</span><span>間距 {q.step}</span><span>{q.max}</span>
      </div>
    </fieldset>;
  }
}

class PictureChoice extends SurveyQuestionElementBase {
  protected renderElement() {
    const q = this.questionBase as QuestionImagePickerModel;
    const cfg=customFields.get(q)?.config;
    const multi=cfg?.variant==='image_multi';
    const ids:string[]=Array.isArray(q.value)?q.value:[];
    const max=Number(cfg?.maxSelectedChoices??q.choices.length);
    return <fieldset disabled={q.isInputReadOnly} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
      {multi && <legend className="pb-2 text-sm">可複選 {Number(cfg?.minSelectedChoices??1)} 至 {max} 張，已選 {ids.length} 張</legend>}
      {(q.choices as ImageItemValue[]).map(item => {
        const selected = multi?ids.includes(item.value):q.value === item.value;
        return <label key={item.value} className={'relative grid min-w-0 cursor-pointer gap-2 rounded-xl border-2 p-2 text-center focus-within:ring-2 ' +
          (selected ? 'border-[var(--qw-accent)] bg-slate-50' : 'border-slate-200 hover:border-slate-400')}>
          <input className="sr-only" type={multi?'checkbox':'radio'} disabled={multi&&!selected&&ids.length>=max} name={q.name} value={item.value} checked={selected}
            onChange={() => { q.value = !multi?item.value:selected?ids.filter(id=>id!==item.value):[...ids,item.value]; }} />
          {item.imageLink && <img src={item.imageLink} alt="" referrerPolicy="no-referrer" className="aspect-[4/3] w-full rounded-lg object-contain" />}
          <span className="break-words text-sm">{item.text}</span>
          {selected && <Check size={24} aria-hidden className="absolute right-1 top-1 rounded-full bg-[var(--qw-accent)] p-1 text-white" />}
        </label>;
      })}
      {!q.isRequired && !q.isEmpty() && <button type="button" className="min-h-11 text-sm" onClick={() => q.clearValue()}>清除選擇</button>}
    </fieldset>;
  }
}

// The library's factory types its parameter as a string, but passes the question component's props.
for (const [type, Control] of Object.entries({ ranking: Ranking, slider: Slider, imagepicker: PictureChoice })) {
  ReactQuestionFactory.Instance.registerQuestion(type, (props: unknown) => <Control {...(props as { question: Question })} />);
}
