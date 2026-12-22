'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

const labels = {
  guarded: '暫緩獎勵或資格',
  changed: '來源異常活動',
  pools: '抽獎池差異',
  coupons: '核銷紀錄差異',
  stock: '庫存差異',
  external: '外部活動帳差',
  shared: '多帳號共用裝置',
  frequent: '短時間多次領碼',
};
const flow = {
  issued: '發行',
  paid: '發獎',
  redeemed: '兌券',
  recovered: '回收',
  fees: '手續費',
  subsidy: '補貼',
};
type Day = { day: string } & Record<keyof typeof flow, number>;
type Book = {
  day: string;
  entries: number;
  debit: number;
  credit: number;
  supply: number;
  expected: number;
  broken: number;
  clearing: number;
  absent: number;
  changed: boolean;
  checked_at: string | null;
};
type Report = {
  books: Book[];
  reviews: {
    linked: number;
    linkedCoins: number;
    rapid: number;
    rapidCoins: number;
    pending: number;
    openAppeals: number;
    overdue: number;
    next: string | null;
    appeals: number;
    reversed: number;
    resolved: number;
    passed: number;
  };
  checked: string;
  daily: Day[];
  inventory: { name: string; stock: number; pending: number; coins: number; volume: number }[];
  guarded: { reserved: number; ready: number };
  limits: { award: number; budget: number; medium: number; wait: number; history: number };
  wallet: { available: number; locked: number };
  payable: number;
  waiting: number;
  risk: Record<keyof typeof labels, number>;
  stock: { since: string | null; count: number; low: number };
  pools: { count: number; reserved: number };
  coupons: { issued: number; used: number };
};
const box = 'min-w-0 rounded-xl border border-[#e6ddce] bg-white p-4 space-y-3';
const num = (n: number) => n.toLocaleString('zh-TW', { maximumFractionDigits: 2 });
const stamp = (date: string) =>
  new Date(date).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
const fields = [
  '預估有效份數',
  '每份獎勵',
  '手續費率 %',
  '補貼比例 %',
  '每份處理成本',
  '固定成本',
  '活躍者參與率 %',
  '每人嘗試份數',
  '有效完成率 %',
];
const display = (list: [string, number][]) => (
  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
    {list.map(([key, v]) => (
      <div className="rounded-lg bg-[#f8f6f1] p-3" key={key}>
        <dt className="text-xs text-slate-600">{key}</dt>
        <dd className="break-all text-lg font-semibold tabular-nums">{num(v)}</dd>
      </div>
    ))}
  </dl>
);

