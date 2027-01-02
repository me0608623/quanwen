'use client';
import { useState } from 'react';
import { memberApi } from '@/lib/hub';
import p from '../center/paper.module.css';

type Batch = {
  id: string;
  lot: string;
  title: string;
  issuer: string;
  cost: number;
  face: number;
  terms: string;
  enabled: boolean;
  issued: number;
  voided: number;
  receipts: { id: string; reference: string; voided: string | null }[] | null;
  total: number;
  surveys: string[];
};
type Inventory = { ready: boolean; sales: boolean; batches: Batch[] };
const office = 'members/office';
export function VoucherStock() {
  const [inventory, set] = useState<Inventory>();
  const [busy, wait] = useState(false);
  const [notice, say] = useState('');
  async function run(work?: () => Promise<void>) {
    if (busy) return;
    wait(true);
    say('');
    try {
      await work?.();
      set(await memberApi<Inventory>(office, { action: 'voucherInventory' }));
      say(work ? '已更新，請核對批號及庫存。' : '已讀取庫存。');
    } catch {
      set(undefined);
      say(
        '無法確認結果，請重新讀取庫存。若入庫失敗，請核對授權網域、格式、問卷狀態與重複券號，並確認後台驗證仍有效。',
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section className={p.card}>
      <h2>電子禮券庫存</h2>
      <button disabled={busy} onClick={() => void run()}>
        讀取庫存
      </button>
      <p role="status">{notice}</p>
      {inventory && (
        <>
          <p>
            {!inventory.ready
              ? '尚未設定金鑰及授權網域'
              : inventory.sales
                ? '新兌換開關已開啟，仍受問幣功能開關限制'
                : '已暫停新兌換'}
          </p>
          {inventory.ready && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const file = new FormData(form).get('stock');
                form.reset();
                if (!(file instanceof File) || file.size > 3800) {
                  say('請使用 3,800 位元組內的 JSON 檔。');
                  return;
                }
                void run(async () => {
                  const input: unknown = JSON.parse(await file.text());
                  await memberApi(office, { action: 'voucherImport', input, confirm: '已取得發放授權' });
                });
              }}
            >
              <label>
                批次檔案（JSON，上限 3,800 位元組）
                <input
                  aria-label="批次檔案"
                  required
                  type="file"
                  name="stock"
                  accept=".json,application/json"
                />
              </label>
              <small>
                每批限 20 張，每張面額上限
                NT$100。請確認發行方、限制、退換方式及已結案的指定問卷。入庫後預設下架。
              </small>
              <label>
                <input
                  aria-label="確認票券授權、預算與條款"
                  type="checkbox"
                  required
                  style={{ width: 22, verticalAlign: 'middle' }}
                />{' '}
                已取得書面授權並核對實際票券、預算與適用條款
              </label>
              <button disabled={busy}>加密入庫</button>
            </form>
          )}
          {inventory.batches.map((b) => (
            <div key={b.id} className={p.item}>
              <b>
                {b.lot} · {b.title} · {b.enabled ? '已上架' : '已下架'}
              </b>
              <p>
                {b.issuer} · NT$ {b.face} · {b.cost} 問幣
              </p>
              <p>{b.terms}</p>
              <p>
                已領 {b.issued} ／ {b.total} 張 · 剩餘面額 NT$ {(b.total - b.issued) * b.face}
              </p>
              {b.receipts && (
                <details>
                  <summary>已發放明細與退幣（已作廢 {b.voided} 張）</summary>
                  <small>
                    先向發行方確認個別票券作廢並留存書面紀錄。此操作只退回問幣，無法向商家取消票券。
                  </small>
                  {b.receipts.map((t) => (
                    <div key={t.id} className={p.item}>
                      <p>客服查詢編號 {t.id}</p>
                      <small>採購序號 SHA-256 · {t.reference}</small>
                      {t.voided ? (
                        <p>已作廢退幣</p>
                      ) : (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            const form = event.currentTarget;
                            const caseRef = new FormData(form).get('caseRef');
                            if (
                              !window.confirm(
                                '確認發行方已作廢 ' + t.id + ' 並退回 ' + b.cost + ' 問幣？此操作無法復原。',
                              )
                            )
                              return;
                            void run(async () => {
                              await memberApi(office, {
                                action: 'voucherVoid',
                                id: t.id,
                                caseRef,
                                confirm: '發行方已作廢',
                              });
                            });
                          }}
                        >
                          <input
                            aria-label="作廢案件編號"
                            name="caseRef"
                            placeholder="作廢案件編號（勿填券碼）"
                            required
                            pattern="[A-Za-z0-9_\-]{4,64}"
                          />
                          <button disabled={busy}>確認作廢並退幣</button>
                        </form>
                      )}
                    </div>
                  ))}
                </details>
              )}
              <details>
                <summary>指定問卷</summary>
                {b.surveys.map((id) => (
                  <p key={id}>{id}</p>
                ))}
              </details>
              <button
                disabled={busy || (!b.enabled && (!inventory.ready || b.total === b.issued))}
                onClick={() => {
                  if (
                    !b.enabled &&
                    !window.confirm('確認上架「' + b.lot + '」？指定問卷將加入共用兌換資格，下架後仍會計入。')
                  )
                    return;
                  void run(async () => {
                    await memberApi(office, {
                      action: 'voucherSwitch',
                      id: b.id,
                      enabled: !b.enabled,
                      confirm: '核准上架',
                    });
                  });
                }}
              >
                {b.enabled ? '暫停此批兌換' : '核准上架'}
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
