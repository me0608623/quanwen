// Verified Vercel Git branch alias. Never construct redirect destinations from
// request headers, a caller's return URL or an unrelated deployment's branch.
export const previewOrigin = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';

export function isSurveyPreview() {
  return process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'codex/repair-local-surveys';
}

export function previewNavigation(request: Request) {
  if (!isSurveyPreview() || !['GET', 'HEAD'].includes(request.method)) return;
  const url = new URL(request.url);
  const host = request.headers.get('host') ?? url.host;
  if (host !== process.env.VERCEL_URL ||
      !/^quanwen-[a-z0-9]+-409500476s-projects\.vercel\.app$/.test(host)) return;

  // Route page visits before checking cookies. API, framework, worker and
  // authentication handoffs must stay on the origin that initiated them.
  const dest = request.headers.get('sec-fetch-dest');
  if (dest && dest !== 'document' || request.headers.has('rsc') ||
      /^\/(?:api|_next|_vercel|auth\/callback)(?:\/|$)/.test(url.pathname) ||
      /\.[^/]+$/.test(url.pathname)) return;
  const target = new URL(previewOrigin);
  target.pathname = url.pathname;
  target.search = url.search;
  for (const key of ['x-vercel-protection-bypass', 'x-vercel-set-bypass-cookie', '_vercel_share']) {
    target.searchParams.delete(key);
  }
  return target;
}
