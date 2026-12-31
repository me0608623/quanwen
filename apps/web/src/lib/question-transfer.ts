// Only map template fields. Never forward a provider's entire JSON export.
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
function choice(labels: string[], multiple: boolean, index: number) {
  if (
    labels.length < 2 ||
    labels.length > 50 ||
    labels.some((s) => !s || s.length > 300) ||
    new Set(labels).size !== labels.length
  ) {
    throw Error('第 ' + index + ' 題需有 2 到 50 個不同的選項，每個選項最多 300 字。');
  }
  return {
    type: multiple ? 'multiple_choice' : 'single_choice',
    options: labels.map((label, sortOrder) => ({ label, sortOrder })),
  };
}
function envelope(title: string, questions: unknown[]) {
  if (!title || title.length > 200) throw Error('請填寫 1 到 200 字的問卷名稱。');
  if (!questions.length || questions.length > 50) throw Error('每份問卷可匯入 1 到 50 題。');
  return {
    $schema: 'quanwen.survey.v1',
    exportedAt: new Date().toISOString(),
    platform: { name: 'quanwen', version: 'transfer-v1' },
    survey: { title, questions, type: 'standard', rewardPoints: 0, isAnonymous: true },
  };
}
export function parseQuestionText(title: string, source: string) {
  if (source.length > 100000 || /[\t]|(?:^|\n)(?:時間戳記|timestamp|respondent id)[,，]/i.test(source))
    throw Error('請只貼問卷題目，不要貼試算表或填答資料。');
  const blocks = source
    .trim()
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/);
  if (blocks.length > 50) throw Error('每份問卷最多 50 題。');
  return envelope(
    title.trim(),
    blocks.map((block, sortOrder) => {
      const [line, ...rest] = block.split('\n').map((s) => s.trim());
      const heading = line.replace(/^(?:Q\s*)?\d+[.、．)）]\s*/i, '');
      const prefix = heading.match(/^[【[](單選|複選|多選|簡答|問答)[】\]]\s*/);
      const kind = prefix?.[1];
      const isRequired = /[*＊]$/.test(heading);
      const question = heading
        .slice(prefix?.[0].length ?? 0)
        .replace(/[*＊]$/, '')
        .trim();
      const index = sortOrder + 1;
      if (
        !question ||
        question.length > 1000 ||
        /^(?:https?:\/\/|[【[])/.test(question) ||
        rest.some((s) => /^(?:Q\s*)?\d+[.、．)）]\s*[【[]/i.test(s))
      )
        throw Error('請檢查第 ' + index + ' 題的題型與文字，題與題之間請留一行。');
      const isText = kind ? kind === '簡答' || kind === '問答' : !rest.length;
      if (isText && rest.length) throw Error('第 ' + index + ' 題是簡答題，請移除選項或用空行隔開下一題。');
      const labels = rest.map((s) => s.replace(/^(?:[A-Z][.)、]|[-•○□☐])\s*/, '').trim());
      return {
        title: question,
        sortOrder,
        isRequired,
        ...(isText
          ? { type: 'text' }
          : choice(
              labels,
              kind === '複選' || kind === '多選' || (!kind && rest.every((s) => /^[□☐]/.test(s))),
              index,
            )),
      };
    }),
  );
}

