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
    "AI 怎麼協助？",
    "平台會檢查重複交卷、異常速度和前後矛盾的回答。AI 可協助標出疑點，目前採規則檢查，未啟用外部 AI 審核。有爭議可申請人工複核。",
    "了解品質把關",
    "/trust",
  ],
  [
    "代發獎勵",
    "通過就入帳",
    "發布時先預留問幣，回答通過審核後由平台發放，省下逐一核對和通知的時間。",
    "了解問幣制度",
    "/coins",
  ],
  [
    "回收統計",
    "一眼看懂差異",
    "每題的票數和比例自動彙整。想知道新客和熟客誰更願意回訪？切換客群就能比較，也能匯出 CSV。",
    "看分群報告示範",
    "/experience#report",
  ],
];
const questions = [
  [
    "我已經有問卷，還需要券問嗎？",
    "表單能收答案，券問幫你找對象、檢查填答品質，再依結果發放模擬問幣。目前開放站內問卷，尚未開放串接真實外部表單。",
  ],
  [
    "回答一定會有獎勵嗎？",
    "先看問卷標示的條件與額度，通過審核後才會入帳。若判定有誤，可從交卷紀錄申請複核。問幣和優惠券目前只供模擬，沒有現金價值。",
  ],
  [
    "我可以先逛逛嗎？",
    "可以。體驗中心免登入，可直接看分群報告或模擬核銷，不必先填問卷。想使用平台，再申請加入並保留查詢碼。",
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
            <a href="#stories" aria-label="往下看，券問如何媒合">
              <ChevronDown size={38} strokeWidth={2.15} />
            </a>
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
        <section className={p.answer} aria-label="填答者的收穫">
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
            <small>問幣與優惠券目前僅供模擬，不能兌現。</small>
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
              <dt>
                抽獎監督 <small>尚未開放</small>
              </dt>
              <dd>規劃由平台追蹤開獎與發獎，讓參與者能查證。</dd>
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
          {questions.map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <ChevronDown aria-hidden size={19} />
              </summary>
              <p>{a}</p>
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
        <a className={s.cta} href="#join">
          加入券問 <ArrowRight />
        </a>
      </section>
    </BrandFrame>
  );
}
