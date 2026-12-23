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
  ["stories", "使用情境"],
  ["business", "企業合作"],
  ["faq", "常見問題"],
];
const benefits = [
  {
    title: "問卷設計",
    detail: "17 種題型搭配條件跳題，讓每個人只答相關的問題。",
    Icon: LaptopMinimal,
  },
  {
    title: "雙向媒合",
    detail: "依對象與地區設定需求，讓有相關經驗的人找到問卷。",
    Icon: UsersRound,
  },
  {
    title: "填答回饋",
    detail: "先看填答時間和問幣，交卷後追蹤審核與入帳紀錄。",
    Icon: Sprout,
  },
  {
    title: "品質把關",
    detail: "辨識重複交卷與異常作答，有疑問可申請人工複核。",
    Icon: ShieldCheck,
  },
];
const stories = [
  {
    role: "發問卷的人",
    title: "想知道誰願意再來？",
    steps: [
      [
        "先找對人",
        "想研究咖啡店的回訪意願，可先問最近一個月是否到過店裡，再讓來過的人評分。",
      ],
      [
        "讓問卷更好答",
        "用量表了解滿意度，再請顧客把風味、價格與服務依重要性排序，找出他們在意的細節。",
      ],
      [
        "比較不同顧客的答案",
        "用交叉分析比較新客和熟客的回訪意願，查看每組有多少人回答，再匯出 CSV 繼續研究。",
      ],
    ],
    action: "看看逐題統計",
    stage: "stats",
  },
  {
    role: "填問卷的人",
    title: "你會為了什麼再來？",
    steps: [
      [
        "挑一份有共鳴的問卷",
        "常去咖啡店的你，可以先看主題、預估時間和問幣回饋，再決定要不要分享經驗。",
      ],
      [
        "照自己的步調回答",
        "搭車途中填到一半？等草稿儲存後，從未完成的問卷繼續，接著說說你喜歡的風味。",
      ],
      [
        "知道回答有沒有被採用",
        "送出後查看審核結果與問幣紀錄。若對判定有疑問，可以提出申訴，請團隊重新檢視。",
      ],
    ],
    action: "試填咖啡小調查",
    stage: "fill",
  },
] as const;
const faq = [
  [
    "券問怎麼幫我找到合適的填答者？",
    "先說明研究主題、希望邀請的對象與回收目標。符合條件的人可以從問卷清單選擇參與，你則能追蹤回收份數與審核結果。若需要特定經歷，建議先設篩選題。媒合不保證回收份數或樣本代表性。",
  ],
  [
    "兩個人都有問卷，能不能互相幫忙？",
    "互惠填答讓兩位發卷者配對，各自完成對方的問卷。兩份回答都通過品質審核後，雙方才看得到結果。目前平台開放站內固定問幣問卷，互惠配對暫未開放。",
  ],
  [
    "已經用 Google 表單做好問卷了，還能怎麼合作？",
    "外部問卷整合可利用專屬識別碼核對回覆與領獎紀錄，減少重複發放。現階段未開放連接真實表單。歡迎透過「聯絡我們」說明你使用的工具與需求，無須附上答卷。",
  ],
  [
    "AI 如何協助設計與分析問卷？",
    "設計時，AI 可協助擬出題目和檢核題。回收後，可用逐題統計與交叉分析比較不同群體，再用 AI 整理值得追問的差異。解讀時仍要核對樣本數與原始數字。首頁體驗直接計算選項比例，不會將答案傳給 AI。",
  ],
  [
    "填答中斷時，如何找回進度？",
    "在平台作答時，先確認草稿已同步。換裝置後以同一組邀請碼進入，從未完成的問卷繼續。若已送出，請先查看交卷紀錄。首頁咖啡調查只保留本頁的操作，重新整理就會重設。",
  ],
  [
    "問幣怎麼累積？可以換成現金嗎？",
    "問卷會標示回饋額度，回答通過審核後計入問幣紀錄。首頁可體驗用 10 問幣換一張咖啡升級券。目前問幣和優惠券僅供模擬，沒有現金價值，不能購買、提領、折抵或到店使用。",
  ],
  [
    "誰能看到我提供的資料？",
    "首頁不會上傳試填答案。使用平台時，發卷者能查看自己問卷的回覆，券問會處理草稿、審核與回饋紀錄。目前請使用模擬資料，不要填入真實姓名、聯絡方式或其他個資。",
  ],
  [
    "如何開始使用券問？",
    "點選「開始設計」或「試填問卷」，不必登入就能體驗。若想進入平台，請選擇「加入券問」並寄出申請信。收到邀請碼後，從「進入平台」輸入即可。",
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
            進入平台 <ArrowUpRight size={17} />
          </a>
          <a className={s.cta} href="#join">
            加入券問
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
              讓用心回答得到回饋。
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
          <p>
            券問是臺灣的問卷媒合平台，讓研究者找到合適的填答者，也讓分享經驗的人獲得回饋。
          </p>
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
        <section
          id="stories"
          className={s.stories}
          aria-labelledby="stories-title"
        >
          <h2 id="stories-title">
            <Swash />
            同一份問卷，兩種視角。
            <Swash />
          </h2>
          <div className={s.leaves}>
            {stories.map(({ role, title, steps, action, stage }) => (
              <article key={role} data-reveal="">
                <p className={s.chapter}>{role}</p>
                <h3>{title}</h3>
                <ol>
                  {steps.map(([label, detail]) => (
                    <li key={label}>
                      <h4>{label}</h4>
                      <p>{detail}</p>
                    </li>
                  ))}
                </ol>
                <button onClick={() => start(stage)}>
                  {action} <ArrowRight size={18} />
                </button>
              </article>
            ))}
          </div>
        </section>
        <section className={s.business} id="business">
          <div data-reveal="">
            <p className={s.chapter}>企業合作</p>
            <h2>
              從一張問卷，
              <br />
              看見顧客為何回來。
            </h2>
            <p>
              用問卷比較新品口味，再給每位填答者一組專屬券碼。店家可追蹤發券數、到店核銷數與核銷率，了解有多少人真的帶著券回來。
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
            <h2>你有想問的事，也有值得分享的經驗。</h2>
            <p>告訴我們你想研究的主題，或想參與哪一類問卷。</p>
          </div>
          <a className={s.cta} href="#join">
            加入券問 <ArrowRight />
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
