import { taipeiDateKey } from '@/lib/datetime';

export const inviteLabel = {
  invited: '待回覆',
  accepted: '已加入',
  declined: '已婉拒',
  expired: '已到期',
  cancelled: '已取消',
  ended: '已結束',
  revoked: '認證已撤銷',
};
export const stages = {
  draft: '草稿',
  published: '已上架',
  paused: '已暫停',
  closed: '已結案',
  rejected: '已退回',
  pending_review: '待審核',
};
export const choices = { yes: '願意續購', maybe: '還在考慮', no: '暫不續購' };
export type Choice = keyof typeof choices;
export type Intent = {
  choice: Choice;
  reason: string;
  revision: number;
  followOn: string | null;
  submittedAt: string;
  contactedAt: string | null;
};
export type FormInfo = {
  id: string;
  title: string;
  status: keyof typeof stages;
  target: number;
  questions: number;
  reward: number;
  brand: boolean;
  coupon: string | null;
  couponUntil: string | null;
  tracked: boolean;
  publishedAt: string | null;
  expiresAt: string | null;
  tier: string;
  restricted: boolean;
  quick?: boolean;
};
export type Pilot = {
  id: string;
  name: string;
  enterpriseId: string;
  state: keyof typeof inviteLabel;
  invitedAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  changedAt: string;
  survey: FormInfo | null;
  history: Intent[];
  valid: number;
  pending: number;
  gross: number;
  paid: number;
  reimbursed: number;
  points: number;
  issued: number;
  redeemed: number;
  visitors: number;
  fresh: number;
};

export const pilotPath = '/promotions/pilot';
export function stats(rows: Pilot[]) {
  const live = rows.filter((p) => p.state === 'accepted');
  const seats = live.length + rows.filter((p) => p.state === 'invited').length;
  const launched = live.filter((p) => p.survey?.tracked);
  const answers = launched.flatMap((p) => p.history.slice(0, 1));
  const sum = (field: 'gross' | 'reimbursed' | 'valid' | 'issued' | 'redeemed' | 'points') =>
    launched.reduce((total, shop) => total + shop[field], 0);
  const valid = sum('valid');
  const net = sum('gross') - sum('reimbursed');
  const redeemed = sum('redeemed'),
    issued = sum('issued');
  return {
    summary: {
      net,
      valid,
      per: valid ? (net / valid).toFixed(2) + ' 問幣' : '—',
      issued,
      redeemed,
      redemption: ratio(redeemed, issued),
      points: sum('points'),
    },
    seats,
    joined: live.length,
    launched: launched.length,
    replies: answers.length,
    willing: answers.filter((a) => a.choice === 'yes').length,
    due: answers.filter((a) => followStatus(a) === '待聯絡').length,
  };
}
export function followStatus(answer?: Intent, today = taipeiDateKey()) {
  if (!answer) return '尚未回覆';
  if (answer.contactedAt) return '已聯絡';
  if (!answer.followOn) return '未約聯絡';
  return answer.followOn <= today ? '待聯絡' : '已排定';
}
export function ratio(part: number, total: number) {
  return total ? ((100 * part) / total).toFixed(1) + '%' : '—';
}
export function costs(p: Pilot) {
  const net = p.gross - p.reimbursed;
  return {
    net,
    per: p.valid ? (net / p.valid).toFixed(2) + ' 問幣' : '—',
    redemption: ratio(p.redeemed, p.issued),
    visit: p.visitors ? (net / p.visitors).toFixed(2) + ' 問幣' : '—',
  };
}
