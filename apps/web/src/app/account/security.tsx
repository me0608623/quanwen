import { useState, useRef, type FormEvent } from "react";
import { MonitorSmartphone, ShieldCheck } from "lucide-react";
import { getToken, removeToken } from "@/lib/token";
import { accountRequest, getAccount, type Account } from "../auth/_components/account-request";
import s from "./account.module.css";

export function Security({ user }: { user: Account }) {
  const [list, set] = useState(user.sessions ?? []);
  const [info, report] = useState("");
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  async function act(action: string, extra: Record<string, string> = {}) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    report("");
    try {
      const status = await accountRequest("security", { id: user.id, action, ...extra });
      if (status === 401) {
        location.replace("/auth/login?expired=1");
        return;
      }
      if (status === 429) return report("操作過於頻繁，請稍等一分鐘。");
      if (status === 403) return report(user.passwordless ? "請先在登入方式區再次確認身分。" : "目前密碼不正確。");
      if (status === 409)
        return report(
          action === "deactivate" ? "請先處理審核中或尚未結束的問卷。" : "登入狀態已變更，請重新整理。",
        );
      if (status !== 200)
        return report(
          status === 400 ? "請確認新密碼與原密碼不同，且符合長度限制。" : "無法確認結果，請重新整理。",
        );
      if (action === "revoke" || action === "ack") {
        const current = await getAccount();
        if (!current || current.id !== user.id) return location.reload();
        set(current.sessions);
        return report(action === "ack" ? "已確認登入紀錄。" : "該裝置已登出。");
      }
      if (getToken() === user.id) {
        removeToken();
        await fetch("/api/v1/beta/end", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
      }
      location.replace("/auth/login");
    } catch {
      report("連線中斷，請重新整理後確認。");
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const password = String(values.get("password"));
    if (values.has("nextPassword")) {
      const nextPassword = String(values.get("nextPassword"));
      if (nextPassword !== values.get("repeat")) return report("兩次新密碼輸入不一致。");
      if ([...nextPassword].length < 15 || new TextEncoder().encode(nextPassword).length > 72)
        return report("新密碼至少 15 個字元，最多 72 位元組。");
      void act("password", { password, nextPassword });
    } else if (confirm("確定停用帳號？所有裝置會登出，需經人工複核才能恢復。"))
      void act("deactivate", user.passwordless ? {} : { password });
  }
  return (
    <div id="devices" className={s.security} aria-busy={busy}>
      <h2>
        <MonitorSmartphone size={22} />
        登入紀錄
      </h2>
      <p>最多顯示 30 筆紀錄，優先列出仍登入的裝置。若有不認識的裝置，請登出所有裝置並檢查{user.passwordless ? "已綁定帳號的安全設定" : "會員密碼"}。</p>
      <ul>
        {list.map((item) => (
          <li key={item.id}>
            <div>
              <b>{item.device}</b>
              {item.warning && item.active && <em>新環境</em>}
              <time dateTime={item.created}>{new Date(item.created).toLocaleString("zh-TW")}</time>
            </div>
            {item.current ? (
              <strong>目前裝置</strong>
            ) : item.active ? (
              <button disabled={busy} onClick={() => act("revoke", { target: item.id })}>
                登出此裝置
              </button>
            ) : (
              <span>已登出</span>
            )}
          </li>
        ))}
      </ul>
      {list.some((x) => x.warning && x.active) && (
        <button
          disabled={busy}
          onClick={() =>
            act("ack", {
              target: list
                .filter((x) => x.active && x.warning)
                .map((x) => x.id)
                .join(","),
            })
          }
        >
          確認以上登入
        </button>
      )}
      <button
        disabled={busy}
        onClick={() => {
          if (confirm("包含目前的裝置也會登出，確定繼續？")) void act("logout-all");
        }}
      >
        登出所有裝置
      </button>
      <h2>
        <ShieldCheck size={22} />
        帳號管理
      </h2>
      {!user.passwordless && <details>
        <summary>變更密碼</summary>
        <form onSubmit={submit}>
          <label>
            目前密碼
            <input
              aria-label="目前密碼"
              type="password"
              name="password"
              required
              autoComplete="current-password"
            />
          </label>
          <label>
            新密碼
            <input
              aria-label="新密碼"
              type="password"
              name="nextPassword"
              required
              autoComplete="new-password"
            />
          </label>
          <label>
            再次輸入新密碼
            <input
              aria-label="再次輸入新密碼"
              type="password"
              name="repeat"
              required
              autoComplete="new-password"
            />
          </label>
          <p>至少 15 個字元，最多 72 位元組。變更後需重新登入。</p>
          <button disabled={busy}>更新密碼並登出</button>
        </form>
      </details>}
      <details>
        <summary>停用帳號</summary>
        <form onSubmit={submit}>
          <p>既有問卷、填答與帳務紀錄會保留。停用後需經人工複核才能恢復。</p>
          {user.passwordless ? <p>請先在「登入方式」再次確認身分，並於 5 分鐘內申請停用。</p> : <label>
            輸入目前密碼
            <input
              aria-label="輸入目前密碼"
              type="password"
              name="password"
              required
              autoComplete="current-password"
            />
          </label>}
          <button disabled={busy}>申請停用</button>
        </form>
      </details>
      <div role="status">{info}</div>
    </div>
  );
}
