import type { OfficeServices } from './member-office';
import { growthOverview } from "../admin/growth-overview";
import { qualityOverview } from "../admin/quality-overview";
import { serviceStatus } from "../common/operations";
import { memberMode } from "./member-mode";
import { memberAccess } from "./member-access";
import { intake } from "./intake";
import { parseGuestRole } from "./guest-role";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { JwtService } from "@nestjs/jwt";
import { sql } from "drizzle-orm";
import { json, type RequestHandler } from "express";
import type { AppDb } from "../db";

const publisher =
  /^(GET surveys(\/[a-f0-9-]{36}(\/(stats|conversion|analytics\/(power|scale-reliability|regression)|respondents|attachments|lifecycle|budget-check|export|trend|analyze\/cross-tab|export\.(xlsx|pdf|stats\.xlsx|responses\.json|stream\.csv)))?)?|POST surveys(\/[a-f0-9-]{36}\/(publish|pause|close|duplicate)|\/pricing-advice)?|PATCH surveys\/[a-f0-9-]{36}|(GET|POST) editor-drafts\/(new|[a-f0-9-]{36})(\/[a-f0-9-]+)?|GET user\/(subscription|usage))$/;
const responder =
  /^(GET tasks(\/(category-counts|history|districts|appeals|reputation\/history|[a-f0-9-]{36}(\/receipt)?))?|POST tasks\/(recommendations|visit|drafts|[a-f0-9-]{36}\/(draft|submit)|responses\/[a-f0-9-]{36}\/appeal))$/;
const common =
  /^GET (auth\/me|profile\/me|wallet(\/(balance|earnings-summary|transactions|points))?|notifications(\/unread-count)?)$/;

export function permitted(key: string, kind: string) {
  if (
    kind === "merchant" &&
    /^(GET promotions\/merchant\/report|POST promotions\/merchant\/(inspect|redeem))$/.test(
      key,
    )
  )
    return true;
  if (kind === "respondent" && key === "GET wallet/coupons") return true;
  if (common.test(key)) return true;
  if (kind === "respondent") return responder.test(key);
  return (kind === "surveyor" || kind === "merchant") && publisher.test(key);
}

