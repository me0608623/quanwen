import { ArrowRight } from "lucide-react";
import { type Guide, guides } from "@/lib/brand-pages";
import { BrandFrame } from "./frame";
import { Mark } from "./mark";
import s from "./home.module.css";
import g from "./guide.module.css";
import { Example } from "./coin-example";

const stories = {
  about: {
    heading: ["好問題，", "從聽見彼此開始。"],
    description:
      "券問是臺灣的問卷媒合平台。我們讓想提問的人找到合適的對象，也讓願意回答的人知道，自己的時間換來了什麼。",
    action: ["體驗一份問卷", "/experience#build"],
    intro: "一間咖啡店的兩個視角",
    lines: [
      [
        "想知道客人為什麼再來",
        "店主正在猶豫該換一款豆子，還是延長營業時間。他先問顧客最近一次回訪的理由，再分開看新客和熟客的回答。",
        "看統計示範",
        "/experience#report",
      ],
      [
        "有些經驗，只有你知道",
        "你每週三都會來，因為靠窗那張桌子適合讀書。選一份和生活相關的問卷，看過時間與回饋，再決定是否參與。",
        "親自試填",
        "/experience#logic",
      ],
      [
        "為什麼是一個「問」字？",
        "左邊的陶橘色紙頁代表發問，右邊的綠色紙頁代表回應。當兩頁在中間相遇，就留下了一個讓彼此開口的地方。",
        "了解企業合作",
        "/products/business",
      ],
    ],
    tail: ["你想了解誰的經驗？", "申請加入", "#join"],
  },
  trust: {
    heading: ["回答之前，", "先了解資料去哪裡。"],
    description:
      "在官網試填、向我們提出申請、使用邀請碼進入平台，這三種情況留下的資料各不相同。",
    action: ["查看隱私權說明", "#privacy"],
    intro: "你可以決定分享什麼",
    lines: [
      [
        "免登入試填",
        "體驗中心的答案只留在這個頁面，重新整理即清除。統計由瀏覽器計算，AI 報告使用示範解讀，試填答案不會傳給 AI。",
        "前往體驗中心",
        "/experience",
      ],
      [
        "申請加入或洽談合作",
        "確認送出後，管理員可以查看聯絡信箱、參與需求和你提供的內容，以便回覆。查詢碼只能查進度。請自行保管，勿在申請中填寫真實答卷、密碼、金融資料或邀請碼。",
        "查詢進度",
        "#track",
      ],
      [
        "受邀進入平台",
        "發卷者能查看自己問卷的回覆，平台會記錄草稿、交卷、品質審核和模擬回饋。請只用模擬資料，避免填入姓名或電話。共用裝置使用完畢後請登出。",
        "閱讀服務條款",
        "#terms",
      ],
      [
        "對審核結果有疑問",
        "系統會檢查重複交卷及異常作答。作答速度快可能有合理原因。若判定有誤，可在交卷紀錄申訴，或聯絡團隊選「填答品質複核」，提供大致時間和情況，請勿附上答案或邀請碼。",
        "聯絡團隊",
        "#contact",
      ],
    ],
    tail: ["邀請碼外流或想更正資料？", "聯絡我們", "#contact"],
  },
  coins: {
    heading: ["用心回答，", "每一筆回饋都清楚。"],
    description:
      "填問卷累積問幣，未來可用來兌換禮券或商品。到體驗中心試換一張咖啡升級券，看看每次累積和使用的紀錄。示範券僅限頁面內使用。",
    action: ["體驗問幣換券", "/experience#rewards"],
    intro: "從選問卷到查入帳",
    lines: [
      [
        "填答前，先看回饋",
        "一份問卷會標示預估時間和回饋額度。你可以依主題和時間自行選擇。發卷者在發布時預留問幣，平台依審核結果發放。",
        "看看填答流程",
        "/products/answer",
      ],
      [
        "送出後，確認審核狀態",
        "審核中的回覆尚未入帳。通過後，依問卷標示的額度記錄回饋。同一份有效回答只計一次，重新整理或換裝置不會多領一份。",
        "了解品質複核",
        "/trust",
      ],
      [
        "兌換後，核對紀錄",
        "在體驗中心可以用 10 問幣換一張示範咖啡券，再以店家身分核銷。同一張券限用一次。體驗中心的餘額和受邀平台分開，重新整理後會重設。",
        "試試店家核銷",
        "/experience#merchant",
      ],
    ],
    tail: ["對入帳紀錄有疑問？", "聯絡我們", "#contact"],
  },
};
export function guideMetadata(id: Guide) {
  const title = guides[id],
    url = "https://quanwen.tw/" + id,
    description = stories[id].description;
  const details = { title, description, images: ["/paper/quanwen-512.png"] };
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      ...details,
      url,
      locale: "zh_TW",
      siteName: "券問 QuanWen",
      type: "website" as const,
    },
    twitter: { ...details, card: "summary" as const },
  };
}
function Emblem({ id }: { id: Guide }) {
  return (
    <div className={g.art} aria-hidden="true">
      <svg viewBox="0 0 400 350" fill="none">
        <defs>
          <linearGradient id="leaf">
            <stop stopColor="#fffdf6" />
            <stop offset="1" stopColor="#efe3d0" />
          </linearGradient>
          <linearGradient id="metal" x2=".7" y2=".9">
            <stop stopColor="#f8dfa1" />
            <stop offset="1" stopColor="#c88d46" />
          </linearGradient>
        </defs>
        <g stroke="#795635" opacity=".36">
          <ellipse
            cx="200"
            cy="179"
            rx="181"
            ry="124"
            transform="rotate(-27 200 179)"
          />
          <circle cx="200" cy="176" r="150" strokeDasharray="2 6" />
        </g>
        {id === "about" ? (
          <g className={g.shadow}>
            {[false, true].map((right) => (
              <g
                key={String(right)}
                transform={right ? "translate(400 0) scale(-1 1)" : undefined}
              >
                <path
                  fill={right ? "#668575" : "#d37c54"}
                  d="M200 97Q143 45 43 58L43 278Q142 264 200 302Z"
                />
                <path
                  fill="#edd7b6"
                  d="M200 96Q133 48 52 51V265Q152 254 200 302Z"
                />
                <path
                  fill="url(#leaf)"
                  d="M200 95Q146 41 66 40V250Q140 250 200 302Z"
                />
              </g>
            ))}
          </g>
        ) : id === "trust" ? (
          <g className={g.shadow}>
            <path
              fill="#244e3d"
              d="M200 35Q250 74 316 74Q324 246 200 320Q76 246 84 74Q150 74 200 35Z"
            />
            <path
              fill="#d6e1cf"
              d="M200 28Q250 67 316 67Q324 239 200 313Q76 239 84 67Q150 67 200 28Z"
            />
            <path
              fill="url(#leaf)"
              stroke="#b17d4a"
              d="M200 45Q245 78 302 80Q302 232 200 296Q98 232 98 80Q155 78 200 45Z"
            />
            <path stroke="#b17d4a" strokeWidth="3" d="M181 237l15 15 28-29" />
          </g>
        ) : (
          <g className={g.shadow}>
            <circle cx="200" cy="184" r="128" fill="#ab6736" />
            <circle cx="200" cy="173" r="128" fill="url(#metal)" />
            <circle
              cx="200"
              cy="173"
              r="111"
              fill="#fff2cc"
              stroke="#a56732"
              strokeWidth="2"
            />
            <circle
              cx="200"
              cy="173"
              r="99"
              stroke="#ab783b"
              strokeDasharray="2 6"
            />
          </g>
        )}
      </svg>
      <div className={g.stamp}>
        <Mark animate size={120} />
      </div>
    </div>
  );
}
export function GuidePage({ id }: { id: Guide }) {
  const story = stories[id];
  return (
    <BrandFrame section={id}>
      <section className={g.hero} data-guide={id}>
        <div>
          <p className={g.kicker}>{guides[id]}</p>
          <h1>
            {story.heading[0]}
            <br />
            {story.heading[1]}
          </h1>
          <p>{story.description}</p>
          <a className={s.cta} href={story.action[1]}>
            {story.action[0]}
            <ArrowRight size={18} />
          </a>
        </div>
        <Emblem id={id} />
      </section>
      <section className={g.notebook}>
        <div>
          <h2>{story.intro}</h2>
          {id === "coins" && <Example />}
        </div>
        <div>
          {story.lines.map(([title, body, label, href], i) => (
            <article key={title} data-reveal="">
              <span aria-hidden="true">0{i + 1}</span>
              <div>
                <h3>{title}</h3>
                <p>{body}</p>
                <a href={href}>
                  {label}
                  <ArrowRight size={16} />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className={g.tail}>
        <h2>{story.tail[0]}</h2>
        <a className={s.cta} href={story.tail[2]}>
          {story.tail[1]}
          <ArrowRight size={18} />
        </a>
      </section>
    </BrandFrame>
  );
}
