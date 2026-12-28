export function matchesTestOrigin(
  url: URL,
  host: string | null,
  origin: string | null,
): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return false;

  const rawHost = host === null ? url.host : host;
  const suffix = url.port === '' ? '' : ':' + url.port;

  if (rawHost !== 'localhost' + suffix && rawHost !== '127.0.0.1' + suffix) {
    return false;
  }

  return origin === url.protocol + '//' + rawHost;
}
