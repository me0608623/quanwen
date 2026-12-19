import type { SurveyQuestion } from '@/hooks/use-surveys';
import {
  ListOrdered, Image, Gauge, SlidersHorizontal, AlignLeft, CalendarDays, CircleDot, Clock, Grid2X2, Hash, ListFilter,
  ListChecks, LockKeyhole, Star, Table2, ToggleLeft, Type, type LucideIcon,
} from 'lucide-react';

export const groups = ['選擇', '文字與個資', '數值與日期', '評分與矩陣'] as const;

interface TypeEntry {
  key: string;
  value: SurveyQuestion['type'];
  group: typeof groups[number];
  label: string;
  icon: LucideIcon;
  description: string;
  config?: Record<string, unknown>;
}

export const questionTypes = [
  { group: '選擇', key: 'single_choice', value: 'single_choice', label: '單選', icon: CircleDot, description: '從多個選項中選一個。' },
  { group: '選擇', key: 'multiple_choice', value: 'multiple_choice', label: '多選', icon: ListChecks, description: '可選多項，能限制最少和最多選取數。' },
  { group: '選擇', key: 'ranking', value: 'multiple_choice', label: '排序題', icon: ListOrdered, description: '依偏好排出全部選項的名次，可依第一名跳題。', config: { variant: 'ranking' } },
  { group: '選擇', key: 'image_choice', value: 'single_choice', label: '圖片選擇題', icon: Image, description: '選取一張圖片，選項文字會用於統計與匯出。', config: { variant: 'image_choice', imageUrls: ['', ''] } },
  { group: '選擇', key: 'dropdown', value: 'single_choice', label: '下拉選單', icon: ListFilter, description: '從清單選一項，適合縣市等長列表。', config: { renderAs: 'dropdown' } },
  { group: '選擇', key: 'yes_no', value: 'single_choice', label: '是／否', icon: ToggleLeft, description: '固定兩個選項，可依答案跳題。', config: { variant: 'yes_no' } },
  { group: '文字與個資', key: 'short', value: 'text', label: '簡答', icon: Type, description: '用一行文字回答，可限制字數。', config: { inputType: 'short' } },
  { group: '文字與個資', key: 'text', value: 'text', label: '長答', icon: AlignLeft, description: '用多行文字描述經驗或建議。' },
  { group: '文字與個資', key: 'encrypted', value: 'text', label: '個資加密題', icon: LockKeyhole, description: '加密儲存文字，問卷建立者無法讀取原文。', config: { encrypted: true } },
  { group: '數值與日期', key: 'numeric', value: 'text', label: '數字', icon: Hash, description: '輸入數值，可設定上下限。', config: { inputType: 'numeric' } },
  { group: '數值與日期', key: 'date', value: 'text', label: '日期', icon: CalendarDays, description: '選擇年、月、日。', config: { inputType: 'date' } },
  { group: '數值與日期', key: 'time', value: 'text', label: '時間', icon: Clock, description: '選擇時、分，例如到店時間。', config: { inputType: 'time' } },
  { group: '評分與矩陣', key: 'rating', value: 'rating', label: '評分', icon: Star, description: '設定分數範圍及兩端的說明。' },
  { group: '評分與矩陣', key: 'nps', value: 'rating', label: 'NPS 淨推薦值', icon: Gauge, description: '0–6 分為批評者，7–8 分為中立者，9–10 分為推薦者。', config: { variant: 'nps', scaleStart: 0, maxRating: 10, minLabel: '完全不可能', maxLabel: '非常可能' } },
  { group: '評分與矩陣', key: 'slider', value: 'rating', label: '滑桿題', icon: SlidersHorizontal, description: '拖動滑桿或用方向鍵選擇數值。間距須能整除整段範圍。', config: { variant: 'slider', scaleStart: 0, maxRating: 100, step: 1 } },
  { group: '評分與矩陣', key: 'matrix', value: 'matrix', label: '單選矩陣', icon: Table2, description: '多個項目共用選項，每列選一項。' },
  { group: '評分與矩陣', key: 'matrix_multi', value: 'matrix', label: '複選矩陣', icon: Grid2X2, description: '多個項目共用選項，每列可選多項。', config: { matrix: { multiple: true } } },
] as const satisfies readonly TypeEntry[];

export type DisplayQuestionType = typeof questionTypes[number]['key'];
export const typeGroups = groups.map(group => ({
  group, items: questionTypes.filter(t => t.group === group) as readonly TypeEntry[],
}));

export function questionKind(q: SurveyQuestion) {
  const c = q.config;
  let key: DisplayQuestionType = q.type;
  if (q.type === 'text') {
    const input = c?.inputType;
    if (c?.encrypted === true) key = 'encrypted';
    else if (input === 'short' || input === 'date' || input === 'time' || input === 'numeric') key = input;
  } else if (q.type === 'single_choice') {
    if (c?.variant === 'yes_no') key = 'yes_no';
    else if (c?.variant === 'image_choice') key = 'image_choice';
    else if (c?.renderAs === 'dropdown') key = 'dropdown';
  } else if (q.type === 'multiple_choice' && c?.variant === 'ranking') key = 'ranking';
  else if (q.type === 'rating' && (c?.variant === 'slider' || c?.variant === 'nps')) key = c.variant;
  else if (q.type === 'matrix' && (c?.matrix as { multiple?: boolean })?.multiple) key = 'matrix_multi';
  return questionTypes.find(t => t.key === key) ?? questionTypes[0];
}
