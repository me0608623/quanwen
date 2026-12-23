"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Menu,
  X,
  UsersRound,
  ShieldCheck,
  Sprout,
  PenLine,
  LaptopMinimal,
} from "lucide-react";
import { Showcase, type Stage } from "./showcase";
import { Information, isTopic, type Topic } from "./information";
import s from "./home.module.css";

const beta = "https://beta.quanwen.tw/beta";
const links = [
  ["features", "平台特色"],
  ["experience", "互動體驗"],
  ["business", "企業合作"],
  ["faq", "常見問題"],
];
const benefits = [
  {
    title: "輕鬆設計",
    detail: "從一道問題開始，編排題目與跳題邏輯。",
    Icon: LaptopMinimal,
  },
  {
    title: "雙向媒合",
    detail: "設定調查對象，讓填答者找到感興趣的主題。",
    Icon: UsersRound,
  },
  {
    title: "回饋有感",
    detail: "追蹤填答進度，查看審核結果與問幣紀錄。",
    Icon: Sprout,
  },
  {
    title: "安心參與",
    detail: "邀請制限定名額，檢查重複交卷與異常填答。",
    Icon: ShieldCheck,
  },
];
const faq = [
  [
    "沒有邀請碼，也可以體驗券問嗎？",
    "可以。上方的咖啡調查能直接編題、填答、看統計和模擬換券。展示內容只保留在這個頁面，重新整理就會重設。若要參加為期 14 天的第一期封測，請從「申請封測」寄信，收到邀請碼後即可進入。",
  ],
  [
    "研究問卷可以怎麼設計？",
    "例如想調查通勤習慣，可以先問交通方式，再讓騎車的人回答停車問題。券問支援分頁、必填和條件跳題，也有矩陣、排序、圖片選擇等 17 種題型。首頁用四題單選題示範從編輯到統計的過程。",
  ],
  [
    "發問卷和填問卷怎麼配對？",
    "發卷者設定問卷主題、對象與回收目標，填答者從可參與的問卷中自行挑選。送出後可追蹤審核結果，發卷者則能查看回收進度和逐題統計。封測期間只用模擬資料，不保證回收份數。",
  ],
  [
    "我可以用 Google 表單或 AI 分析嗎？",
    "這一輪封測以站內建立問卷、填答與統計為主，尚未開放串接真實 Google 表單。互動體驗中的解讀由範例數字直接計算，不會把你的答案傳給 AI。",
  ],
  [
    "問幣有什麼用途？可以換成現金嗎？",
    "問幣用來記錄通過審核的填答獎勵。封測期間只提供模擬問幣及測試券，不能購買、提領、抵用或到店兌換。展示頁與封測帳務各自獨立。",
  ],
  [
    "換手機或中斷連線，還能繼續填嗎？",
    "封測請用原本的專屬邀請碼，回到未完成的問卷。上網後先確認同步狀態，若已交卷請先查看收件紀錄，避免重送。第一次啟動服務可能需要稍候，請保留原分頁。",
  ],
  [
    "誰能看到我提供的資料？",
    "公開展示不儲存或上傳你的答案。封測中，發卷者可以查看自己問卷的回覆，平台也會處理審核及回饋。請只填模擬資料，勿輸入真實姓名、聯絡方式或其他個資。",
  ],
];

function Swallow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 62 48" fill="currentColor">
      <path d="M1 5 34 15 41 24 49 8 54 6 62 9 55 12 49 24 31 34 12 46 25 31 22 22Z" />
      <path fill="var(--wing,#65805c)" d="M1 5 34 15 41 24 27 19Z" />
      <path fill="var(--wing,#65805c)" d="m25 31 16-7-10 10-19 12Z" />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        d="m31 29-19 4 13-6"
      />
    </svg>
  );
}
function Logo() {
  return (
    <a className={s.logo} href="#top" aria-label="券問 QuanWen 首頁">
      <Swallow />
      <b>券問</b> QuanWen
    </a>
  );
}
function Swash() {
  return (
    <svg viewBox="0 0 140 22" aria-hidden="true">
      <path d="M1 16C34-14 100 45 139 3" fill="none" stroke="currentColor" />
    </svg>
  );
}

