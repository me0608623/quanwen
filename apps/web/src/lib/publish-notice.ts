export function publishNotice(survey: {
  type?: string;
  externalUrl?: string | null;
  aiReviewEnabled?: boolean;
}) {
  if (survey.type === 'mutual') return '發布後會加入互惠配對，配對成功後即可互填。';
  if (survey.externalUrl) return '發布後填答者會前往外部問卷，獎勵由你自行發放。';
  return survey.aiReviewEnabled
    ? '發布後立即開放填答，AI 會在背景掃描問卷並提供改善建議。'
    : '發布後立即開放填答。這份問卷未啟用 AI 品質掃描。';
}
