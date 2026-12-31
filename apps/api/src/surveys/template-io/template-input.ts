import { BadRequestException } from '@nestjs/common';

export function rejectResponses(raw: unknown) {
  // Do not recurse through arbitrary question configs. Inspect the supported file envelopes.
  const root = raw as Record<string, unknown> | null;
  for (const data of [root, root?.survey, root?.data]) {
    if (
      data &&
      typeof data === 'object' &&
      Object.keys(data).some((k) =>
        /^(responses?|respondents?|answers?|submissions?|entries|response_?id|respondent_?email)$/i.test(k),
      )
    ) {
      throw new BadRequestException('這份檔案包含填答資料，請改用空白問卷的題目範本。');
    }
  }
}

export async function readTemplate(res: Response, max = 5 * 1024 * 1024) {
  const reader = res.body?.getReader();
  if (!reader) throw new BadRequestException('來源沒有提供問卷內容。');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new BadRequestException('問卷來源檔案過大，請改貼題目。');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('讀取問卷中斷，請重新預覽。');
  }
}
