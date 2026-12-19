import { boolean, date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';
import { surveys } from './surveys';

export const promotions = pgTable('promotions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  brand: text('brand').notNull(),
  headline: text('headline').notNull(),
  copy: text('copy').notNull(),
  surveyId: uuid('survey_id').references(() => surveys.id, { onDelete: 'cascade' }),
  url: text('url'),
  placement: text('placement', { enum: ['list', 'complete', 'both'] }).notNull(),
  dailyLimit: integer('daily_limit').notNull(),
  active: boolean('active').notNull().default(false),
  deliveries: integer('deliveries').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => ({ owner: index('promotions_owner_idx').on(t.ownerId) }));

// Per-account counters only. No answers, browser fingerprints or click history.
export const promotionCaps = pgTable('promotion_caps', {
  viewerId: uuid('viewer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  campaignId: uuid('campaign_id').notNull().references(() => promotions.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  count: integer('count').notNull(),
}, t => ({ pk: primaryKey({ columns: [t.viewerId, t.campaignId] }) }));