export function parseGoogleBody(raw: unknown) {
  const form = record(raw);
  if ('responses' in form || 'answers' in form || 'respondentEmail' in form || !Array.isArray(form.items))
    throw Error('請使用 Google Forms API 的 forms.get 問卷結構，請勿貼上回覆。');
  if (form.items.length > 500) throw Error('來源項目太多，請分批匯入。');
  const warnings: string[] = [];
  const questions: unknown[] = [];
  for (const [i, item] of form.items.entries()) {
    const data = record(item),
      q = record(record(data.questionItem).question),
      c = record(q.choiceQuestion);
    const base = { title: text(data.title), sortOrder: questions.length, isRequired: q.required === true };
    const n = i + 1;
    if (base.title && q.textQuestion) {
      questions.push({
        ...base,
        type: 'text',
        config: { multiline: record(q.textQuestion).paragraph === true },
      });
    } else if (
      base.title &&
      Array.isArray(c.options) &&
      ['RADIO', 'DROP_DOWN', 'CHECKBOX'].includes(text(c.type))
    ) {
      const options = c.options.map(record);
      if (options.some((o) => o.isOther || o.image || o.goToAction || o.goToSectionId))
        warnings.push('第 ' + n + ' 項只保留文字選項，請補上其他、圖片與跳題設定。');
      const labels = options.filter((o) => !o.isOther).map((o) => text(o.value));
      if (labels.length < 2 || labels.some((s) => !s)) {
        warnings.push('略過第 ' + n + ' 項，文字選項不足。');
        continue;
      }
      questions.push({ ...base, ...choice(labels, c.type === 'CHECKBOX', n) });
    } else warnings.push('略過第 ' + n + ' 項（' + (base.title || '無題名') + '），請檢查分段或手動補題。');
  }
  return { payload: envelope(text(record(form.info).title), questions), warnings };
}

export function readQuestionFile(content: string) {
  if (content.length > 2_000_000) throw Error('檔案過大，請只提供題目範本。');
  const raw: unknown = JSON.parse(content);
  const root = record(raw);
  for (const data of [root, record(root.survey), record(root.data)]) {
    if (
      Object.keys(data).some((k) =>
        /^(responses?|respondents?|answers?|submissions?|entries|response_?id|respondent_?email|recipient_id|collector_id)$/i.test(
          k,
        ),
      )
    )
      throw Error('請移除填答與受訪者資料，改用空白問卷。');
  }
  if (!Object.keys(root).length) throw Error('請提供一份問卷的 JSON 物件。');
  return root;
}

// SurveyMonkey v3 survey details (not the responses export).
export function parseSurveyMonkey(form: Record<string, unknown>) {
  if (!Array.isArray(form.pages) || form.pages.length > 500) throw Error('請貼上 SurveyMonkey 問卷結構。');
  const warnings: string[] = [];
  const questions: unknown[] = [];
  let index = 0;
  if (form.pages.length > 1) warnings.push('已依題序合併分頁，請在編輯器核對跳題規則。');
  for (const page of form.pages) {
    const items = record(page).questions;
    if (!Array.isArray(items)) throw Error('請使用包含 questions 的問卷設計 JSON。');
    for (const item of items) {
      if (++index > 500) throw Error('來源項目太多，請分批匯入。');
      const q = record(item);
      const headings = Array.isArray(q.headings) ? q.headings : [];
      const title = text(record(headings[0]).heading);
      const answers = record(q.answers);
      const base = {
        title,
        sortOrder: questions.length,
        isRequired: q.required === true || !!record(q.required).type,
      };
      if (!title || headings.length !== 1 || /<[^>]+>/.test(title)) {
        warnings.push('略過第 ' + index + ' 項，請手動補上缺漏或含格式的題目。');
      } else if (q.family === 'open_ended' && ['single', 'essay'].includes(text(q.subtype))) {
        questions.push({ ...base, type: 'text', config: { multiline: q.subtype === 'essay' } });
      } else if (
        (q.family === 'single_choice' || q.family === 'multiple_choice') &&
        Array.isArray(answers.choices)
      ) {
        if (answers.other || q.validation || q.forced_ranking)
          warnings.push('第 ' + index + ' 項只保留文字選項，請檢查其他選項及驗證條件。');
        const labels = answers.choices.map((v) => text(record(v).text));
        questions.push({ ...base, ...choice(labels, q.family === 'multiple_choice', index) });
      } else warnings.push('略過第 ' + index + ' 項「' + title + '」，請手動補題。');
    }
  }
  return { payload: envelope(text(form.title), questions), warnings };
}
