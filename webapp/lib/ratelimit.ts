import "server-only";
// Our own fixed-window limiter for everything outside /api/auth (Better Auth limits those).
// One upsert per check, in the RateBucket table; expired rows are deleted by maintenance.
import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const RULES = {
  read: { window: 60, max: 120 },
  "write-min": { window: 60, max: 60 },
  "write-day": { window: 86400, max: 600 },
  share: { window: 3600, max: 20 },
  import: { window: 60, max: 5 },
  "shared-read": { window: 60, max: 120 },
  "report-hour": { window: 3600, max: 5 },
  "report-day": { window: 86400, max: 20 },
  "me-read": { window: 60, max: 120 },
  "me-patch": { window: 3600, max: 10 },
  "me-export": { window: 3600, max: 3 },
  "me-delete": { window: 3600, max: 3 },
  "mail-hour": { window: 3600, max: 5 },
  "mail-day": { window: 86400, max: 10 },
  admin: { window: 60, max: 600 },
  "admin-fail": { window: 60, max: 10 },
} as const;
export type Rule = keyof typeof RULES;

function bucket(rule: Rule, subject: string, now = Date.now()) {
  const { window } = RULES[rule];
  const start = Math.floor(now / 1000 / window) * window;
  return { key: `${rule}:${subject}:${start}`, expires: new Date((start + window) * 1000), retryAfter: Math.max(1, start + window - Math.floor(now / 1000)) };
}

/** Counts one hit. Returns whether it is within the rule and the seconds until the window resets. */
export async function hit(rule: Rule, subject: string): Promise<{ ok: boolean; count: number; retryAfter: number }> {
  const b = bucket(rule, subject);
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateBucket" ("key", "count", "expires") VALUES (${b.key}, 1, CAST(${b.expires.toISOString()} AS timestamp))
    ON CONFLICT ("key") DO UPDATE SET "count" = "RateBucket"."count" + 1
    RETURNING "count"`;
  const count = Number(rows[0]?.count ?? 1);
  return { ok: count <= RULES[rule].max, count, retryAfter: b.retryAfter };
}

/** The current count without adding to it. */
export async function peek(rule: Rule, subject: string): Promise<{ ok: boolean; count: number; retryAfter: number }> {
  const b = bucket(rule, subject);
  const row = await prisma.rateBucket.findUnique({ where: { key: b.key } });
  const count = row?.count ?? 0;
  return { ok: count < RULES[rule].max, count, retryAfter: b.retryAfter };
}

export function tooMany(retryAfter: number): ApiError {
  return new ApiError(429, "rate_limited", "Too many requests. Wait a moment and try again.", undefined, { "Retry-After": String(retryAfter) });
}

/** Counts one hit against each rule; throws a 429 with Retry-After when any is over. */
export async function limit(rules: Rule | Rule[], subject: string): Promise<void> {
  for (const rule of Array.isArray(rules) ? rules : [rules]) {
    const r = await hit(rule, subject);
    if (!r.ok) throw tooMany(r.retryAfter);
  }
}
