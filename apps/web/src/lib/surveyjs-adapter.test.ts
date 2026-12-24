import { Model } from 'survey-core';
import { describe, expect, it } from 'vitest';
import { quanswenToSurveyJs, extractAnswers, buildVisibleIfExpression, buildVideoEmbedUrl } from './surveyjs-adapter';
import type { PublicQuestion } from '@/hooks/use-responses';

const baseQuestion: PublicQuestion = {
  id: 'q1',
  type: 'single_choice',
  title: 'Pick one',
  sortOrder: 0,
  isRequired: true,
  options: [
    { id: 'opt-a', label: 'Option A', sortOrder: 0 },
    { id: 'opt-b', label: 'Option B', sortOrder: 1 },
  ],
};

describe('quanswenToSurveyJs', () => {
  it('converts a single_choice question to radiogroup', () => {
    const model = quanswenToSurveyJs({
      title: 'Test Survey',
      questions: [baseQuestion],
    });
    expect(model.title).toBe('Test Survey');
    expect(model.pages).toHaveLength(1);
    const q = model.pages[0].elements[0];
    expect(q.name).toBe('q1');
    expect(q.type).toBe('radiogroup');
    expect(q.isRequired).toBe(true);
    expect(q.choices).toEqual([
      { value: 'opt-a', text: 'Option A' },
      { value: 'opt-b', text: 'Option B' },
    ]);
  });

  it('converts yes_no variant to boolean', () => {
    const q: PublicQuestion = {
      ...baseQuestion,
      config: { variant: 'yes_no' },
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    const el = model.pages[0].elements[0];
    expect(el.type).toBe('boolean');
    expect(el.labelTrue).toBe('是');
    expect(el.labelFalse).toBe('否');
  });

  it('converts dropdown variant', () => {
    const q: PublicQuestion = {
      ...baseQuestion,
      config: { renderAs: 'dropdown' },
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].type).toBe('dropdown');
  });

  it('converts multiple_choice to checkbox', () => {
    const q: PublicQuestion = { ...baseQuestion, type: 'multiple_choice' };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].type).toBe('checkbox');
  });

  it('enforces a minimum only for answered optional checkboxes', () => {
    const q: PublicQuestion = { ...baseQuestion, type: 'multiple_choice', isRequired: false,
      config: { minSelectedChoices: 2, maxSelectedChoices: 2 } };
    const model = new Model(quanswenToSurveyJs({ questions: [q] }));
    expect(model.validate()).toBe(true);
    model.setValue('q1', ['opt-a']);
    expect(model.validate()).toBe(false);
    model.setValue('q1', ['opt-a', 'opt-b']);
    expect(model.validate()).toBe(true);
  });

  it('converts text to comment', () => {
    const q: PublicQuestion = {
      id: 'q2',
      type: 'text',
      title: 'Your thoughts',
      sortOrder: 0,
      isRequired: false,
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].type).toBe('comment');
  });

  it('converts numeric config to number input', () => {
    const q: PublicQuestion = {
      id: 'q3',
      type: 'text',
      title: 'Age',
      sortOrder: 0,
      isRequired: true,
      config: { inputType: 'numeric' },
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    const el = model.pages[0].elements[0];
    expect(el.type).toBe('text');
    expect(el.inputType).toBe('number');
  });

  it('converts rating with maxRating config', () => {
    const q: PublicQuestion = {
      id: 'q4',
      type: 'rating',
      title: 'Rate us',
      sortOrder: 0,
      isRequired: true,
      config: { maxRating: 7 },
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    const el = model.pages[0].elements[0];
    expect(el.type).toBe('rating');
    expect(el.displayMode).toBe('buttons');
    expect(el.rateMax).toBe(7);
    expect(el.rateMin).toBe(1);
  });

  it('converts rating with default maxRating=5', () => {
    const q: PublicQuestion = {
      id: 'q5',
      type: 'rating',
      title: 'Rate',
      sortOrder: 0,
      isRequired: false,
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].rateMax).toBe(5);
  });

  it('converts a zero-based rating scale', () => {
    const q: PublicQuestion = {
      id: 'q-zero',
      type: 'rating',
      title: 'Rate from zero',
      sortOrder: 0,
      isRequired: true,
      config: { maxRating: 5, scaleStart: 0 },
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].rateMin).toBe(0);
  });

  it('converts matrix question', () => {
    const q: PublicQuestion = {
      id: 'q6',
      type: 'matrix',
      title: 'Matrix Q',
      sortOrder: 0,
      isRequired: true,
      config: {
        matrix: {
          rows: ['Row 1', 'Row 2'],
          columns: ['Col A', 'Col B'],
        },
      },
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    const el = model.pages[0].elements[0];
    expect(el.type).toBe('matrix');
    expect(el.rows).toEqual([
      { value: 'Row 1', text: 'Row 1' },
      { value: 'Row 2', text: 'Row 2' },
    ]);
    expect(el.columns).toEqual([
      { value: 'Col A', text: 'Col A' },
      { value: 'Col B', text: 'Col B' },
    ]);
  });

  it('converts multi-select matrix to matrixdropdown with boolean columns', () => {
    const q: PublicQuestion = {
      id: 'q6m',
      type: 'matrix',
      title: 'Multi Matrix',
      sortOrder: 0,
      isRequired: true,
      config: {
        matrix: {
          rows: ['Row 1', 'Row 2'],
          columns: ['Col A', 'Col B'],
          multiple: true,
        },
      },
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    const el = model.pages[0].elements[0];
    expect(el.type).toBe('matrixdropdown');
    expect(el.rows).toEqual([
      { value: 'Row 1', text: 'Row 1' },
      { value: 'Row 2', text: 'Row 2' },
    ]);
    expect(el.columns).toEqual([
      { name: 'Col A', title: 'Col A', cellType: 'boolean', renderAs: 'checkbox' },
      { name: 'Col B', title: 'Col B', cellType: 'boolean', renderAs: 'checkbox' },
    ]);
  });

  it('falls back to comment for unconfigured matrix', () => {
    const q: PublicQuestion = {
      id: 'q7',
      type: 'matrix',
      title: 'Bad matrix',
      sortOrder: 0,
      isRequired: false,
      options: [],
    };
    const model = quanswenToSurveyJs({ questions: [q] });
    expect(model.pages[0].elements[0].type).toBe('comment');
  });

  it('sets showProgressBar and progressBarType', () => {
    const model = quanswenToSurveyJs({ questions: [baseQuestion] });
    expect(model.showProgressBar).toBe('top');
    expect(model.progressBarType).toBe('questions');
  });

  it('maps single-choice skip logic into visibleIf for skipped questions', () => {
    const questions: PublicQuestion[] = [
      {
        ...baseQuestion,
        id: 'q1',
        config: {
          skipLogic: [{ selectedOptionId: 'opt-a', skipToQuestionIndex: 2 }],
        },
      },
      { ...baseQuestion, id: 'q2', title: 'Q2' },
      { ...baseQuestion, id: 'q3', title: 'Q3' },
    ];
    const model = quanswenToSurveyJs({ questions });
    expect(model.pages[0].elements[1].visibleIf).toBe("!({q1} = 'opt-a')");
    expect(model.pages[0].elements[2].visibleIf).toBeUndefined();
  });

  it('maps rating skip logic into visibleIf using >= threshold', () => {
    const questions: PublicQuestion[] = [
      {
        id: 'r1',
        type: 'rating',
        title: 'Rate',
        sortOrder: 0,
        isRequired: false,
        options: [],
        config: {
          skipLogic: [{ selectedRating: 4, skipToQuestionIndex: 2 }],
        },
      },
      { ...baseQuestion, id: 'q2', title: 'Q2' },
      { ...baseQuestion, id: 'q3', title: 'Q3' },
    ];
    const model = quanswenToSurveyJs({ questions });
    expect(model.pages[0].elements[1].visibleIf).toBe('!({r1} >= 4)');
  });

  it('adds SurveyJS complete trigger for skip-to-end rules', () => {
    const questions: PublicQuestion[] = [
      {
        ...baseQuestion,
        id: 'q1',
        config: {
          skipLogic: [{ selectedOptionId: 'opt-b', skipToEnd: true }],
        },
      },
      { ...baseQuestion, id: 'q2', title: 'Q2' },
    ];
    const model = quanswenToSurveyJs({ questions });
    expect(model.triggers).toEqual([{ type: 'complete', expression: "{q1} = 'opt-b'" }]);
  });
});

