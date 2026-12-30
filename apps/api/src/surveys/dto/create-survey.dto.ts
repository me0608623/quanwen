import { CardsSchema } from '../../deployment/scratch-deck';
import { fieldError, metricRule } from '../../../../../packages/shared-types/survey-fields';
import { areaShape } from '../../profile/area';
import { z } from 'zod';
import { SurveyModelSchema } from '../../ai/survey-models';
import { LogicRuleSchema } from './logic-rule.dto';

export const MAX_SURVEY_QUESTIONS = 50;
export const QUESTION_LIMIT_MESSAGE = '每份問卷最多可建立 ' + MAX_SURVEY_QUESTIONS + ' 題';

export const QuestionOptionSchema = z.object({
  // Temporary reference for editor rules only. The server assigns the stored ID.
  id: z.string().max(128).optional(),
  label: z.string().min(1).max(300),
  sortOrder: z.number().int().min(0).default(0),
});

export const SurveyQuestionSchema = z.object({
  // A reference within this draft, never an instruction to adopt a foreign primary key.
  id: z.string().min(1).max(128).optional(),
  type: z.enum(['single_choice', 'multiple_choice', 'text', 'rating', 'matrix']),
  title: z.string().min(1).max(1000),
  // nullish：讀取 API 對未填欄位回傳 null，需可 round-trip 回存
  description: z.string().max(500).nullish(),
  sortOrder: z.number().int().min(0).default(0),
  isRequired: z.boolean().default(true),
  // QUA-279: 題目圖片 URL（上傳後回傳的路徑）
  imageUrl: z.string().max(500).nullish(),
  // nullish：讀取 API 對未設 config 的題目回傳 null，編輯存檔需可 round-trip（原 .optional() 擋掉 null → PATCH 400）
  config: z.record(z.string(), z.unknown()).nullish(),
  // 上限 50:台灣縣市 22 個、Google Forms 匯入常見長清單,20 太緊(曾擋下合法匯入)
  options: z.array(QuestionOptionSchema).max(50).optional(),
}).superRefine((question, ctx) => {
  // 題目影片連結：只允許 YouTube / Vimeo（白名單），前端自行組 embed URL，防任意 iframe 注入
  if (question.type === 'multiple_choice') {
    const { minSelectedChoices: min, maxSelectedChoices: max } = question.config ?? {};
    const count = question.options?.length ?? 0;
    for (const [key, value] of Object.entries({ minSelectedChoices: min, maxSelectedChoices: max })) {
      if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > count))
        ctx.addIssue({ code: 'custom', path: ['config', key], message: '選取數量必須介於 1 和選項總數之間' });
    }
    if (typeof min === 'number' && typeof max === 'number' && min > max)
      ctx.addIssue({ code: 'custom', path: ['config'], message: '最少選取數不得超過最多選取數' });
  }
  const cfg = question.config ?? {};
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', path: ['config'], message });
  if (cfg.variant === 'ranking' || cfg.variant === 'image_choice' || cfg.variant === 'image_multi') {
    const options = question.options ?? [];
    if (options.length < 2 || options.some(o => !o.label.trim()) ||
        new Set(options.map(o => o.label.trim())).size !== options.length) invalid('請設定至少兩個不同的選項');
    if (cfg.variant === 'ranking' && (question.type !== 'multiple_choice' ||
        cfg.minSelectedChoices !== undefined || cfg.maxSelectedChoices !== undefined)) invalid('排序題須排列全部選項');
    if (cfg.variant === 'image_choice' || cfg.variant === 'image_multi') {
      const urls = cfg.imageUrls;
      const image = z.string().max(2048).refine(url => /^\/uploads\/[\w-]+\.(jpe?g|png|gif|webp|svg)$/i.test(url)
        || (/^https:\/\/[^\s\\]+$/i.test(url) && z.string().url().safeParse(url).success));
      if (question.type !== (cfg.variant === 'image_multi' ? 'multiple_choice' : 'single_choice') || !z.array(image).length(options.length).safeParse(urls).success ||
        options.some((o, i) => o.sortOrder !== i)) invalid('請為每個選項設定有效的圖片並確認順序');
    }
  }
  if (cfg.variant === 'nps' && (question.type !== 'rating' || cfg.scaleStart !== 0 || cfg.maxRating !== 10))
    invalid('NPS 量表固定為 0 至 10 分');
  if (cfg.variant === 'slider') {
    const { scaleStart: min, maxRating: max, step } = cfg;
    if (question.type !== 'rating' || typeof min !== 'number' || typeof max !== 'number' || typeof step !== 'number' ||
        ![min, max, step].every(Number.isInteger) || min < 0 || max > 100 || min >= max || step < 1 || (max - min) % step !== 0)
      invalid('滑桿請設定 0 至 100 內的整數範圍，間距必須能整除範圍');
  }
  if (cfg.sectionBreak !== undefined && !z.object({
    name: z.string().trim().min(1).max(50), description: z.string().max(200).optional(),
  }).safeParse(cfg.sectionBreak).success)
    ctx.addIssue({ code: 'custom', path: ['config', 'sectionBreak'], message: '請填寫有效的頁面標題與說明' });
  if (question.type === 'text') {
    if (cfg.maxLength !== undefined && !z.number().int().min(1).max(5000).safeParse(cfg.maxLength).success)
      ctx.addIssue({ code: 'custom', path: ['config', 'maxLength'], message: '字數上限須為 1 至 5000' });
    if (cfg.inputType === 'numeric' && ([cfg.minValue, cfg.maxValue].some(v => v !== undefined && !Number.isFinite(v))
      || Number(cfg.minValue) > Number(cfg.maxValue)))
      ctx.addIssue({ code: 'custom', path: ['config'], message: '數字題範圍無效' });
  }
  if (question.type === 'matrix' && cfg.matrix) {
    const labels = z.array(z.string().trim().min(1)).refine(list => new Set(list).size === list.length);
    if (!z.object({ rows: labels, columns: labels, multiple: z.boolean().optional() }).safeParse(cfg.matrix).success)
      ctx.addIssue({ code: 'custom', path: ['config', 'matrix'], message: '矩陣列與欄不得空白或重複' });
  }
  const videoUrl = question.config?.videoUrl;
  if (videoUrl !== undefined && videoUrl !== null && videoUrl !== '') {
    const ok = typeof videoUrl === 'string'
      && videoUrl.length <= 500
      && /^https:\/\/((www\.)?(youtube\.com|youtu\.be|vimeo\.com))\//i.test(videoUrl);
    if (!ok) {
      ctx.addIssue({ code: 'custom', path: ['config', 'videoUrl'], message: '影片連結僅支援 YouTube 或 Vimeo（https）' });
    }
  }
  if (question.type !== 'rating' || !question.config || cfg.variant === 'slider') return;
  const { maxRating, scaleStart } = question.config;
  if (maxRating !== undefined && (!Number.isInteger(maxRating) || (maxRating as number) < 2 || (maxRating as number) > 10)) {
    ctx.addIssue({ code: 'custom', path: ['config', 'maxRating'], message: '評分題上限必須是 2 至 10 的整數' });
  }
  if (scaleStart !== undefined && scaleStart !== 0 && scaleStart !== 1) {
    ctx.addIssue({ code: 'custom', path: ['config', 'scaleStart'], message: '評分題起始值只能是 0 或 1' });
  }
});

