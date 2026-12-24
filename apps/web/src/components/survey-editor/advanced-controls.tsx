'use client';

import { useRef, useState } from 'react';
import type { Question } from 'survey-core';
import { ReactQuestionFactory, SurveyQuestionElementBase } from 'survey-react-ui';
import { customFields, preparingImage } from '@/lib/advanced-fields';
import { metricLabels, splitPath } from '../../../../../packages/shared-types/survey-fields';
import type { PublicQuestion } from '@/hooks/use-responses';

const input =
  'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base focus:ring-2';
function Cascade({ q, field }: { q: Question; field: PublicQuestion }) {
  const options = field.options.map((o) => ({ id: o.id, path: splitPath(o.label) }));
  const [prefix, setPrefix] = useState<string[]>([]);
  const path = options.find((o) => o.id === q.value)?.path ?? prefix;
  const depth = options[0]?.path.length ?? 0;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {Array.from({ length: depth }, (_, i) => {
        const candidates = options.filter((o) => path.slice(0, i).every((v, j) => v === o.path[j]));
        return (
          <select
            key={i}
            className={input}
            aria-label={'第 ' + (i + 1) + ' 層'}
            disabled={i > path.length}
            value={path[i] ?? ''}
            onChange={(e) => {
              const value = e.target.value;
              const next = path.slice(0, i);
              if (value) next.push(value);
              setPrefix(next);
              q.value = next.length === depth ? candidates.find((o) => o.path[i] === value)?.id : undefined;
            }}
          >
            <option value="">請選擇第 {i + 1} 層</option>
            {i <= path.length &&
              Array.from(new Set(candidates.map((o) => o.path[i]))).map((name) => (
                <option key={name}>{name}</option>
              ))}
          </select>
        );
      })}
    </div>
  );
}
function Vector({ q, c }: { q: Question; c: Record<string, unknown> }) {
  const fields = metricLabels(c);
  let values: unknown[] = [];
  try {
    const data = JSON.parse(q.value);
    if (Array.isArray(data)) values = data;
  } catch {
    /* unanswered */
  }
  const allocation = c.variant === 'allocation';
  const remaining = Number(c.total) - values.reduce<number>((s, v) => s + (typeof v === 'number' ? v : 0), 0);
  return (
    <div className="grid gap-3">
      <p aria-live="polite" className="text-sm font-medium">
        {allocation
          ? '合計 ' +
            c.total +
            ' 點 · ' +
            (remaining < 0 ? '超出 ' + -remaining : '剩餘 ' + remaining) +
            ' 點'
          : '依序填入由低到高的價格，使用相同單位。'}
      </p>
      {fields.map((label, i) => (
        <label key={i} className="grid min-w-0 items-center gap-1 sm:grid-cols-2">
          <span className="break-words">{label}</span>
          <input
            aria-label={label}
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            max={allocation ? Number(c.total) : 1000000000}
            className={input}
            value={typeof values[i] === 'number' ? String(values[i]) : ''}
            onChange={(e) => {
              const next = fields.map((_, j) =>
                j === i ? (e.target.value === '' ? null : Number(e.target.value)) : (values[j] ?? null),
              );
              q.value = next.every((n) => n === null) ? undefined : JSON.stringify(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}

async function compressImage(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) throw Error();
  const source = await createImageBitmap(file);
  try {
    if (Math.min(source.width, source.height) < 32 || source.width * source.height > 24000000) throw Error();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    for (const edge of [960, 720, 520, 360, 240]) {
      const ratio = Math.min(1, edge / Math.max(source.width, source.height));
      canvas.width = Math.round(source.width * ratio);
      canvas.height = Math.round(source.height * ratio);
      if (Math.min(canvas.width, canvas.height) < 32) break;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.76);
      if (data.startsWith('data:image/jpeg;base64,') && data.length <= 40000) return data;
    }
    throw Error();
  } finally {
    source.close();
  }
}

function Attachment({ q, onReady }: { q: Question; onReady: (image: string) => void }) {
  const [message, setMessage] = useState('');
  const current = useRef(0);
  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-sm">
        限一張 JPG 或 PNG，最大 5 MB。正式交卷後發卷者可查看壓縮圖。圖片不存入草稿，請勿上傳個資。
      </p>
      <input
        type="file"
        accept="image/jpeg,image/png"
        className="min-h-11 w-full min-w-0"
        aria-label="選擇圖片檔案"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          e.target.value = '';
          const id = ++current.current;
          q.clearValue();
          preparingImage.add(q);
          setMessage('正在壓縮圖片…');
          try {
            const image = await compressImage(file);
            if (id !== current.current || !q.isVisible || q.isInputReadOnly) return;
            onReady(image);
            setMessage('已準備好，交卷時送出。');
          } catch {
            if (id === current.current)
              setMessage('無法讀取，請選擇 5 MB 內且尺寸至少 32 × 32 的 JPG 或 PNG。');
          } finally {
            if (id === current.current) preparingImage.delete(q);
          }
        }}
      />
      <span role="status" className="text-sm">
        {message}
      </span>
      {q.value && (
        <>
          <img alt="附件預覽" className="max-h-56 max-w-full rounded-lg" src={q.value} />
          <button
            type="button"
            className={input}
            onClick={() => {
              current.current++;
              q.clearValue();
              setMessage('');
            }}
          >
            移除圖片
          </button>
        </>
      )}
    </div>
  );
}
class Advanced extends SurveyQuestionElementBase {
  protected renderElement() {
    const q = this.questionBase as Question;
    const field = customFields.get(q);
    if (!field) return null;
    const c = field.config ?? {};
    return (
      <fieldset disabled={q.isInputReadOnly} className="min-w-0">
        {c.variant === 'cascade' ? (
          <Cascade q={q} field={field} />
        ) : c.variant === 'attachment' ? (
          <Attachment q={q} onReady={image => { q.value = image; }} />
        ) : (
          <Vector q={q} c={c} />
        )}
      </fieldset>
    );
  }
}
ReactQuestionFactory.Instance.registerQuestion('qw-advanced', (props: unknown) => (
  <Advanced {...(props as { question: Question })} />
));
