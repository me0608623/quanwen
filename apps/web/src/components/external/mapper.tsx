'use client';
import { useMemo, useState } from 'react';
import p from '@/components/paper/workspace.module.css';
import s from './center.module.css';
import r from './report.module.css';
type Kind = 'skip' | 'ref' | 'ticket' | 'single' | 'multi' | 'scale' | 'theme';
type Column = { name: string; kind: Kind; blocked: boolean; options: string };
const privateText = /@|09\d{8}|[A-Z][12]\d{8}|https?:|QW[A-F0-9]{24}/i;
const meta =
  /姓名|信箱|電話|電子郵件|電郵|地址|聯絡|手機|學號|時間|日期|來源網址|身份證|身分證|(?:^|\b)(?:email|e-mail|name|phone|ip|timestamp|start time|completion time|address|last modified time)(?:$|\b)/i;
const parts = (v: string) =>
  v
    .split(/[|;；、]/)
    .map((o) => o.trim())
    .filter(Boolean);
function outline(head: string[], provider: string, research: boolean): Column[] {
  return head.map((name, i) => {
    const ref =
      /^(ID|填答編號|回覆編號|回應識別碼|外部回覆編號|回應識別碼 ID|編號|respondent id|response id|serial number)$/i.test(
        name,
      );
    const blocked =
      !name ||
      meta.test(name) ||
      privateText.test(name) ||
      (provider === 'ms' && i > 0 && i <= 4 && head.length > 5);
    return {
      name,
      blocked,
      options: '',
      kind: blocked ? 'skip' : ref ? 'ref' : research && name === '券問識別碼' ? 'ticket' : 'skip',
    };
  });
}
export function Mapper({
  provider,
  source,
  research,
  done,
}: {
  provider: string;
  source: string;
  research: boolean;
  done: (t: string) => void;
}) {
  const [head, ...rows] = useMemo(() => source.split('\n').map((r) => r.split('\t')), [source]);
  const [cols, set] = useState(() => outline(head, provider, research));
  const [err, fail] = useState('');
  const change = (i: number, patch: Partial<Column>) => {
    fail('');
    set((old) => old.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  };
  function suggest() {
    fail('');
    set((old) =>
      old.map((col, i) => {
        if (col.blocked || col.kind !== 'skip') return col;
        const values = rows.map((row) => row[i]?.trim()).filter(Boolean);
        if (!values.length || values.some((v) => privateText.test(v))) return col;
        if (values.every((v) => /^(10|[0-9])$/.test(v))) return { ...col, kind: 'scale' };
        if (!values.some((v) => /[;；|、]/.test(v))) return col;
        const options = [...new Set(values.flatMap(parts))];
        if (
          options.length < 2 ||
          options.length > 20 ||
          options.some((o) => o.length > 30) ||
          values.length < options.length
        )
          return col;
        return { ...col, kind: 'multi', options: options.join('|') };
      }),
    );
  }
  function build() {
    const idx = (k: Kind) => cols.flatMap((c, i) => (c.kind === k ? [i] : []));
    const refs = idx('ref'),
      tickets = idx('ticket');
    const questions = cols.flatMap((c, i) =>
      ['single', 'multi', 'scale', 'theme'].includes(c.kind) ? [i] : [],
    );
    if (refs.length !== 1 || tickets.length > 1 || !questions.length || questions.length > 50)
      return fail('請指定一欄固定回覆編號、最多一欄識別碼及 1 至 50 題。');
    const selected = [...refs, ...tickets, ...questions];
    const header = selected.map((i) => {
      const { name, kind, options } = cols[i];
      if (kind === 'ref') return '外部回覆編號';
      if (kind === 'ticket') return '券問識別碼';
      if (kind === 'theme') return name + '{主題}';
      const choices = parts(options).join('|');
      return name + (kind === 'single' ? '(' + choices + ')' : kind === 'multi' ? '[' + choices + ']' : '');
    });
    if (header.some((h) => privateText.test(h) || /[\t\n]/.test(h)) || new Set(header).size !== header.length)
      return fail('請移除敏感欄位或重複題名。');
    const seen = new Set<string>();
    const formatted = [header.join('\t')];
    for (const [n, row] of rows.entries()) {
      const id = row[refs[0]]?.trim().normalize('NFKC').toLowerCase();
      if (!id || privateText.test(id) || seen.has(id))
        return fail(`第 ${n + 2} 列編號空白、重複或包含個資。`);
      seen.add(id);
      const line = [];
      for (const i of selected) {
        const { kind, options } = cols[i],
          v = row[i] ?? '';
        const values = kind === 'multi' ? parts(v) : [v],
          opts = parts(options);
        if (kind === 'ticket' ? v && !/^QW[A-F0-9]{24}$/i.test(v) : privateText.test(v))
          return fail(`第 ${n + 2} 列第 ${i + 1} 欄可能包含個資或代碼有誤。`);
        if (kind === 'scale' && v && !/^(10|[0-9])$/.test(v))
          return fail(`第 ${n + 2} 列的量尺應為 0 至 10 整數。`);
        if (
          ['single', 'multi'].includes(kind) &&
          (opts.length < 2 || opts.length > 50 || values.some((x) => x && !opts.includes(x)))
        )
          return fail(`請核對第 ${i + 1} 欄選項及第 ${n + 2} 列作答。`);
        line.push(values.join('|'));
      }
      formatted.push(line.join('\t'));
    }
    done(formatted.join('\n'));
  }
  return (
    <div className={r.box}>
      <strong>對照欄位 · {rows.length} 份回覆</strong>
      <p className={s.hint}>
        預設忽略題目。僅勾選必要欄位，檢查代碼、題名和選項。用 |
        分隔選項，複選答案也接受分號及頓號。請先在原檔移除個資。
      </p>
      <div className={r.tools}>
        <button type="button" className={p.button} onClick={suggest}>
          建議量尺與複選欄位
        </button>
        <button
          type="button"
          className={s.back}
          onClick={() => {
            set(outline(head, provider, research));
            fail('');
          }}
        >
          重設欄位
        </button>
      </div>
      <p className={s.hint}>只在裝置檢查數值與分隔符號。已選欄位保持不變，請先核對題型與選項再預覽。</p>
      {cols.map((c, i) =>
        c.blocked ? (
          <p className={s.hint} key={i}>
            第 {i + 1} 欄 · 略過聯絡資料或系統欄位
          </p>
        ) : (
          <div key={i} className={r.tools}>
            <label>
              {i + 1} · {c.name}
              <select
                aria-label={'欄位用途 ' + (i + 1)}
                value={c.kind}
                onChange={(e) => {
                  const kind = e.target.value as Kind;
                  const values = [
                    ...new Set(
                      rows
                        .flatMap((row) => (kind === 'multi' ? parts(row[i]) : [row[i]]))
                        .filter((v) => v && !privateText.test(v)),
                    ),
                  ];
                  change(i, { kind, options: values.length > 50 ? '' : values.join('|') });
                }}
              >
                <option value="skip">不匯入</option>
                <option value="ref">外部回覆編號</option>
                {research && <option value="ticket">券問識別碼</option>}
                <option value="single">單選</option>
                <option value="multi">複選</option>
                <option value="scale">量尺</option>
                {research && <option value="theme">開放題主題</option>}
              </select>
            </label>
            {['single', 'multi'].includes(c.kind) && (
              <label>
                選項（請補齊未選項）
                <input value={c.options} onChange={(e) => change(i, { options: e.target.value })} />
              </label>
            )}
          </div>
        ),
      )}
      {err && <p role="alert">{err}</p>}
      <button type="button" className={p.button} onClick={build}>
        產生匯入預覽
      </button>
    </div>
  );
}
