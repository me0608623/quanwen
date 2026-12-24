"use client";
import { GrowthStatus, type GrowthData } from "./growth-status";
import { QualityStatus, type QualityData } from "./quality-status";
import { ServiceStatus, type ServiceData } from "./service-status";
import { Inbox } from "./inbox";

import { useEffect, useState, useRef, useSyncExternalStore } from "react";
import { BookOpen, ClipboardPenLine, ArrowRight } from "lucide-react";
import {
  closedDisconnected,
  closedState,
  ensureClosedReady,
  subscribeClosed,
} from "@/lib/closed-ready";
import { api } from "@/lib/api";
import { Merchant } from "@/components/promotions/merchant";
import { useMyCoupons } from "@/hooks/use-wallet";
import { getToken, removeToken, setToken } from "@/lib/token";

type Seat = {
  kind: string;
  label: string;
  expires: string;
  activated?: string;
  revoked?: string;
};
type Overview = {
  service?: ServiceData;
  quality?: QualityData | null;
  growth?: GrowthData | null;
  seats: Seat[];
  messages: { body: string; label: string; created: string }[];
};
const names: Record<string, string> = {
  surveyor: "發卷者",
  merchant: "店家",
  respondent: "填答者",
  owner: "平台管理員",
};
const button =
  "inline-flex items-center justify-center gap-2 rounded-full bg-[#224b46] text-white px-6 min-h-12 text-sm font-medium hover:bg-[#173832] disabled:opacity-60";
const field =
  "w-full rounded-xl border border-[#c6c8ba] bg-white/80 px-4 py-3 text-base focus:outline-[#224b46]";
const card =
  "rounded-3xl border border-[#d8d7c7] bg-[#fffef9] p-6 sm:p-9 shadow-sm";

const notSent = "連線尚未恢復，這次請求未送出。";

async function call<T>(
  path: string,
  data?: object,
  signal?: AbortSignal,
): Promise<T> {
  const before = getToken();
  if (path !== "end") {
    const ready = ensureClosedReady();
    if (signal && path === "access") {
      // Cancel the invitation only. Other components can still need the shared check.
      await new Promise<void>((resolve, reject) => {
        const cancel = () => reject(new Error("已取消等待，邀請碼未送出。"));
        if (signal.aborted) return cancel();
        signal.addEventListener("abort", cancel, { once: true });
        ready.then(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, reject);
      });
    }
    if (!(await ready)) throw new Error(notSent);
  }
  if (signal?.aborted || before !== getToken()) throw new Error("已取消操作。");
  const res = await fetch("/api/v1/beta/" + path, {
    cache: "no-store",
    signal,
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  }).catch(() => {
    if (!signal?.aborted) closedDisconnected();
    throw new Error("連線中斷，請先確認操作結果。");
  });
  if (res.status >= 500) closedDisconnected();
  if (!res.ok)
    throw new Error(
      res.status === 401
        ? "邀請碼無效、已停用或已到期，請重新確認。"
        : res.status === 429
          ? "操作次數已達上限，請稍後再試。"
          : "暫時無法連線，請稍後再試。",
    );
  return res.json();
}

function destination(kind: string) {
  if (kind === "owner") return "/beta";
  if (kind !== "respondent") return "/dashboard";
  const survey = new URLSearchParams(location.search).get("survey");
  return survey && /^[a-f0-9-]{36}$/.test(survey)
    ? "/tasks/" + survey
    : "/tasks";
}

function Coupons() {
  const { data = [], isError } = useMyCoupons();
  if (isError) return <p>無法取得示範券，請重新整理。</p>;
  return data.length ? (
    <section className={card}>
      <h2 className="text-xl">示範券夾</h2>
      <p className="my-3 text-sm">僅供模擬核銷，無法兌換商品。</p>
      {data.map((c) => (
        <div key={c.id} className="border-t py-3">
          <div className="break-words">
            {c.brandName} · {c.title}
          </div>
          {c.status === "active" &&
          (!c.expiresAt || Date.parse(c.expiresAt) > Date.now()) ? (
            <details>
              <summary className="cursor-pointer py-2">顯示示範券碼</summary>
              <code className="break-all">{c.code}</code>
            </details>
          ) : (
            <p>{c.status === "used" ? "已核銷" : "已到期"}</p>
          )}
        </div>
      ))}
    </section>
  ) : null;
}

