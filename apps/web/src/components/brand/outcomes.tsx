"use client";
import { useState, type Dispatch } from "react";
import { Check, Ticket, ArrowRight } from "lucide-react";
import s from "./home.module.css";
import c from "./studio.module.css";

const cohorts = [
  {
    label: "新客",
    counts: [9, 5, 2],
    text: "新客有近三分之一還沒決定是否回訪。下一題可請他們選出最在意的條件。",
  },
  {
    label: "熟客",
    counts: [19, 4, 1],
    text: "熟客中願意回訪的人占多數。可再詢問他們持續光顧的原因，避免只從比例推測。",
  },
];
export function summarize(group: number) {
  const values =
    group === 0
      ? cohorts[0].counts.map((n, i) => n + cohorts[1].counts[i])
      : cohorts[group - 1].counts;
  const total = values.reduce((sum, n) => sum + n, 0);
  return {
    values,
    total,
    shares: values.map((n) => Math.round((n * 1000) / total) / 10),
  };
}
export function Report() {
  const [group, filter] = useState(0);
  const { total, values, shares } = summarize(group);
  const labels = ["全部", "新客", "熟客"];
  const delta = (summarize(2).shares[0] - summarize(1).shares[0]).toFixed(1);
  return (
    <>
      <p className={c.notice}>
        AI 解讀範例 · 使用合成資料與預寫摘要，未連線至模型。
      </p>
      <div className={s.pages}>
        {labels.map((label, i) => (
          <button
            key={label}
            aria-pressed={group === i}
            onClick={() => filter(i)}
          >
            {label}
          </button>
        ))}
      </div>
      <div key={group} className={s.results}>
        <h3>你願意再次光顧嗎？</h3>
        {["願意", "尚未決定", "不願意"].map((label, i) => (
          <div key={i} className={s.stat}>
            <span>{label}</span>
            <b>
              {values[i]} 票 · {shares[i]}%
            </b>
            <div>
              <div style={{ width: shares[i] + "%" }} />
            </div>
          </div>
        ))}
        <p className={c.hint} role="status">
          {labels[group]}共 {total} 份，{values[0]} 人願意再訪，占 {shares[0]}
          %。
          {group
            ? cohorts[group - 1].text
            : "熟客的回訪意願比新客高 " +
              delta +
              " 個百分點。兩組人數不同，建議比較比例。"}
        </p>
        <details>
          <summary>核對計算方式</summary>
          <p>
            {values[0]} ÷ {total} × 100% ≈ {shares[0]}
            %。各比例四捨五入至小數第一位，合計可能略有差異。樣本只供示範，不能推論來店次數造成回訪意願改變。
          </p>
        </details>
      </div>
    </>
  );
}

export const sampleLedger = {
  earned: false,
  issued: false,
  used: [1, 2, 3, 4, 5],
};
type Ledger = typeof sampleLedger;
type Event =
  | { type: "earn" | "exchange" | "reset" }
  | { type: "use"; id: number };
