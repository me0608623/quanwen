import { ExternalLink } from 'lucide-react';

export function ExternalSurveyLink({ url }: { url: string }) {
  let destination: URL | undefined;
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) destination = parsed;
  } catch { /* An older survey may have an invalid URL. */ }
  if (!destination) {
    return <p role="alert" className="mt-5 text-sm text-red-700">外部問卷連結無效，請聯絡問卷建立者。</p>;
  }

  return (
    <div className="mt-5 space-y-4">
      <p className="break-words text-sm leading-6 text-slate-700">
        將在新分頁開啟 <strong>{destination.host}</strong>。請在該網站完成填答。如有獎勵，由問卷建立者依問卷說明發放。
      </p>
      <a href={destination.href} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white"
        style={{ background: 'var(--qw-accent, #115e59)' }}>
        前往填寫問卷 <ExternalLink aria-hidden="true" className="h-4 w-4" />
      </a>
    </div>
  );
}
