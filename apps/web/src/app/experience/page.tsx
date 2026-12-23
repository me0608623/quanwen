import type { Metadata } from "next";
import { Studio } from "@/components/brand/studio";

const url = "https://quanwen.tw/experience";
const title = "互動體驗中心";
const description =
  "免登入自製問卷、體驗條件跳題、模擬互惠配對，查看 AI 報告範例，再用示範問幣換券和核銷。";
const share = {
  title: title + " · 券問 QuanWen",
  description,
  images: ["/paper/exchange.webp"],
};
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { ...share, url, type: "website", locale: "zh_TW" },
  twitter: { ...share, card: "summary_large_image" },
};
export default function ExperiencePage() {
  return <Studio />;
}
