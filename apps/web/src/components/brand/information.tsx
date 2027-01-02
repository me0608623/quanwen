"use client";

import { useRef, useEffect, useState } from "react";
import { ArrowRight, Copy, Mail, X } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/support-email";
import s from "./home.module.css";
import f from "./intake.module.css";
import { Receipt, Track } from "./intake";

const topics = {
  join: "申請加入券問",
  track: "查詢進度",
  partner: "洽詢企業合作",
  contact: "聯絡券問",
  about: "關於券問",
  terms: "服務條款",
  privacy: "隱私權說明",
};
export type Topic = keyof typeof topics;
export function isTopic(key: string): key is Topic {
  return Object.hasOwn(topics, key);
}
const notes = {
  about: [
    [
      "一份好奇，一份回應。",
      "學生想找人填論文問卷，咖啡店想知道熟客喜歡哪種烘焙度，也有人願意花幾分鐘分享生活經驗。券問把這些人帶到同一個地方。",
    ],
    [
      "發問與回應，同樣重要",
      "發卷者能設定回收目標、查看逐題結果。填答者可以選擇感興趣的主題，掌握進度與審核結果。我們希望雙方都知道自己的時間花在哪裡。",
    ],
    [
      "從一杯咖啡開始",
      "同一份咖啡調查，你可以從兩邊看。試著把「喜歡哪種風味」改成自己想問的問題，再親自填一次，看看這一票如何改變統計結果。",
    ],
  ],
  privacy: [
    [
      "公開展示",
      "咖啡調查的題目與答案只存在目前頁面的記憶體，重新整理就會清除。公開展示不需要登入，答案不會傳送至後端或 AI。網站託管及字型服務會在載入時接收網路連線資訊。",
    ],
    [
      "聯絡和申請",
      "加入申請和企業洽詢會在確認送出後，將信箱與填寫內容加密儲存，供管理員處理需求和聯繫。查詢碼僅能查狀態與更新時間。「聯絡我們」會產生郵件草稿，需自行寄出。請勿提供身分證字號、密碼、金融資訊或真實問卷回覆。",
    ],
    [
      "平台資料",
      "使用電子郵件註冊時會保存信箱與密碼雜湊值。平台會處理會員識別碼、權限、問卷內容、填答草稿、回覆與品質審核紀錄。部分進度與工作階段會留在瀏覽器，服務端也會處理連線資訊。發卷者可查看自己問卷的回覆。共用裝置使用完請登出。",
    ],
    [
      "Google 與 LINE 登入",
      "選擇第三方登入會前往該平台授權。券問使用平台提供的帳號識別碼核對身分，記錄平台名稱、識別碼的雜湊值、綁定、確認及最近登入時間。首次授權會建立免密碼會員。若 Google 能確認信箱歸屬，券問會將該信箱設為已驗證聯絡信箱。LINE 登入不讀取信箱。你可在個人資料補填並驗證聯絡信箱。券問不會依信箱自動合併會員。券問不保存第三方密碼或授權權杖。你可在保留其他登入方式的前提下解除綁定，保留原有問卷和問幣。",
    ],
    [
      "資料管理",
      "如需查詢、更正、停止使用或刪除你提供的資料，請透過下方信箱提出，說明相關用途與日期即可，請勿附上邀請碼。",
    ],
  ],
  terms: [
    [
      "參與範圍",
      "首頁互動展示無須登入。發問卷和填問卷皆須使用會員帳號登入。同一帳號可切換工作區，禁止填寫自己發布的問卷。瀏覽器以 Cookie 保存登入狀態，每次登入最長 12 小時。店家與管理功能須另有授權。",
    ],
    [
      "使用規範",
      "請確認你有權使用問卷內容。問卷內禁止上傳個資，請勿冒用身分、重複領獎或干擾服務。異常紀錄可能需要複核，若有疑問可來信說明。",
    ],
    [
      "問幣與優惠券",
      "目前僅開放無獎勵問卷。體驗中心的試用結果不會計入會員帳戶，平台未開放付款、儲值或提領。",
    ],
    [
      "服務與回饋",
      "平台功能可能調整或短暫中斷。請勿將示範結果作為真實研究或商業決策依據。若發現問題，請提供發生時間與操作步驟，勿附敏感資料。",
    ],
  ],
};
const options = {
  join: ["我想發問卷", "我想填問卷", "我代表店家或企業"],
  partner: [
    "顧客問卷與市場調查",
    "優惠券與到店核銷",
    "品牌推廣合作",
    "其他合作需求",
  ],
  contact: ["操作問題", "填答品質複核", "資料管理", "意見回饋"],
};
type InquiryType = keyof typeof options;
export function draftMail(
  kind: InquiryType,
  role: string,
  company: string,
  message: string,
) {
  const subject = "【券問】" + topics[kind] + "｜" + role;
  const body = [
    "券問團隊您好，",
    "",
    kind === "join"
      ? "我想了解券問的進階使用方式。\n" + role + "。"
      : role,
    company.trim() && "單位名稱：" + company.trim(),
    message.trim(),
  ]
    .filter((x, i) => i === 1 || x)
    .join("\n");
  return {
    href:
      "mailto:" +
      SUPPORT_EMAIL +
      "?subject=" +
      encodeURIComponent(subject) +
      "&body=" +
      encodeURIComponent(body),
    text: subject + "\n\n" + body,
  };
}
function Inquiry({ kind }: { kind: InquiryType }) {
  const [role, choose] = useState<string>(options[kind][0]);
  const [company, name] = useState("");
  const [message, write] = useState("");
  const [email, setEmail] = useState("");
  const [consent, agree] = useState(false);
  const [website, honeypot] = useState("");
  const online = kind !== "contact";
  const [preview, view] = useState(false);
  const [status, say] = useState("");
  const draft = draftMail(kind, role, company, message);
  const isCompany = kind === "partner";
  const join = kind === "join";
  const valid =
    (!online || (consent && email.trim())) &&
    (join || !!message.trim()) &&
    (!isCompany || !!company.trim());
  useEffect(() => {
    document.getElementById("info-title")?.closest("dialog")?.scrollTo?.(0, 0);
  }, [preview]);
  if (online && preview)
    return (
      <Receipt
        fields={{
          kind,
          role,
          company,
          email: email.trim(),
          message,
          website,
          consent,
        }}
        back={() => view(false)}
      />
    );
  return (
    <>
      <p>
        {join
          ? "發問卷或填問卷登入後即可進入平台。若有其他參與需求，請在此說明，送出後請保留查詢碼。"
          : isCompany
            ? "告訴我們你想觸及哪些顧客。我們會和你討論問卷設計、專屬優惠券與回訪成效追蹤。洽詢免費，體驗中心使用示範券。"
            : "請說明想詢問的事項。若是操作問題，可附上時間和操作步驟，請勿提供邀請碼。"}
      </p>
      {preview ? (
        <div className={s.review}>
          <h3>檢查郵件內容</h3>
          <pre>{draft.text}</pre>
          <p>
            尚未寄出。請在郵件程式中確認並寄送，或複製內容自行寄到下方信箱。
          </p>
          <div className={s.row}>
            <button
              className={s.textLink}
              onClick={() => {
                view(false);
                say("");
              }}
            >
              返回修改
            </button>
            <button
              className={s.textLink}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(draft.text);
                  say("已複製郵件內容");
                } catch {
                  say("請選取上方文字，手動複製。");
                }
              }}
            >
              <Copy size={16} />
              複製內容
            </button>
          </div>
          <p role="status">{status}</p>
          <a className={s.cta} href={draft.href}>
            <Mail />
            開啟郵件程式
          </a>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) view(true);
          }}
        >
          {online && (
            <>
              <label>
                聯絡信箱
                <input
                  aria-label="聯絡信箱"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <div hidden>
                <input
                  tabIndex={-1}
                  autoComplete="off"
                  aria-label="留空"
                  value={website}
                  onChange={(e) => honeypot(e.target.value)}
                />
              </div>
            </>
          )}
          {isCompany && (
            <label>
              公司或店家名稱
              <input
                aria-label="公司或店家名稱"
                maxLength={60}
                required
                value={company}
                onChange={(e) => name(e.target.value)}
                placeholder="請輸入單位名稱"
              />
            </label>
          )}
          <label>
            {join ? "參與角色" : "聯絡主題"}
            <select value={role} onChange={(e) => choose(e.target.value)}>
              {options[kind].map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label>
            {join
              ? "想用券問做什麼（選填）"
              : isCompany
                ? "合作需求"
                : "訊息內容"}
            <textarea
              aria-label={
                join
                  ? "想用券問做什麼（選填）"
                  : isCompany
                    ? "合作需求"
                    : "訊息內容"
              }
              maxLength={350}
              rows={3}
              required={!join}
              value={message}
              onChange={(e) => write(e.target.value)}
              placeholder={
                join
                  ? "例如找通勤族填問卷、分享消費經驗"
                  : isCompany
                    ? "例如比較新品口味、了解回訪意願"
                    : "請描述你的問題"
              }
            />
          </label>
          {online ? (
            <>
              <small>
                請勿附上邀請碼、金融資料或真實答卷。相同內容 24
                小時內只需送出一次。
              </small>
              <label className={f.consent}>
                <input
                  aria-label="同意券問保存信箱與填寫內容，僅用於處理本次需求及聯繫。"
                  type="checkbox"
                  required
                  checked={consent}
                  onChange={(e) => agree(e.target.checked)}
                />
                <span>
                  同意券問保存信箱與填寫內容，僅用於處理本次需求及聯繫。可來信要求查詢、更正或刪除。
                </span>
              </label>
            </>
          ) : (
            <small>
              本頁只產生草稿。寄出後將使用你的信箱與內容回覆本次需求。請勿附上個資或真實答卷。
            </small>
          )}
          <button type="submit" className={s.cta} disabled={!valid}>
            {join
              ? "預覽申請內容"
              : isCompany
                ? "預覽合作內容"
                : "預覽郵件內容"}{" "}
            <ArrowRight />
          </button>
          {online && (
            <a href="#track" className={f.lookup}>
              已送出？查詢進度
            </a>
          )}
        </form>
      )}
    </>
  );
}
export function Information({
  topic,
  close,
}: {
  topic: Topic;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const previous = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={s.modal}
      aria-labelledby="info-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2 id="info-title">{topics[topic]}</h2>
          <button aria-label="關閉視窗" onClick={close}>
            <X />
          </button>
        </header>
        {topic === "about" || topic === "privacy" || topic === "terms" ? (
          notes[topic].map(([title, text]) => (
            <div key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))
        ) : topic === "track" ? (
          <Track />
        ) : (
          <Inquiry key={topic} kind={topic} />
        )}
        <address>
          聯絡信箱　<a href={"mailto:" + SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a>
        </address>
      </div>
    </dialog>
  );
}
