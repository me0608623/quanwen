"use client";
import { useState } from "react";
import { stages, type Stage } from "@/lib/brand-inquiries";
type Item = {
  id: string;
  kind: "join" | "partner";
  email: string;
  status: Stage;
  created: string;
  updated: string;
  role: string;
  company: string;
  message: string;
};
type Page = { items: Item[]; more: boolean };
type Call = <T>(path: string, data: object) => Promise<T>;
export function Inbox({ call }: { call: Call }) {
  const [page, set] = useState<Page>();
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  async function load(more = false) {
    if (busy) return;
    wait(true);
    say("");
    try {
      const result = await call<Page>(
        "inbox",
        more ? { before: page?.items.at(-1)?.id } : {},
      );
      set(
        more && page
          ? { items: [...page.items, ...result.items], more: result.more }
          : result,
      );
    } catch {
      say("無法讀取收件匣，請重新整理。");
    } finally {
      wait(false);
    }
  }
  async function update(item: Item, status: Stage) {
    wait(true);
    say("");
    try {
      const result = await call<Pick<Item, "status" | "updated">>("process", {
        id: item.id,
        previous: item.status,
        status,
      });
      set(
        (previous) =>
          previous && {
            ...previous,
            items: previous.items.map((old) =>
              old.id === item.id ? { ...old, ...result } : old,
            ),
          },
      );
      say("進度已更新，申請人可用查詢碼查看。");
    } catch {
      say("更新失敗，請重新整理以確認目前進度。");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="my-6 border-y border-[#d8d7c7] py-5">
      <h2 className="text-xl">加入申請與企業洽詢</h2>
      <p className="my-2 text-sm">
        只有管理員可以查看。更新進度不會寄信或發放邀請碼。
      </p>
      <button
        className="min-h-11 underline"
        disabled={busy}
        onClick={() => void load()}
      >
        {page ? "重新整理收件匣" : "開啟收件匣"}
      </button>
      {page && (
        <button
          className="ml-5 min-h-11 underline"
          disabled={busy}
          onClick={() => {
            set(undefined);
            say("");
          }}
        >
          隱藏資料
        </button>
      )}
      <p role="status">{busy ? "處理中…" : message}</p>
      {page?.items.length === 0 && <p>尚未收到申請。</p>}
      {page?.items.map((item) => (
        <details key={item.id} className="border-t py-3">
          <summary className="cursor-pointer py-2">
            {item.kind === "join" ? "加入申請" : "企業洽詢"} · {item.role} ·{" "}
            {stages[item.status]}{" "}
            <small>{new Date(item.created).toLocaleString("zh-TW")}</small>
          </summary>
          <div className="grid gap-3 break-words p-3 [overflow-wrap:anywhere]">
            {item.company && <strong>{item.company}</strong>}
            <a
              href={
                "mailto:" + encodeURIComponent(item.email).replace("%40", "@")
              }
              className="underline"
            >
              {item.email}
            </a>
            <p className="whitespace-pre-wrap">{item.message}</p>
            <form
              className="flex flex-wrap items-center gap-3"
              key={item.status}
              onSubmit={(e) => {
                e.preventDefault();
                const next = new FormData(e.currentTarget).get("next") as Stage;
                if (!busy && next !== item.status) void update(item, next);
              }}
            >
              <label>
                處理進度{" "}
                <select
                  className="min-h-11 rounded border p-2"
                  name="next"
                  defaultValue={item.status}
                  disabled={busy}
                >
                  {Object.entries(stages).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                disabled={busy}
                className="min-h-11 rounded-full bg-[#193f2c] px-4 text-white"
              >
                更新進度
              </button>
            </form>
          </div>
        </details>
      ))}
      {page?.more && (
        <button
          className="min-h-11 underline"
          disabled={busy}
          onClick={() => void load(true)}
        >
          顯示更多
        </button>
      )}
    </div>
  );
}