export default function Beta() {
  const [seat, setSeat] = useState<Seat>();
  const [overview, setOverview] = useState<Overview>();
  const [notice, notify] = useState("");
  const [busy, wait] = useState(false);
  const entry = useRef<AbortController | null>(null);
  const [entering, setEntering] = useState(false);
  const connection = useSyncExternalStore(
    subscribeClosed,
    closedState,
    () => "idle",
  );
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    if (!busy || seat) return;
    const timer = window.setTimeout(() => setConnecting(true), 2500);
    return () => {
      window.clearTimeout(timer);
      setConnecting(false);
    };
  }, [busy, seat]);
  const [code, change] = useState("");
  const [body, write] = useState("");
  const [balance, setBalance] = useState<number>();
  async function act(fn: () => Promise<void>) {
    notify("");
    wait(true);
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : "請稍後再試。");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    let loaded = false;
    const restore = () => {
      if (controller.signal.aborted || loading || loaded || !getToken()) return;
      loading = true;
      void act(async () => {
        const user = await call<Seat>(
          "session",
          undefined,
          controller.signal,
        ).catch((error) => {
          if (error.message.includes("邀請碼")) removeToken();
          throw error;
        });
        setSeat(user);
        if (user.kind === "owner")
          setOverview(
            await call<Overview>("overview", undefined, controller.signal),
          );
        else {
          const wallet = await api.get("/wallet", {
            signal: controller.signal,
          });
          setBalance(wallet.data.cashBalance);
        }
        loaded = true;
      }).finally(() => {
        loading = false;
      });
    };
    restore();
    const unsubscribe = subscribeClosed(() => {
      if (closedState() === "ready") {
        notify((old) =>
          old === notSent ? "已恢復連線，先前操作未送出，請重新確認。" : old,
        );
        restore();
      }
    });
    return () => {
      unsubscribe();
      controller.abort();
      entry.current?.abort();
    };
  }, []);
  if (process.env.NEXT_PUBLIC_CLOSED_BETA !== "1")
    return <a href="/">返回首頁</a>;
  return (
    <main className="min-h-screen bg-[#f8f6ee] px-5 py-9 text-[#233f3b] sm:py-16">
      <div className="mx-auto max-w-4xl space-y-7">
        <header className="text-center">
          <p className="text-xs tracking-[0.28em] text-[#8d513c]">
            QUANWEN　/　問卷媒合平台
          </p>
          <h1 className="my-5 font-serif text-3xl leading-snug sm:text-5xl">
            {seat ? "使用者中心" : "一份好奇，一份回應。"}
          </h1>
          <p className="text-sm leading-7">
            {seat
              ? names[seat.kind] +
                " · " +
                seat.label +
                "　有效至 " +
                new Date(seat.expires).toLocaleDateString("zh-TW", {
                  timeZone: "Asia/Taipei",
                })
              : "券問串起發問的人與願意分享觀點的人。"}
          </p>
        </header>
        {!seat ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <section className="rounded-2xl bg-[#f5e3d7] p-6 text-[#7b432e] sm:rounded-l-[3rem] sm:p-9">
                <BookOpen aria-hidden size={30} strokeWidth={1.3} />
                <h2 className="my-3 font-serif text-2xl">我想發問卷</h2>
                <p className="leading-7">
                  從第一道題開始，設定回收目標、發放模擬問幣，看看填答者怎麼想。
                </p>
              </section>
              <section className="rounded-2xl bg-[#dceae2] p-6 sm:rounded-r-[3rem] sm:p-9">
                <ClipboardPenLine aria-hidden size={30} strokeWidth={1.3} />
                <h2 className="my-3 font-serif text-2xl">我想填問卷</h2>
                <p className="leading-7">
                  挑選感興趣的主題，隨時暫停續答，完成後追蹤審核與問幣紀錄。
                </p>
              </section>
            </div>
            <section className={card + " mx-auto max-w-xl"}>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (busy || entry.current || !code.trim()) return;
                    const controller = new AbortController();
                    entry.current = controller;
                    setEntering(true);
                    void act(async () => {
                      const user = await call<{ id: string; kind: string }>(
                        "access",
                        { code: code.trim() },
                        controller.signal,
                      );
                      setToken(user.id, user.id);
                      change("");
                      location.replace(destination(user.kind));
                    }).finally(() => {
                      entry.current = null;
                      setEntering(false);
                    });
                  }}
                >
                  <label className="font-semibold" htmlFor="code">
                    專屬邀請碼
                  </label>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                    <input
                      id="code"
                      readOnly={busy}
                      required
                      maxLength={64}
                      type="password"
                      autoComplete="off"
                      value={code}
                      onChange={(e) => change(e.target.value)}
                      className={field + " min-w-0"}
                      placeholder="請貼上你的邀請碼"
                    />
                    <button
                      disabled={busy || !code.trim()}
                      className={button + " shrink-0"}
                    >
                      {busy ? "確認中…" : "進入平台"}
                      <ArrowRight size={17} />
                    </button>
                  </div>
                  {connecting && (
                    <p role="status" className="mt-3 text-sm leading-6">
                      {["checking", "waking", "slow", "limited"].includes(
                        connection,
                      ) && entering ? (
                        <>
                          邀請碼尚未送出，連線後會自動確認。
                          <button
                            type="button"
                            className="ml-2 min-h-11 underline"
                            onClick={() => {
                              if (closedState() !== "ready")
                                entry.current?.abort();
                            }}
                          >
                            取消等待
                          </button>
                        </>
                      ) : (
                        "正在確認邀請碼，無須重複送出。"
                      )}
                    </p>
                  )}
                </form>
              <p className="mt-4 text-sm leading-6">
                邀請資格為期 14
                天。跨裝置請使用同一組邀請碼，請勿轉傳。請只用模擬資料，勿輸入個資。模擬問幣無法購買、提領或折抵。
              </p>
            </section>
          </>
        ) : (
          <>
            <section
              className={
                card + " flex flex-wrap items-center justify-between gap-4"
              }
            >
              {seat.kind !== "owner" && (
                <a href={destination(seat.kind)} className={button}>
                  {seat.kind === "respondent" ? "前往填答" : "管理問卷"}
                  <ArrowRight size={17} />
                </a>
              )}
              {typeof balance === "number" && (
                <span>可用 {balance.toLocaleString("zh-TW")} 模擬問幣</span>
              )}
              <button
                className="min-h-11 underline underline-offset-4"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await call("end", {});
                    removeToken();
                    location.replace("/beta");
                  })
                }
              >
                離開平台
              </button>
            </section>
            {seat.kind === "respondent" && <Coupons />}
            {seat.kind === "merchant" && (
              <section className={card}>
                <p className="mb-4">
                  此處僅供模擬核銷，所有示範券均無兌換價值。
                </p>
                <Merchant id={seat.label} />
              </section>
            )}
            {overview ? (
              <section className={card}>
                {overview.growth === null && <p>媒合與留存資料暫時無法讀取。</p>}
                {overview.growth && <div className="mb-4"><GrowthStatus data={overview.growth} /></div>}
                {overview.quality === null && <p>審核品質資料暫時無法讀取。</p>}
                {overview.quality && <div className="mb-4"><QualityStatus data={overview.quality} /></div>}
                {overview.service && <div className="mb-6"><ServiceStatus data={overview.service} /></div>}
                <h2 className="mb-4 text-xl">
                  已啟用{" "}
                  {
                    overview.seats.filter((s) => s.activated && !s.revoked)
                      .length
                  }{" "}
                  / {overview.seats.length} 席
                </h2>
                <details>
                  <summary className="cursor-pointer">
                    管理席次與停用邀請
                  </summary>
                  {overview.seats.map((s) => (
                    <div
                      key={s.label}
                      className="flex min-h-12 items-center justify-between border-b text-sm"
                    >
                      <span>{s.label}</span>
                      <span>
                        {s.revoked
                          ? "已停用"
                          : s.activated
                            ? "已啟用"
                            : "待啟用"}
                      </span>
                      {!s.revoked && (
                        <button
                          disabled={busy}
                          className="min-h-11 text-[#963b2d]"
                          onClick={() => {
                            if (
                              confirm(
                                "停用 " +
                                  s.label +
                                  " 後，所有裝置將失去存取權。確定停用？",
                              )
                            )
                              void act(async () => {
                                await call("revoke", { label: s.label });
                                setOverview(await call<Overview>("overview"));
                              });
                          }}
                        >
                          停用
                        </button>
                      )}
                    </div>
                  ))}
                </details>
                <Inbox call={call} />
                <h2 className="my-5 text-xl">最新回饋</h2>
                {overview.messages.length === 0 && <p>還沒有回饋</p>}
                {overview.messages.map((m) => (
                  <p key={m.created} className="mb-3 break-all">
                    {m.label} · {new Date(m.created).toLocaleString("zh-TW")}
                    <br />
                    {m.body}
                  </p>
                ))}
              </section>
            ) : seat.kind === "owner" ? (
              <p role="status">正在讀取管理資料。</p>
            ) : (
              <form
                className={card}
                onSubmit={(event) => {
                  event.preventDefault();
                  void act(async () => {
                    await call("feedback", { body });
                    write("");
                    notify("回饋已送出，謝謝你的參與。");
                  });
                }}
              >
                <label htmlFor="feedback" className="text-xl">
                  分享使用心得
                </label>
                <p className="my-3 text-sm">
                  管理員會看到你的席次編號。請勿填入個資、邀請碼或真實答卷。
                </p>
                <textarea
                  id="feedback"
                  rows={4}
                  className={field}
                  value={body}
                  maxLength={600}
                  onChange={(e) => write(e.target.value)}
                  required
                />
                <button
                  disabled={busy || !body.trim()}
                  className={button + " mt-3"}
                >
                  送出回饋
                </button>
              </form>
            )}
          </>
        )}
        {notice && (
          <p role="status" className="text-center font-medium text-[#81452e]">
            {notice}
          </p>
        )}
      </div>
    </main>
  );
}
