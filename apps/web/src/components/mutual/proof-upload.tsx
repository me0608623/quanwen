'use client';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Camera, ImagePlus, ScanText, Crop, Undo2, Square, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { sessionOwner } from '@/lib/session-owner';
import { encode, paint, rect, scaled, scan, type Stroke } from './proof-editor';

const button =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50 aria-pressed:bg-foreground aria-pressed:text-background';
const accept = 'image/png,image/jpeg,image/webp';

export function PrivateProof({
  pairId,
  side,
  other = false,
}: {
  pairId: string;
  side: string;
  other?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let url = '';
    const close = () => {
      setOpen(false);
      setPhoto('');
    };
    window.addEventListener('pagehide', close);
    setError(false);
    api
      .get('/mutual/' + pairId + '/proof/' + side, { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted && data.type === 'image/webp') {
          url = URL.createObjectURL(data);
          setPhoto(url);
        } else setError(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => {
      window.removeEventListener('pagehide', close);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, pairId, side]);
  return (
    <div className="mt-2">
      <button
        className={button}
        type="button"
        onClick={() => {
          setPhoto('');
          setOpen(!open);
        }}
      >
        {open ? '收起截圖' : other ? '查看對方截圖' : '查看我的截圖'}
      </button>
      {open &&
        (error ? (
          <p role="alert">圖片已到期或無法查看</p>
        ) : photo ? (
          <img
            className="mt-2 max-h-[65vh] max-w-full rounded-lg object-contain"
            src={photo}
            alt="互惠完成截圖"
          />
        ) : (
          <p>讀取中…</p>
        ))}
    </div>
  );
}

export function ProofUpload({ onSend, busy }: { onSend: (blob: Blob) => Promise<void>; busy: boolean }) {
  const [src, setSrc] = useState<HTMLCanvasElement>();
  const [edits, setEdits] = useState<Stroke[][]>([]);
  const [mode, setMode] = useState<Stroke['mode']>('mask');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [selection, setSelection] = useState<Stroke>();
  const ref = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ x: number; y: number; id: number } | undefined>(undefined);
  const work = useRef<AbortController | undefined>(undefined);
  const owner = useRef(sessionOwner());
  const locked = busy || pending;
  const reset = () => {
    work.current?.abort();
    setSrc(undefined);
    setConfirmed(false);
    setEdits([]);
    setSelection(undefined);
    setPending(false);
    setNotice('');
    start.current = undefined;
  };
  useEffect(() => {
    window.addEventListener('pagehide', reset);
    return () => {
      work.current?.abort();
      window.removeEventListener('pagehide', reset);
    };
  }, []);
  useLayoutEffect(() => {
    if (ref.current && src) paint(ref.current, src, edits.flat());
  }, [edits, src]);
  async function task(run: (signal: AbortSignal) => Promise<void>) {
    if (locked || (work.current && !work.current.signal.aborted)) return;
    const ctl = new AbortController();
    work.current = ctl;
    setPending(true);
    setNotice('');
    try {
      if (owner.current !== sessionOwner()) throw new Error('帳號已變更，請重新整理');
      await run(ctl.signal);
    } catch (e) {
      if (!ctl.signal.aborted)
        setNotice(
          e instanceof Error && /^(請|圖片|帳號|無法)/.test(e.message)
            ? e.message
            : '無法處理圖片，請重選或手動遮蔽',
        );
    } finally {
      if (work.current === ctl) {
        work.current = undefined;
        setPending(false);
      }
    }
  }
  function load(file?: File) {
    if (!file) return;
    void task(async (signal) => {
      const image = await scaled(file);
      if (!signal.aborted) {
        setSrc(image);
        setConfirmed(false);
        setEdits([]);
        setMode('mask');
      }
    });
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      r = c.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(c.width, ((e.clientX - r.left) * c.width) / r.width)),
      y: Math.max(0, Math.min(c.height, ((e.clientY - r.top) * c.height) / r.height)),
    };
  }
  function move(e: PointerEvent<HTMLCanvasElement>, finish = false) {
    const from = start.current;
    if (!from || from.id !== e.pointerId || locked) return;
    const to = point(e);
    const next = { mode, ...rect(from.x, from.y, to.x, to.y) };
    if (!finish) {
      setSelection(next);
      return;
    }
    start.current = undefined;
    setSelection(undefined);
    if (Math.min(next.w, next.h) < (mode === 'crop' ? 32 : 2)) {
      setNotice('請拖曳選取更大的範圍');
      return;
    }
    setNotice('');
    setConfirmed(false);
    setEdits((old) => [...old, [next]]);
    setMode('mask');
  }
  function detect() {
    void task(async (signal) => {
      setNotice('正在裝置上辨識，首次需下載字庫…');
      setConfirmed(false);
      const controller = new AbortController();
      const stop = () => controller.abort();
      signal.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(stop, 45000);
      try {
        const boxes = await Promise.race([
          scan(ref.current!, controller.signal),
          new Promise<never>((_, reject) =>
            controller.signal.addEventListener('abort', () => reject(new Error('無法完成辨識，請手動遮蔽')), {
              once: true,
            }),
          ),
        ]);
        if (signal.aborted) return;
        if (boxes.length) setEdits((old) => [...old, boxes]);
        setNotice(
          boxes.length
            ? '已遮蔽 ' + boxes.length + ' 行疑似個資，請檢查結果。'
            : '未辨識出疑似個資，請自行檢查。',
        );
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    });
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        只保留完成畫面，先遮住姓名、信箱和其他個資。雙方提交後才能互看，站內圖片保存 7 天。
      </p>
      {!src ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            load(e.dataTransfer.files[0]);
          }}
          className="rounded-xl border border-dashed border-primary/50 bg-muted/40 p-4 text-center"
        >
          <div className="flex flex-wrap justify-center gap-2">
            {[false, true].map((camera) => (
              <label
                key={String(camera)}
                className={button + ' cursor-pointer bg-background focus-within:ring-2'}
              >
                {camera ? <Camera size={17} /> : <ImagePlus size={17} />}
                {camera ? '拍照' : '選擇圖片'}
                <input
                  disabled={locked}
                  className="sr-only"
                  type="file"
                  capture={camera ? 'environment' : undefined}
                  accept={accept}
                  onChange={(e) => {
                    load(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">也可以拖曳圖片至此 · JPG、PNG、WebP · 10 MB 內</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              disabled={locked}
              aria-pressed={mode === 'mask'}
              onClick={() => setMode('mask')}
            >
              <Square size={15} />
              遮蔽
            </button>
            <button
              type="button"
              className={button}
              disabled={locked}
              aria-pressed={mode === 'crop'}
              onClick={() => setMode('crop')}
            >
              <Crop size={15} />
              裁切
            </button>
            <button
              type="button"
              className={button}
              disabled={locked || !edits.length}
              onClick={() => {
                setEdits((a) => a.slice(0, -1));
                setConfirmed(false);
                setNotice('');
              }}
            >
              <Undo2 size={15} />
              復原
            </button>
            <button type="button" className={button} disabled={locked} onClick={detect}>
              <ScanText size={15} />
              偵測並遮蔽
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            在圖片上拖曳框選要{mode === 'mask' ? '遮住' : '保留'}的範圍。文字辨識只在本機執行，可能漏掉個資。
          </p>
          <div className="flex justify-center rounded-lg bg-muted px-2 py-3">
            <div className="relative max-w-full">
              <canvas
                aria-label="截圖編輯區"
                ref={ref}
                className="block max-h-[50vh] max-w-full touch-none cursor-crosshair"
                onPointerDown={(e) => {
                  if (!locked && !start.current) {
                    start.current = { ...point(e), id: e.pointerId };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                }}
                onPointerMove={(e) => move(e)}
                onPointerUp={(e) => move(e, true)}
                onPointerCancel={() => {
                  start.current = undefined;
                  setSelection(undefined);
                }}
              />
              {selection && ref.current && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-white bg-black/40"
                  style={{
                    top: (selection.y * 100) / ref.current.height + '%',
                    left: (selection.x * 100) / ref.current.width + '%',
                    width: (selection.w * 100) / ref.current.width + '%',
                    height: (selection.h * 100) / ref.current.height + '%',
                  }}
                />
              )}
            </div>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              className="h-5 w-5 shrink-0"
              type="checkbox"
              disabled={locked}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            我已檢查圖片，確認沒有可辨識的個資
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button className={button} type="button" disabled={busy} onClick={reset}>
              重新選擇
            </button>
            <button
              type="button"
              className={button + ' bg-primary text-primary-foreground hover:bg-primary/90'}
              disabled={locked || !confirmed}
              onClick={() =>
                void task(async (signal) => {
                  const image = await encode(ref.current!);
                  if (!signal.aborted && owner.current === sessionOwner()) await onSend(image);
                })
              }
            >
              <ShieldCheck size={17} />
              {busy ? '上傳中…' : '送出截圖'}
            </button>
          </div>
        </>
      )}
      <p className="text-sm" role="status">
        {notice}
      </p>
    </div>
  );
}