describe('buildVisibleIfExpression', () => {
  it('returns SurveyJS expression for selectedOptionId', () => {
    expect(buildVisibleIfExpression('q1', { selectedOptionId: 'opt-a' })).toBe("{q1} = 'opt-a'");
  });

  it('returns SurveyJS expression for selectedRating threshold', () => {
    expect(buildVisibleIfExpression('q1', { selectedRating: 3 })).toBe('{q1} >= 3');
  });

  it('returns null when no condition fields are present', () => {
    expect(buildVisibleIfExpression('q1', { skipToEnd: true })).toBeNull();
  });
});

describe('extractAnswers', () => {
  const questions: PublicQuestion[] = [
    { ...baseQuestion, id: 'q1', type: 'single_choice' },
    {
      id: 'q2',
      type: 'multiple_choice',
      title: 'Multi',
      sortOrder: 1,
      isRequired: false,
      options: [
        { id: 'm1', label: 'M1', sortOrder: 0 },
        { id: 'm2', label: 'M2', sortOrder: 1 },
      ],
    },
    { id: 'q3', type: 'text', title: 'Text', sortOrder: 2, isRequired: false, options: [] },
    { id: 'q4', type: 'rating', title: 'Rate', sortOrder: 3, isRequired: false, options: [] },
  ];

  it('extracts single_choice answer', () => {
    const data = { q1: 'opt-a' };
    const answers = extractAnswers(data, questions);
    expect(answers[0]).toEqual({ questionId: 'q1', selectedOptionIds: ['opt-a'] });
  });

  it('extracts yes_no boolean answer', () => {
    const qs: PublicQuestion[] = [
      { ...baseQuestion, id: 'q1', type: 'single_choice', config: { variant: 'yes_no' } },
    ];
    const data = { q1: true };
    const answers = extractAnswers(data, qs);
    expect(answers[0].selectedOptionIds).toEqual(['yes']);
  });

  it('extracts yes_no false answer', () => {
    const qs: PublicQuestion[] = [
      { ...baseQuestion, id: 'q1', type: 'single_choice', config: { variant: 'yes_no' } },
    ];
    const data = { q1: false };
    const answers = extractAnswers(data, qs);
    expect(answers[0].selectedOptionIds).toEqual(['no']);
  });

  it('extracts multiple_choice answers', () => {
    const data = { q2: ['m1', 'm2'] };
    const answers = extractAnswers(data, questions);
    expect(answers[1]).toEqual({ questionId: 'q2', selectedOptionIds: ['m1', 'm2'] });
  });

  it('extracts text answer', () => {
    const data = { q3: 'Hello world' };
    const answers = extractAnswers(data, questions);
    expect(answers[2]).toEqual({ questionId: 'q3', textAnswer: 'Hello world' });
  });

  it('extracts rating answer', () => {
    const data = { q4: 4 };
    const answers = extractAnswers(data, questions);
    expect(answers[3]).toEqual({ questionId: 'q4', ratingValue: 4 });
  });

  it('handles missing data gracefully', () => {
    const data = {};
    const answers = extractAnswers(data, questions);
    expect(answers).toHaveLength(4);
    expect(answers[0]).toEqual({ questionId: 'q1' });
    expect(answers[1]).toEqual({ questionId: 'q2' });
    expect(answers[2]).toEqual({ questionId: 'q3' });
    expect(answers[3]).toEqual({ questionId: 'q4' });
  });

  it('extracts matrix answer as JSON string', () => {
    const qs: PublicQuestion[] = [
      {
        id: 'q5',
        type: 'matrix',
        title: 'Matrix',
        sortOrder: 0,
        isRequired: false,
        options: [],
      },
    ];
    // SurveyJS now uses the actual row/column label strings as keys (not 'row0'/'col0')
    const data = { q5: { 'Row 1': 'Col A', 'Row 2': 'Col B' } };
    const answers = extractAnswers(data, qs);
    expect(answers[0].textAnswer).toBe('{"Row 1":"Col A","Row 2":"Col B"}');
  });

  it('extracts numeric text answer as string', () => {
    const qs: PublicQuestion[] = [
      {
        id: 'q6',
        type: 'text',
        title: 'Age',
        sortOrder: 0,
        isRequired: false,
        config: { inputType: 'numeric' },
        options: [],
      },
    ];
    const data = { q6: 42 };
    const answers = extractAnswers(data, qs);
    expect(answers[0].textAnswer).toBe('42');
  });
});