export async function activate(
  db: AppDb,
  code: string,
  guest?: "surveyor" | "respondent",
) {
  // A guest key cannot be exchanged as an invitation or used for a different role.
  const hash = createHash("sha256")
    .update(guest ? `guest:${guest}:${code}` : code)
    .digest("hex");
  return db.transaction(async (tx) => {
    if (guest) {
      // Serialize admissions across instances, including retries for the same browser.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('qw_guest_admission'))`,
      );
      const existing = (
        await tx.execute(sql`SELECT 1 FROM beta_seats WHERE digest=${hash}`)
      ).rows.length;
      if (!existing) {
        const inserted =
          await tx.execute(sql`INSERT INTO beta_seats(label,kind,digest)
          SELECT ${"guest-" + randomUUID()}::text, ${guest}::text, ${hash}::text
          WHERE (SELECT count(*) FROM beta_seats WHERE label LIKE 'guest-%'
            AND activated > now() - interval '1 hour') < 120 RETURNING label`);
        if (!inserted.rows.length) throw new GuestLimit();
      }
    }
    const seat = (
      await tx.execute<{
        label: string;
        kind: string;
        user_id: string | null;
      }>(sql`
      SELECT label,kind,user_id FROM beta_seats WHERE digest=${hash} AND revoked IS NULL
      AND expires>now() FOR UPDATE`)
    ).rows[0];
    if (
      !seat ||
      (guest
        ? seat.kind !== guest || !seat.label.startsWith("guest-")
        : seat.label.startsWith("guest-"))
    )
      return;
    const { kind, label } = seat;
    const role =
      kind === "respondent"
        ? "respondent"
        : kind === "owner"
          ? "admin"
          : "surveyor";
    const email = label + "@closed.invalid";
    let sub = seat.user_id;
    if (!sub) {
      const title = (
        {
          owner: "管理員",
          respondent: "填答者",
          merchant: "店家",
          surveyor: "發卷者",
        } as Record<string, string>
      )[kind];
      sub = (
        await tx.execute<{
          id: string;
        }>(sql`INSERT INTO users(email,role,display_name,email_verified,role_selected_at,email_opt_out)
        VALUES(${email},${role},${title + " " + label.slice(-2)},${!guest},now(),true) RETURNING id`)
      ).rows[0].id;
      if (role === "respondent")
        await tx.execute(
          sql`INSERT INTO respondent_profiles(user_id,is_onboarding_done) VALUES(${sub},true)`,
        );
      if (role === "surveyor")
        await tx.execute(
          sql`INSERT INTO surveyor_profiles(user_id,is_onboarding_done,is_verified) VALUES(${sub},true,${!guest})`,
        );
      // A synthetic issuer exists only in the isolated cohort, never in the production business directory.
      if (kind === "merchant")
        await tx.execute(sql`INSERT INTO promotion_enterprises
        (owner_id,name,registration,registration_key,contact,website,status,reason,reviewed_at)
        VALUES(${sub},${"模擬店家 " + label.slice(-2)},${label},${label},${email},'https://closed.invalid',
        'approved','僅限封測模擬核銷，無真實兌換價值',now())`);
      const credit = role === "surveyor" ? 5000 : 0;
      await tx.execute(
        sql`INSERT INTO wallets(user_id,cash_balance) VALUES(${sub},${credit})`,
      );
      if (credit) {
        const entry = (
          await tx.execute<{ id: string }>(sql`INSERT INTO transactions
          (user_id,type,amount,status,note,completed_at,external_provider,external_ref,metadata)
          VALUES(${sub},'admin_adjustment',${credit},'success','封測問幣・不可兌現',now(),'beta',${label},'{"direction":"increase"}') RETURNING id`)
        ).rows[0];
        await tx.execute(sql`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
          VALUES(${entry.id},'platform_adjustment',${credit},0),(${entry.id},${"wallet_" + sub},0,${credit})`);
      }
      await tx.execute(
        sql`UPDATE beta_seats SET user_id=${sub},activated=now() WHERE label=${label}`,
      );
    }
    return { sub, role, email, kind, label };
  });
}

class GuestLimit extends Error {}

