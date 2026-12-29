type Step = { title: string; hint: string; href: string };

// Only finite safe positive integers count; anything else is treated as zero.
const count = (value: number): number => (Number.isSafeInteger(value) && value > 0 ? value : 0);

export function journey(input: {
  creator: boolean;
  drafts: number;
  published: number;
  submitted: number;
  pending: number;
  approved: number;
  saved: number;
}): { title: string; hint: string; href: string; badges: string[] } {
  const drafts = count(input.drafts);
  const published = count(input.published);
  const pending = count(input.pending);
  const approved = count(input.approved);
  const saved = count(input.saved);

  // Copy stays neutral: no promises of money or rewards.
  const step: Step = input.creator
    ? published > 0
      ? { title: '管理已發布問卷', hint: '前往儀表板查看發布情形', href: '/dashboard' }
      : drafts > 0
        ? { title: '繼續編輯草稿', hint: '前往儀表板接續未完成的草稿', href: '/dashboard' }
        : { title: '建立新問卷', hint: '從頭建立一份新問卷', href: '/dashboard/surveys/new' }
    : drafts > 0
      ? { title: '繼續填寫問卷', hint: '尚有問卷未完成，接著填寫', href: '/unfinished' }
      : pending > 0
        ? { title: '查看待審紀錄', hint: '查看送出與審核狀態', href: '/tasks?tab=history' }
        : saved > 0
          ? { title: '查看收藏問卷', hint: '從收藏清單挑選適合的問卷', href: '/tasks?view=saved' }
          : { title: '瀏覽任務', hint: '查看目前可參與的任務', href: '/tasks' };

  const badges = [
    ...(published > 0 ? ['問卷上架中'] : []),
    ...(approved >= 1 ? ['首次通過'] : []),
    ...(approved >= 10 ? ['通過 10 件'] : []),
    ...(approved >= 50 ? ['通過 50 件'] : []),
  ];

  return { ...step, badges };
}
