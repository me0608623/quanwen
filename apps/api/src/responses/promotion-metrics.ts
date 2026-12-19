import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';

type Row = {
  campaign: string;
  placement: 'list' | 'complete';
  impressions: number;
  clicks: number;
  conversions: number;
  charged: number;
  cost: number;
  reach: number;
};

// Count the latest eligible click across all campaigns for the same survey.
// The response status is read at report time, so moderation and appeals are reflected
// without exposing a respondent ID, a response ID, or any answers to advertisers.
export async function promotionMetrics(db: AppDb, owner: string) {
  const result = await db.execute(sql`
    SELECT e.campaign_id AS campaign, e.placement,
      count(e.viewed_at)::int AS impressions, count(e.clicked_at)::int AS clicks,
      count(DISTINCT e.viewer_id) FILTER (WHERE e.viewed_at IS NOT NULL)::int AS reach,
      count(e.billed_day)::int AS charged, sum(e.cost)::int AS cost,
      count(r.id)::int AS conversions
    FROM promotion_events e JOIN promotions p ON p.id = e.campaign_id
    LEFT JOIN survey_responses r ON p.survey_id = r.survey_id AND e.viewer_id = r.respondent_id
      AND r.status IN ('submitted','rewarded')
      AND r.submitted_at >= e.clicked_at
      AND r.submitted_at < e.clicked_at + interval '7 days'
      AND NOT EXISTS (
        SELECT 1 FROM promotion_events newer JOIN promotions other ON other.id = newer.campaign_id
        WHERE other.survey_id = p.survey_id AND newer.viewer_id = e.viewer_id
          AND newer.clicked_at <= r.submitted_at
          AND (newer.clicked_at, newer.id) > (e.clicked_at, e.id)
      )
    WHERE p.owner_id = ${owner}
    GROUP BY GROUPING SETS ((e.campaign_id, e.placement), (e.campaign_id))
  `);
  const byCampaign = new Map<string, Record<string, Omit<Row, 'campaign' | 'placement'>>>();
  for (const { campaign, placement, ...counts } of result.rows as unknown as Row[]) {
    const slots = byCampaign.get(campaign) ?? {};
    slots[placement ?? 'total'] = counts;
    byCampaign.set(campaign, slots);
  }
  return byCampaign;
}
