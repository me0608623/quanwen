"use client";
import { useState, useReducer, useLayoutEffect } from "react";
import {
  ArrowRight,
  Coffee,
  GitBranch,
  ArrowLeftRight,
  ChartNoAxesCombined,
  Ticket,
  Store,
  RotateCcw,
} from "lucide-react";
import { BrandFrame } from "./frame";
import { Builder, Branching, Match } from "./activities";
import { ledger, sampleLedger, Merchant, Report, Rewards } from "./outcomes";
import { demoIds, demos, type Demo } from "./catalog";
import { isTopic } from "./information";
import s from "./home.module.css";
import c from "./studio.module.css";

const pages = {
  build: [Coffee, "咖啡小調查"],
  logic: [GitBranch, "回訪意願調查"],
  match: [ArrowLeftRight, "交換一份回答"],
  report: [ChartNoAxesCombined, "咖啡店回訪報告"],
  rewards: [Ticket, "我的問幣與券夾"],
  merchant: [Store, "咖啡店核銷紀錄"],
} as const;
export function Studio() {
  const [active, select] = useState<Demo | null>(null);
  const [epoch, reset] = useState<Partial<Record<Demo, number>>>({});
  const group = (id: Demo) => (id === "merchant" ? "rewards" : id);
  const [state, dispatch] = useReducer(ledger, sampleLedger);
  const [confirm, ask] = useState(false);
  const [Icon, title] = pages[active ?? "build"];
  useLayoutEffect(() => {
    function read() {
      const key = window.location.hash.slice(1);
      if (isTopic(key)) {
        select((previous) => previous ?? "build");
        return;
      }
      select(demoIds.find((id) => id === key) ?? "build");
      ask(false);
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const panels = {
    build: <Builder />,
    logic: <Branching />,
    match: <Match />,
    report: <Report />,
    rewards: <Rewards state={state} dispatch={dispatch} />,
    merchant: <Merchant state={state} dispatch={dispatch} />,
  };
  return (
    <BrandFrame section="experience">
      <section className={c.studio} aria-label="免登入體驗">
        <div className={c.directory}>
          <h1>互動體驗中心</h1>
          <p>選一個情境，親手試試券問的功能。</p>
          <nav aria-label="體驗項目">
            {demoIds.map((id, i) => (
              <a
                key={id}
                href={"#" + id}
                aria-current={active === id ? "step" : undefined}
                onClick={() => {
                  select(id);
                  ask(false);
                }}
              >
                <span>0{i + 1}</span>
                {demos[id]}
                <ArrowRight size={21} />
              </a>
            ))}
          </nav>
          <small>
            免登入 · 所有操作皆為模擬，資料只留在本頁，重新整理即清除。
          </small>
        </div>
        {active === null ? (
          <div className={s.book} aria-busy="true">
            <div className={c.opening}>
              <Coffee size={34} strokeWidth={1.4} />
              正在展開體驗頁…
            </div>
          </div>
        ) : (
          <div className={s.book}>
            <header className={c.heading}>
              <Icon strokeWidth={1.4} aria-hidden />
              <h2 aria-live="polite">{title}</h2>
              <button
                className={s.reset}
                aria-label="重設體驗"
                onClick={() => ask((v) => !v)}
              >
                <RotateCcw size={16} />
                重設
              </button>
            </header>
            {confirm && (
              <div className={c.confirm} role="group" aria-label="確認重設">
                <p>
                  {["merchant", "rewards"].includes(active)
                    ? "重設將同時清除模擬問幣、已換券和核銷紀錄。"
                    : "要重設目前的體驗嗎？"}
                </p>
                <div className={s.row}>
                  <button onClick={() => ask(false)}>取消</button>
                  <button
                    className={s.cta}
                    onClick={() => {
                      if (active === "merchant" || active === "rewards")
                        dispatch({ type: "reset" });
                      reset((old) => ({
                        ...old,
                        [group(active)]: (old[group(active)] ?? 0) + 1,
                      }));
                      ask(false);
                    }}
                  >
                    確認重設
                  </button>
                </div>
              </div>
            )}
            {demoIds.map((id) => (
              <div key={id} hidden={id !== active || confirm}>
                <div className={s.turn} key={epoch[group(id)] ?? 0}>
                  {panels[id]}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </BrandFrame>
  );
}
