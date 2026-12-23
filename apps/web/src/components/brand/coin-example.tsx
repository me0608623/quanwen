"use client";
import { useState } from "react";
import g from "./guide.module.css";
export function Example() {
  const [count, choose] = useState(2);
  return (
    <div className={g.example}>
      <label htmlFor="passed">模擬試算・每份 10 問幣</label>
      <input
        type="range"
        min={0}
        max={10}
        id="passed"
        aria-label="通過審核份數"
        value={count}
        onChange={(e) => choose(Number(e.target.value))}
      />
      <output htmlFor="passed">
        通過 {count} 份，共 <strong>{count * 10}</strong> 問幣
      </output>
      <small>僅示範算法，實際額度依各問卷標示。</small>
    </div>
  );
}
