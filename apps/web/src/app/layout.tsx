import { DeferredFonts } from '@/components/deferred-fonts';
import { PreviewHealth } from "@/components/preview-health";
import type { Metadata } from "next";
import "./globals.css";
import "@/components/paper/system.css";
import { Providers, PaperSurface } from "./providers";
import { ConditionalNavbar } from "@/components/layout/conditional-navbar";
import { DeepLinkHandler } from "@/components/deep-link-handler";

const siteUrl = process.env.NEXT_PUBLIC_CLOSED_BETA === '1' ? 'https://quanwen.tw' : process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    template: "%s · 券問 QuanWen",
    default: "券問 QuanWen — 讓好問題找到對的人",
  },
  description: "臺灣雙邊問卷媒合平台，連結發卷者與填答者，提供問卷設計、逐題統計及問幣回饋體驗。",
  icons: { apple: "/paper/quanwen-180.png" },
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "券問 QuanWen — 讓好問題找到對的人",
    description: "臺灣雙邊問卷媒合平台，連結發卷者與填答者，提供問卷設計、逐題統計及問幣回饋體驗。",
    locale: "zh_TW",
    type: "website",
    siteName: "券問 QuanWen",
  },
  twitter: {
    card: "summary_large_image",
    title: "券問 QuanWen — 讓好問題找到對的人",
    description: "臺灣雙邊問卷媒合平台，連結發卷者與填答者，提供問卷設計、逐題統計及問幣回饋體驗。",
  },
};
const organizationLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  logo: siteUrl+"/paper/quanwen-512.png",
  name: "券問 QuanWen",
  description: "臺灣雙邊問卷媒合平台，連結發卷者與填答者，提供問卷設計、逐題統計及問幣回饋體驗。",
  url: siteUrl,
};

const websiteLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "券問 QuanWen",
  description: "臺灣雙邊問卷媒合平台，連結發卷者與填答者，提供問卷設計、逐題統計及問幣回饋體驗。",
  url: siteUrl,
  inLanguage: "zh-TW",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-TW" suppressHydrationWarning>
    <head>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }}
      />
      {/* Static export + Capacitor local mode：bridge.js 在 React 之前載入，不再需要 fetch hack */}
    </head>
    <body className="font-sans" suppressHydrationWarning><Providers>
      <DeferredFonts />
      <DeepLinkHandler />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        跳至主要內容
      </a>
      {process.env.NEXT_PUBLIC_CLOSED_BETA !== '1' && <><PreviewHealth /><ConditionalNavbar /></>}
      <PaperSurface>{children}</PaperSurface>
    </Providers></body>
  </html>;
}
