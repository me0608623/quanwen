"use client";

import { useState } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Coffee,
  RotateCcw,
  Check,
  Ticket,
} from "lucide-react";
import s from "./home.module.css";

const stages = {
  edit: "設計題目",
  fill: "體驗填答",
  stats: "查看統計",
  gift: "問幣換券",
};
export type Stage = keyof typeof stages;
type Question = { text: string; options: string[] };
const sample = [
  {
    text: "你最喜歡哪種咖啡風味？",
    options: [
      "果香明亮（柑橘、莓果）",
      "堅果香氣（杏仁、榛果）",
      "巧克力調（可可、焦糖）",
      "其他風味",
    ],
  },
  {
    text: "你通常什麼時候喝咖啡？",
    options: ["早晨出門前", "上午工作時", "午餐後", "傍晚或夜間"],
  },
  {
    text: "你最常在哪裡買咖啡？",
    options: ["獨立咖啡店", "連鎖咖啡店", "便利商店", "自己沖煮"],
  },
  {
    text: "選購咖啡時，你最重視什麼？",
    options: ["風味與品質", "價格", "購買便利性", "店內氛圍"],
  },
];
const counts = [
  [8, 6, 4, 2],
  [5, 9, 4, 2],
  [6, 4, 7, 3],
  [9, 5, 4, 2],
];
const stagesCopy = {
  edit: "改寫範本的題目與選項，再從填答者的角度看看問卷。",
  fill: "用四個簡單的問題，體驗從填答到收到回饋的過程。",
  stats: "看每題的選項分布，再加入自己的回答，比較結果的變化。",
  gift: "完成問卷後，試著用模擬問幣換一張咖啡優惠券。",
};
export function distribution(index: number, changed: boolean, answer?: number) {
  const values = counts[index].map(
    (v, i) => (changed ? 0 : v) + Number(i === answer),
  );
  const total = values.reduce((sum, val) => sum + val, 0);
  const shares = values.map((v) =>
    total ? Math.round((1000 * v) / total) / 10 : 0,
  );
  return { values, total, shares };
}
export function Showcase({
  stage,
  go,
}: {
  stage: Stage;
  go: (value: Stage) => void;
}) {
  const [questions, save] = useState<Question[]>(sample);
  const [index, select] = useState(0);
  const [answers, answer] = useState<number[]>([]);
  const [sent, submit] = useState(false);
  const [spent, redeem] = useState(false);
  const [confirm, ask] = useState(false);
  const active = questions[index];
  const changed =
    active !== sample[index] &&
    JSON.stringify(active) !== JSON.stringify(sample[index]);
  const invalid = questions.findIndex(
    (q) =>
      !q.text.trim() ||
      q.options.some((o) => !o.trim()) ||
      new Set(q.options.map((o) => o.trim())).size !== q.options.length,
  );
  const { values, total, shares } = distribution(
    index,
    changed,
    sent ? answers[index] : undefined,
  );
  const best = values.indexOf(Math.max(...values));
  function update(next: Question) {
    save(questions.map((q, i) => (i === index ? next : q)));
    answer((prev) => prev.map((v, i) => (i === index ? -1 : v)));
  }
  function reset() {
    save(sample);
    answer([]);
    submit(false);
    redeem(false);
    ask(false);
    select(0);
    go("fill");
  }
  function startFill() {
    const pending = questions.findIndex((_, i) => !(answers[i] >= 0));
    select(pending < 0 ? 0 : pending);
    go("fill");
  }
  function next() {
    const pending = questions.findIndex((_, i) => !(answers[i] >= 0));
    if (index < questions.length - 1) select(index + 1);
    else if (pending >= 0) select(pending);
    else {
      submit(true);
      select(0);
      go("stats");
    }
  }
  const cannotShow = invalid !== -1 && stage !== "edit";
  const editing = stage === "edit" && !sent;
  return (
    <section
      id="experience"
      className={s.showcase}
      tabIndex={-1}
      aria-label="互動體驗"
    >
      <div className={s.intro}>
        <p className={s.chapter}>互動體驗</p>
        <h2>親手試一份問卷</h2>
        <p>{stagesCopy[stage]}</p>
        <div className={s.steps} role="group" aria-label="體驗階段">
          {(Object.keys(stages) as Stage[]).map((key, i) => (
            <button
              key={key}
              aria-pressed={stage === key}
              onClick={() => {
                if (key === "fill" && !sent) startFill();
                else go(key);
                ask(false);
              }}
            >
              <span>0{i + 1}</span>
              {stages[key]} <ArrowRight size={18} />
            </button>
          ))}
        </div>
        <small>免登入 · 答案只留在本頁，重新整理即清除。</small>
      </div>
      <div className={s.book} data-reveal="">
        <header>
          <Coffee size={25} strokeWidth={1.5} />
          <h3>咖啡喜好小調查</h3>
          <button
            onClick={reset}
            className={s.reset}
            title="重設體驗"
            aria-label="重設體驗"
          >
            <RotateCcw size={17} />
            重設
          </button>
        </header>
        <div role="status" className={s.sr}>
          {stages[stage]}，
          {stage === "gift"
            ? spent
              ? "已換券"
              : sent
                ? "可用 10 問幣"
                : "請先交卷"
            : `第 ${index + 1} 題，共 4 題`}
        </div>
        {cannotShow ? (
          <div className={s.center}>
            <p>第 {invalid + 1} 題尚未完成，請填寫題目和四個不同的選項。</p>
            <button
              className={s.cta}
              onClick={() => {
                select(invalid);
                go("edit");
              }}
            >
              回去編輯
            </button>
          </div>
        ) : (
          <>
            {(editing || stage === "stats") && (
              <div className={s.pages} role="group" aria-label="選擇題號">
                {questions.map((_, i) => (
                  <button
                    key={i}
                    aria-pressed={index === i}
                    onClick={() => select(i)}
                  >
                    第 {i + 1} 題
                  </button>
                ))}
              </div>
            )}
            {editing && (
              <div className={s.edit}>
                <label>
                  單選題
                  <input
                    aria-label="單選題"
                    maxLength={48}
                    value={active.text}
                    onChange={(e) =>
                      update({ ...active, text: e.target.value })
                    }
                  />
                </label>
                {active.options.map((v, i) => (
                  <label key={i}>
                    選項 {i + 1}
                    <input
                      aria-label={`選項 ${i + 1}`}
                      maxLength={28}
                      value={v}
                      onChange={(e) =>
                        update({
                          ...active,
                          options: active.options.map((x, n) =>
                            n === i ? e.target.value : x,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                {invalid !== -1 && (
                  <p role="alert">
                    請確認第 {invalid + 1} 題的題目與選項不留白、選項不重複。
                  </p>
                )}
                <div className={s.row}>
                  <small>修改後只統計新回答</small>
                  <button
                    className={s.cta}
                    disabled={invalid !== -1}
                    onClick={startFill}
                  >
                    開始試填 <ArrowRight />
                  </button>
                </div>
              </div>
            )}
            {sent && (stage === "fill" || stage === "edit") && (
              <div className={s.center}>
                <Check />
                <h4>本次試填已完成</h4>
                <p>同一份回答只計算一次。重設後可以重新編題和試填。</p>
                <div className={s.row}>
                  <button className={s.textLink} onClick={reset}>
                    重新體驗
                  </button>
                  <button className={s.cta} onClick={() => go("stats")}>
                    查看統計
                  </button>
                </div>
              </div>
            )}
            {stage === "fill" && !sent && (
              <div className={s.turn} key={index}>
                <div className={s.progress}>
                  <progress value={index + 1} max={4} aria-label="填答頁次" />
                  <span>{index + 1} / 4</span>
                </div>
                <fieldset>
                  <legend>{active.text}</legend>
                  {active.options.map((option, i) => (
                    <label className={s.choice} key={i}>
                      <input
                        type="radio"
                        aria-label={option}
                        name="coffee"
                        checked={answers[index] === i}
                        onChange={() =>
                          answer(
                            questions.map((_, n) =>
                              n === index ? i : (answers[n] ?? -1),
                            ),
                          )
                        }
                      />
                      {option}
                    </label>
                  ))}
                </fieldset>
                <div className={s.row}>
                  {index > 0 ? (
                    <button
                      className={s.textLink}
                      onClick={() => select(index - 1)}
                    >
                      <ArrowLeft size={16} />
                      上一題
                    </button>
                  ) : (
                    <small>單選 · 共四題</small>
                  )}
                  <button
                    className={s.cta}
                    onClick={next}
                    disabled={!(answers[index] >= 0)}
                  >
                    {index === 3 ? "完成試填" : "下一題"}
                    <ArrowRight />
                  </button>
                </div>
              </div>
            )}
            {stage === "stats" && (
              <div className={s.results} key={index}>
                <h4>{active.text}</h4>
                <p>
                  {sent ? "已收到你的回答 · " : ""}
                  {changed ? "不含原題範例" : "含 20 份範例"}，共 {total} 份
                </p>
                {active.options.map((label, i) => (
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
                <p>
                  {total
                    ? `「${active.options[best]}」${values.filter((x) => x === values[best]).length > 1 ? "並列" : ""}最多，占 ${shares[best]}%。`
                    : "修改後尚無回答，完成試填就能看到結果。"}
                  僅供示範。
                </p>
                <div className={s.row}>
                  <small className={sent && !spent ? s.earned : undefined}>
                    {sent
                      ? spent
                        ? "已兌換示範券"
                        : "獲得 10 模擬問幣"
                      : "尚未加入你的回答"}
                  </small>
                  <button
                    className={s.cta}
                    onClick={() => (sent ? go("gift") : startFill())}
                  >
                    {sent ? "查看獎勵" : "前往試填"} <ArrowRight />
                  </button>
                </div>
              </div>
            )}
            {stage === "gift" && (
              <div className={s.center}>
                <p>模擬餘額</p>
                <strong>{sent && !spent ? 10 : 0} 問幣</strong>
                <div key={String(spent)} className={s.ticket}>
                  <Ticket size={36} />
                  咖啡升級券<span>{spent ? "已兌換" : "10 問幣"}</span>
                </div>
                <p>
                  {spent
                    ? "已扣除 10 模擬問幣，示範券已放入券夾。"
                    : sent
                      ? "本次填答獲得 10 模擬問幣。"
                      : "先完成咖啡小調查，體驗領取 10 問幣。"}
                  <br />
                  本券僅供展示，無法到店使用。
                </p>
                {!sent ? (
                  <button className={s.cta} onClick={startFill}>
                    前往試填
                  </button>
                ) : spent ? (
                  <button className={s.textLink} onClick={reset}>
                    重新體驗
                  </button>
                ) : confirm ? (
                  <div className={s.row}>
                    <button onClick={() => ask(false)}>先不要</button>
                    <button
                      className={s.cta}
                      onClick={() => {
                        redeem(true);
                        ask(false);
                      }}
                    >
                      確認扣除 10 問幣
                    </button>
                  </div>
                ) : (
                  <button className={s.cta} onClick={() => ask(true)}>
                    模擬兌換 <ArrowRight />
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
