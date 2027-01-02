import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/legal-document";

export const metadata: Metadata = { title: "隱私權政策" };

export default function PrivacyPage() {
  return <LegalDocument kind="privacy" />;
}
