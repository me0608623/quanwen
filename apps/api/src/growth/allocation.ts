import { arm, balanceRotation } from './experiment';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DbExecutor } from '../db';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';

export const sources = ['personal','urgent','new','discovery','random'] as const;
type Source = typeof sources[number];
// Interleave slots instead of exhausting the highest-scored group first.
export const cycle: Source[] = [
  'personal','urgent','personal','new','personal','discovery','personal','urgent','personal','new',
  'personal','urgent','personal','random','personal','discovery','personal','urgent','personal','new',
];
type Choice = {
  id:string; category:string|null; publishedAt:Date|null; expiresAt?:Date|null;
  targetCount?:number; completedCount?:number; externalUrl:string|null;
  isBrandSurvey?:boolean|null; couponTitle?:string|null; deadlineTier?:string|null;
};
type Pick = { order:number; source:Source; ticket:string };
const dayMs = 86400000;
const ephemeral = randomBytes(32);
function sign(value:string) {
  return createHmac('sha256', process.env.JWT_SECRET || ephemeral).update('qw-pick-v1:'+value).digest('base64url');
}

export function allocate(tasks: Choice[], user:string, interests:Set<string>, views:Map<string,number>,
  now = Date.now(), day = Math.floor((now+8*3600000)/dayMs)) {
  const seed = Buffer.from(sign(user),'base64url').readUInt32BE(0);
  const pool = tasks.filter(t => !t.externalUrl && !(t.isBrandSurvey && t.couponTitle) &&
    (!t.expiresAt || +t.expiresAt>now) && (t.completedCount ?? 0) < (t.targetCount ?? Infinity));
  const ranked = pool.map(t => {
    const age = t.publishedAt ? now - +t.publishedAt : 0;
    const hits = views.get(t.id) ?? 0;
    const fresh = !!t.publishedAt && age>=0 && age<3*dayMs;
    const low = hits < 5;
    const soon = t.expiresAt && +t.expiresAt-now <= 2*dayMs;
    const behind = age >= 3*dayMs && (t.completedCount ?? 0) < .5*(t.targetCount ?? 0);
    return {id:t.id, fresh, low, hits, urgent:soon || behind || (t.deadlineTier && t.deadlineTier!=='standard'),
      discovery:!!t.category && !interests.has(t.category), shuffle:sign(user+':'+day+':'+t.id)};
  });
  const queues = {
    personal: ranked,
    urgent: ranked.filter(t=>t.urgent).sort((a,b)=>a.hits-b.hits),
    new: ranked.filter(t=>t.fresh).sort((a,b)=>a.hits-b.hits || a.shuffle.localeCompare(b.shuffle)),
    discovery: ranked.filter(t=>t.discovery).sort((a,b)=>a.hits-b.hits || a.shuffle.localeCompare(b.shuffle)),
    random: [...ranked].sort((a,b)=>a.shuffle.localeCompare(b.shuffle)),
  };
  const cursor = {personal:0,urgent:0,new:0,discovery:0,random:0};
  const picks = new Map<string,Pick>();
  const next = (source: Source) => {
    const q = queues[source];
    while (cursor[source]<q.length && picks.has(q[cursor[source]].id)) cursor[source]++;
    return q[cursor[source]++];
  };
  // Bring one existing discovery opportunity forward, preserving the
  // twenty-card mix. Signed attribution follows the actual selection queue.
  const rotation = cycle.map((_,i) => cycle[(seed+day+i)%cycle.length]);
  const firstNew = rotation.indexOf('new');
  const slot = Math.min(3, ranked.length-1);
  if (slot >= 0 && firstNew > slot && queues.new.some(item => item.low)) {
    [rotation[slot], rotation[firstNew]] = [rotation[firstNew], rotation[slot]];
  }
  // Keep the same eligible inventory, signed attribution and source mix.
  // B prioritizes one low-exposure urgent slot without displacing a new slot.
  const slots = balanceRotation(rotation, arm(user, now) === 'B', queues.urgent.some(t => t.low));
  for (let i=0;i<ranked.length;i++) {
    let source = i < slots.length ? slots[i] : cycle[(seed+day+i)%cycle.length];
    let item = next(source);
    if (!item) {
      source = 'personal';
      item = next(source);
    }
    const body = [now,source,+item.fresh,+item.low].join('.');
    const ticket = body+'.'+sign(user+':'+item.id+':'+body);
    picks.set(item.id,{ order:i, source, ticket });
  }
  return picks;
}

export const Impression = z.object({
  id:z.string().uuid(), event:z.enum(['placed','seen','clicked']), ticket:z.string().max(160),
}).strict();

export async function recordPick(db:DbExecutor, member:{id:string;role:string}, input:z.infer<typeof Impression>) {
  if (!pilotEnabled() || member.role !== 'respondent') return;
  const parts = input.ticket.split('.');
  if (parts.length!==5) return;
  const [issued,source,fresh,low,signature] = parts;
  const age = Date.now()-Number(issued);
  if (!Number.isFinite(age) || age< -30000 || age>dayMs || !/^[\w-]{43}$/.test(signature)) return;
  const expected = sign(member.id+':'+input.id+':'+parts.slice(0,4).join('.'));
  if (!timingSafeEqual(Buffer.from(signature),Buffer.from(expected))) return;
  // Use the issue date so delayed/out-of-order events can't duplicate a card
  // across midnight. A click implies a view, including quick keyboard actions.
  await db.execute(sql`INSERT INTO task_recommendations AS t
      (member_id,survey_id,day,source,fresh,low,seen_at,clicked_at)
    SELECT u.id,s.id,(${new Date(Number(issued)).toISOString()}::timestamptz AT TIME ZONE 'Asia/Taipei')::date,
      ${source},${fresh==='1'},${low==='1'},
      CASE WHEN ${input.event!=='placed'} THEN now() END, CASE WHEN ${input.event==='clicked'} THEN now() END
    FROM users u,surveys s WHERE s.id=${input.id} AND u.id=${member.id}
      AND u.role='respondent' AND u.deleted_at IS NULL AND u.email NOT LIKE '%@guest.quanwen.local'
      AND s.surveyor_id<>u.id AND s.type='standard' AND s.external_url IS NULL
      AND ${pilotVisible(null,sql`s.id`)}
    ON CONFLICT (member_id,survey_id,day) DO UPDATE SET
      seen_at=coalesce(t.seen_at,excluded.seen_at),clicked_at=coalesce(t.clicked_at,excluded.clicked_at)
      WHERE (t.seen_at IS NULL AND excluded.seen_at IS NOT NULL)
        OR (t.clicked_at IS NULL AND excluded.clicked_at IS NOT NULL)`);
}
