import { BadRequestException } from '@nestjs/common';
import { publicForm } from './google-client';

export function formLink(link: string, google: boolean) {
  const url = new URL(link);
  if (google) publicForm(link);
  if (url.hostname === 'docs.google.com' && !url.pathname.startsWith('/forms/'))
    throw new BadRequestException('請填公開作答網址，試算表網址只用於授權。');
  if (url.origin !== 'https://docs.google.com' || !url.pathname.startsWith('/forms/'))
    return { link, key: null };
  publicForm(link);
  const entries = [...url.searchParams].filter(([name]) => name.startsWith('entry.'));
  if (
    entries.length &&
    (entries.length !== 1 || !/^entry\.\d{1,12}$/.test(entries[0][0]) || entries[0][1] !== 'QWTEST')
  )
    throw new BadRequestException('請只在「券問識別碼」預填 QWTEST，其他問題留空。');
  if (url.username || url.password) throw new BadRequestException('請使用完整作答網址');
  return { link: url.origin + publicForm(link), key: entries[0]?.[0] ?? null };
}