// 樣式主題：問卷外觀設定，套用到填答頁與預覽。顏色限 #RGB / #RRGGBB
const HEX_COLOR = z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, '顏色需為 #RRGGBB 格式');
// Presentation only. This never changes allocation, eligibility or payout.
export const SocialSchema = z.object({ roster: z.boolean(), discussion: z.boolean(), sticker: z.enum(["none","bow","wave"]) }).strict();
export const ScratchStyleSchema = z.enum(['jade', 'rose']);
export const SurveyThemeSchema = z.object({
  cards: CardsSchema.optional(),
  social: SocialSchema.optional(),
  scratchCard: ScratchStyleSchema.optional(),
  accentColor: HEX_COLOR.optional(),
  backgroundColor: HEX_COLOR.optional(),
  fontFamily: z.enum(['sans', 'serif', 'rounded']).optional(),
});

export const SURVEY_CATEGORIES = [
  'consumer', 'academic', 'wellness', 'workplace', 'lifestyle',
  'tech', 'social', 'education', 'finance', 'other',
] as const;

// 受眾鎖定條件（standard 問卷用）— 每個陣列為 OR、欄位間為 AND；空 = 不限
// 未知欄位由 Zod 預設 strip 掉，僅信任這裡列出的維度
export const AudienceCriteriaSchema = z.object({
  ageRange: z.array(z.string().max(20)).max(10).optional(),
  gender: z.array(z.string().max(20)).max(10).optional(),
  ...areaShape,
  occupation: z.array(z.string().max(30)).max(10).optional(),
  industry: z.array(z.string().max(40)).max(25).optional(),
  education: z.array(z.string().max(20)).max(10).optional(),
  minReputationScore: z.number().int().min(0).max(100).optional(),
  requiredTagIds: z.array(z.string().uuid()).max(20).optional(),
  tagMatchMode: z.enum(['any', 'all']).optional(),
});

