export const chapters = {
  create: "發問卷",
  answer: "填問卷",
  exchange: "互惠交換",
  analysis: "AI 分析",
  external: "外部問卷",
  business: "企業方案",
} as const;
export type Chapter = keyof typeof chapters;
export const productIds = Object.keys(chapters) as Chapter[];
export const guides = {
  about: "關於券問",
  trust: "信任安全中心",
  coins: "問幣制度",
} as const;
export type Guide = keyof typeof guides;
export const guideIds = Object.keys(guides) as Guide[];
export const publicPages = [
  "/",
  "/experience",
  "/terms",
  "/privacy",
  ...guideIds.map((id) => "/" + id),
  ...productIds.map((id) => "/products/" + id),
];
export const isBrandPath = (path: string) => publicPages.includes(path);
