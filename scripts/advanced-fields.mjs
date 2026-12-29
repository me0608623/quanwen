import { createRequire } from 'node:module';
const sharp = createRequire(new URL('../apps/api/package.json', import.meta.url))('sharp');
const opts = (labels) => labels.map((label, sortOrder) => ({ label, sortOrder }));
const items = ['外觀', '價格'];
const fields = [
  ['single_choice', '地區', { variant: 'cascade' }, ['臺北市 > 大安區', '新北市 > 板橋區']],
  [
    'multiple_choice',
    '設計',
    { variant: 'image_multi', imageUrls: ['https://example.com/1.png', 'https://example.com/2.png'] },
    items,
  ],
  ['multiple_choice', '再選', { variant: 'carry', sourceIndex: 1 }, items],
  ['rating', '風格', { variant: 'semantic', scaleStart: 1, maxRating: 7, minLabel: '傳統', maxLabel: '創新' }],
  [
    'text',
    '分配',
    {
      variant: 'allocation',
      items,
      total: 100,
      skipLogic: [{ metric: 1, ratingOperator: 'eq', threshold: 0, skipToQuestionIndex: 6 }],
    },
  ],
  ['text', '價格門檻', { variant: 'price' }],
  [
    'text',
    '設計圖片',
    { variant: 'attachment', omitFromDraft: true, skipLogic: [{ hasFile: true, skipToEnd: true }] },
  ],
  ['text', '沒有附件才填', {}],
];
export const fieldsWithFollowup = fields.map(([type, title, config, labels], sortOrder) => ({
  type,
  title,
  sortOrder,
  isRequired: true,
  config,
  options: labels ? opts(labels) : undefined,
}));
export const image =
  'data:image/jpeg;base64,' +
  (
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#595' } })
      .jpeg()
      .toBuffer()
  ).toString('base64');