export function ledger(state: Ledger, event: Event): Ledger {
  switch (event.type) {
    case "reset":
      return sampleLedger;
    case "earn":
      return state.earned ? state : { ...state, earned: true };
    case "exchange":
      return !state.earned || state.issued ? state : { ...state, issued: true };
    case "use":
      return !Number.isInteger(event.id) ||
        event.id < 1 ||
        event.id > 20 + Number(state.issued) ||
        state.used.includes(event.id)
        ? state
        : { ...state, used: [...state.used, event.id] };
  }
}
type Props = { state: Ledger; dispatch: Dispatch<Event> };
export function Rewards({ state, dispatch }: Props) {
  const [choice, pick] = useState("");
  const [confirm, ask] = useState(false);
  const used = state.used.includes(21);
  return !state.earned ? (
    <>
      <p className={c.hint}>
        累積問幣，未來可兌換禮券或商品。
        <br />
        先答一題，領 10 問幣，試換一張咖啡升級券。
      </p>
      <fieldset>
        <legend>哪種飲品最讓你期待？</legend>
        {["美式咖啡", "拿鐵", "無咖啡因飲品"].map((name) => (
          <label className={s.choice} key={name}>
            <input
              aria-label={name}
              type="radio"
              name="drink"
              checked={choice === name}
              onChange={() => pick(name)}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <div className={s.row}>
        <button
          className={s.cta}
          disabled={!choice}
          onClick={() => dispatch({ type: "earn" })}
        >
          模擬交卷領問幣
        </button>
      </div>
    </>
  ) : (
    <div className={s.center}>
      <p>模擬餘額</p>
      <strong role="status" className={state.issued ? undefined : s.earned}>
        {state.issued ? 0 : 10} 問幣
      </strong>
      <div className={s.ticket} key={String(state.issued)}>
        <Ticket size={26} />
        咖啡升級券
        <span>{state.issued ? (used ? "已核銷" : "PAPER-21") : "10 問幣"}</span>
      </div>
      {state.issued ? (
        <>
          <p>
            已扣除 10 問幣。
            {used ? "這張券已使用。" : "帶著示範券到店家頁，觀察核銷率變化。"}
          </p>
          <a className={s.cta} href="#merchant">
            查看店家核銷 <ArrowRight />
          </a>
        </>
      ) : confirm ? (
        <div className={s.row}>
          <button onClick={() => ask(false)}>取消</button>
          <button
            className={s.cta}
            onClick={() => dispatch({ type: "exchange" })}
          >
            確認扣除 10 問幣
          </button>
        </div>
      ) : (
        <button className={s.cta} onClick={() => ask(true)}>
          模擬換券
        </button>
      )}
      <small>僅限本頁示範，無法到店使用。</small>
    </div>
  );
}

export function Merchant({ state, dispatch }: Props) {
  const [code, write] = useState("");
  const [message, say] = useState("");
  const [verified, verify] = useState(0);
  const total = 20 + Number(state.issued),
    done = state.used.length;
  const next = Array.from({ length: total }, (_, i) => i + 1).find(
    (id) => !state.used.includes(id),
  );
  const selected = state.issued && !state.used.includes(21) ? 21 : next;
  const suggested = selected
    ? "PAPER-" + String(selected).padStart(2, "0")
    : "";
  function change(v: string) {
    write(v);
    say("");
    verify(0);
  }
  function lookup() {
    const match = /^PAPER-(\d{2})$/.exec(code.trim().toUpperCase());
    const id = Number(match?.[1]);
    if (!id || id > total) {
      say("查無此示範券，請核對券碼。");
      return;
    }
    if (state.used.includes(id)) {
      say("此券已核銷，無法重複使用。");
      return;
    }
    verify(id);
    say("咖啡升級券有效，請確認核銷。");
  }
  return (
    <>
      <p className={c.notice}>
        示範活動 · 原有 20 張券，已使用 5 張。換券與核銷僅影響本頁。
      </p>
      <dl className={c.metrics}>
        {["發券數", "已核銷", "核銷率"].map((label, i) => (
          <div key={i}>
            <dt>{label}</dt>
            <dd key={done + "-" + total}>
              {[total, done, Math.round((done * 1000) / total) / 10 + "%"][i]}
            </dd>
          </div>
        ))}
      </dl>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!verified) lookup();
        }}
      >
        <label className={c.field}>
          示範券碼
          <input
            aria-label="示範券碼"
            maxLength={16}
            value={code}
            autoComplete="off"
            onChange={(e) => change(e.target.value)}
            placeholder="PAPER-06"
          />
        </label>
        <div className={s.row}>
          {suggested ? (
            <button
              type="button"
              className={s.textLink}
              onClick={() => change(suggested)}
            >
              帶入 {suggested}
            </button>
          ) : (
            <small>所有券均已核銷</small>
          )}
          {verified ? (
            <button
              type="button"
              className={s.cta}
              key="confirm"
              onClick={() => {
                dispatch({ type: "use", id: verified });
                verify(0);
                say("已核銷 " + code.trim().toUpperCase() + "，成效已更新。");
              }}
            >
              <Check />
              確認核銷
            </button>
          ) : (
            <button
              key="check"
              disabled={!code.trim()}
              type="submit"
              className={s.cta}
            >
              查驗券碼
            </button>
          )}
        </div>
      </form>
      <p className={c.hint} role="status">
        {message ||
          "帶入一張尚未使用的券，再核對並確認。核銷率為已核銷數除以發券數。"}
      </p>
    </>
  );
}
