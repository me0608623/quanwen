// No browser storage. Re-selecting the file replays stable IDs against the server.
export function importChunks(text: string) {
  const [header, ...rows] = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((row) => row.trim());
  if (!rows.length || rows.length > 10000 || text.length > 2000000)
    throw Error('請提供 1 至 10,000 份回覆，內容不可超過 200 萬字元。');
  const width = header.split('\t').length;
  const seen = new Set<string>(),
    batches: string[] = [];
  const encoder = new TextEncoder();
  const cost = (line: string) => encoder.encode(JSON.stringify(line)).length;
  const initial = cost(header) + 20;
  let n = 0,
    bytes = initial,
    current = header;
  for (const [i, line] of rows.entries()) {
    const cells = line.split('\t');
    const ref = cells[0].normalize('NFKC').trim().toLowerCase();
    if (!ref || seen.has(ref) || ref.length > 160 || cells.length !== width)
      throw Error('第 ' + (i + 2) + ' 列的回覆編號為空白、重複、過長或欄數不符。');
    seen.add(ref);
    const increment = cost(line) + 2;
    if (initial + increment > 95000 || line.length + header.length + 1 > 75000)
      throw Error('第 ' + (i + 2) + ' 列過長，請縮短內容。');
    if (n >= 500 || bytes + increment > 95000 || current.length + line.length + 1 > 75000) {
      batches.push(current);
      current = header;
      n = 0;
      bytes = initial;
    }
    current += '\n' + line;
    n++;
    bytes += increment;
  }
  batches.push(current);
  return batches;
}
