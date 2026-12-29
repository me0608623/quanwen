import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Check,
  Plus,
} from "lucide-react";
import { BrandFrame, Swallow } from "./frame";
import s from "./home.module.css";
import p from "./story.module.css";

const tools = [
  [
    "防止亂填",
    "找出可疑回答",
    "券問依規則檢查重複交卷、異常速度與前後矛盾的回答。評分累積到 20 份後，可在統計頁比較品質分群，找出值得複查的趨勢。",
    "了解品質把關",
    "/trust",
  ],
  [
    "代發獎勵",
    "通過就入帳",
    "發卷者可申請問幣，發布時先保留預算。回答通過審核後由平台發放，認證店家還能加發專屬優惠券。",
    "了解問幣制度",
    "/coins",
  ],
  [
    "回收統計",
    "一眼看懂差異",
    "新客和熟客，誰更願意回訪？用交叉分析比較兩組的票數與比例，還能匯出 CSV 或 Excel。",
    "看分群報告示範",
    "/experience#report",
  ],
];
const questions = [
  [
    "我已經有問卷，券問還能幫什麼忙？",
    "未來串接 Google 表單與 SurveyCake 後，你就能沿用原本的問卷，不必重新出題。券問能依地區和條件幫你找到合適的填答者，檢查填答品質、代發問幣，還能自動彙整統計。",
    "了解外部問卷整合",
    "/products/external",
  ],
  [
    "想找人互填，怎麼確保彼此都完成？",
    "互惠交換會先比對雙方的填答條件。兩人都交卷並通過審核，才會一起解鎖回答。你可以在體驗中心試試配對到解鎖的流程。",
    "試試互惠配對",
    "/experience#match",
  ],
  [
    "填到一半有事，可以晚點繼續嗎？",
    "可以。離開前確認草稿已同步，下次從「未完成問卷」就能接著填。清單會顯示填答進度、最後儲存時間和到期日。",
    "看看如何續答",
    "/products/answer",
  ],
  [
    "填完問卷，怎麼知道有沒有拿到回饋？",
    "填答前就能看到參與條件和問幣額度。交卷後可查審核進度，通過後再到問幣紀錄核對。我們也在規劃抽獎監督功能，讓參與者能查證開獎與發獎紀錄。",
    "體驗問幣換券",
    "/experience#rewards",
  ],
  [
    "AI 報告能幫我看出什麼？",
    "問顧客「還會再來嗎？」只看整體比例，可能錯過新客和熟客的差異。打開報告範例，切換客群，就能對照 AI 解讀、樣本數和回訪意願。",
    "看 AI 報告範例",
    "/experience#report",
  ],
];
function Art({ name }: { name: string }) {
  const hero = name === "together";
  return (
    <picture className={p.art}>
      {hero && (
        <source
          media="(max-width: 700px)"
          srcSet="/paper/together-portrait.webp"
          width={1086}
          height={1448}
        />
      )}
      <img
        src={"/paper/" + name + ".webp"}
        alt=""
        width={1942}
        height={809}
        fetchPriority={hero ? "high" : "auto"}
        loading={hero ? "eager" : "lazy"}
      />
    </picture>
  );
}

