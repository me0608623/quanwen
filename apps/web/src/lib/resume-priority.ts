// Drafts live at most 24h, so the urgent window is the default 2h reminder window.
const URGENT_MS = 2 * 60 * 60 * 1000;

type ResumableDraft = {
  id: string;
  expiresAt: number;
  answered: number;
  total: number;
  unsynced?: boolean;
};

function isResumable(draft: ResumableDraft, now: number): boolean {
  return (
    draft.id !== "" &&
    Number.isFinite(draft.expiresAt) &&
    draft.expiresAt > now &&
    Number.isInteger(draft.answered) &&
    Number.isInteger(draft.total) &&
    draft.total > 0 &&
    draft.answered >= 0 &&
    draft.answered <= draft.total
  );
}

export function resumePriority<T extends ResumableDraft>(
  drafts: readonly T[],
  now: number,
): T | undefined {
  let urgent: T | undefined;
  let candidate: T | undefined;

  for (const draft of drafts) {
    if (!isResumable(draft, now)) continue;

    if (draft.expiresAt - now <= URGENT_MS) {
      if (!urgent || draft.expiresAt < urgent.expiresAt) urgent = draft;
      continue;
    }

    if (!candidate) {
      candidate = draft;
      continue;
    }

    const draftUnsynced = draft.unsynced === true;
    const candidateUnsynced = candidate.unsynced === true;
    if (draftUnsynced !== candidateUnsynced) {
      if (draftUnsynced) candidate = draft;
      continue;
    }

    const draftRatio = draft.answered / draft.total;
    const candidateRatio = candidate.answered / candidate.total;
    if (draftRatio !== candidateRatio) {
      if (draftRatio > candidateRatio) candidate = draft;
      continue;
    }

    if (draft.expiresAt < candidate.expiresAt) candidate = draft;
  }

  return urgent ?? candidate;
}
