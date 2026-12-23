"use client";

import { useRef, useEffect, useState } from "react";
import { ArrowRight, Copy, Mail, X } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/support-email";
import s from "./home.module.css";

const topics = {
  join: "申請加入券問",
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
      "表單只在本頁產生郵件草稿。你自行寄出後，我們會收到寄件信箱及你填入的內容，用於聯繫、處理加入申請或回應需求。請勿提供身分證字號、密碼、金融資訊或真實問卷回覆。",
    ],
    [
      "平台資料",
      "平台會處理邀請資格、問卷內容、填答草稿與結果、回饋、審核及模擬問幣紀錄。部分進度與工作階段會留在瀏覽器，服務端也會處理連線資訊。發卷者可查看自己問卷的回覆。目前請只使用模擬資料。共用裝置使用完請登出。",
    ],
    [
      "資料管理",
      "如需查詢、更正、停止使用或刪除你提供的資料，請透過下方信箱提出，說明相關用途與日期即可，請勿附上邀請碼。",
    ],
  ],
  terms: [
    [
      "參與範圍",
      "首頁互動展示無須登入。進入平台需使用專屬邀請碼，邀請資格為期 14 天，實際期限以使用者中心顯示為準。寄出申請不代表已取得資格。請勿轉傳、出售或共用專屬邀請碼。",
    ],
    [
      "使用規範",
      "只可使用模擬資料及有權使用的內容。禁止上傳個資、冒用身分、重複領獎或干擾服務。異常紀錄可能需要複核，若有疑問可來信說明。",
    ],
    [
      "問幣與優惠券",
      "目前不開放真實交易。問幣及優惠券均為模擬用途，無現金價值，不得購買、提領、轉售或折抵商品。",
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
      ? "我想申請加入券問，取得平台邀請碼。\n" + role + "。"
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
  const [preview, view] = useState(false);
  const [status, say] = useState("");
  const draft = draftMail(kind, role, company, message);
  const isCompany = kind === "partner";
  const join = kind === "join";
  const valid = (join || !!message.trim()) && (!isCompany || !!company.trim());
  return (
    <>
      <p>
        {join
          ? "想找到研究對象，還是分享自己的生活經驗？請選擇參與方式，寄出申請後，我們會透過你的寄件信箱聯絡。取得邀請碼後即可進入平台。"
          : isCompany
            ? "告訴我們你的店家與想了解的問題。我們會和你討論問卷設計、發券與成效追蹤方式。核銷僅供模擬，洽詢不會產生費用。"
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
          <small>
            本頁只產生草稿。寄出後將使用你的信箱與內容回覆本次需求。請勿附上個資或真實答卷。
          </small>
          <button type="submit" className={s.cta} disabled={!valid}>
            {join ? "預覽申請內容" : "預覽郵件內容"} <ArrowRight />
          </button>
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
