'use client';
import { useRef, useState } from 'react';
import { readSheet, summarizeSheet } from '@/lib/local-sheet';
export function LocalImport() {
  const [table, set] = useState<string[][]>([]),
    [error, say] = useState(''),
    [key, identify] = useState(-1),
    [column, choose] = useState(-1);
  const token = useRef(0),
    input = useRef<HTMLInputElement>(null);
  function clear() {
    token.current++;
    set([]);
    say('');
    identify(-1);
    choose(-1);
    if (input.current) input.current.value = '';
  }
  const options = table[0]?.map((_, i) => (
    <option key={i} value={i}>
      第 {i + 1} 欄
    </option>
  ));
  const report = column >= 0 && key !== column ? summarizeSheet(table, key, column) : null;
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) clear();
      }}
    >
      <summary className="cursor-pointer py-3 text-lg font-semibold">外部問卷 · 匯入 CSV 分析</summary>
      <p>
        從 Google 表單、Google 試算表或 SurveyCake 匯出 UTF-8 CSV，第一列為欄名。請先移除個資並記下題目欄號。
      </p>
      <small>
        只在這個頁面計算，不上傳、不發獎。最多 500 KB、5,000 份、60 欄、共 60,000 格。收合即清除。
      </small>
      <label>
        選擇 CSV
        <input
          ref={input}
          aria-label="選擇 CSV"
          className="block w-full min-w-0"
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            clear();
            const request = token.current;
            if (!file) return;
            try {
              if (file.size > 512000 || !file.name.toLowerCase().endsWith('.csv')) throw Error();
              const text = await file.text();
              if (request === token.current) set(readSheet(text));
            } catch {
              if (request === token.current) say('無法讀取，請檢查檔案大小、編碼、欄名及每一列欄數。');
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {!!table.length && (
        <>
          <p>
            {table.length - 1} 份資料，共 {table[0]?.length} 欄。識別碼重複時保留第一份，缺碼略過。
          </p>
          <label>
            填答識別碼
            <select value={key} onChange={(e) => identify(Number(e.target.value))}>
              <option value={-1}>不去重</option>
              {options}
            </select>
          </label>
          <label>
            分析題目
            <select value={column} onChange={(e) => choose(Number(e.target.value))}>
              <option value={-1}>請選欄號</option>
              {options}
            </select>
          </label>
          <div role="status">
            {report ? (
              <>
                <p>
                  略過重複 {report.duplicate} · 缺碼 {report.missingKey} · 空白 {report.empty} · 有效{' '}
                  {report.valid}
                </p>
                <p>
                  {report.distinct} 種回答
                  {report.top !== null
                    ? ' · 最常見回答占 ' + Math.round((1000 * report.top) / report.valid) / 10 + '%'
                    : ''}
                </p>
                {report.mean !== null && <p>1–5 分平均 {report.mean}</p>}
                <small>整格計為一種回答。至少 5 份才顯示占比，全部為 1 至 5 的整數才計算平均。</small>
              </>
            ) : column >= 0 ? (
              '識別碼與題目請選不同欄。'
            ) : (
              ''
            )}
          </div>
          <button onClick={clear} type="button">
            清除資料
          </button>
        </>
      )}
    </details>
  );
}
