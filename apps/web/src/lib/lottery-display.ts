interface LotteryDisclosureSurvey {
  lotteryCoinAmount?:number|null;
  lotteryWinnerCount?: number | null;
  lotteryDrawMode?: 'when_full' | 'scheduled' | 'manual' | null;
  lotteryDrawAt?: string | null;
}

export function lotteryDrawRule(survey: LotteryDisclosureSurvey): string {
  if (survey.lotteryDrawMode === 'scheduled' && survey.lotteryDrawAt) {
    return `預計於 ${new Date(survey.lotteryDrawAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} 開獎`;
  }
  if (survey.lotteryCoinAmount) return '收滿或發布滿 14 天截止，複核後自動開獎';
  if (survey.lotteryDrawMode === 'when_full') return '問卷收滿後由系統自動開獎';
  if (survey.lotteryDrawMode === 'manual') return '問卷收滿後由建立者通知開獎';
  return '依問卷建立者公告開獎';
}

export function lotteryDisclosure(survey: LotteryDisclosureSurvey): string {
  if (survey.lotteryCoinAmount) return `${survey.lotteryWinnerCount ?? 1} 個名額 · ${lotteryDrawRule(survey)}，問幣由平台自動發放`;
  return `${survey.lotteryWinnerCount ?? 1} 名中獎者 · ${lotteryDrawRule(survey)}；若問卷提前截止，將依截止時有效資格名單開獎`;
}
