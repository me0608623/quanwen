import type { SurveyQuestion } from '@/hooks/use-surveys';

const opt = (label: string, i: number) => ({ id: crypto.randomUUID(), label, sortOrder: i });
const sc = (title: string, labels: string[], sortOrder: number, isRequired = true): SurveyQuestion => ({
  type: 'single_choice', title, sortOrder, isRequired,
  options: labels.map((l, i) => opt(l, i)),
});
const txt = (title: string, sortOrder: number): SurveyQuestion => ({
  type: 'text', title, sortOrder, isRequired: false,
});

export interface SurveyTemplate {
  key: string;
  name: string;
  title: string;
  description: string;
  build: () => SurveyQuestion[];
}

const SAT5: [string, string, string, string, string] = ['非常滿意', '滿意', '普通', '不滿意', '非常不滿意'];

export const SURVEY_TEMPLATES: SurveyTemplate[] = [
  {
    key: 'csat', name: '顧客滿意度', title: '顧客滿意度調查', description: '評估整體滿意度與改進方向。',
    build: () => [
      sc('整體而言，您對本次體驗的滿意度？', SAT5, 0),
      sc('您最滿意的部分是？', ['產品品質', '服務態度', '價格', '速度', '其他'], 1, false),
      txt('有什麼可以改進的地方？', 2),
    ],
  },
  {
    key: 'event', name: '活動回饋', title: '活動回饋問卷', description: '收集參加者對活動的回饋。',
    build: () => [
      sc('您對本次活動的整體評分？', ['很好', '好', '普通', '差', '很差'], 0),
      sc('您會參加下次活動嗎？', ['一定會', '可能會', '不確定', '不會'], 1),
      txt('對活動的建議', 2),
    ],
  },
  {
    key: 'product', name: '產品偏好', title: '產品偏好調查', description: '了解使用者對產品的偏好與需求。',
    build: () => [
      sc('您最常使用我們產品的哪個功能？', ['功能A', '功能B', '功能C', '其他'], 0),
      sc('您使用的頻率？', ['每天', '每週', '每月', '很少'], 1),
      txt('您希望我們新增什麼功能？', 2),
    ],
  },
  {
    key: 'engagement', name: '員工敬業度', title: '員工敬業度調查', description: '了解團隊成員的投入與滿意程度。',
    build: () => [
      sc('我對目前的工作感到有意義。', SAT5, 0),
      sc('我會向朋友推薦這裡作為工作的地方。', ['一定會', '可能會', '不確定', '不會'], 1),
      sc('我獲得完成工作所需的資源與支援。', SAT5, 2),
      txt('有什麼能讓你的工作體驗更好？', 3),
    ],
  },
  {
    key: 'course', name: '課程評價', title: '課程回饋問卷', description: '收集學員對課程內容與講師的回饋。',
    build: () => [
      sc('課程內容對您的幫助程度？', ['非常有幫助', '有幫助', '普通', '幫助不大'], 0),
      sc('講師的講解清晰度？', SAT5, 1),
      sc('課程難易度？', ['太難', '偏難', '剛好', '偏易', '太易'], 2),
      txt('對課程的其他建議', 3),
    ],
  },
];

