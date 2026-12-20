import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';

type Fields = Record<string, string>;
const merchant = '3002607';
const origin = 'https://payment-stage.ecpay.com.tw';
const preview = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';
export const checkout = origin + '/Cashier/AioCheckOut/V5';
const timestamp = () => Math.floor(Date.now() / 1000);
const unavailable = () => new ServiceUnavailableException('綠界測試站暫時無法核對交易，請稍後更新。');
function credentials() {
  const { QW_STAGE_HASH_KEY: key, QW_STAGE_HASH_IV: iv } = process.env;
  if (
    process.env.QUANWEN_PREVIEW !== '1' ||
    process.env.RENDER_SERVICE_ID !== 'srv-dcigej4ipgvc7391fb30' ||
    process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.QW_TEST_PROJECT_REF !== 'ocjpoevqxedjglxarteh' ||
    !key ||
    !iv ||
    key.length !== 16 ||
    iv.length !== 16
  )
    throw unavailable();
  return { key, iv };
}

export function stageMac(params: Fields) {
  const { key, iv } = credentials();
  const body = Object.keys(params)
    .filter((k) => k !== 'CheckMacValue')
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
    .map((k) => k + '=' + params[k])
    .join('&');
  const encoded = encodeURIComponent('HashKey=' + key + '&' + body + '&HashIV=' + iv)
    .replace(/%20/g, '+')
    .replace(/~/g, '%7E')
    .replace(/'/g, '%27')
    .toLowerCase();
  return createHash('sha256').update(encoded).digest('hex').toUpperCase();
}
function valid(p: Fields) {
  return (
    p.MerchantID === merchant &&
    /^[A-F0-9]{64}$/.test(p.CheckMacValue) &&
    timingSafeEqual(Buffer.from(p.CheckMacValue), Buffer.from(stageMac(p)))
  );
}
function signed(params: Fields): Fields {
  const fields = { MerchantID: merchant, ...params };
  return { ...fields, CheckMacValue: stageMac(fields) };
}
async function request(url: string, body: URLSearchParams | string) {
  const r = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded',
    },
    body,
  });
  if (!r.ok) throw unavailable();
  return r;
}
async function post(path: string, fields: Fields) {
  const r = await request(origin + path, new URLSearchParams(signed(fields)));
  const p = new URLSearchParams(await r.text());
  if ([...p.keys()].some((k) => p.getAll(k).length > 1)) throw unavailable();
  return Object.fromEntries(p);
}

@Injectable()
export class StageGateway {
  ready() {
    try {
      credentials();
      return true;
    } catch {
      return false;
    }
  }
  checkout(ref: string, amount: number) {
    const date = new Date(Date.now() + 8 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')
      .replace(/-/g, '/');
    return {
      url: checkout,
      fields: signed({
        MerchantTradeNo: ref,
        MerchantTradeDate: date,
        PaymentType: 'aio',
        TotalAmount: String(amount),
        TradeDesc: 'QuanWenTest',
        ItemName: '券問測試儲值 ' + amount + ' 問幣',
        ReturnURL: 'https://quanwen-api-survey-preview.onrender.com/stage/ecpay/notify',
        ClientBackURL: preview + '/dashboard/promotions?stage=return',
        ChoosePayment: 'Credit',
        EncryptType: '1',
      }),
    };
  }
  notice(body: unknown) {
    if (!body || typeof body !== 'object' || Object.values(body).some((v) => typeof v !== 'string'))
      return null;
    const p = body as Fields;
    if (
      !valid(p) ||
      !/^[A-Z0-9]{20}$/.test(p.MerchantTradeNo) ||
      p.SimulatePaid === '1' ||
      !p.TradeAmt?.match(/^\d+$/)
    )
      return null;
    return { ref: p.MerchantTradeNo, amount: Number(p.TradeAmt) };
  }
  // A public sandbox signature is not proof of payment. Only our own
  // server-to-server lookup at the fixed stage endpoint can authorize credit.
  async query(ref: string, amount: number) {
    const p = await post('/Cashier/QueryTradeInfo/V5', {
      MerchantTradeNo: ref,
      TimeStamp: String(timestamp()),
    });
    if (!valid(p) || p.MerchantTradeNo !== ref || p.TradeAmt !== String(amount) || p.SimulatePaid === '1')
      throw unavailable();
    if (p.TradeStatus === '10200095') return { state: 'failed' as const };
    if (p.TradeStatus === '0') return { state: 'pending' as const };
    if (
      p.TradeStatus !== '1' ||
      !/^Credit/.test(p.PaymentType) ||
      !/^[A-Za-z0-9]{1,20}$/.test(p.TradeNo ?? '')
    )
      throw unavailable();
    return { state: 'paid' as const, trade: p.TradeNo };
  }
  // The AIO refund guide links to the encrypted card-detail API for
  // orders where the card authorization callback was not received.
  async card(ref: string, amount: number) {
    const { key, iv } = credentials();
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    const data = encodeURIComponent(JSON.stringify({ MerchantID: merchant, MerchantTradeNo: ref }));
    const Data = Buffer.concat([cipher.update(data), cipher.final()]).toString('base64');
    const response = await request(
      'https://ecpayment-stage.ecpay.com.tw/1.0.0/CreditDetail/QueryTrade',
      JSON.stringify({ MerchantID: merchant, RqHeader: { Timestamp: timestamp() }, Data }),
    );
    const envelope = (await response.json()) as { MerchantID: string; TransCode: number; Data: string };
    if (envelope.MerchantID !== merchant || Number(envelope.TransCode) !== 1) throw unavailable();
    const decipher = createDecipheriv('aes-128-cbc', key, iv);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(envelope.Data, 'base64')),
      decipher.final(),
    ]).toString();
    const result = JSON.parse(decodeURIComponent(plain.replace(/\+/g, ' ')));
    const value = result.RtnValue;
    if (result.RtnMsg || !value || Number(value.Amount ?? value['Amount ']) !== amount) throw unavailable();
    // For an authorized payment with no capture, ECPay sends {} instead of [].
    const raw = result.CloseData ?? value.CloseData ?? [];
    if (!Array.isArray(raw) && (typeof raw !== 'object' || Object.keys(raw).length)) throw unavailable();
    const rows: { Status: string; Amount: number; DateTime: string }[] = Array.isArray(raw) ? raw : [];
    const active = rows.filter((r) => r.Status !== 'Operation canceled');
    if (active.some((r) => Number(r.Amount) === -amount && ['Captured', 'To be captured'].includes(r.Status)))
      return 'returned';
    const status =
      active.filter((r) => Number(r.Amount) > 0).sort((a, b) => b.DateTime.localeCompare(a.DateTime))[0]
        ?.Status ?? value.Status;
    if (['Cancelled', 'Canceled'].includes(status)) return 'returned';
    if (['Authorized', 'Operation canceled'].includes(status)) return 'N';
    if (status === 'To be captured') return 'E';
    if (status === 'Captured') return 'R';
    throw unavailable();
  }
  async action(ref: string, trade: string, amount: number, action: 'E' | 'N' | 'R') {
    const r = await post('/CreditDetail/DoAction', {
      MerchantTradeNo: ref,
      TradeNo: trade,
      TotalAmount: String(amount),
      Action: action,
    });
    if (r.MerchantID !== merchant || r.MerchantTradeNo !== ref || r.TradeNo !== trade) throw unavailable();
    if (r.RtnCode !== '1' && !/^\d+$/.test(r.RtnCode ?? '')) throw unavailable();
    return r.RtnCode === '1';
  }
}