export function BrandHome() {
  return (
    <BrandFrame>
      <div className={p.book}>
        <section className={p.hero} aria-labelledby="main-story">
          <Art name="together" />
          <div>
            <h1 id="main-story">
              讓好問題，
              <br />
              遇見對的人。
            </h1>
            <p>問卷媒合，讓彼此都有收穫</p>
            <nav className={p.paths} aria-label="選擇要了解的角色">
              <a href="#stories">我想發問卷<ChevronDown size={18} aria-hidden /></a>
              <a href="#answers">我想填問卷<ChevronDown size={18} aria-hidden /></a>
            </nav>
          </div>
        </section>
        <section className={p.author} id="stories" aria-label="發卷者的收穫">
          <Art name="survey" />
          <div className={p.copy} data-reveal="">
            <h2 id="features">
              發問卷，
              <br />
              不用到處拜託。
            </h2>
            <p>
              想問通勤族？設定地區與條件，
              <br />
              讓每天搭車的人找到你的問卷。
            </p>
            <div className={p.list}>
              {tools.map(([title, subtitle, detail, label, href]) => (
                <details name="tools" key={title}>
                  <summary>
                    <span>
                      <Check aria-hidden size={24} strokeWidth={3} />
                    </span>
                    <strong>{title}</strong>
                    <em>{subtitle}</em>
                    <Plus size={20} aria-hidden />
                  </summary>
                  <div>
                    <p>{detail}</p>
                    <a href={href}>
                      {label}
                      <ArrowUpRight size={16} />
                    </a>
                  </div>
                </details>
              ))}
            </div>
            <Link prefetch={false} className={p.link} href="/products/create">
              看看怎麼發問卷 <ArrowRight />
            </Link>
          </div>
        </section>
        <div className={p.flight} aria-hidden="true">
          <svg viewBox="0 0 720 88" fill="none" preserveAspectRatio="none">
            <path d="M-8 84 C90 84 172 7 250 41 S320 90 346 54 C385 -13 295 9 354 54 S469 49 530 35 S650 15 728 18" stroke="currentColor" strokeDasharray="4 6" />
          </svg>
          <span><Swallow /></span>
        </div>
        <section id="answers" className={p.answer} aria-label="填答者的收穫">
          <Art name="minutes" />
          <div data-reveal="" className={p.copy}>
            <h2>
              每天幾分鐘，
              <br />
              多一點小確幸。
            </h2>
            <p>
              等車、等咖啡，挑個有興趣的話題。
              <br />
              動動手指分享經驗，審核通過就能累積問幣。
            </p>
            <div className={p.sample}>
              <span>回饋範例</span>
              <b>3</b> 分鐘
              <ArrowRight aria-hidden />
              <b>+10</b> 問幣
            </div>
            <small>未來可用問幣兌換禮券或商品。現在就能試換示範券。</small>
            <Link prefetch={false} href="/coins" className={p.link}>
              看看問幣怎麼用 <ArrowRight />
            </Link>
          </div>
        </section>
        <section className={p.trust} aria-label="平台監督">
          <Art name="promise" />
          <div className={p.copy} data-reveal="">
            <h2>
              說好的回饋，
              <br />
              由券問把關。
            </h2>
            <dl>
              <dt>問幣先預留，再發放</dt>
              <dd>平台代發，入帳有紀錄，不用自己追問。</dd>
              <dt>審核有疑問，可以申請複核</dt>
              <dd>從交卷紀錄提出申訴，讓專人重新檢視。</dd>
            </dl>
            <Link prefetch={false} className={p.link} href="/trust">
              前往信任安全中心 <ArrowRight />
            </Link>
          </div>
        </section>
        <section id="business" className={p.business} aria-label="企業合作">
          <div data-reveal="">
            <h2>客人為什麼願意再來？</h2>
            <p>用問卷聽見顧客的理由，用券碼追蹤回訪。</p>
            <div>
              <Link
                prefetch={false}
                className={p.link}
                href="/products/business"
              >
                了解企業方案 <ArrowRight />
              </Link>
              <a href="#partner" className={s.cta}>
                洽詢企業合作 <ArrowRight />
              </a>
            </div>
          </div>
          <Art name="neighbors" />
        </section>
      </div>
      <section className={s.faq} id="faq">
        <div data-reveal="">
          <h2>常見問題</h2>
          <a href="#contact">
            聯絡我們 <ArrowUpRight size={17} />
          </a>
        </div>
        <div>
          {questions.map(([q, a, label, href]) => (
            <details key={q}>
              <summary>
                {q}
                <ChevronDown aria-hidden size={19} />
              </summary>
              <p>
                {a}
                <br />
                <Link prefetch={false} href={href}>
                  {label} <ArrowUpRight aria-hidden size={16} />
                </Link>
              </p>
            </details>
          ))}
        </div>
      </section>
      <section className={s.join} id="experience">
        <Swallow />
        <div>
          <h2>一份好奇，一份回應。</h2>
          <Link prefetch={false} className={p.link} href="/experience">
            逛逛體驗中心 <ArrowRight />
          </Link>
        </div>
        <a className={s.cta} href="/auth/login">
          進入平台 <ArrowRight />
        </a>
      </section>
    </BrandFrame>
  );
}
