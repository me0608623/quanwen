import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/legal-document";

export const metadata: Metadata = { title: "服務條款" };

export default function TermsPage() {
  return <LegalDocument kind="terms" />;
}
