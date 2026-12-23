import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "封測中心",
  alternates: { canonical: "https://beta.quanwen.tw/beta" },
  robots: { index: false, follow: false },
};
export default function BetaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
