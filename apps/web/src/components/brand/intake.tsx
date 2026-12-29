"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Copy, Check } from "lucide-react";
import { ensureClosedReady, closedDisconnected } from "@/lib/closed-ready";
import { directions, stages, type Stage } from "@/lib/brand-inquiries";
import { Mark } from "./mark";
import s from "./home.module.css";
import f from "./intake.module.css";

type Fields = {
  kind: "partner" | "join";
  role: string;
  message: string;
  company: string;
  email: string;
  website: string;
  consent: boolean;
};
type State = { status: Stage; updated: string };
const format = (code: string) =>
  code
    .toUpperCase()
    .match(/.{1,8}/g)
    ?.join("-");
const errors: Record<number, string> = {
  400: "請返回檢查填寫內容及聯絡信箱。",
  404: "查無進度。請核對查詢碼是否完整。",
  409: "內容可能已送出，請以原查詢碼確認。若遺失，請從原信箱聯絡我們。",
  429: "送件或查詢次數已達上限，請稍後再試。相同信箱每天最多送出 5 件。",
};
function useRequest() {
  const [uncertain, mark] = useState(false);
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const lock = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      lock.current?.abort();
    },
    [],
  );
  async function send(code: string, data?: Fields) {
    if (lock.current) return;
    const controller = new AbortController();
    lock.current = controller;
    wait(true);
    mark(false);
    warn("");
    let timer: number | undefined;
    try {
      if (!(await ensureClosedReady()) || controller.signal.aborted)
        throw Error();
      timer = window.setTimeout(() => controller.abort(), 30000);
      const result = await fetch(
        "/api/v1/beta/" + (data ? "inquiries" : "progress"),
        {
          method: "POST",
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...data, code }),
        },
      );
      if (!result.ok && errors[result.status]) {
        warn(errors[result.status]);
        return;
      }
      if (!result.ok) throw Error();
      const reply = await result.json();
      if (data && reply?.received === true) return true;
      if (
        !data &&
        typeof reply?.status === "string" &&
        Object.hasOwn(stages, reply.status) &&
        typeof reply.updated === "string" &&
        Number.isFinite(Date.parse(reply.updated))
      )
        return reply as State;
      throw Error();
    } catch {
      mark(true);
      closedDisconnected();
      warn(
        data
          ? "尚未確認收件。請保留查詢碼，稍後查詢或在這裡重試，重試不會新增同一筆申請。"
          : "暫時無法查詢，請確認網路後再試。",
      );
    } finally {
      clearTimeout(timer);
      lock.current = null;
      wait(false);
    }
  }
  return { send, busy, error, uncertain };
}

export function Receipt({
  fields,
  back,
}: {
  fields: Fields;
  back: () => void;
}) {
  const [code] = useState(() => crypto.randomUUID().replaceAll("-", ""));
  const { busy, error, send, uncertain } = useRequest();
  const [done, finish] = useState(false),
    [copied, notify] = useState("");
  const [tracking, track] = useState(false);
  const join = fields.kind === "join";
  return (
    <div className={f.receipt}>
      {done ? (
        <div role="status">
          <Mark animate size={46} />
          <h3>{join ? "申請已收件" : "合作洽詢已收件"}</h3>
          <p>
            {join
              ? "團隊會用你提供的信箱聯絡。發問卷與填問卷登入後即可進入平台。"
              : "團隊會透過聯絡信箱與你討論需求。洽詢不會產生費用。"}
          </p>
        </div>
      ) : (
        <>
          <h3>確認送出內容</h3>
          <div className={f.summary}>
            <strong>{fields.role}</strong>
            {fields.company && <p>{fields.company}</p>}
            <p>{fields.email}</p>
            <p>{fields.message}</p>
          </div>
        </>
      )}
      {(done || uncertain) && (
        <div className={f.slip}>
          <p>{done ? "專屬查詢碼" : "待確認的查詢碼"}</p>
          <code>{format(code)}</code>
          <button
            className={s.textLink}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(format(code)!);
                notify("已複製查詢碼");
              } catch {
                notify("請選取上方查詢碼手動複製");
              }
            }}
          >
            <Copy size={16} />
            複製查詢碼
          </button>
          <small role="status">{copied}</small>
          <p>請自行保存，關閉後無法找回。此碼只能查進度，不能登入平台。</p>
        </div>
      )}
      {error && (
        <p className={f.error} role="alert">
          {error}
          <a className={f.lookup} href="#track">
            使用原查詢碼查詢
          </a>
        </p>
      )}
      {done ? (
        tracking ? (
          <Track initial={format(code)} />
        ) : (
          <button className={s.cta} onClick={() => track(true)}>
            查詢進度 <ArrowRight size={17} />
          </button>
        )
      ) : (
        <>
          <button className={s.textLink} disabled={busy} onClick={back}>
            返回修改
          </button>
          <button
            className={s.cta}
            disabled={busy}
            onClick={async () => {
              if ((await send(code, fields)) === true) finish(true);
            }}
          >
            {busy
              ? "正在連線，請稍候…"
              : error
                ? "重新送出"
                : join
                  ? "確認送出申請"
                  : "確認送出洽詢"}
            <Check size={17} />
          </button>
        </>
      )}
    </div>
  );
}
export function Track({ initial = "" }: { initial?: string }) {
  const [code, change] = useState(initial),
    [result, show] = useState<State>();
  const { busy, error, send } = useRequest();
  const value = code.toLowerCase().replace(/[-\s]/g, "");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        show(undefined);
        if (!/^[0-9a-f]{32}$/.test(value)) return;
        const reply = await send(value);
        if (reply && reply !== true) show(reply);
      }}
    >
      <p>加入申請與企業洽詢都可以在這裡查詢。請勿輸入邀請碼。</p>
      <label>
        專屬查詢碼
        <input
          autoComplete="off"
          aria-label="專屬查詢碼"
          placeholder="32 位英數字，可含連字號"
          maxLength={48}
          value={code}
          spellCheck={false}
          disabled={busy}
          onChange={(e) => {
            change(e.target.value);
            show(undefined);
          }}
          required
        />
      </label>
      <button
        className={s.cta}
        disabled={busy || !/^[0-9a-f]{32}$/.test(value)}
      >
        {busy ? "正在查詢…" : "查詢進度"}
        <ArrowRight size={17} />
      </button>
      {error && (
        <p role="alert" className={f.error}>
          {error}
          <a className={f.lookup} href="#track">
            使用原查詢碼查詢
          </a>
        </p>
      )}
      {result && (
        <div role="status" className={f.summary}>
          <strong>{stages[result.status]}</strong>
          <p>{directions[result.status]}</p>
          <small>
            更新時間　{new Date(result.updated).toLocaleString("zh-TW")}
          </small>
        </div>
      )}
      <small>若遺失查詢碼，請用原申請信箱聯絡團隊，並提供送件日期。</small>
    </form>
  );
}
