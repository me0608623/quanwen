"use client";
import { GrowthStatus, type GrowthData } from "./growth-status";
import { QualityStatus, type QualityData } from "./quality-status";
import { ServiceStatus, type ServiceData } from "./service-status";
import { Inbox } from "./inbox";

import { useEffect, useState, useRef, useSyncExternalStore } from "react";
import { GuestChoices } from "./guest-choices";
import { ArrowRight } from "lucide-react";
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
  const invite = data && "code" in data;
  if (path !== "end") {
    const ready = ensureClosedReady();
    if (signal && path === "access") {
      // Cancel the invitation only. Other components can still need the shared check.
      await new Promise<void>((resolve, reject) => {
        const cancel = () => reject(new Error("已取消等待。"));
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
        ? invite
          ? "邀請碼無效、已停用或已到期，請重新確認。"
          : "使用期限已過或權限已停用，請重新進入平台。"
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
  const [entering, setEntering] = useState<
    "surveyor" | "respondent" | "invite"
  >();
  function enter(guest?: "surveyor" | "respondent") {
    if (busy || entry.current || (!guest && !code.trim())) return;
    const controller = new AbortController();
    entry.current = controller;
    setEntering(guest ?? "invite");
    void act(async () => {
      const user = await call<{ id: string; kind: string }>(
        "access",
        guest ? { guest } : { code: code.trim() },
        controller.signal,
      );
      setToken(user.id, user.id);
      change("");
      location.replace(destination(user.kind));
    }).finally(() => {
      entry.current = null;
      setEntering(undefined);
    });
  }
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
          if (error.message.includes("使用期限")) removeToken();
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
                (seat.label.startsWith("guest-") ? "訪客" : seat.label) +
                "　有效至 " +
                new Date(seat.expires).toLocaleDateString("zh-TW", {
                  timeZone: "Asia/Taipei",
                })
              : "券問串起發問的人與願意分享觀點的人。"}
          </p>
        </header>
        {!seat ? (
          <>
            <GuestChoices busy={busy} enter={enter} />
            <p className="text-center text-sm leading-6">
              選擇身分即可進入，無須註冊。訪客資料限本瀏覽器存取，最長 14 天。
              <br />
              離開平台或清除 Cookie
              後無法找回。請只使用模擬資料，問幣無法購買或提領。
            </p>
            <details className={card + " mx-auto max-w-xl"}>
              <summary className="cursor-pointer">
                已有專屬權限？使用原有憑證
              </summary>
              <form
                className="mt-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  enter();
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
                    {entering === "invite" ? "確認中…" : "進入平台"}
                    <ArrowRight size={17} />
                  </button>
                </div>
              </form>
            </details>
            {connecting && entering && (
              <p role="status" className="mt-3 text-sm leading-6">
                {["checking", "waking", "slow", "limited"].includes(
                  connection,
                ) && entering ? (
                  <>
                    正在連線，連線後會自動繼續。
                    <button
                      type="button"
                      className="ml-2 min-h-11 underline"
                      onClick={() => {
                        if (closedState() !== "ready") entry.current?.abort();
                      }}
                    >
                      取消等待
                    </button>
                  </>
                ) : (
                  "正在進入平台，無須重複操作。"
                )}
              </p>
            )}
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
            {seat.label.startsWith("guest-") && (
              <section className={card}>
                <button
                  className="min-h-11 underline underline-offset-4"
                  disabled={busy}
                  onClick={() =>
                    enter(seat.kind === "surveyor" ? "respondent" : "surveyor")
                  }
                >
                  {seat.kind === "surveyor" ? "切換為填答者" : "切換為發卷者"}
                </button>
                <p className="text-sm">
                  切換身分可保留兩邊的進度。離開平台將清除本機的訪客憑證，無法再取回進度。
                </p>
              </section>
            )}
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
                {overview.growth === null && (
                  <p>媒合與留存資料暫時無法讀取。</p>
                )}
                {overview.growth && (
                  <div className="mb-4">
                    <GrowthStatus data={overview.growth} />
                  </div>
                )}
                {overview.quality === null && <p>審核品質資料暫時無法讀取。</p>}
                {overview.quality && (
                  <div className="mb-4">
                    <QualityStatus data={overview.quality} />
                  </div>
                )}
                {overview.service && (
                  <div className="mb-6">
                    <ServiceStatus data={overview.service} />
                  </div>
                )}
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