function Projection() {
  const [values, set] = useState(['1000', '20', '15', '5', '1', '300', '50', '2', '80']);
  const [count, reward, rate, share, processing, fixed, participation, attempts, completion] =
    values.map(Number);
  const valid =
    values.every(
      (v, i) =>
        v.trim() !== '' &&
        Number(v) >= 0 &&
        Number(v) <= ([2, 3, 6, 8].includes(i) ? 100 : i === 7 ? 1000 : 1000000) &&
        /^\d+(?:\.\d{1,2})?$/.test(v),
    ) && Number.isInteger(count);
  const contribution = Math.round(((reward * (rate - share)) / 100 - processing) * 1e6) / 1e6;
  const volume = count * reward,
    fees = (volume * rate) / 100,
    cost = (volume * share) / 100 + count * processing + fixed;
  const margin = Math.abs(fees - cost) < 1e-8 ? 0 : fees - cost;
  return (
    <section className={box} aria-label="營運試算">
      <h2 className="font-semibold">收入與毛利試算</h2>
      <p className="text-sm">預設為示例。金額單位為問幣。以有效獎勵總額估算手續費與補貼，僅在本機試算。</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {fields.map((name, i) => (
          <label key={name} className="text-sm">
            {name}
            <input
              className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border p-2"
              value={values[i]}
              type="number"
              min="0"
              step={i ? '.01' : '1'}
              max={[2, 3, 6, 8].includes(i) ? 100 : i === 7 ? 1000 : 1000000}
              onChange={(e) => set(values.map((v, j) => (i === j ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      {!valid ? (
        <p role="alert">
          請填入非負數，最多兩位小數，份數須為整數，比例上限 100%，人均嘗試上限 1,000，其他上限 100 萬。
        </p>
      ) : (
        <>
          {display([
            ['有效獎勵總額', volume],
            ['手續費收入', fees],
            ['平台補貼', (volume * share) / 100],
            ['含處理的總成本', cost],
            ['預估毛利', margin],
          ])}
          <p aria-live="polite" className={margin < 0 ? 'text-rose-800' : 'text-teal-800'}>
            毛利率 {fees ? num((margin / fees) * 100) + '%' : '—'} ·{' '}
            {margin < 0 ? '預估虧損' : '預估可覆蓋成本'}
            {volume > 0 ? ' · 損益兩平費率 ' + num((cost / volume) * 100) + '%' : ''}
          </p>
          <p>
            每份可分攤固定成本 {num(contribution)} 問幣。
            {contribution > 0
              ? '損益兩平至少 ' + num(Math.ceil(fixed / contribution)) + ' 份。'
              : contribution === 0 && !fixed
                ? '各規模均為收支相抵。'
                : '單靠增加份數無法達到損益兩平。'}
          </p>
          <h3 className="font-semibold">不同參與人數的損益</h3>
          <p className="text-sm">
            活躍人數 × 參與率 × 人均嘗試份數 ×
            有效完成率，向下取整份。沿用上述單價與成本。正值為盈餘，負值為虧損。
          </p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {[100, 1000, 10000, 100000].map((n) => {
              const validCount = Math.floor((n * participation * attempts * completion) / 10000 + 1e-8);
              return (
                <div key={n} className="rounded-md bg-[#f8f6f1] p-3 text-sm">
                  <span>
                    {num(n)} 人 · {num(validCount)} 份
                  </span>
                  <strong className="block break-all">{num(validCount * contribution - fixed)} 問幣</strong>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
type Period = { id: string; days: number };
export function Economy({ id, days }: Period) {
  // The projection belongs to the current viewer, independently of the ledger's loading state.
  return (
    <div className="min-w-0 space-y-4">
      <Ledger id={id} days={days} />
      <Projection key={id} />
    </div>
  );
}

function Ledger({ id, days }: Period) {
  const q = useQuery<Report>({
    queryKey: ['coin-economy', id, days],
    queryFn: async () => (await api.get('/external/economy', { params: { days } })).data,
    refetchInterval: 30000,
    retry: 1,
  });
  const d = q.data;
  if (!d) return <p role="status">{q.isError ? '無法取得問幣帳務，請重新整理。' : '正在核對帳務…'}</p>;
  const risks = Object.keys(labels) as (keyof typeof labels)[];
  const keys = Object.keys(flow) as (keyof typeof flow)[];
  const warn =
    risks.some((k) => d.risk[k] > 0) ||
    d.books?.some((b) => b.broken || b.absent || b.clearing || b.changed || !b.checked_at) ||
    d.reviews?.rapid ||
    d.reviews?.overdue ||
    d.reviews?.linked;
  const total = (k: keyof typeof flow) => d.daily.reduce((v, x) => v + x[k], 0);
  const net = total('issued') - total('recovered') - total('redeemed');
  const supply = d.wallet.available + d.wallet.locked;
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span>最近核對 {stamp(d.checked)} · 開啟時每 30 秒更新</span>
        <button
          className="min-h-11 rounded-lg border px-3"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          重新核對
        </button>
      </div>
      {q.isError && <p role="alert">更新失敗，以下為上一次結果。</p>}
      <section className={box}>
        <h2 className="font-semibold">全站問幣與待履約餘額</h2>
        {display([
          ['流通總額', d.wallet.available + d.wallet.locked],
          ['可用', d.wallet.available],
          ['已鎖定', d.wallet.locked],
          ['其中抽獎池', d.pools.reserved],
          ['另計禮券應付', d.payable],
          ['低庫存品項', d.stock.low],
        ])}
        <p className="text-sm">
          核對 {d.pools.count} 個站內獎池、{d.coupons.issued} 張店家券（已核銷 {d.coupons.used} 張）、
          {d.stock.count} 項限量商品。
          {d.stock.since
            ? '最早庫存基準 ' + stamp(d.stock.since) + '，補貨或差額需人工確認。'
            : '尚無限量商品基準。'}
          剩餘 5 件以下列為低庫存。
        </p>
      </section>
      <section className={box}>
        <h2 className="font-semibold">營運風險與複核</h2>
        <p role={warn ? 'alert' : 'status'} className={warn ? 'text-rose-800' : 'text-teal-800'}>
          {warn ? '發現需人工核對的項目' : '本次已檢查項目未見異常'} · 另有 {d.waiting} 個外部活動待例行對帳
        </p>
        {display(risks.map((k) => [labels[k], d.risk[k]]))}
        <p className="text-sm">
          平台複核涉及最多 {num(d.guarded.reserved)} 問幣，已過等待期 {d.guarded.ready} 件。外部活動單筆達{' '}
          {d.limits.award} 或同一發卷者未結算及近 24 小時新建活動預留合計達 {num(d.limits.budget)}{' '}
          問幣，須獨立複核。
        </p>
        <p className="text-sm">
          單筆達 {d.limits.medium} 問幣，近 90 天未獲 {d.limits.history}{' '}
          位不同發卷者核對通過，或有申訴遭駁回，亦須平台確認。上述案件至少等待 {d.limits.wait} 分鐘。
        </p>
        <p className="text-sm">
          外部活動採最近一次對帳結果。限已核對或待複核的領碼，24
          小時內同裝置兩個以上帳號、近一小時同人至少十次列入觀察。共用裝置可能是正常使用，提醒不會自動扣款或停權。
        </p>
        <div className="flex flex-wrap gap-4 text-sm text-[#126b8a] underline">
          <Link href="/admin/reconciliation">查看問幣對帳</Link>
          <Link href="/dashboard/external">查看外部活動與申訴</Link>
        </div>
      </section>
      <section className={box}>
        <h2 className="font-semibold">每日收支 · 近 {days} 天（問幣）</h2>
        {display(keys.map((k) => [flow[k], total(k)]))}
        <p className="text-sm">
          期間淨流入 {num(net)} 問幣，回收及兌券占發行{' '}
          {total('issued')
            ? num(((total('recovered') + total('redeemed')) / total('issued')) * 100) + '%'
            : '—'}
          。淨流入占目前流通額 {supply ? num((net / supply) * 100) + '%' : '—'}
          ，用於觀察供給壓力，無法反映物價變動。
        </p>
        <p className="text-sm">
          期間手續費扣除推薦及超急補貼後為 {num(total('fees') - total('subsidy'))}{' '}
          問幣，尚未計入其他營運成本。發行含儲值與平台增發，回收含退儲與平台收回。發獎是帳戶間移轉，兌券轉為禮券應付。
        </p>
        <div className="max-h-96 overflow-auto" role="region" aria-label="每日問幣明細" tabIndex={0}>
          <table className="w-full text-right text-sm whitespace-nowrap tabular-nums">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="p-2 text-left">日期</th>
                <th>淨流入</th>
                {keys.map((k) => (
                  <th key={k} className="p-2">
                    {flow[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.daily.map((row) => (
                <tr className="border-t" key={row.day}>
                  <th className="p-2 text-left">{row.day.slice(5)}</th>
                  <td>{num(row.issued - row.recovered - row.redeemed)}</td>
                  {keys.map((k) => (
                    <td key={k} className="p-2">
                      {num(row[k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <ReviewSummary d={d} days={days} />
      <Inventory data={d.inventory} days={days} supply={supply} />
    </div>
  );
}

function ReviewSummary({ d, days }: { d: Report; days: number }) {
  const q = d.reviews;
  if (!q || !d.books) return <p role="status">等待後端完成日結資料更新。</p>;
  const pct = (n: number, total: number) =>
    total ? num((100 * n) / total) + '%（' + n + '/' + total + '）' : '尚無結案樣本';
  const problem = (v: Book) => v.broken || v.absent || v.clearing || v.changed || v.checked_at === null;
  const faults = d.books.filter(problem);
  return (
    <>
      <section className={box} aria-label="關聯與申訴">
        <h2 className="font-semibold">關聯觀察與申訴結果</h2>
        {display([
          ['跨活動共用裝置', q.linked],
          ['涉及發獎', q.linkedCoins],
          ['密集領獎帳號', q.rapid],
          ['密集領獎問幣', q.rapidCoins],
          ['待處理', q.pending],
          ['其中申訴', q.openAppeals],
        ])}
        <p className="text-sm">
          同一瀏覽器 24
          小時內至少兩個帳號、兩個活動有已核對或待審領碼。密集領獎指一小時內同一帳號至少領取三筆、合計達{' '}
          {d.limits.award} 問幣。兩組可能重疊，僅供觀察。
        </p>
        <p className={q.overdue ? 'font-semibold text-rose-800' : ''}>
          超時 {q.overdue} 件{q.next ? ' · 最早建議處理時間 ' + stamp(q.next) : ''}
        </p>
        <p className="text-sm">
          一般複核 24 小時、申訴 12 小時內處理，超時會提醒平台。以台北時間計算，不會自動駁回或扣款。
        </p>
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p>
            近 {days} 天複核最終通過率
            <br />
            <strong>{pct(q.passed, q.resolved)}</strong>
          </p>
          <p>
            近 {days} 天申訴改判率
            <br />
            <strong>{pct(q.reversed, q.appeals)}</strong>
          </p>
        </div>
        <p className="text-sm">
          依最後決定日期，僅計入已結案的人工複核。改判率只涵蓋提出申訴且已結案者，無法代表整體誤判率。
        </p>
      </section>
      <section className={box} aria-label="日結核對">
        <h2 className="font-semibold">問幣日結核對</h2>
        <p className={faults.length ? 'text-rose-800' : 'text-teal-800'}>
          前 {d.books.length} 個完整日 · 需核對 {faults.length} 天
        </p>
        <p className="text-sm">
          台北時間，依分錄入帳日核對每筆借貸與流通增減。獎勵中轉依整日合計檢查，淨額應為零。今日尚未結束。首份紀錄保留，後續有變動需人工查核。收支明細另依交易完成時間計算。
        </p>
        <div className="max-h-80 space-y-2 overflow-auto">
          {d.books.map((b) => (
            <details className="rounded-lg bg-[#f8f6f1] p-3 text-sm" key={b.day}>
              <summary className="cursor-pointer">
                {b.day} · {b.entries} 筆 · {problem(b) ? '需核對' : '一致'}
              </summary>
              <p>
                借方 {num(b.debit)} · 貸方 {num(b.credit)} · 流通增減 {num(b.supply)} · 應增減{' '}
                {num(b.expected)}
              </p>
              <p>
                差異 {b.broken} 筆 · 缺分錄 {b.absent} 筆 · 獎勵中轉淨額 {num(b.clearing ?? 0)} 問幣
                {b.changed ? ' · 結日後變動' : ''}
              </p>
              <p>{b.checked_at ? '首次核對 ' + stamp(b.checked_at) : '尚未留下日結紀錄'}</p>
            </details>
          ))}
        </div>
        {faults.length > 0 && (
          <Link className="text-sm underline" href="/admin/reconciliation">
            檢視對帳差異
          </Link>
        )}
      </section>
    </>
  );
}

function Inventory({ data, days, supply }: { data: Report['inventory']; days: number; supply: number }) {
  const [rate, setRate] = useState('30');
  const rateOK = /^\d+(?:\.\d{1,2})?$/.test(rate) && Number(rate) <= 100;
  const forecast = (supply * Number(rate)) / 100;
  const [value, set] = useState('80');
  const valid = /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) <= 100;
  const coins = data.reduce((sum, v) => sum + v.coins, 0);
  return (
    <section className={box} aria-label="兌券成本與庫存">
      <h2 className="font-semibold">兌券成本與庫存</h2>
      <p className="text-sm">
        按已發出且待使用的問幣兌換券估算。履約成本比例為自行設定的試算值，請依實際合約調整。
      </p>
      <label className="block text-sm">
        履約成本占兌換問幣 %
        <input
          className="ml-2 w-24 max-w-full rounded-lg border p-2"
          type="number"
          min="0"
          max="100"
          step=".01"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {valid ? (
        <p role="status">
          待使用 {num(coins)} 問幣 · 預估履約成本 {num((coins * Number(value)) / 100)} 問幣
        </p>
      ) : (
        <p role="alert">請輸入 0 至 100，最多兩位小數。</p>
      )}
      <label className="block text-sm">
        流通問幣預估兌券率 %
        <input
          type="number"
          min="0"
          max="100"
          step=".01"
          value={rate}
          className="ml-2 w-24 max-w-full rounded-lg border p-2"
          onChange={(e) => setRate(e.target.value)}
        />
      </label>
      {!rateOK ? (
        <p role="alert">預估兌券率須為 0 至 100，最多兩位小數。</p>
      ) : (
        valid && (
          <>
            {display([
              ['流通問幣', supply],
              ['預估新增兌券', forecast],
              ['待使用兌換券', coins],
              ['合計履約成本試算', ((forecast + coins) * Number(value)) / 100],
            ])}
            <p className="text-sm">
              試算假設含鎖定的流通問幣按指定比例兌券，加上已發待用券後乘以履約成本比例。抽獎池及禮券應付不重複加計。比例為示例，並非帳面負債。
            </p>
          </>
        )
      )}
      <p className="text-sm">可供天數依近 {days} 天問幣兌換速度估算，其他兌換管道也可能消耗庫存。</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {data.map((v, i) => (
          <div key={i} className="min-w-0 rounded-lg bg-[#f8f6f1] p-3 text-sm">
            <strong>{v.name}</strong>
            <p>
              庫存 {v.stock < 0 ? '不限' : num(v.stock)} · 期間兌換 {v.volume} 張 ·{' '}
              {v.stock < 0
                ? '不限量'
                : v.stock === 0
                  ? '已無庫存'
                  : v.volume
                    ? '約可供 ' + num((v.stock * days) / v.volume) + ' 天'
                    : '尚無速度資料'}
            </p>
            <p>
              待使用 {v.pending} 張 · 成本試算 {valid ? num((v.coins * Number(value)) / 100) : '—'} 問幣
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
