export type Box = { x: number; y: number; w: number; h: number };
export type Stroke = Box & { mode: 'crop' | 'mask' };

export function sensitive(text: string) {
  const plain = text.replace(/\s/g, '');
  return /@|09\d{2}[-.]?\d{3}[-.]?\d{3}|[A-Z][12]\d{8}|(?:\d[-.]?){8,}|姓名|電話|地址|信箱|帳號|住址|聯絡人|E-?mail|Phone|Name:/i.test(
    plain,
  );
}
export function rect(x: number, y: number, endX: number, endY: number): Box {
  const left = Math.floor(Math.min(x, endX)),
    top = Math.floor(Math.min(y, endY));
  return { x: left, y: top, w: Math.ceil(Math.max(x, endX)) - left, h: Math.ceil(Math.max(y, endY)) - top };
}
export async function scan(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Stroke[]> {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const dir = location.origin + '/proof-ocr/';
  signal.throwIfAborted();
  const worker = await createWorker(['chi_tra', 'eng'], OEM.LSTM_ONLY, {
    workerPath: dir + 'worker.min.js',
    workerBlobURL: false,
    corePath: dir + 'tesseract-core-lstm.wasm.js',
    langPath: dir.slice(0, -1),
    cacheMethod: 'none',
    errorHandler: () => {},
  });
  const stop = () => {
    void worker.terminate();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    return (data.blocks ?? [])
      .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
      .filter((l) => sensitive(l.text))
      .map(({ bbox: b }) => ({
        mode: 'mask',
        x: b.x0 - 6,
        y: b.y0 - 6,
        w: b.x1 - b.x0 + 12,
        h: b.y1 - b.y0 + 12,
      }));
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
// Every edit replays from the local, scaled bitmap. Only the final flattened pixels leave the browser.
export function paint(target: HTMLCanvasElement, src: HTMLCanvasElement, history: Stroke[]) {
  const data = target.getContext('2d')!;
  target.width = src.width;
  target.height = src.height;
  data.drawImage(src, 0, 0);
  for (const edit of history) {
    const { x, y, w, h } = edit;
    if (edit.mode === 'mask') {
      data.fillStyle = '#171717';
      data.fillRect(x, y, w, h);
    } else {
      const patch = data.getImageData(x, y, w, h);
      target.width = w;
      target.height = h;
      data.putImageData(patch, 0, 0);
    }
  }
}
export async function scaled(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw new Error('請選擇 10 MB 以內的 JPG、PNG 或 WebP 圖片');
  const src = await createImageBitmap(file);
  try {
    if (Math.min(src.width, src.height) < 32 || src.width * src.height > 32000000)
      throw new Error('圖片尺寸不合適');
    const factor = Math.min(1, 1600 / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * factor);
    c.height = Math.round(src.height * factor);
    if (Math.min(c.width, c.height) < 32) throw new Error('圖片過長，請先裁切');
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  } finally {
    src.close();
  }
}
export async function encode(canvas: HTMLCanvasElement) {
  for (const quality of [0.88, 0.68, 0.48]) {
    const data = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (data && data.size <= 1024 * 1024) return data;
  }
  throw new Error('圖片仍超過 1 MB，請再裁小一些');
}
