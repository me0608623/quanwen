'use client';

import { useState } from 'react';
import type { SurveyQuestion } from '@/hooks/use-surveys';
import { SurveyPreviewPlayer } from '@/components/survey-editor/survey-preview-player';
import { typeGroups } from '@/components/survey-editor/question-types';
import styles from './field-tour.module.css';

function sample(): SurveyQuestion[] {
  const pictures = ['明信片', '手帳', '禮物券'];
  const fields: [string, string, string[]?, Record<string, unknown>?][] = [
    [
      'cascade',
      '你想在哪一區逛市集？',
      ['臺北市 > 中山區', '臺北市 > 大安區', '新北市 > 板橋區', '新北市 > 淡水區'],
    ],
    [
      'image_multi',
      '哪些紙品會讓你停下腳步？',
      pictures,
      { imageUrls: ['create', 'analysis', 'shop'].map((id) => location.origin + '/paper/' + id + '.webp') },
    ],
    ['carry', '從剛才選的紙品中，你會買哪些送人？', pictures, { sourceIndex: 1 }],
    ['semantic', '你喜歡哪種設計風格？'],
    [
      'allocation',
      '挑禮物時，你最看重什麼？',
      undefined,
      {
        items: ['外觀', '實用性', '價格'],
        skipLogic: [{ metric: 2, threshold: 0, ratingOperator: 'eq', skipToQuestionIndex: 6 }],
      },
    ],
    ['price', '一套五張明信片，你怎麼看以下價格？（單位：元）'],
    ['attachment', '想分享喜歡的設計嗎？（選填，請只用範例圖）'],
  ];
  return fields.map(([key, title, labels, config], i) => {
    const item = typeGroups.flatMap((g) => g.items).find((t) => t.key === key)!;
    return {
      title,
      type: item.value,
      sortOrder: i,
      isRequired: i !== 6,
      config: { ...item.config, ...config },
      description: i === 4 ? '若價格分配為 0 點，會自動跳過下一題。' : undefined,
      options: labels?.map((label, sortOrder) => ({ label, sortOrder, id: 'sample-' + i + '-' + sortOrder })),
    };
  });
}
export function FieldTour() {
  const [items, set] = useState<SurveyQuestion[]>();
  return (
    <section className={styles.tour} aria-label="問卷題型一覽">
      <h2>24 種題型，怎麼選？</h2>
      <p>想知道大家喜歡什麼、願意花多少？用一份市集小調查，試試從選圖到價格分析的七種問法。</p>
      <dl>
        {typeGroups.map((group) => (
          <div key={group.group}>
            <dt>{group.group}</dt>
            <dd>{group.items.map((item) => item.label).join('、')}</dd>
          </div>
        ))}
      </dl>
      <button type="button" aria-expanded={!!items} onClick={() => set(items ? undefined : sample())}>
        {items ? '收起試填' : '試填市集小調查'}
      </button>
      {items && (
        <div className={styles.sample}>
          <p>免登入體驗，回答與圖片只留在本頁，不會送出或儲存。</p>
          <SurveyPreviewPlayer title="週末逛市集" questions={items} />
        </div>
      )}
    </section>
  );
}