describe('「其他（請填寫）」選項 → SurveyJS other item', () => {
  const otherQ: PublicQuestion = {
    ...baseQuestion,
    id: 'qo',
    options: [
      { id: 'opt-a', label: 'Option A', sortOrder: 0 },
      { id: 'opt-other', label: '其他（請填寫）', sortOrder: 1 },
    ],
  };

  it('轉換時啟用 showOtherItem，「其他」不重複出現在 choices', () => {
    const model = quanswenToSurveyJs({ questions: [otherQ] });
    const el = model.pages[0].elements[0];
    expect(el.showOtherItem).toBe(true);
    expect(el.otherText).toBe('其他（請填寫）');
    expect(el.choices).toEqual([{ value: 'opt-a', text: 'Option A' }]);
  });

  it('其他城市是一般選項，不應取代後面的自由填寫選項', () => {
    const q: PublicQuestion = {
      ...otherQ,
      options: [{ ...otherQ.options[0], label: '其他城市' }, otherQ.options[1]],
    };
    const el = quanswenToSurveyJs({ questions: [q] }).pages[0].elements[0];
    expect(el.choices).toEqual([{ value: 'opt-a', text: '其他城市' }]);
    expect(el.otherText).toBe('其他（請填寫）');
    expect(extractAnswers({ qo: 'other', 'qo-Comment': '海外' }, [q])[0].selectedOptionIds)
      .toEqual(['opt-other']);
  });

  it('單選選了其他：回填原選項 id + 輸入文字進 textAnswer', () => {
    const answers = extractAnswers({ qo: 'other', 'qo-Comment': '自由工作者' }, [otherQ]);
    expect(answers[0].selectedOptionIds).toEqual(['opt-other']);
    expect(answers[0].textAnswer).toBe('自由工作者');
  });

  it('複選含其他：other 替換為原選項 id 並保留其他選項', () => {
    const multiQ: PublicQuestion = { ...otherQ, id: 'qm', type: 'multiple_choice' };
    const answers = extractAnswers(
      { qm: ['opt-a', 'other'], 'qm-Comment': '手工皂' },
      [multiQ],
    );
    expect(answers[0].selectedOptionIds).toEqual(['opt-a', 'opt-other']);
    expect(answers[0].textAnswer).toBe('手工皂');
  });

  it('沒有「其他」選項的題目不受影響', () => {
    const model = quanswenToSurveyJs({ questions: [baseQuestion] });
    expect(model.pages[0].elements[0].showOtherItem).toBeUndefined();
  });
});

