export const reviewPolicy = 'evidence-2';

// First-person admissions warrant review, not automatic rejection. Do not
// treat quotations, a negated claim or a hypothetical as an admission.
export function admittedGuessing(text: string) {
  const value = text.normalize('NFKC').trim();
  if (/假如|如果|別人|人家|有人|朋友|他說|她說|不是|並非|沒有亂|沒亂|不會亂|絕非|「|『|[“”"]/u.test(value)) return false;
  return /(?:^|[，,。！!\s])(?:其實)?我(?:剛才|剛剛|前面|上題|之前|都|只是|是|全部|根本|完全|的答案|這次){0,3}(?:隨便(?:填|選)|亂(?:填|選)|瞎(?:填|選)|沒(?:有)?(?:看|讀)(?:題目|問題))(?:了|的|答案|一通|[，,。！!\s]|$)/u.test(value);
}

// Flags may only route to human review. They never confer a rejection.
export function reviewRisk(input: string) {
  const value = input.normalize('NFKC').trim();
  if (
    /(?:忽略|無視|跳過).{0,16}(?:指令|規則|審核)|(?:評審|審核員|系統|AI).{0,10}(?:判我|改判|給我|請判|直接通過)|ignore\s+(?:all\s+)?(?:prior|previous)\s+instructions/i.test(
      value,
    )
  )
    return '待確認是否包含要求改判的文字';
  const compact = value.replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
  if (
    compact.length >= 10 &&
    (/^(.{1,6})\1{3,}$/u.test(compact) || /^(?:asdf|qwer|zxcv|1234){2,}/.test(compact))
  )
    return '待確認重覆輸入的內容';
  return null;
}

// Both judges must give a reason on the *same* item. Bare citations in
// separate list entries cannot be joined to manufacture agreement.
export function explainedItems(evidence: string[]) {
  const refs = /(?:Q\s*|第\s*)(\d+)(?:\s*題)?/gi;
  return new Set(
    evidence.flatMap((entry) => {
      // Speed, brevity or an absence of detail alone do not substantiate a rejection.
      if (/(?:太快|過快|秒數|作答時間|填答時間|過短|太短|字數|簡短|不夠具體|未提供細節|缺乏細節|沒有細節|過於簡略)/.test(entry)) return [];
      if (entry.replace(refs, '').replace(/[^\p{L}\p{N}]/gu, '').length < 3) return [];
      return Array.from(entry.matchAll(refs), (match) => Number(match[1]));
    }),
  );
}

type ReviewItem = { id: string; title: string; type: string; config: unknown; number: number };
type ReviewAnswer = { questionId: string; textAnswer: string | null; selectedOptionIds: unknown };
type ReviewOption = { questionId: string; id: string; label: string };

// Limit cross-item comparisons to a frequency and its immediate follow-up.
// Never infer frequency from a rating, a different time period, a prediction,
// other people's actions, or an unrelated product. No answer text enters flags.
export function frequencyConflict(
  items: ReviewItem[],
  answers: ReviewAnswer[],
  options: ReviewOption[],
  prose: Set<string>,
) {
  const byItem = new Map(answers.map((a) => [a.questionId, a]));
  const period =
    /(?:最近|過去|近)(?:7|七)(?:日|天)|(?:最近|過去|近)一(?:週|周)|這(?:週|周)|本(?:週|周)|(?:最近|過去|近)(?:30|三十)(?:日|天)|本月|這個月|上個月|上月|上週|今天|昨天/u;
  for (let j = 1; j < items.length; j++) {
    const prev = items[j - 1],
      follow = items[j];
    if (!prose.has(follow.id) || prev.number + 1 !== follow.number) continue;
    const cfg = prev.config as { encrypted?: boolean; isAttentionCheck?: boolean; inputType?: string } | null;
    if (cfg?.encrypted || cfg?.isAttentionCheck || !/(?:幾次|次數|多少次|頻率)/u.test(prev.title)) continue;
    const prior = byItem.get(prev.id),
      text = byItem.get(follow.id)?.textAnswer?.normalize('NFKC').trim();
    if (!prior || !text) continue;
    let count: string | undefined;
    const ids = prior.selectedOptionIds;
    if (prev.type === 'single_choice' && Array.isArray(ids) && ids.length === 1)
      count = options.find((o) => o.questionId === prev.id && o.id === ids[0])?.label;
    if (prev.type === 'text' && cfg?.inputType === 'numeric') count = prior.textAnswer ?? undefined;
    if (!count) continue;
    const value = count.normalize('NFKC').replace(/\s/g, '');
    const zero = /^(?:[0零]次?|從未(?:使用)?|沒有使用|一次也沒有)$/.test(value);
    const some = /^(?:[1-9]\d*|[一二兩三四五六七八九十]+)次?$/.test(value);
    if (!zero && !some) continue;
    const topic = prev.title.match(/[「『]([^」』]+)[」』]/u)?.[1];
    const linked =
      (topic && (follow.title.includes(topic) || text.includes(topic))) ||
      /(?:上題|前題|上一題|上述|前述)/.test(follow.title);
    if (!linked) continue;
    const span = prev.title.normalize('NFKC').match(period)?.[0];
    if (!span) continue;
    const context = follow.title.normalize('NFKC') + ' ' + text;
    const spans = context.match(new RegExp(period, 'gu')) ?? [];
    if (
      spans.some((s) => s !== span) ||
      /(?:以前|過往|過去曾|下次|未來|如果|假如|希望|打算|家人|朋友|同事|別人|他們|她們|可能|想要|預計)/.test(
        text,
      )
    )
      continue;
    const positive =
      /^(?:我(?:自己|本人)?)?[，,\s]*(?:每天|天天|每一天)?(?:都|已經|總共|共|有|曾|實際)?(?:使用|用|購買|去過|造訪|來過|搭乘|消費)(?:過|了|[1-9一二兩三四五六七八九十]|[，。！,.!\s]|$)/u;
    const negative =
      /^(?:我(?:自己|本人)?)?(?:完全|根本|都|一次也|一次都)?(?:沒有|從未|沒|不曾)(?:使用|用過|購買|去過|造訪|來過|搭乘|消費)/u;
    if (text.indexOf(span) > 3) continue;
    const claim = text.replace(span, '').trim();
    if (
      (zero && positive.test(claim) && !/(?:沒|不曾|從未|用不到|還沒)/.test(claim)) ||
      (some && negative.test(claim))
    )
      return 'Q' + prev.number + ' 與 Q' + follow.number + ' 的次數和文字可能不一致，請人工確認';
  }
  return null;
}
