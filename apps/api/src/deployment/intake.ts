import { createHash, createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Response } from "express";
import type { AppDb } from "../db";
import { CryptoService } from "../common/crypto.service";
import { validIntakeText } from "./intake-text";

// Executed only inside the checked, isolated search_path. No changes to existing rows.
export const INTAKE_DDL = `
  CREATE TABLE IF NOT EXISTS brand_inquiries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket text UNIQUE NOT NULL, email_key text NOT NULL, fingerprint text NOT NULL,
    payload text NOT NULL, status text NOT NULL DEFAULT 'received'
      CHECK (status IN ('received','reviewing','contacted','closed')),
    created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON brand_inquiries FROM PUBLIC;
  CREATE INDEX IF NOT EXISTS brand_received ON brand_inquiries(created DESC,id DESC);
  CREATE INDEX IF NOT EXISTS brand_sender ON brand_inquiries(email_key,created DESC);
`;
const code = z.string().regex(/^[a-f0-9]{32}$/);
const status = z.enum(["received", "reviewing", "contacted", "closed"]);
const progress = z.strictObject({ code });
const change = z.strictObject({ id: z.uuid(), status, previous: status });
const list = z.strictObject({ before: z.uuid().optional() });
const fields = {
  code,
  consent: z.literal(true),
  website: z.literal(""),
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((v) => v.toLowerCase()),
  message: z
    .string()
    .trim()
    .max(350)
    .refine((v) => validIntakeText(v, true)),
};
const inquiry = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...fields,
      kind: z.literal("join"),
      role: z.enum(["我想發問卷", "我想填問卷", "我代表店家或企業"]),
      company: z.literal(""),
    }),
    z.strictObject({
      ...fields,
      kind: z.literal("partner"),
      role: z.enum([
        "顧客問卷與市場調查",
        "優惠券與到店核銷",
        "品牌推廣合作",
        "其他合作需求",
      ]),
      company: z
        .string()
        .trim()
        .min(1)
        .max(60)
        .refine((v) => validIntakeText(v)),
    }),
  ])
  .refine((v) => v.kind === "join" || !!v.message);

function invalid(res: Response) {
  return res.status(400).json({ message: "請檢查表單內容。" });
}
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function intake(db: AppDb) {
  const cipher = new CryptoService();
  const sign = (value: string) =>
    createHmac("sha256", process.env.JWT_SECRET!)
      .update("brand-v1:" + value)
      .digest("hex");
  let until = 0,
    submissions = 0,
    queries = 0;
  const limit = (res: Response) =>
    res.set("Retry-After", "60").status(429).json({ message: "請稍後再試。" });
  return {
    async receive(body: unknown, res: Response, lookup: boolean) {
      if (Date.now() >= until) {
        until = Date.now() + 60000;
        submissions = queries = 0;
      }
      if (lookup) {
        if (++queries > 180) return limit(res);
        const parsed = progress.safeParse(body);
        if (!parsed.success) return invalid(res);
        const record = (
          await db.execute(
            sql`SELECT status,updated FROM brand_inquiries WHERE ticket=${digest(parsed.data.code)}`,
          )
        ).rows[0];
        return record
          ? res.json(record)
          : res.status(404).json({ message: "查無紀錄。" });
      }
      if (++submissions > 60) return limit(res);
      const parsed = inquiry.safeParse(body);
      if (!parsed.success) return invalid(res);
      const { code, email, kind, role, company, message } = parsed.data;
      const content = JSON.stringify({ kind, role, email, company, message });
      const ticket = digest(code),
        sender = sign(email),
        fingerprint = sign(content);
      const outcome = await db.transaction(async (tx) => {
        // Serialize checks and insert together, including concurrent retries on other workers.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('qw.intake'))`,
        );
        const previous = (
          await tx.execute(
            sql`SELECT fingerprint FROM brand_inquiries WHERE ticket=${ticket}`,
          )
        ).rows[0];
        if (previous) return previous.fingerprint === fingerprint ? 200 : 409;
        const [counts] = (
          await tx.execute(sql`
          SELECT count(*)::int AS total, count(*) FILTER (WHERE fingerprint=${fingerprint})::int AS same
          FROM brand_inquiries WHERE email_key=${sender} AND created>now()-interval '24 hours'`)
        ).rows;
        if (Number(counts.same) > 0) return 409;
        if (Number(counts.total) >= 5) return 429;
        await tx.execute(sql`INSERT INTO brand_inquiries(ticket,email_key,fingerprint,payload)
          VALUES(${ticket},${sender},${fingerprint},${cipher.encrypt(content)})`);
        return 201;
      });
      if (outcome === 429)
        return res.status(429).json({ message: "已達每日上限。" });
      if (outcome === 409)
        return res.status(409).json({ message: "請確認先前是否已送件。" });
      return res.status(outcome).json({ received: true });
    },
    async manage(body: unknown, res: Response, update: boolean) {
      if (update) {
        const result = change.safeParse(body);
        if (!result.success) return invalid(res);
        const { id, status, previous } = result.data;
        const row = (
          await db.execute(sql`UPDATE brand_inquiries SET updated=now(),status=${status}
          WHERE id=${id} AND status=${previous} RETURNING status,updated`)
        ).rows[0];
        return row
          ? res.json(row)
          : res.status(409).json({ message: "請重新整理收件匣。" });
      }
      const result = list.safeParse(body);
      if (!result.success) return invalid(res);
      const before = result.data.before;
      const rows = (
        await db.execute<{
          id: string;
          payload: string;
          created: string;
          updated: string;
          status: string;
        }>(sql`
        SELECT id,created,updated,status,payload FROM brand_inquiries
        ${before ? sql`WHERE (created,id)<(SELECT created,id FROM brand_inquiries WHERE id=${before})` : sql``}
        ORDER BY created DESC,id DESC LIMIT 21`)
      ).rows;
      return res.json({
        items: rows
          .slice(0, 20)
          .map(({ payload, ...item }) => ({
            ...JSON.parse(cipher.decrypt(payload)),
            ...item,
          })),
        more: rows.length > 20,
      });
    },
  };
}
