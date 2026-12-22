import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { formShape, googleColumns } from './form-statistics';
import type { Evidence } from './campaigns';

const redirect =
  'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app/api/forms/callback';
const sheetScopes = ['https://www.googleapis.com/auth/spreadsheets.readonly'];
const scopes = ['forms.body.readonly', 'forms.responses.readonly'].map(
  (s) => 'https://www.googleapis.com/auth/' + s,
);
export const configured = () =>
  Boolean(
    process.env.GOOGLE_FORMS_CLIENT_ID?.trim() &&
    process.env.GOOGLE_FORMS_CLIENT_SECRET?.trim() &&
    (process.env.PII_ENCRYPTION_KEY?.length ?? 0) >= 32,
  );
function config() {
  if (!configured()) throw new ServiceUnavailableException('預覽站尚未設定 Google 表單授權');
  return {
    client_id: process.env.GOOGLE_FORMS_CLIENT_ID!,
    client_secret: process.env.GOOGLE_FORMS_CLIENT_SECRET!,
  };
}
export function publicForm(link: string) {
  const url = new URL(link);
  if (
    url.origin !== 'https://docs.google.com' ||
    !/^\/forms\/d\/(?:e\/)?[\w-]+\/viewform\/?$/.test(url.pathname)
  )
    throw new BadRequestException('請使用 Google 表單的完整填答網址，結尾為 /viewform');
  return url.pathname.replace(/\/$/, '');
}
export function authorizeUrl(state: string, verifier: string, sheet = false) {
  const params = new URLSearchParams({
    client_id: config().client_id,
    redirect_uri: redirect,
    response_type: 'code',
    scope: (sheet ? sheetScopes : scopes).join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params;
}
// Keep credentials bound to this campaign. No plaintext fallback, including in preview.
const key = () =>
  createHash('sha256')
    .update('external-forms:v1:' + process.env.PII_ENCRYPTION_KEY)
    .digest();
export function seal(id: string, token: string) {
  config();
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(id));
  const data = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
export function open(id: string, box: string) {
  config();
  const raw = Buffer.from(box, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAAD(Buffer.from(id));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

export class RestartScan extends BadRequestException {}
export class NeedsGrant extends BadRequestException {}
async function request(url: string, options: RequestInit) {
  const r = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!r.ok) {
    if (r.status === 401 || (r.status === 400 && url.startsWith('https://oauth2.googleapis.com/')))
      throw new NeedsGrant('Google 授權已失效，請重新授權。');
    if (r.status === 400 && url.startsWith('https://forms.googleapis.com/') && url.includes('pageToken='))
      throw new RestartScan('Google 分頁已失效，下次將從活動起點安全重讀。');
    if (r.status === 403 || r.status === 404)
      throw new BadRequestException('Google 無法讀取表單，請檢查表單網址、權限與 API 設定。');
    if (r.status === 429) throw new BadRequestException('Google 目前限制請求次數，將自動重試。');
    throw new Error('Google Forms unavailable');
  }
  return r.json() as Promise<unknown>;
}
export async function token(grant: Record<string, string>, sheet = false) {
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ ...config(), ...grant, ...(grant.code ? { redirect_uri: redirect } : {}) }),
  });
  const data = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      refresh_token_expires_in: z.number().int().nonnegative().max(3155760000).optional(),
      scope: z.string().optional(),
    })
    .parse(response);
  if (data.scope && !(sheet ? sheetScopes : scopes).every((s) => data.scope!.split(' ').includes(s)))
    throw new NeedsGrant('Google 唯讀權限不完整，請重新授權。');
  return data;
}
export function sheetRows(id: string, access: string) {
  const range = encodeURIComponent('券問!A1:BB1');
  return request(
    'https://sheets.googleapis.com/v4/spreadsheets/' +
      encodeURIComponent(id) +
      '/values/' +
      range +
      '?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE',
    { headers: { Authorization: 'Bearer ' + access } },
  );
}
export function sheetBatch(id: string, access: string, ranges: string[]) {
  const params = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
  for (const range of ranges) params.append('ranges', '券問!' + range);
  return request(
    'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id) + '/values:batchGet?' + params,
    { headers: { Authorization: 'Bearer ' + access } },
  );
}
function read(form: string, access: string, suffix: string) {
  return request('https://forms.googleapis.com/v1/forms/' + encodeURIComponent(form) + suffix, {
    headers: { Authorization: 'Bearer ' + access },
  });
}
export async function checkForm(
  form: string,
  access: string,
  link: string,
  collecting = false,
  research = false,
) {
  const raw = await read(
    form,
    access,
    collecting
      ? '?fields=responderUri,items(title,questionItem(question(questionId,required,textQuestion,choiceQuestion(type,options(value,isOther)),scaleQuestion(low,high),ratingQuestion(ratingScaleLevel))),questionGroupItem(questions(questionId,rowQuestion(title)),grid(columns(type,options(value,isOther)))))'
      : '?fields=responderUri,items(title,questionItem(question(questionId,required,textQuestion)))',
  );
  const data = formShape.parse(raw);
  if (publicForm(data.responderUri) !== publicForm(link))
    throw new BadRequestException('編輯網址與活動填答網址不是同一份表單');
  const matches = data.items.filter((item) => item.title?.trim() === '券問識別碼');
  const q = matches[0]?.questionItem?.question;
  if (matches.length !== 1 || !q?.required || !q.textQuestion || q.textQuestion.paragraph)
    throw new BadRequestException('請設定唯一一題「券問識別碼」，題型須為必填簡答');
  return { id: q.questionId, columns: collecting ? googleColumns(data, q.questionId, research) : [] };
}

const page = z.object({
  nextPageToken: z.string().optional(),
  responses: z
    .array(
      z.object({
        responseId: z.string(),
        createTime: z.string(),
        lastSubmittedTime: z.string(),
        answers: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
});
const answer = z.object({
  textAnswers: z.object({ answers: z.array(z.object({ value: z.string() })).length(1) }),
});
export async function readPage(
  form: string,
  access: string,
  question: string,
  from: Date,
  cursor: string | null,
  collecting = false,
) {
  const query = new URLSearchParams({
    pageSize: '250',
    filter: 'timestamp >= ' + new Date(from).toISOString(),
    fields: 'nextPageToken,responses(responseId,createTime,lastSubmittedTime,answers)',
  });
  if (cursor) query.set('pageToken', cursor);
  const data = page.parse(await read(form, access, '/responses?' + query));
  const items: Evidence[] = [];
  for (const row of data.responses ?? []) {
    const code = answer.safeParse(row.answers?.[question]);
    if (code.success || collecting)
      items.push({
        code: code.success ? code.data.textAnswers.answers[0].value : '',
        reference: row.responseId,
        created: row.createTime,
        submitted: row.lastSubmittedTime,
        ...(collecting && { answers: row.answers }),
      });
  }
  return { items, cursor: data.nextPageToken || null };
}
