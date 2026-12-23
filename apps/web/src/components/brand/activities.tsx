"use client";
import { useId, useState } from "react";
import {
  ArrowRight,
  Check,
  Plus,
  Trash2,
  Send,
  ArrowLeftRight,
} from "lucide-react";
import s from "./home.module.css";
import c from "./studio.module.css";

function Options({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly string[];
  value: number;
  onChange: (index: number) => void;
}) {
  const groupName = useId();
  return (
    <fieldset>
      <legend>{label}</legend>
      {items.map((name, i) => (
        <label className={s.choice} key={i}>
          <input
            aria-label={name}
            name={groupName}
            type="radio"
            checked={i === value}
            onChange={() => onChange(i)}
          />
          {name}
        </label>
      ))}
    </fieldset>
  );
}
type Question = { text: string; choices: string[] };
const example: Question = {
  text: "你最喜歡的咖啡風味是？",
  choices: [
    "果香明亮（柑橘、莓果）",
    "堅果香氣（杏仁、榛果）",
    "巧克力調（可可、焦糖）",
  ],
};
export function Builder() {
  const [list, set] = useState([example]);
  const [i, select] = useState(0);
  const [mode, view] = useState<"edit" | "answer" | "done">("edit");
  const [answers, save] = useState<number[]>([]);
  const q = list[i];
  const invalid = list.findIndex(
    (item) =>
      !item.text.trim() ||
      item.choices.some((x) => !x.trim()) ||
      new Set(item.choices.map((x) => x.trim())).size !== item.choices.length,
  );
  function update(next: Question) {
    set(list.map((item, index) => (index === i ? next : item)));
    save([]);
  }
  function start() {
    view("answer");
    select(0);
    save([]);
  }
  if (mode === "done")
    return (
      <div className={c.result}>
        <h3>
          <Check />
          收到 1 份模擬回答
        </h3>
        {list.map((item, n) => (
          <p key={n}>
            第 {n + 1} 題　{item.text}
            <br />
            <b>{item.choices[answers[n]]}</b>
          </p>
        ))}
        <div className={s.row}>
          <button onClick={() => view("edit")}>返回編輯</button>
          <button className={s.cta} onClick={start}>
            再填一次
          </button>
        </div>
      </div>
    );
  if (mode === "answer")
    return (
      <div className={s.turn} key={i}>
        <div className={s.progress}>
          <progress aria-label="試填進度" value={i + 1} max={list.length} />
          {i + 1} / {list.length}
        </div>
        <Options
          label={q.text}
          items={q.choices}
          value={answers[i] ?? -1}
          onChange={(n) =>
            save(list.map((_, idx) => (idx === i ? n : (answers[idx] ?? -1))))
          }
        />
        <div className={s.row}>
          <button onClick={() => (i ? select(i - 1) : view("edit"))}>
            {i ? "上一題" : "返回編輯"}
          </button>
          <button
            className={s.cta}
            disabled={!(answers[i] >= 0)}
            onClick={() => (i + 1 < list.length ? select(i + 1) : view("done"))}
          >
            {i + 1 === list.length ? "送出試填" : "下一題"}
            <ArrowRight />
          </button>
        </div>
      </div>
    );
  return (
    <>
      {list.length > 1 && (
        <div className={s.pages}>
          {list.map((_, idx) => (
            <button
              key={idx}
              aria-pressed={i === idx}
              onClick={() => select(idx)}
            >
              第 {idx + 1} 題
            </button>
          ))}
        </div>
      )}
      <label className={c.field}>
        請輸入你的問題
        <input
          aria-label="題目"
          maxLength={64}
          value={q.text}
          onChange={(e) => update({ ...q, text: e.target.value })}
        />
      </label>
      <fieldset className={c.editor}>
        <legend>請設定選項</legend>
        {q.choices.map((v, index) => (
          <div key={index}>
            <input
              aria-label={"選項 " + (index + 1)}
              maxLength={40}
              value={v}
              placeholder={"選項 " + (index + 1)}
              onChange={(e) =>
                update({
                  ...q,
                  choices: q.choices.map((x, k) =>
                    k === index ? e.target.value : x,
                  ),
                })
              }
            />
            {q.choices.length > 2 && (
              <button
                aria-label={"刪除選項 " + (index + 1)}
                onClick={() =>
                  update({
                    ...q,
                    choices: q.choices.filter((_, k) => k !== index),
                  })
                }
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        ))}
      </fieldset>
      <div className={c.inline}>
        {q.choices.length < 5 && (
          <button onClick={() => update({ ...q, choices: [...q.choices, ""] })}>
            <Plus />
            新增選項
          </button>
        )}
        {list.length < 4 && (
          <button
            disabled={invalid !== -1}
            onClick={() => {
              set([...list, { text: "", choices: ["", ""] }]);
              select(list.length);
              save([]);
            }}
          >
            <Plus />
            新增題目
          </button>
        )}
        {list.length > 1 && (
          <button
            onClick={() => {
              set(list.filter((_, n) => n !== i));
              select(Math.max(0, i - 1));
              save([]);
            }}
          >
            <Trash2 />
            刪除此題
          </button>
        )}
      </div>
      {invalid !== -1 && (
        <p role="alert">
          第 {invalid + 1} 題的題目和選項須填寫完整，且選項不可重複。
        </p>
      )}
      <div className={s.row}>
        <small>共 {list.length} 題 · 最多 4 題</small>
        <button disabled={invalid !== -1} className={s.cta} onClick={start}>
          開始試填 <ArrowRight />
        </button>
      </div>
    </>
  );
}

export function Branching() {
  const [visited, choose] = useState(-1);
  const [value, pick] = useState(-1);
  const [step, to] = useState(0);
  const recent = visited === 0;
  const number = recent ? 2 : 3;
  const choices = recent
    ? ["風味與品質", "服務態度", "店內環境"]
    : ["離家更近", "朋友推薦", "新品優惠"];
  const route = "第 1 題 → 第 " + number + " 題";
  return (
    <div key={step} className={s.turn}>
      {step === 0 ? (
        <>
          <Options
            label="最近一個月，你去過這間咖啡店嗎？"
            items={["有，去過", "還沒去過"]}
            value={visited}
            onChange={(v) => {
              choose(v);
              pick(-1);
            }}
          />
          <p className={c.hint} role="status">
            {visited < 0
              ? "選一個答案，觀察後續問題如何改變。"
              : route + "，略過第 " + (recent ? 3 : 2) + " 題"}
          </p>
          <button
            className={s.cta}
            disabled={visited < 0}
            onClick={() => to(1)}
          >
            依條件跳題 <ArrowRight />
          </button>
        </>
      ) : step === 1 ? (
        <>
          <Options
            label={
              "第 " +
              number +
              " 題　" +
              (recent
                ? "上次到店，什麼最讓你滿意？"
                : "什麼會吸引你第一次到店？")
            }
            items={choices}
            value={value}
            onChange={pick}
          />
          <div className={s.row}>
            <button onClick={() => to(0)}>更改第一題</button>
            <button
              className={s.cta}
              disabled={value < 0}
              onClick={() => to(2)}
            >
              確認路徑
            </button>
          </div>
        </>
      ) : (
        <div className={c.result}>
          <h3>{route} → 完成</h3>
          <p>
            你選了「{choices[value]}」。
            {recent
              ? "來過的顧客只回答到店體驗。"
              : "尚未到店的顧客只回答首次到店誘因。"}
          </p>
          <p>略過的第 {recent ? 3 : 2} 題不列入必填或統計分母。</p>
          <button
            className={s.cta}
            onClick={() => {
              choose(1 - visited);
              pick(-1);
              to(0);
            }}
          >
            試另一條路徑
          </button>
        </div>
      )}
    </div>
  );
}

export function Match() {
  const [peer, choose] = useState(-1);
  const [stage, next] = useState(0);
  const [answer, pick] = useState(-1);
  const peers = ["通勤方式調查", "閱讀習慣調查"];
  const opts =
    peer === 0
      ? ["大眾運輸", "開車或騎車", "步行或自行車"]
      : ["紙本書", "電子書", "有聲書"];
  return (
    <div key={stage} className={s.turn}>
      {stage === 0 ? (
        <>
          <p className={c.hint}>
            你的問卷是「咖啡喜好」。挑一份願意互填的問卷，兩位配對對象均為虛構。
          </p>
          <Options
            label="想和誰交換問卷？"
            items={peers}
            value={peer}
            onChange={choose}
          />
          <div className={s.row}>
            <button
              className={s.cta}
              disabled={peer === -1}
              onClick={() => next(1)}
            >
              <ArrowLeftRight />
              模擬配對
            </button>
          </div>
        </>
      ) : stage === 1 ? (
        <>
          <p className={c.hint}>
            已與「{peers[peer]}」配對。兩邊都通過審核後才會解鎖回答。
          </p>
          <Options
            label={
              peer === 0
                ? "你最常用哪種方式通勤？"
                : "你最常選擇哪一種閱讀方式？"
            }
            items={opts}
            value={answer}
            onChange={pick}
          />
          <div className={s.row}>
            <button
              onClick={() => {
                pick(-1);
                next(0);
              }}
            >
              重新選擇
            </button>
            <button
              className={s.cta}
              disabled={answer === -1}
              onClick={() => next(2)}
            >
              送出回答 <Send />
            </button>
          </div>
        </>
      ) : stage === 2 ? (
        <div className={c.result}>
          <h3>等待另一份回答</h3>
          <p>
            你的回答「{opts[answer]}
            」已通過模擬審核。對方還沒交卷，咖啡問卷的回覆仍鎖定。
          </p>
          <button className={s.cta} onClick={() => next(3)}>
            模擬對方完成審核
          </button>
        </div>
      ) : (
        <div className={c.result}>
          <h3>
            <Check />
            互填完成，雙方已解鎖
          </h3>
          <p>對方收到「{opts[answer]}」。你的咖啡喜好問卷也收到 1 份回覆。</p>
          <p>
            對方最喜歡的風味是 <b>{peer === 0 ? "堅果香氣" : "果香明亮"}</b>。
          </p>
          <small>本次配對不會發送邀請，也不會產生問幣交易。</small>
        </div>
      )}
    </div>
  );
}