// Mounted before static files, callbacks and Nest controllers. All paths
// except liveness, public intake and sign-in require an active account.
export function closedAccess(db: AppDb, services?:OfficeServices): RequestHandler {
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const requests = intake(db);
  const members = memberAccess(db, jwt, permitted,services);
  const parse = json({ limit: "4kb" });
  let windowStart = 0,
    tries = 0;
  return (req, res, next) => {
    const path = req.path;
    if (path === "/health" && req.method === "GET") {
      // Anonymous liveness only. Do not change CORS on auth or data routes.
      const origin = req.headers.origin;
      if (!origin) return next();
      res.set("Cache-Control", "private, no-store");
      res.vary("Origin");
      if (
        (origin !== "https://quanwen.tw" &&
          origin !== "https://beta.quanwen.tw") ||
        req.headers.authorization ||
        req.headers.cookie ||
        req.originalUrl !== "/health"
      ) {
        res.status(403).end();
        return;
      }
      res.set("Access-Control-Allow-Origin", origin);
      res.status(204).end();
      return;
    }
    res.set("Cache-Control", "private, no-store");
    const deny = (status = 403) =>
      res.status(status).json({
        message:
          status === 401 ? "使用資格無效、已停用或已到期" : "目前未開放此操作",
      });
    if (
      !/^\/api\/v1\/[a-zA-Z0-9./_-]+$/.test(path) ||
      path.includes("..") ||
      path.includes("//")
    ) {
      deny();
      return;
    }
    const key = req.method + " " + path.slice(8);
    const run = async () => {
      if (key === "POST beta/inquiries" || key === "POST beta/progress") {
        if (req.originalUrl !== path || !req.is("application/json"))
          return deny(400);
        return requests.receive(req.body, res, key === "POST beta/progress");
      }
      if (memberMode()) return members(req, res, next, key);
      if (key === "POST beta/access") {
        if (Date.now() - windowStart >= 60000) {
          tries = 0;
          windowStart = Date.now();
        }
        if (++tries > 100) return deny(429);
        if (req.originalUrl !== path || !req.is("application/json"))
          return deny(400);
        const guest = parseGuestRole(req.body);
        if (
          !guest &&
          Object.prototype.hasOwnProperty.call(req.body ?? {}, "guest")
        )
          return deny(400);
        const resume = req.get("x-qw-guest");
        if (guest && resume !== undefined && !/^[a-f0-9]{64}$/.test(resume))
          return deny(400);
        const code = guest
          ? (resume ?? randomBytes(32).toString("hex"))
          : req.body?.code;
        if (typeof code !== "string" || !/^[\w-]{16,64}$/.test(code))
          return deny(401);
        const identity = await activate(db, code, guest ?? undefined);
        if (!identity) return deny(401);
        const token = jwt.sign(identity, {
          audience: "closed-v1",
          expiresIn: "12h",
        });
        return res.json({
          token,
          id: identity.sub,
          kind: identity.kind,
          ...(guest && !resume ? { guestKey: code } : {}),
        });
      }
      let user: { sub: string; label: string };
      try {
        user = jwt.verify(
          req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? "",
          { audience: "closed-v1", algorithms: ["HS256"] },
        );
      } catch {
        return deny(401);
      }
      const seat = (
        await db.execute<{ label: string; kind: string; expires: string }>(sql`
        SELECT label,kind,expires FROM beta_seats s JOIN users u ON u.id=s.user_id
        WHERE s.label=${user.label} AND u.id=${user.sub} AND revoked IS NULL AND expires>now()
        AND u.status='active' AND u.deleted_at IS NULL`)
      ).rows[0];
      if (!seat) return deny(401);
      if (key === "GET beta/session") return res.json(seat);
      if (key === "POST beta/feedback") {
        const body =
          typeof req.body?.body === "string" ? req.body.body.trim() : "";
        if (!body || body.length > 600) return deny(400);
        const result =
          await db.execute(sql`INSERT INTO beta_feedback(label,body)
          SELECT ${seat.label}::text,${body}::text WHERE
          (SELECT count(*) FROM beta_feedback WHERE label=${seat.label} AND created>now()-interval '1 day')<20 RETURNING id`);
        return result.rows.length ? res.json({ ok: true }) : deny(429);
      }
      if (seat.kind === "owner") {
        if (key === "POST beta/inbox" || key === "POST beta/process")
          return requests.manage(req.body, res, key === "POST beta/process");
        if (key === "GET beta/overview")
          return res.json({
            service: await serviceStatus(db),
            quality: await qualityOverview(db),
            growth: await growthOverview(db),
            seats: (
              await db.execute(
                sql`SELECT label,kind,activated,revoked,expires FROM beta_seats WHERE kind<>'owner' ORDER BY label`,
              )
            ).rows,
            messages: (
              await db.execute(
                sql`SELECT label,body,created FROM beta_feedback ORDER BY id DESC LIMIT 100`,
              )
            ).rows,
          });
        if (key === "POST beta/revoke" && typeof req.body?.label === "string") {
          const result =
            await db.execute(sql`UPDATE beta_seats SET revoked=now() WHERE label=${req.body.label}
            AND kind<>'owner' AND revoked IS NULL RETURNING label`);
          return result.rows.length ? res.json({ ok: true }) : deny(400);
        }
      }
      if (!permitted(key, seat.kind)) return deny();
      return next();
    };
    const start = () => {
      void run().catch((error) => {
        if (error instanceof GuestLimit) return deny(429);
        res.status(503).json({ message: "平台服務暫時無法連線，請稍後重試" });
      });
    };
    if ((path.startsWith("/api/v1/beta/") || path.startsWith("/api/v1/members/")) && req.method === "POST") {
      parse(req, res, (err) => {
        if (err) deny(400);
        else start();
      });
    } else start();
  };
}