describe('buildVideoEmbedUrl 白名單', () => {
  it('YouTube watch / youtu.be / shorts → nocookie embed + 靜音自動播放', () => {
    expect(buildVideoEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'))
      .toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&playsinline=1&rel=0');
    expect(buildVideoEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toContain('/embed/dQw4w9WgXcQ');
    expect(buildVideoEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toContain('/embed/dQw4w9WgXcQ');
  });

  it('Vimeo → player embed', () => {
    expect(buildVideoEmbedUrl('https://vimeo.com/123456789'))
      .toBe('https://player.vimeo.com/video/123456789?autoplay=1&muted=1');
  });

  it('白名單外 / 非 https / 垃圾輸入 → null（防 iframe 注入）', () => {
    expect(buildVideoEmbedUrl('https://evil.com/embed/x')).toBeNull();
    expect(buildVideoEmbedUrl('http://youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(buildVideoEmbedUrl('javascript:alert(1)')).toBeNull();
    expect(buildVideoEmbedUrl('https://youtube.com/watch?v=<script>')).toBeNull();
    expect(buildVideoEmbedUrl('')).toBeNull();
    expect(buildVideoEmbedUrl(undefined)).toBeNull();
  });
});

describe('題目影片元素插入', () => {
  it('config.videoUrl → 題目前插入 html 影片元素', () => {
    const videoQ: PublicQuestion = {
      ...baseQuestion,
      id: 'qv',
      config: { videoUrl: 'https://youtu.be/dQw4w9WgXcQ' },
    };
    const model = quanswenToSurveyJs({ questions: [videoQ] });
    const els = model.pages[0].elements;
    expect(els).toHaveLength(2);
    expect(els[0].type).toBe('html');
    expect(els[0].html).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(els[1].name).toBe('qv');
  });

  it('無 videoUrl 的題目不插入額外元素', () => {
    const model = quanswenToSurveyJs({ questions: [baseQuestion] });
    expect(model.pages[0].elements).toHaveLength(1);
  });
});

describe('題目分區段 → SurveyJS 多頁', () => {
  const q = (id: string, sectionBreak?: Record<string, unknown>): PublicQuestion => ({
    ...baseQuestion,
    id,
    ...(sectionBreak ? { config: { sectionBreak } } : {}),
  });

  it('無區段 → 單頁、無橫幅', () => {
    const model = quanswenToSurveyJs({ questions: [q('q1'), q('q2')] });
    expect(model.pages).toHaveLength(1);
    expect(model.pages[0].elements).toHaveLength(2);
  });

  it('Q1+Q2 第一區段、Q3 第二區段 → 兩頁，各頁開頭有彩色橫幅', () => {
    const model = quanswenToSurveyJs({
      questions: [
        q('q1', { name: '基本資料', color: '#10b981' }),
        q('q2'),
        q('q3', { name: '消費習慣', description: '關於你的日常消費', color: '#8B5CF6' }),
      ],
    });
    expect(model.pages).toHaveLength(2);
    // 第一頁：橫幅 + q1 + q2
    expect(model.pages[0].elements.map((e) => e.name)).toEqual(['q1-section', 'q1', 'q2']);
    expect(model.pages[0].elements[0].type).toBe('html');
    expect(model.pages[0].elements[0].html).toContain('基本資料');
    expect(model.pages[0].elements[0].html).toContain('#10b981');
    // 第二頁：橫幅（含說明）+ q3
    expect(model.pages[1].elements.map((e) => e.name)).toEqual(['q3-section', 'q3']);
    expect(model.pages[1].elements[0].html).toContain('關於你的日常消費');
  });

  it('區段前的散題自成第一頁（無橫幅）', () => {
    const model = quanswenToSurveyJs({
      questions: [q('q1'), q('q2', { name: '第二部分' })],
    });
    expect(model.pages).toHaveLength(2);
    expect(model.pages[0].elements.map((e) => e.name)).toEqual(['q1']);
    expect(model.pages[1].elements.map((e) => e.name)).toEqual(['q2-section', 'q2']);
  });

  it('安全：區段名稱 HTML escape、顏色走白名單', () => {
    const model = quanswenToSurveyJs({
      questions: [q('q1', { name: '<script>alert(1)</script>', color: 'red; background:url(x)' })],
    });
    const banner = model.pages[0].elements[0];
    expect(banner.html).not.toContain('<script>');
    expect(banner.html).toContain('&lt;script&gt;');
    expect(banner.html).not.toContain('url(x)');  // 非白名單色 → fallback 預設色
  });
});

describe('skip-to-end with required questions on the same page', () => {
  it.each([
    { selectedOptionId: 'opt-b' },
    { selectedOptionLabel: 'Option B' },
  ])('hides remaining questions for %o and restores them on change', (choice) => {
    const model = new Model(quanswenToSurveyJs({
      questions: [
        { ...baseQuestion, config: { skipLogic: [{ ...choice, skipToEnd: true }] } },
        { ...baseQuestion, id: 'q2', sortOrder: 1 },
        { ...baseQuestion, id: 'q3', sortOrder: 2 },
      ],
    }));
    model.setValue('q1', 'opt-b');
    expect(model.getAllQuestions(true).map((q) => q.name)).toEqual(['q1']);
    expect(model.validate()).toBe(true);
    model.setValue('q1', 'opt-a');
    expect(model.getAllQuestions(true)).toHaveLength(3);
    expect(model.validate()).toBe(false);
    model.dispose();
  });
});

describe('paginated branching', () => {
  it.each([
    ['multi', ['opt-a', 'opt-b'], ['opt-a']],
    ['boolean', false, true],
    ['rating', 0, 1],
  ] as const)('hides banners and restores pages for %s', (variant, skip, normal) => {
    const q = { ...baseQuestion, type: variant === 'multi' ? 'multiple_choice' as const : variant === 'rating' ? 'rating' as const : 'single_choice' as const,
      config: { variant: variant === 'boolean' ? 'yes_no' : undefined, scaleStart: 0,
        skipLogic: [{ skipToQuestionIndex: 2, ...(variant === 'rating' ? { selectedRating: 0, ratingOperator: 'eq' }
          : { selectedOptionId: variant === 'multi' ? 'opt-b' : 'no' }) }] } };
    const page = (id: string) => ({ ...baseQuestion, id, config: { sectionBreak: { name: id } } });
    const m = new Model(quanswenToSurveyJs({ questions: [q, page('second'), page('third')] }));
    expect(m.visiblePages).toHaveLength(3);
    m.setValue('q1', skip);
    expect(m.visiblePages.map(p => p.name)).toEqual(['page1', 'section-third']);
    m.nextPage();
    expect(m.currentPage.name).toBe('section-third');
    m.prevPage();
    m.setValue('q1', normal);
    expect(m.visiblePages).toHaveLength(3);
    m.dispose();
  });
});

it.each([1.5, 3, 4])('keeps required questions visible for invalid jump target %s', (skipToQuestionIndex) => {
  const questions = [
    { ...baseQuestion, config: { skipLogic: [{ selectedOptionId: 'opt-a', skipToQuestionIndex }] } },
    { ...baseQuestion, id: 'q2', sortOrder: 1 },
    { ...baseQuestion, id: 'q3', sortOrder: 2 },
  ];
  const survey = new Model(quanswenToSurveyJs({ questions }));
  survey.setValue('q1', 'opt-a');
  expect(survey.getAllQuestions(true).map(q => q.name)).toEqual(['q1', 'q2', 'q3']);
});

describe('extended question models', () => {
  const rank: PublicQuestion = { ...baseQuestion, id: 'rank', type: 'multiple_choice',
    config: { variant: 'ranking', skipLogic: [{ selectedOptionId: 'opt-b', skipToQuestionIndex: 2 }] } };
  const picture: PublicQuestion = { ...baseQuestion, id: 'pic', options: [...baseQuestion.options].reverse(),
    config: { variant: 'image_choice', imageUrls: ['https://example.com/a.jpg', 'https://example.com/b.jpg'] } };
  const slider: PublicQuestion = { ...baseQuestion, id: 'slide', type: 'rating',
    config: { variant: 'slider', scaleStart: 0, maxRating: 100, step: 5 } };
  const nps: PublicQuestion = { ...slider, id: 'nps', config: { variant: 'nps', scaleStart: 0, maxRating: 10 } };
  const questions = [rank, picture, slider, nps];

  it('only the first choice triggers branching and changing it clears the hidden image', () => {
    const json = quanswenToSurveyJs({ title: '排序', questions });
    expect(json.pages[0].elements[1].choices?.[0]).toMatchObject({ value: 'opt-b', imageLink: 'https://example.com/b.jpg' });
    const model = new Model(json);
    expect(model.data).toEqual({});
    model.setValue('rank', ['opt-a']);
    expect(model.getQuestionByName('rank').validate()).toBe(false);
    model.data = { rank: ['opt-a', 'opt-b'], pic: 'opt-b', slide: 95, nps: 0 };
    expect(model.validate()).toBe(true);
    expect(extractAnswers(model.data, questions)).toEqual([
      { questionId: 'rank', selectedOptionIds: ['opt-a', 'opt-b'] },
      { questionId: 'pic', selectedOptionIds: ['opt-b'] },
      { questionId: 'slide', ratingValue: 95 }, { questionId: 'nps', ratingValue: 0 },
    ]);
    model.setValue('rank', ['opt-b', 'opt-a']);
    expect(model.getQuestionByName('pic').isVisible).toBe(false);
    expect(model.data.pic).toBeUndefined();
    expect(model.validate()).toBe(true);
  });

  it('allows explicit slider zero and branches at a threshold above ten', () => {
    const source = { ...slider, config: { ...slider.config, skipLogic: [{ selectedRating: 50, ratingOperator: 'gte', skipToEnd: true }] } };
    const model = new Model(quanswenToSurveyJs({ title: '測試', questions: [source, nps] }));
    model.setValue('slide', 0);
    expect(model.getQuestionByName('nps').isVisible).toBe(true);
    expect(model.getQuestionByName('slide').isEmpty()).toBe(false);
    model.setValue('slide', 50);
    expect(model.getQuestionByName('nps').isVisible).toBe(false);
  });
});

it.each([
  { selectedOptionLabel: '否' },
  { selectedOptionId: 'old-id', selectedOptionLabel: '否' },
  { selectedOptionId: 'no', selectedOptionLabel: '是' },
])('matches server branching for a legacy boolean condition without stored options for %o', rule => {
  const model = new Model(quanswenToSurveyJs({ questions: [
    { ...baseQuestion, options: [], config: { variant: 'yes_no', skipLogic: [{ ...rule, skipToEnd: true }] } },
    { ...baseQuestion, id: 'q2', sortOrder: 1 },
  ] }));
  model.setValue('q1', true);
  model.setValue('q2', 'opt-a');
  model.setValue('q1', false);
  expect(model.getAllQuestions(true).map(q => q.name)).toEqual(['q1']);
  expect(model.data).toEqual({ q1: false });
  expect(model.validate()).toBe(true);
  model.setValue('q1', true);
  expect(model.getQuestionByName('q2').isVisible).toBe(true);
  expect(model.validate()).toBe(false);
  model.dispose();
});

it.each([
  { rule: { selectedOptionLabel: '是' }, skip: true },
  { rule: { selectedOptionId: 'opt-a', selectedOptionLabel: '否' }, skip: true },
  { rule: { selectedOptionId: 'no', selectedOptionLabel: '是' }, skip: false },
  { rule: { selectedOptionLabel: '未知' }, skip: undefined },
])('resolves boolean jump targets without guessing for $rule', ({ rule, skip }) => {
  const model = new Model(quanswenToSurveyJs({ questions: [
    { ...baseQuestion, options: [{ id: 'opt-a', label: '是', sortOrder: 0 }],
      config: { variant: 'yes_no', skipLogic: [{ ...rule, skipToQuestionIndex: 2 }] } },
    { ...baseQuestion, id: 'q2', sortOrder: 1 },
    { ...baseQuestion, id: 'q3', sortOrder: 2 },
  ] }));
  for (const value of [true, false]) {
    model.setValue('q1', value);
    expect(model.getQuestionByName('q2').isVisible).toBe(value !== skip);
    expect(model.getQuestionByName('q3').isVisible).toBe(true);
  }
  model.dispose();
});

it.each(['image_multi', 'carry'])('preserves literal 其他 IDs for %s routing and submission', variant => {
  const photos: PublicQuestion = {
    ...baseQuestion, type:'multiple_choice',
    config: {variant, imageUrls:['/uploads/a.png','/uploads/b.png'],
      skipLogic:[{selectedOptionId:'opt-b',skipToEnd:true}]},
    options:[baseQuestion.options[0],{...baseQuestion.options[1],label:'其他'}],
  };
  const questions = [photos, {...baseQuestion,id:'after',sortOrder:1}];
  const model = new Model(quanswenToSurveyJs({questions}));
  model.setValue(photos.id,['opt-b']);
  expect(model.getQuestionByName('after').isVisible).toBe(false);
  expect(extractAnswers(model.data, questions)[0].selectedOptionIds).toEqual(['opt-b']);
  expect(extractAnswers({q1:['other'],'q1-Comment':'ignore'},questions)[0].selectedOptionIds).toEqual([]);
  model.dispose();
});
