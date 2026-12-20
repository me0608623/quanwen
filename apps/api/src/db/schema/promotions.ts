import { sql } from 'drizzle-orm';
import { boolean, date, jsonb, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';
import { surveys } from './surveys';

export const enterprises = pgTable('promotion_enterprises', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  registration: text('registration').notNull(),
  registrationKey: text('registration_key').notNull(),
  contact: text('contact').notNull(),
  website: text('website').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'revoked'] }).notNull().default('pending'),
  reason: text('reason'),
  reviewerId: uuid('reviewer_id').references(() => users.id),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => ({
  open: uniqueIndex('enterprise_open').on(t.ownerId).where(sql`${t.status} in ('pending','approved')`),
  approved: uniqueIndex('enterprise_approved').on(t.registrationKey).where(sql`${t.status} = 'approved'`),
}));

export const promotions = pgTable('promotions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  enterpriseId: uuid('enterprise_id').notNull().references(() => enterprises.id),
  brand: text('brand').notNull(),
  budget: integer('budget').notNull(),
  unitPrice: integer('unit_price').notNull(),
  targeting: jsonb('targeting'),
  spent: integer('spent').notNull().default(0),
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

// Daily delivery caps are independent of measured views and billable interactions.
export const promotionCaps = pgTable('promotion_caps', {
  viewerId: uuid('viewer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  campaignId: uuid('campaign_id').notNull().references(() => promotions.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  count: integer('count').notNull(),
}, t => ({ pk: primaryKey({ columns: [t.viewerId, t.campaignId] }) }));

export const promotionEvents = pgTable('promotion_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  campaignId: uuid('campaign_id').notNull().references(() => promotions.id, { onDelete: 'cascade' }),
  viewerId: uuid('viewer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  placement: text('placement', { enum: ['list','complete'] }).notNull(),
  servedAt: timestamp('served_at', { withTimezone: true }).defaultNow().notNull(),
  viewedAt: timestamp('viewed_at', { withTimezone: true }),
  clickedAt: timestamp('clicked_at', { withTimezone: true }),
  billedDay: date('billed_day'),
  cost: integer('cost').notNull().default(0),
}, t => ({
  charge: uniqueIndex('promotion_daily_charge').on(t.campaignId, t.viewerId, t.billedDay),
  attribution: index('promotion_clicks').on(t.viewerId, t.clickedAt),
}));