export const CreateSurveyBaseSchema = z.object({
  editorVersion: z.number().int().positive().optional(),
  editorRevision: z.string().datetime().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  // standard = 走獎勵媒合；mutual = 互惠配對 (兩人互填)
  type: z.enum(['standard', 'mutual']).default('standard'),
  // 分類(optional): 提供 task list 過濾 + 未來 mutual 智慧媒合
  category: z.enum(SURVEY_CATEGORIES).optional(),
  // Phase C-2: 是否導入 AI 品質審核 (預設 true)
  aiReviewEnabled: z.boolean().default(true),
  aiReviewModel: SurveyModelSchema.optional(),
  // Phase C-3: 外部平台 (Google Forms / SurveyMonkey 等) 連結。
  // standard 與 mutual 皆可：非空 → 填答者跳轉至外部頁面，不在站內作答
  externalUrl: z.string().url().max(1000).refine(u => /^https?:\/\//i.test(u), { message: 'URL 必須使用 http 或 https 協議' }).optional(),
  // 建立者填寫的預估填答分鐘數（外部問卷無題目可估算時必填；站內問卷可選填）
  estimatedMinutes: z.number().int().min(1).max(180).optional(),
  rewardPoints: z.number().int().min(0).max(1000).default(0),
  rewardMode: z.enum(['fixed', 'lottery']).optional(),
  lotteryCoinAmount: z.number().int().min(1).max(10000).nullable().optional(),
  lotteryPrize: z.string().trim().min(1).max(300).optional(),
  lotteryWinnerCount: z.number().int().min(1).max(1000).optional(),
  lotteryDrawMode: z.enum(['when_full', 'scheduled', 'manual']).optional(),
  lotteryDrawAt: z.string().datetime().optional(),
  lotteryTermsAccepted: z.boolean().optional(),
  targetCount: z.number().int().min(1).max(10000).default(100),
  expiresAt: z.string().datetime().optional(),
  // QUA-34: Rush delivery tier — controls rush multiplier on rewardPoints and default expiresAt
  // Optional; defaults to 'standard' (1.0x, 14 days) in SurveysService.create
  deadlineTier: z.enum(['standard', 'express', 'urgent', 'critical']).optional(),
  isAnonymous: z.boolean().default(true),
  // QUA-204: 問券層級題目順序隨機化 (none=不隨機, all=全部隨機, exceptLast=保留最後一題)
  questionShuffleMode: z.enum(['none', 'all', 'exceptLast']).optional(),
  // QUA-279: 問卷封面圖片（顯示在任務列表卡片背景）
  coverImageUrl: z.string().max(500).optional(),
  // 歡迎頁（作答第一頁）可插入的多張圖片，依序顯示於描述之後
  welcomeImages: z.array(z.string().max(500)).max(12).optional(),
  // 結束設定（感謝頁面）：自訂感謝文字 / 插圖 / 完成後導向連結
  thankYouMessage: z.string().max(1000).optional(),
  thankYouImages: z.array(z.string().max(500)).max(12).optional(),
  thankYouRedirectUrl: z.string().url().max(1000)
    .refine((u) => /^https?:\/\//i.test(u), { message: 'URL 必須使用 http 或 https 協議' })
    .optional(),
  // 樣式主題：填答頁/預覽外觀
  theme: SurveyThemeSchema.optional(),
  audienceCriteria: AudienceCriteriaSchema.optional(),
  questions: z.array(SurveyQuestionSchema).max(MAX_SURVEY_QUESTIONS, QUESTION_LIMIT_MESSAGE).superRefine((questions, ctx) => {
    questions.forEach((q, i) => {
      const problem = fieldError(q, i, questions);
      if (problem) ctx.addIssue({ code:'custom', path:[i,'config'], message: problem });
      const rules = q.config?.skipLogic;
      if (!Array.isArray(rules)) return;
      for (const rule of rules) {
        const target = rule?.skipToQuestionIndex;
        const validTarget = rule?.skipToEnd === true || (Number.isInteger(target) && target > i && target < questions.length);
        const validCondition = q.type === 'text' ? metricRule(q.config ?? {}, rule) : q.type === 'rating'
          ? Number.isInteger(rule?.selectedRating) && rule.selectedRating >= Number(q.config?.scaleStart ?? 1)
            && rule.selectedRating <= Number(q.config?.maxRating ?? 5)
            && (q.config?.variant !== 'slider' || rule.ratingOperator !== 'eq' ||
              (rule.selectedRating - Number(q.config.scaleStart)) % Number(q.config.step) === 0) && ['gte', 'lte', 'eq'].includes(rule.ratingOperator ?? 'gte')
          : q.type.endsWith('_choice') && ((q.config?.variant === 'yes_no' && ['yes', 'no'].includes(rule?.selectedOptionId))
            || q.options?.some((o, j) => rule?.selectedOptionId ? rule.selectedOptionId === (o.id ?? 'option-' + j) : rule?.selectedOptionLabel === o.label));
        if (!validTarget || !validCondition)
          ctx.addIssue({ code: 'custom', path: [i, 'config', 'skipLogic'], message: '請確認跳題條件及後續目標' });
      }
    });
  }).optional(),
  // QUA-196: Skip Logic / Conditional Branching rules (uses LogicRuleSchema for full validation)
  logicRules: z.array(LogicRuleSchema).max(200).optional(),
  // 企業品牌問卷:1 分鐘填寫賺優惠券(tasks 頁專屬淡金色分頁;審核通過發 user_coupons)
  isBrandSurvey: z.boolean().optional(),
  couponBrand: z.string().trim().min(1).max(100).optional(),
  couponTitle: z.string().trim().min(1).max(200).optional(),
  couponCode: z.string().trim().min(1).max(100).optional(),
  couponExpiresAt: z.string().datetime().optional(),
  // QUA-201: Scheduled publish and auto-close（nullish：傳 null 可清除已設定的排程）
  scheduledPublishAt: z.string().datetime().nullish(),
  autoCloseAt: z.string().datetime().nullish(),
  autoCloseAfterN: z.number().int().min(1).max(100000).nullish(),
});

export const CreateSurveySchema = CreateSurveyBaseSchema.superRefine((dto, ctx) => {
  // 標準外部問卷：無站內題目、會進問卷池，必須由建立者填預估分鐘數（mutual 不進池、免填）
  if (dto.type !== 'mutual' && dto.externalUrl && !dto.estimatedMinutes) {
    ctx.addIssue({ code: 'custom', path: ['estimatedMinutes'], message: '外部問卷必須填寫預估填答分鐘數' });
  }
  if (dto.lotteryCoinAmount && (dto.rewardMode !== 'lottery' || dto.externalUrl || dto.type==='mutual'))
    ctx.addIssue({code:'custom',path:['lotteryCoinAmount'],message:'問幣獎池僅適用於站內一般抽獎問卷'});
  if (dto.rewardMode !== 'lottery') return;
  if (!dto.lotteryCoinAmount && !dto.lotteryPrize) {
    ctx.addIssue({ code: 'custom', path: ['lotteryPrize'], message: '抽獎回饋必須填寫獎品名稱' });
  }
  if (!dto.lotteryWinnerCount) {
    ctx.addIssue({ code: 'custom', path: ['lotteryWinnerCount'], message: '抽獎回饋必須設定中獎名額' });
  }
  if (!dto.lotteryDrawMode) {
    ctx.addIssue({ code: 'custom', path: ['lotteryDrawMode'], message: '抽獎回饋必須設定開獎方式' });
  }
  if (dto.lotteryDrawMode === 'scheduled' && !dto.lotteryDrawAt) {
    ctx.addIssue({ code: 'custom', path: ['lotteryDrawAt'], message: '指定日期開獎必須設定開獎時間' });
  }
  if (dto.lotteryDrawMode === 'scheduled' && dto.lotteryDrawAt && new Date(dto.lotteryDrawAt).getTime() <= Date.now()) {
    ctx.addIssue({ code: 'custom', path: ['lotteryDrawAt'], message: '指定開獎時間必須晚於目前時間' });
  }
  if (dto.lotteryTermsAccepted !== true) {
    ctx.addIssue({ code: 'custom', path: ['lotteryTermsAccepted'], message: '建立抽獎問卷前必須接受獎品履約條款' });
  }
});

export type CreateSurveyDto = z.infer<typeof CreateSurveySchema>;
export type SurveyQuestionDto = z.infer<typeof SurveyQuestionSchema>;
export type QuestionOptionDto = z.infer<typeof QuestionOptionSchema>;
