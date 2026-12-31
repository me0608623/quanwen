import { describe, expect, it } from 'vitest';
import { parseGoogleBody, parseQuestionText, parseSurveyMonkey, readQuestionFile } from './question-transfer';

describe('匯入空白問卷', () => {
  it('可貼上其他平台的選項、必填、題序與複選', () => {
    const r = parseQuestionText(
      '通勤',
      '1. 【單選】方式？*\r\nA. 單車\r\nB. 汽車\r\n\r\nQ2. 選兩項\n□ 有座位\n□ 舒適\n\n3. 其他建議',
    );
    expect(r.survey.questions).toMatchObject([
      {
        type: 'single_choice',
        title: '方式？',
        isRequired: true,
        options: [{ label: '單車' }, { label: '汽車' }],
      },
      { type: 'multiple_choice', sortOrder: 1 },
      { type: 'text', isRequired: false },
    ]);
  });
  it.each([
    '【單選】年齡',
    '【多選】題目\n是\n是',
    '時間戳記,回答',
    'email\t回答',
    '【問答】題\n答',
    'https://example.com',
    '【矩陣】題',
    Array(51).fill('問題').join('\n\n'),
  ])('拒絕不明格式或超限 %s', (data) => {
    expect(() => parseQuestionText('問卷', data)).toThrow();
  });
  it('不轉送 Google 設定、評分答案與回覆識別資料', () => {
    const form = {
      info: { title: '食物' },
      formId: 'private-id',
      items: [
        {
          title: '偏好',
          questionItem: {
            question: {
              grading: { answer: 'private-value' },
              required: true,
              choiceQuestion: { type: 'CHECKBOX', options: [{ value: '米飯' }, { value: '麵食' }] },
            },
          },
        },
      ],
    };
    const result = parseGoogleBody(form);
    expect(result.payload.survey.questions[0]).toMatchObject({ type: 'multiple_choice', isRequired: true });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(() => parseGoogleBody({ ...form, responses: [] })).toThrow('回覆');
  });
});

it('SurveyMonkey 設計檔只轉換題目，不攜帶識別資訊或回覆', () => {
  const source = {
    title: '餐點',
    pages: [
      {
        questions: [
          {
            id: 'private-id',
            headings: [{ heading: '偏好' }],
            family: 'single_choice',
            answers: { choices: [{ text: '麵' }, { text: '飯' }] },
          },
          { headings: [{ heading: '補充' }], family: 'open_ended', subtype: 'essay' },
          { headings: [{ heading: '其他' }], family: 'matrix' },
        ],
      },
    ],
  };
  const { payload, warnings } = parseSurveyMonkey(readQuestionFile(JSON.stringify(source)));
  expect(payload.survey.questions).toMatchObject([
    { type: 'single_choice', title: '偏好' },
    { type: 'text', config: { multiline: true } },
  ]);
  expect(JSON.stringify(payload)).not.toContain('private-id');
  expect(warnings[0]).toContain('其他');
  expect(() => readQuestionFile(JSON.stringify({ ...source, collector_id: 'private' }))).toThrow('填答');
});
