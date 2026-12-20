import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export const metadata: Metadata = {
  title: "隱私權政策",
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link
        href="/"
        className="mb-8 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" /> 回到首頁
      </Link>

      <h1 className="mb-2 text-3xl font-bold text-slate-900">隱私權政策</h1>
      <p className="mb-10 text-sm text-slate-500">最後更新：2026 年 5 月 31 日</p>

      <div className="prose prose-slate max-w-none space-y-8 text-sm leading-relaxed text-slate-700">
        <Section title="1. 我們蒐集哪些資訊">
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>帳號資訊：</strong>Email、登入方式（Email / Google / Apple / LINE）。</li>
            <li><strong>問卷與填答資料：</strong>你建立或提交的問卷內容與回答。</li>
            <li><strong>安全與風險控制資料：</strong>必要的技術紀錄，用於防止濫用與重複提交。</li>
          </ul>
        </Section>

        <Section title="2. 獎勵問卷的防重複領取機制">
          <p>登入後提交有問幣、抽獎或品牌優惠券的問卷時，瀏覽器會為該份問卷產生隨機識別碼。</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>每份問卷使用不同識別碼，不從裝置硬體特徵產生識別碼。</li>
            <li>識別碼在瀏覽器中有效 7 天，逾期後再次使用時會更新。送出的代碼隨填答紀錄保存，最長 1 年。</li>
            <li>同一份問卷有多個帳號使用相同識別碼時，後續填答會交由人工複核。共用裝置本身不會導致停權或拒付。</li>
            <li>識別碼不會用於廣告投放、跨站追蹤或出售給第三方。</li>
          </ul>
        </Section>

        <Section title="3. 我們如何使用資料">
          <ul className="list-disc space-y-1 pl-5">
            <li>提供問卷服務、計算回饋與維護平台運作。</li>
            <li>進行防濫用、反詐欺與系統安全監控。</li>
            <li>改善產品體驗與服務品質。</li>
          </ul>
        </Section>

        <Section title="4. 資料保存與刪除">
          <p>
            我們僅在服務必要期間保留資料。你可來信要求刪除帳號與個資；帳號刪除流程會一併清除與該帳號關聯的 fingerprint_id。
          </p>
        </Section>

        <Section title="5. 你的權利">
          <p>
            你可申請查詢、更正、刪除或限制使用你的個人資料。請聯繫
            {" "}
            <a href="mailto:privacy@quanwen.tw" className="text-[#1F6FEB] underline hover:opacity-80">
              privacy@quanwen.tw
            </a>
            。
          </p>
        </Section>

        <Section title="6. Cookie 與安全">
          <p>
            我們使用必要 Cookie 以維持登入狀態與安全機制，並採取傳輸加密、權限控管等措施保護資料。
          </p>
        </Section>

        <Section title="7. 其他條款">
          <p>
            請一併參考
            {" "}
            <Link href="/terms" className="text-[#1F6FEB] underline hover:opacity-80">
              服務條款
            </Link>
            。
          </p>
        </Section>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-base font-bold text-slate-900">{title}</h2>
      <div>{children}</div>
    </section>
  );
}