// Each row contains the question followed by the choices, or just the
// question for an optional free-text response.
type Row = [string] | [string, string, string, ...string[]];
type Industry = {
  name: string;
  title: string;
  audience: string;
  description: string;
  rows: [Row, Row, Row, Row, Row];
};
export const INDUSTRIES: Industry[] = [
  {
    name: '餐飲', title: '新菜單試吃回饋', audience: '近期試吃新菜色的顧客',
    description: '了解口味、份量和定價，決定哪些菜色值得保留。',
    rows: [
      ['這次試吃，整體口味讓您感到滿意嗎？', ...SAT5],
      ['您覺得份量如何？', '太少', '稍少', '剛好', '稍多', '太多'],
      ['以目前的價格來看，您覺得這道餐點如何？', '很划算', '合理', '稍貴', '太貴', '不知道價格'],
      ['下次來店，您會想點這道餐點嗎？', '一定會', '可能會', '還不確定', '可能不會', '一定不會'],
      ['如果只能調整一個地方，您希望我們改什麼？'],
    ],
  },
  {
    name: '零售', title: '門市購物與價格調查', audience: '最近到訪門市的顧客，含未購買者',
    description: '找出顧客在挑選、比價和結帳時遇到的困難。',
    rows: [
      ['這次到店的主要目的為何？', '購買指定商品', '比較價格', '看看新品', '售後服務', '其他'],
      ['找到想看的商品容易嗎？', '很容易', '還算容易', '有點難', '完全找不到', '沒有指定商品'],
      ['和其他通路相比，您覺得本店的價格如何？', '較便宜', '差不多', '較貴', '無從比較'],
      ['影響您這次是否購買的首要因素是什麼？', '價格', '品質', '庫存', '店員協助', '購買時機', '其他'],
      ['有什麼商品或服務是您希望門市增加的？'],
    ],
  },
  {
    name: '美容', title: '預約與服務體驗', audience: '近期完成美容服務的顧客',
    description: '改善預約、現場溝通和服務體驗，了解再訪意願。',
    rows: [
      ['您是透過哪種方式預約的？', '電話', '通訊軟體', '網站或 App', '現場', '其他'],
      ['服務前的說明清楚嗎？', '很清楚', '大致清楚', '不太清楚', '沒有說明'],
      ['您對這次服務的整體感受如何？', ...SAT5],
      ['您願意再次預約嗎？', '願意', '考慮中', '暫時不會'],
      ['從預約到離店，哪個環節最需要改善？'],
    ],
  },
  {
    name: '健身', title: '健身課程與續課意願', audience: '剛完成團體課程的學員',
    description: '比較課程強度、教學方式和時段需求。',
    rows: [
      ['過去一個月您參加過幾次團體課？', '本次為第一次', '2 至 3 次', '4 至 7 次', '8 次以上'],
      ['這次課程的強度如何？', '太輕鬆', '偏輕鬆', '剛好', '偏吃力', '太吃力'],
      ['教練示範的動作容易理解嗎？', '很容易', '大致理解', '有點困難', '很困難'],
      ['如果再次上課，您最希望選擇哪個時段？', '平日早上', '平日下午', '平日晚上', '週末', '暫不考慮續課'],
      ['您希望下一堂課增加哪些內容？'],
    ],
  },
  {
    name: '品牌調查', title: '品牌認知與購買意願', audience: '目標市場中曾接觸或未接觸品牌的消費者',
    description: '了解品牌能見度、主要接觸管道與消費者印象。',
    rows: [
      ['在填寫這份問卷前，您聽過這個品牌嗎？', '聽過並使用過', '聽過但沒用過', '沒聽過', '不確定'],
      ['您最早從哪裡知道這個品牌？', '社群媒體', '親友推薦', '實體店面', '廣告', '這份問卷', '其他或不記得'],
      ['下列哪一項最符合您對品牌的印象？', '品質穩定', '價格親民', '有創意', '缺乏特色', '還沒有印象', '其他'],
      ['下次有相關需求時，您會考慮這個品牌嗎？', '一定會', '可能會', '不確定', '可能不會', '一定不會'],
      ['您最想進一步了解這個品牌的哪一點？'],
    ],
  },
];

export function industryTemplate(industry: Industry, subject: string) {
  const title = [subject.trim(), industry.title].filter(Boolean).join('｜');
  return {
    title, description: industry.description,
    build: () => industry.rows.map(([prompt, ...choices], i) =>
      choices.length ? sc(prompt, choices, i) : txt(prompt, i)),
    prompt: {
      topic: title, targetAudience: industry.audience, questionCount: industry.rows.length,
      purpose: [industry.description, '依序客製以下五題，使用中立措辭，最後一題為選填文字題，不要求聯絡資料。',
        ...industry.rows.map(([question], i) => (i + 1) + '. ' + question)].join('\n'),
    },
  };
}
