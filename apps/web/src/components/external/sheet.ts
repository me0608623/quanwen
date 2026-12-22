import { parse } from 'csv-parse/browser/esm/sync';
import { Unzip, UnzipInflate, strFromU8 } from 'fflate';

function excel(bytes: Uint8Array) {
  const files = new Map<string, string>();
  let size = 0;
  const zip = new Unzip((file) => {
    if (!/^xl\/(?:sharedStrings|worksheets\/sheet1)\.xml$/.test(file.name)) return;
    const chunks: Uint8Array[] = [];
    file.ondata = (err, chunk, done) => {
      if (err || (size += chunk.length) > 4000000) throw Error('試算表無法讀取或解壓後過大。');
      chunks.push(chunk);
      if (done) {
        const data = new Uint8Array(chunks.reduce((a, b) => a + b.length, 0));
        let offset = 0;
        for (const piece of chunks) {
          data.set(piece, offset);
          offset += piece.length;
        }
        files.set(file.name, strFromU8(data));
      }
    };
    file.start();
  });
  zip.register(UnzipInflate);
  for (let i = 0; i < bytes.length; i += 4096)
    zip.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length);
  function xml(name: string) {
    const raw = files.get(name);
    if (!raw || /<!DOCTYPE|<!ENTITY/i.test(raw)) throw Error('請將資料放在第一張工作表，另存為 XLSX。');
    const doc = new DOMParser().parseFromString(raw, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('請確認活頁簿格式。');
    return doc;
  }
  const strings = files.has('xl/sharedStrings.xml')
    ? Array.from(xml('xl/sharedStrings.xml').getElementsByTagName('si'), (e) => e.textContent ?? '')
    : [];
  const sheet = xml('xl/worksheets/sheet1.xml'),
    rows: string[][] = [];
  for (const row of Array.from(sheet.getElementsByTagName('row'))) {
    const values: string[] = [];
    for (const cell of Array.from(row.getElementsByTagName('c'))) {
      const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
      const n = col ? [...col].reduce((i, c) => i * 26 + c.charCodeAt(0) - 64, 0) : 0;
      if (!n || n > 52 || cell.getElementsByTagName('f').length)
        throw Error('請保留最多 50 題並將公式轉成值。');
      const v = cell.getElementsByTagName('v')[0]?.textContent ?? '';
      const t = cell.getAttribute('t');
      values[n - 1] =
        t === 's' ? (strings[Number(v)] ?? '') : t === 'inlineStr' ? (cell.textContent ?? '') : v;
    }
    if (values.some((v) => v?.trim())) rows.push(values);
    if (rows.length > 501) throw Error('一次最多 500 列回覆。');
  }
  return rows;
}
export async function readTable(file: File) {
  if (!file.size || file.size > 2000000) throw Error('請使用小於 2 MB 的 CSV 或 XLSX 檔。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let rows: string[][];
  if (/\.xlsx$/i.test(file.name)) rows = excel(bytes);
  else if (/\.csv$/i.test(file.name)) {
    rows = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      bom: true,
      skip_empty_lines: true,
      max_record_size: 75000,
      to: 502,
    });
  } else throw Error('請使用 CSV 或 XLSX。');
  if (rows.length < 2 || rows.length > 501 || rows[0].length > 52)
    throw Error('請保留標題、1 至 500 列回覆及最多 50 題。');
  const width = rows[0].length;
  const table = rows
    .map((row) => {
      if (row.length > width) throw Error('欄數與標題不一致。');
      return Array.from({ length: width }, (_, i) => {
        const v = (row[i] ?? '').trim();
        if (/[\n\t\r]/.test(v) || /^[=+@]/.test(v)) throw Error('請移除公式、換行與定位字元。');
        return v;
      }).join('\t');
    })
    .join('\n');
  if (new TextEncoder().encode(JSON.stringify({ table })).length > 95000 || table.length > 75000)
    throw Error('內容太大，請分批匯入。');
  return table;
}
