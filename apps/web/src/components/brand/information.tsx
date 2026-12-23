"use client";

import { useRef, useEffect, useState } from "react";
import { ArrowRight, Copy, Mail, X } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/support-email";
import s from "./home.module.css";

const topics = {
  join: "申請邀請制封測",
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
      "第一期邀請制封測",
      "我們正在測試問卷回收、填答體驗和模擬獎勵。沒有邀請碼也可以試玩首頁的咖啡調查。",
    ],
  ],
  privacy: [
    [
      "公開展示",
      "咖啡調查的題目與答案只存在目前頁面的記憶體，重新整理就會清除。公開展示不需要登入，答案不會傳送至後端或 AI。網站託管及字型服務會在載入時接收網路連線資訊。",
    ],
    [
      "聯絡和申請",
      "表單只在本頁產生郵件草稿。你自行寄出後，我們會收到寄件信箱及你填入的內容，用於聯繫、安排封測或回應需求。請勿提供身分證字號、密碼、金融資訊或真實問卷回覆。",
    ],
    [
      "封測資料",
      "封測服務會處理邀請資格、問卷內容、填答草稿與結果、回饋、審核及模擬問幣紀錄。部分進度與工作階段會留在瀏覽器，服務端也會處理連線資訊。發卷者可查看自己問卷的回覆。測試時請只使用虛構資料。共用裝置使用完請退出封測。",
    ],
    [
      "資料管理",
      "如需查詢、更正、停止使用或刪除你提供的資料，請透過下方信箱提出，說明相關用途與日期即可，請勿附上邀請碼。",
    ],
  ],
  terms: [
    [
      "參與範圍",
      "本站目前提供免登入展示及邀請制測試。第一期封測為期 14 天，名額依實際邀請為準。寄出申請不代表已取得資格。請勿轉傳、出售或共用專屬邀請碼。",
    ],
    [
      "使用規範",
      "只可使用模擬資料及有權使用的內容。禁止上傳個資、冒用身分、重複領獎或干擾服務。異常紀錄可能需要複核，若有疑問可來信說明。",
    ],
    [
      "測試獎勵",
      "不開放真實交易。封測問幣及優惠券均為模擬用途，無現金價值，不得購買、提領、轉售或折抵商品。",
    ],
    [
      "服務與回饋",
      "測試功能可能調整或短暫中斷。請勿將測試結果作為真實研究或商業決策依據。若發現問題，請提供發生時間與操作步驟，勿附敏感資料。",
    ],
  ],
};
const options = {
  join: ["我想發問卷", "我想填問卷", "我想測試店家功能"],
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
      ? "我想申請參加券問封測，參與角色為「" + role + "」。"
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
          ? "第一期為期 14 天，採邀請制。請選擇想體驗的角色，團隊將透過你的寄件信箱聯絡。名額以收到邀請碼為準。"
          : isCompany
            ? "告訴我們你的店家與想了解的問題。現階段提供模擬問卷及核銷測試，洽詢不會產生費用。"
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
              ? "想體驗的功能（選填）"
              : isCompany
                ? "合作需求"
                : "訊息內容"}
            <textarea
              aria-label={
                join
                  ? "想體驗的功能（選填）"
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
                  ? "例如編輯跳題、試填問卷"
                  : isCompany
                    ? "例如測試新品口味、了解回訪意願"
                    : "請描述你的問題"
              }
            />
          </label>
          <small>
            本頁只產生草稿。寄出後將使用你的信箱與內容回覆本次需求。請勿附上個資或真實答卷。
          </small>
          <button type="submit" className={s.cta} disabled={!valid}>
            預覽申請內容 <ArrowRight />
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
