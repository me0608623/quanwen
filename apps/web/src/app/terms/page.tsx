import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support-email";

export const metadata: Metadata = {
  title: "服務條款",
};

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link
        href="/"
        className="mb-8 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" /> 返回首頁
      </Link>

      <h1 className="mb-2 text-3xl font-bold text-slate-900">服務條款</h1>
      <p className="mb-10 text-sm text-slate-500">最後更新：2026 年 5 月 · Closed Beta 版本</p>

      <div className="prose prose-slate max-w-none space-y-8 text-sm leading-relaxed text-slate-700">
        <Section title="1. 服務說明">
          券問（QuanWen）是一個雙邊問卷媒合平台，連結「需要蒐集問卷資料的問券方」與「願意填寫問卷以獲得獎勵的受試者」。
          使用本平台即表示您同意本條款。
        </Section>

        <Section title="2. 帳號與資格">
          <ul className="list-disc space-y-1 pl-5">
            <li>您必須年滿 18 歲（或在您所在地區的法定成年年齡）方可使用本服務。</li>
            <li>每人限一個帳號；禁止代他人建立帳號。</li>
            <li>您有責任保管帳號密碼，對帳號內的所有活動負責。</li>
          </ul>
        </Section>

        <Section title="3. 問券方義務">
          <ul className="list-disc space-y-1 pl-5">
            <li>問卷內容須符合法規，不得含有違法、歧視、誘導性或虛假資訊。</li>
            <li>問券方須在設定的時間內完成獎勵發放，不得無故拒絕有效回覆。</li>
            <li>問卷所蒐集的個人資料須遵守個人資料保護法及相關規定。</li>
          </ul>
        </Section>

        <Section title="4. 受試者義務">
          <ul className="list-disc space-y-1 pl-5">
            <li>回答須誠實、完整，不得亂填、重複作答或使用自動化工具。</li>
            <li>違反品質要求的回覆可能不計入有效作答，獎勵不予發放。</li>
            <li>禁止以技術手段繞過 AI 品質審核機制。</li>
          </ul>
        </Section>

        <Section title="5. 獎勵與付款">
          <p>站內付費固定獎勵問卷於發布時預留全額問幣與服務費。標準、快速、緊急、超急方案分別自發布起開放 14、7、3、1 天。僅通過審核的有效回覆計費，無效回覆不扣款。結案時退回未用餘額，待審部分於審核完成後結算。</p>
          <p>超急方案在發布前檢查受眾及保證額度。每份目標須有至少兩位符合條件、近 30 天更新過帳號或個人資料且已驗證信箱的填答者。即時定位不適用。發布後不得變更受眾。每案含手續費上限 5,000 問幣，未結算保證加近 24 小時補貼每帳號以 10,000 問幣為限，全平台以 50,000 問幣為限。額度只影響新案。</p>
          <p>固定獎勵含加急達 50、100、200 問幣時，會員信譽分數須分別達 50、70、90 分。退件最多扣 5 分，申訴成立恢復實際扣分。連續三次退件暫停接案七天。</p>
          <p>好友邀請限已驗證信箱、可正常接案的填答者。新會員在註冊後 14 天內、首次交卷前綁定他人邀請碼，再於 30 天內送出首份有效站內一般問卷，雙方各得 20 問幣。有固定問幣獎勵時須先完成該筆入帳。每位會員限綁定一次，邀請人每 30 天上限 10 人。自邀、互邀、重複使用同一裝置不列入獎勵。</p>
          <p>問幣獎池僅限站內問卷。發布時全額預留，收滿或發布滿 14 天截止，指定日期開獎者依指定時間。複核後系統按公開規則自動抽出並發放問幣，未抽出的名額原額退回。發布後不得暫停、提前結案或更改受眾。</p>
          <p>超急方案連續開放滿 24 小時仍未達目標，平台補足已扣費用，全額退還問幣。主動暫停或提前結案僅退未用預算。已發給填答者的有效獎勵保留。</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>獎勵金額以任務發布時公告為準，平台不額外擔保。</li>
            <li>現金提領須完成實名驗證；禮券兌換碼一經發出視為已履行。</li>
            <li>抽獎回饋由問卷建立者負責交付。平台作為流程保障人，會留存建立者承諾、開獎公平性證明、站內通知送達、兌獎說明、收件確認與爭議紀錄；電子券碼、領取方式、寄送流程或第三方兌換連結應透過平台通知送達中獎者。平台會對逾期案件介入追蹤與核驗，但不預設代替建立者提供獎品。</li>
            <li>平台對問卷結果及獎勵糾紛不負最終仲裁責任，但提供申訴管道。</li>
          </ul>
        </Section>

        <Section title="6. 隱私與資料">
          使用本服務即表示您同意我們的{" "}
          <Link href="/privacy" className="text-[#1F6FEB] underline hover:opacity-80">
            隱私政策
          </Link>
          ，包括蒐集答題行為訊號以維護平台品質。
        </Section>

        <Section title="7. 免責聲明">
          本服務以「現狀」提供，Closed Beta 期間可能有功能變動。券問不對因第三方原因（含支付系統、外部 OAuth 服務）造成的損失負責。
        </Section>

        <Section title="8. 修改條款">
          我們保留隨時修改本條款的權利。重大變更將透過 Email 或平台公告通知。繼續使用服務即視為接受修改後的條款。
        </Section>

        <Section title="9. 聯絡我們">
          如有問題，請來信至{" "}
          <a href={SUPPORT_MAILTO} className="text-[#1F6FEB] underline hover:opacity-80">
            {SUPPORT_EMAIL}
          </a>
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