export function BrandHome() {
  const [menu, toggle] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [topic, show] = useState<Topic | null>(null);
  const [stage, go] = useState<Stage>("fill");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const readHash = () => {
      const name = location.hash.slice(1);
      show(isTopic(name) ? name : null);
      toggle(false);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);
  useEffect(() => {
    if (
      !("IntersectionObserver" in window) ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add(s.arrived);
            observer.unobserve(entry.target);
          }
        }),
      { threshold: 0.08 },
    );
    root.current
      ?.querySelectorAll("[data-reveal]")
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (menu)
      root.current
        ?.querySelector<HTMLAnchorElement>("#brand-nav a")
        ?.focus({ preventScroll: true });
  }, [menu]);
  function close() {
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    show(null);
  }
  function start(next: Stage) {
    go(next);
    const section = document.getElementById("experience");
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  return (
    <div className={s.site} id="top" ref={root}>
      <header
        className={s.header}
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            toggle(false);
            trigger.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
            toggle(false);
        }}
      >
        <Logo />
        <nav
          className={s.nav}
          id="brand-nav"
          aria-label="官網導覽"
          data-open={menu}
        >
          {links.map(([id, text]) => (
            <a key={id} href={"#" + id} onClick={() => toggle(false)}>
              {text}
            </a>
          ))}
        </nav>
        <div className={s.actions}>
          <a className={s.enter} href={beta}>
            封測入口 <ArrowUpRight size={17} />
          </a>
          <a className={s.cta} href="#join">
            申請封測
          </a>
          <button
            className={s.menu}
            ref={trigger}
            aria-controls="brand-nav"
            aria-expanded={menu}
            aria-label={menu ? "關閉導覽" : "開啟導覽"}
            onClick={() => toggle((v) => !v)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main
        onPointerDown={() => {
          if (menu) toggle(false);
        }}
      >
        <h1 className={s.sr}>券問，讓發問卷和填問卷的人彼此相遇</h1>
        <section className={s.spread} aria-label="選擇問卷體驗">
          <picture>
            <source
              media="(max-width: 700px)"
              srcSet="/paper/birds-mobile.webp"
            />
            {/* Pre-optimized art has a different composition on mobile. */}
            <img
              src="/paper/birds.webp"
              alt=""
              width={1920}
              height={820}
              fetchPriority="high"
            />
          </picture>
          <article className={s.left}>
            <h2>我想發問卷</h2>
            <p>
              找到合適的填答者，
              <br />
              讓好問題有真實回應。
            </p>
            <button className={s.cta} onClick={() => start("edit")}>
              開始設計 <ArrowRight />
            </button>
          </article>
          <article className={s.right}>
            <h2>我想填問卷</h2>
            <p>
              分享生活裡的觀點，
              <br />
              讓每次填答累積問幣。
            </p>
            <button className={s.cta} onClick={() => start("fill")}>
              試填問卷 <ArrowRight />
            </button>
          </article>
        </section>
        <section id="features" className={s.features}>
          <h2>
            <Swash />
            一份好奇，一份回應。
            <Swash />
          </h2>
          <p>券問是臺灣的問卷媒合平台，串起做研究與分享觀點的人。</p>
          <div className={s.benefits}>
            {benefits.map(({ title, detail, Icon }, i) => (
              <div key={title} data-reveal="">
                <span>
                  <Icon size={54} strokeWidth={1.15} />
                  {!i && <PenLine size={31} strokeWidth={1.45} />}
                </span>
                <h3>{title}</h3>
                <p>{detail}</p>
              </div>
            ))}
          </div>
        </section>
        <Showcase stage={stage} go={go} />
        <section className={s.business} id="business">
          <div data-reveal="">
            <p className={s.chapter}>企業合作</p>
            <h2>
              讓真實的回應，
              <br />
              成為決策的依據。
            </h2>
            <p>
              新品該選哪種風味？從顧客問卷、專屬優惠券到到店核銷統計，和券問一起測試下一個想法。
            </p>
            <a href="#partner" className={s.cta}>
              洽詢企業合作 <ArrowRight />
            </a>
          </div>
        </section>
        <section className={s.faq} id="faq">
          <div data-reveal="">
            <p className={s.chapter}>常見問題</p>
            <h2>想了解更多？</h2>
            <p>找不到需要的資訊嗎？</p>
            <a href="#contact">
              聯絡我們 <ArrowUpRight size={17} />
            </a>
          </div>
          <div>
            {faq.map(([q, a]) => (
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
        <section className={s.join}>
          <Swallow />
          <div>
            <h2>加入封測，和我們一起打磨券問。</h2>
            <p>
              第一期採邀請制，為期 14
              天。只使用模擬資料，問幣與測試券無現金價值。
            </p>
          </div>
          <a className={s.cta} href="#join">
            申請封測 <ArrowRight />
          </a>
        </section>
      </main>
      <footer className={s.footer}>
        <Logo />
        <nav aria-label="頁尾導覽">
          {[
            ["about", "關於券問"],
            ["contact", "聯絡我們"],
            ["terms", "服務條款"],
            ["privacy", "隱私權說明"],
          ].map(([k, v]) => (
            <a key={k} href={"#" + k}>
              {v}
            </a>
          ))}
        </nav>
        <small>© 2026 QuanWen</small>
      </footer>
      {topic && <Information topic={topic} close={close} />}
    </div>
  );
}
