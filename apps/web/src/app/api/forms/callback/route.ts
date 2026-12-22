import { isSurveyPreview, previewOrigin } from '@/lib/preview-origin';

// Fragment handoff prevents forwarding the OAuth code to the Next page or its subresources.
export function GET(request: Request) {
  if (!isSurveyPreview()) return new Response(null, { status: 404 });
  const q = new URL(request.url).searchParams;
  const target = new URL('/dashboard/external', previewOrigin);
  const code = q.get('code'),
    state = q.get('state');
  target.hash =
    code && state && !q.has('error') ? new URLSearchParams({ code, state }).toString() : 'cancelled';
  return new Response(null, {
    status: 303,
    headers: {
      location: target.href,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}
