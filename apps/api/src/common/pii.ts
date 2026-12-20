// Only normalize a comparison copy. Keep original punctuation, dates and line breaks in reports.
const rules: [string, RegExp][] = [
  ['EMAIL', /[\w.%+-]{1,128}[ ]{0,3}@[ ]{0,3}[a-z0-9.-]{1,253}\.[a-z]{2,63}/gi],
  ['ID', /(?<![a-z0-9])[a-z][1289a-d]\d{8}(?![a-z0-9])/gi],
  ['CARD', /(?<!\d)(?:\d{4}[ -]){3}\d{4}(?:[ -]\d{1,3})?(?!\d)|\b(?:\d[ -]){12,18}\d\b/g],
  ['PHONE', /(?<!\d)(?:\+?886[ .-]?(?:\(0\)|0)?|0)9\d{2}[ .-]?\d{3}[ .-]?\d{3}(?!\d)/g],
  ['PHONE', /(?<!\d)(?:\+?886[ .-]?\(?0?[2-8]\d?\)?|\(0[2-8]\d?\)|0[2-8]\d?)[ .-]?\d{3,4}[ .-]?\d{3,4}(?!\d)(?:[ ]*(?:分機|ext\.?|#)[ ]*\d{1,6})?/gi],
  ['BANK', /(?<![\da-z])\d{10,19}(?![\da-z])/gi],
  ['ACCOUNT', /(?:銀行帳號|匯款帳號|帳戶號碼|信用卡號|卡號)[ :]*(?:\d[ -]?){8,22}/g],
  ['ACCOUNT', /(?:\bline[ _-]*id|賴的?帳號|社群帳號|微信號|IG[ ]*帳號)[ :=]+@?[\w.-]{2,64}/gi],
  ['NAME', /(?:姓名|真實姓名|(?:聯絡人|收件人)名字|(?:聯絡人|收件人)(?![ ]*(?:姓名|名字|電話|地址))|我的名字|我叫|本人名叫|full name)[ ]*(?:[:=]|是|為)?[ ]*(?:[\p{Script=Han}·]{2,8}|[a-z][a-z.'-]*(?: [a-z][a-z.'-]*){0,3})/giu],
  ['DOB', /(?:出生日期|出生年月日|生日|date of birth|dob)[ ]*(?:[:=]|是|為)?[ ]*(?:民國)?\d{2,4}[年./-]\d{1,2}[月./-]\d{1,2}日?/gi],
  ['ADDRESS', /我住在[ ]*[^,，。;；\n"{}]{3,90}/g],
  ['ADDRESS', /(?:通訊地址|寄送地址|居住地址|住址|地址)[ ]*(?:[:=]|是|為)[ ]*[^,，。;；\n"{}]{3,90}/g],
  ['ADDRESS', /(?:台北|臺北|新北|台中|臺中|台南|臺南|高雄|基隆|新竹|桃園|嘉義|彰化|苗栗|南投|雲林|屏東|宜蘭|花蓮|台東|臺東|澎湖|金門|連江)[縣市][\p{Script=Han}\d-]{1,40}(?:路|街|巷|段|弄|村|里)[\p{Script=Han}\d-]{0,20}號(?:之?\d+樓?(?:之\d+)?)?/gu],
];

export function maskIdentifiers(input: string, typed = false): string {
  if (!input) return input;
  // Pasted text may contain invisible separators inside a phone number or email.
  input = input.replace(/[\u200b\u2060\ufeff\u00ad]/g, '');
  const comparison = input
    .replace(/[！-～]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[‐‑‒–—−]/g, '-').replace(/[\u3000\u00a0\t]/g, ' ');
  // All offsets refer to the original string. A replacement cannot hide part of a later match.
  const spans = rules.flatMap(([kind, pattern]) => Array.from(comparison.matchAll(pattern),
    match => ({ start: match.index!, end: match.index! + match[0].length, kind })))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  if (!spans.length) return input;
  let out = '';
  let cursor = 0;
  for (const { start, end, kind } of spans) {
    if (start >= cursor) out += input.slice(cursor, start) + (typed ? '[' + kind + ']' : '[已遮蔽]');
    cursor = Math.max(cursor, end);
  }
  return out + input.slice(cursor);
}

/** Apply to JSON payloads only. Never mutate the stored questionnaire or response. */
export function redactPayload<T>(value: T): T {
  if (typeof value === 'string') {
    // Numeric UUID segments are not phone or account numbers. Keep question references intact.
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return value;
    return maskIdentifiers(value) as T;
  }
  if (Array.isArray(value)) return value.map(redactPayload) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const entries = new Map<string, unknown>();
    for (const [key, item] of Object.entries(value)) {
      const label = maskIdentifiers(key);
      let unique = label;
      for (let n = 2; entries.has(unique); n++) unique = label + ' (' + n + ')';
      entries.set(unique, redactPayload(item));
    }
    return Object.fromEntries(entries) as T;
  }
  return value;
}

/** A bare name or street address cannot reliably be recognized by shape alone. */
export function isContactField(title: string): boolean {
  title = title.normalize('NFKC').replace(/[\u200b\u2060\ufeff\u00ad]/g, '')
    .replace(/([\p{Script=Han}])[\s_-]+(?=\p{Script=Han})/gu, '$1');
  return /姓名|收件人|聯絡人|出生日期|出生年月日|生日|date of birth|birthdate|真實名字|您的名字|你的名字|住址|地址|身分證|身份證|居留證|護照號|聯絡方式|手機號|電話號|聯絡電話|聯絡手機|電子郵件|電子信箱|銀行帳號|匯款帳號|信用卡號|line[ _-]*id|e-?mail|full name|phone number|^(?:姓名|名字|電話|手機|信箱|帳號|name|address)$/i.test(title.trim());
}
