'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { levels } from '@/lib/card-levels';
import {
  Sprout,
  Shell,
  MoonStar,
  Sun,
  Gem,
  Crown,
  Check,
  Coins,
  Hand,
  RotateCcw,
  Ticket,
} from 'lucide-react';
import s from './scratch-card.module.css';

export type ScratchStyle = 'jade' | 'rose';
export function validStyle(value: unknown): value is ScratchStyle {
  return value === 'jade' || value === 'rose';
}
export function supportsScratch(mode: string | undefined, amount: number, external?: string | null) {
  return mode === 'fixed' && !external && Number.isSafeInteger(amount) && amount > 0;
}
const W = 640,
  H = 224;
type Point = { x: number; y: number };
function foil(ctx: CanvasRenderingContext2D) {
  // Guilloché lines are part of the foil and are removed with it.
  ctx.globalCompositeOperation = 'source-over';
  const gradient = ctx.createLinearGradient(0, H, W, 0);
  ['#b89865', '#ebd09b', '#fff0c7', '#dfbd80', '#fbe3ac', '#c79d61'].forEach((c, i) =>
    gradient.addColorStop(i / 5, c),
  );
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  ctx.lineWidth = 1.4;
  for (let row = -50; row < H + 65; row += 9) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 4)
      ctx.lineTo(x, row + 17 * Math.sin(x / 46 + row / 62) + 11 * Math.cos(x / 22 - row / 43));
    ctx.strokeStyle = row % 2 ? 'rgba(255,255,240,.52)' : 'rgba(114,76,32,.17)';
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#60441e';
  ctx.font = '600 34px serif';
  ctx.fillText('刮 開 這 一 格', W / 2, H / 2);
  for (const x of [122, 518]) {
    ctx.beginPath();
    ctx.moveTo(x, 99);
    ctx.lineTo(x + 5, 107);
    ctx.lineTo(x + 14, 112);
    ctx.lineTo(x + 5, 117);
    ctx.lineTo(x, 125);
    ctx.lineTo(x - 5, 117);
    ctx.lineTo(x - 14, 112);
    ctx.lineTo(x - 5, 107);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineCap = 'round';
  ctx.lineWidth = 83;
}
// Measure union area, not gesture length. Repeated rubbing on one spot cannot complete the card.
export function scratchStroke(grid: Uint8Array, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = dx * dx + dy * dy;
  let cleared = 0;
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i]) {
      const x = ((i % 40) + 0.5) * 16 - a.x,
        y = (Math.floor(i / 40) + 0.5) * 16 - a.y;
      const t = len ? Math.min(1, Math.max(0, (x * dx + y * dy) / len)) : 0;
      if ((x - t * dx) ** 2 + (y - t * dy) ** 2 <= 41 ** 2) grid[i] = 1;
    }
    cleared += grid[i]!;
  }
  return Math.round((cleared * 100) / grid.length);
}
type CardProps = {
  tier?: number;
  style: ScratchStyle;
  amount: number;
  state: 'paid' | 'preview' | 'pending';
};
export function ScratchCard({ style, amount, state, tier }: CardProps) {
  const level = tier === undefined ? undefined : levels[tier];
  const Icon = level ? { Sprout, Shell, MoonStar, Sun, Gem, Crown }[level.icon] : Ticket;
  const tilt = (e: PointerEvent<HTMLDivElement>) => {
    if (!level || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const flat = e.target instanceof HTMLCanvasElement;
    el.style.setProperty('--rx', (flat ? 0 : (0.5 - y) * 15) + 'deg');
    el.style.setProperty('--ry', (flat ? 0 : (x - 0.5) * 18) + 'deg');
    el.style.setProperty('--mx', x * 100 + '%');
    el.style.setProperty('--my', y * 100 + '%');
  };
  const rest = (e: PointerEvent<HTMLDivElement>) => {
    for (const v of ['--rx', '--ry', '--mx', '--my']) e.currentTarget.style.removeProperty(v);
  };
  const canvas = useRef<HTMLCanvasElement>(null);
  const path = useRef<{ id: number; point: Point } | null>(null);
  const coverage = useRef(new Uint8Array(40 * 14));
  const [percent, progress] = useState(0);
  const [round, reset] = useState(0);
  const opened = percent >= 45;
  const preview = state === 'preview';
  const heading = preview ? '卡面預覽' : state === 'paid' ? '問幣已入帳' : '預計回饋';
  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (c) foil(c);
  }, [round]);
  function draw(e: PointerEvent<HTMLCanvasElement>, start = false) {
    const el = e.currentTarget;
    if (opened || !e.isPrimary || (!start && path.current?.id !== e.pointerId)) return;
    if (start) {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
    }
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const next = {
      x: ((e.clientX - rect.left) * W) / rect.width,
      y: ((e.clientY - rect.top) * H) / rect.height,
    };
    const prev = (start ? null : path.current?.point) ?? next;
    const c = el.getContext('2d');
    if (!c) return;
    c.beginPath();
    c.moveTo(prev.x, prev.y);
    c.lineTo(next.x, next.y);
    c.stroke();
    path.current = { id: e.pointerId, point: next };
    const pct = scratchStroke(coverage.current, prev, next);
    progress(pct);
    if (pct >= 45) path.current = null;
  }
  const label = amount.toLocaleString('zh-TW') + ' 問幣';
  return (
    <div className={s.frame} data-style={style} data-open={opened}>
      <div
        className={s.ticket}
        data-level={tier}
        style={level ? ({ '--ink': level.ink, '--light': level.glow } as React.CSSProperties) : undefined}
        onPointerMove={tilt}
        onPointerLeave={rest}
        onPointerCancel={rest}
        onPointerUp={rest}
      >
        {level && <div className={s.spectrum} aria-hidden="true" />}
        <div className={s.top}>
          <span>
            <Ticket size={18} aria-hidden />
            券問
          </span>
          <span>{preview ? '試刮體驗' : '填答回饋'}</span>
        </div>
        {level ? (
          <div className={s.emblem}>
            <span>✦</span>
            <Icon size={34} strokeWidth={1.4} />
            <span>✦</span>
          </div>
        ) : null}
        <h3>{level ? level.name + '卡 · ' + ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'][tier!] : '謝謝你的每一筆回答'}</h3>
        <div className={s.panel}>
          <div className={s.prize} aria-hidden="true">
            <small>{heading}</small>
            <strong>
              <Coins size={25} />
              {label}
            </strong>
          </div>
          <canvas
            key={round}
            width={W}
            height={H}
            ref={canvas}
            aria-hidden="true"
            onPointerDown={(e) => draw(e, true)}
            onPointerMove={(e) => draw(e)}
            onLostPointerCapture={(e) => {
              if (path.current?.id === e.pointerId) path.current = null;
            }}
          />
          {!opened && percent === 0 && <i className={s.glint} />}
          {opened && (
            <div aria-hidden className={s.flourish}>
              {Array.from({ length: 12 }, (_, i) => (
                <i key={i} style={{ transform: 'rotate(' + 30 * i + 'deg)' }} />
              ))}
            </div>
          )}
        </div>
        <div className={s.bottom}>
          <span>
            <Hand size={15} aria-hidden />
            {opened ? '已揭曉' : percent ? '繼續刮開' : '指尖或滑鼠輕刮'}
          </span>
          {!opened ? (
            <button type="button" onClick={() => progress(100)}>
              直接揭曉
            </button>
          ) : preview ? (
            <button
              type="button"
              onClick={() => {
                coverage.current.fill(0);
                path.current = null;
                progress(0);
                reset((r) => r + 1);
              }}
            >
              <RotateCcw size={14} aria-hidden />
              再試一次
            </button>
          ) : (
            <Check size={18} aria-hidden />
          )}
        </div>
      </div>
      <p role="status">
        {opened && (
          <span className={s.a11y}>
            {heading} {label}。
          </span>
        )}
        {preview
          ? '這是試刮，不會發放問幣。'
          : state === 'paid'
            ? '獎勵已自動入帳，重看不會再次發放。'
            : '通過審核後自動發放，刮開與否不影響資格。'}
      </p>
    </div>
  );
}
export function ScratchOptions({
  style,
  amount,
  onChange,
  disabled = false,
}: {
  style?: ScratchStyle;
  amount: number;
  onChange: (skin?: ScratchStyle) => void;
  disabled?: boolean;
}) {
  const ready = supportsScratch('fixed', amount);
  const active = ready && validStyle(style) ? style : undefined;
  return (
    <fieldset className={s.options} disabled={disabled}>
      <legend>獎勵揭曉方式</legend>
      <div className={s.choices}>
        {([undefined, 'jade', 'rose'] as const).map((skin, i) => (
          <button
            key={i}
            type="button"
            disabled={!!skin && !ready}
            data-style={skin}
            aria-pressed={skin === active}
            onClick={() => onChange(skin)}
          >
            {skin && <i aria-hidden />}
            {['直接顯示', '松綠金箔', '玫瑰金箔'][i]}
          </button>
        ))}
      </div>
      <p>
        {ready
          ? '選擇金箔刮刮卡，讓填答者在交卷後刮開固定獎勵。每份金額相同，不另扣問幣。'
          : '設定每份至少 1 問幣，即可使用刮刮卡。'}
      </p>
      {active && <ScratchCard key={active + amount} style={active} amount={amount} state="preview" />}
    </fieldset>
  );
}
