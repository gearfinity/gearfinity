import "server-only";
// The admin API (design 8.4): the contract with Luna's hourly review job. Bearer token compared in
// constant time; 503 when the token is not configured (the API is off, not open); failed attempts
// limited per IP. No email address appears anywhere except GET /users/[id].
import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError, clientIp, ipKey, isObj } from "@/lib/api";
import { emailHash } from "@/lib/auth";
import type { Prisma } from "@/lib/generated/prisma/client";
import { Prisma as P } from "@/lib/generated/prisma/client";
import { prisma, type Tx } from "@/lib/prisma";
import { hit, limit, peek, tooMany } from "@/lib/ratelimit";
import { emit, nextStatus, type ModInput, type ModState } from "@/lib/moderation/content";

const digest = (s: string) => createHash("sha256").update(s, "utf-8").digest();

/** Throws unless the request carries the admin token. Returns the actor's rate subject. */
export async function requireAdmin(req: Request): Promise<void> {
  const token = process.env.MODERATION_ADMIN_TOKEN;
  if (!token) throw new ApiError(503, "admin_off", "The admin API is not configured.");
  const ipSub = `ip:${ipKey(clientIp(req))}`;
  const failed = await peek("admin-fail", ipSub);
  if (!failed.ok) throw tooMany(failed.retryAfter);
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!given || !timingSafeEqual(digest(given), digest(token))) {
    await hit("admin-fail", ipSub);
    throw new ApiError(401, "unauthorized", "Missing or wrong token.");
  }
  await limit("admin", "t:" + digest(token).toString("hex").slice(0, 16));
}

// ───────── item and author shapes ─────────

const itemInclude = { build: { select: { id: true, shareId: true, name: true, visibility: true } } } as const;
type ItemRow = Prisma.UserContentGetPayload<{ include: typeof itemInclude }>;

export interface AdminItem {
  id: string;
  field: string;
  text: string;
  textHash: string;
  status: string;
  verdict: string;
  rules: string[];
  reportCount: number;
  exposed: boolean;
  updatedAt: string;
  authorId: string;
  build: { id: string; shareId: string | null; name: string; url: string | null; siblings: string[] } | null;
}
export interface AdminAuthor {
  id: string;
  displayName: string | null;
  suspended: boolean;
  createdAt: string;
  sharedBuilds: number;
  hiddenItems: number;
}

async function loadItems(ids: string[], origin: string): Promise<Map<string, AdminItem>> {
  const out = new Map<string, AdminItem>();
  if (!ids.length) return out;
  const rows: ItemRow[] = await prisma.userContent.findMany({ where: { id: { in: ids } }, include: itemInclude });
  const buildIds = [...new Set(rows.map((r) => r.buildId).filter(Boolean))] as string[];
  const sibs = buildIds.length ? await prisma.userContent.findMany({ where: { buildId: { in: buildIds } }, select: { id: true, buildId: true } }) : [];
  for (const r of rows) {
    out.set(r.id, {
      id: r.id,
      field: r.field,
      text: r.text,
      textHash: r.textHash,
      status: r.status,
      verdict: r.verdict,
      rules: r.rules,
      reportCount: r.reportCount,
      exposed: r.exposed,
      updatedAt: r.updatedAt.toISOString(),
      authorId: r.authorId,
      build: r.build
        ? {
            id: r.build.id,
            shareId: r.build.shareId,
            name: r.build.name,
            url: r.build.shareId ? `${origin}/b/${r.build.shareId}` : null,
            siblings: sibs.filter((s) => s.buildId === r.buildId && s.id !== r.id).map((s) => s.id),
          }
        : null,
    });
  }
  return out;
}

async function loadAuthors(ids: string[]): Promise<Map<string, AdminAuthor>> {
  const out = new Map<string, AdminAuthor>();
  if (!ids.length) return out;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, suspendedAt: true, createdAt: true } });
  const shared = await prisma.build.groupBy({ by: ["ownerId"], where: { ownerId: { in: ids }, shareId: { not: null } }, _count: { _all: true } });
  const hidden = await prisma.userContent.groupBy({ by: ["authorId"], where: { authorId: { in: ids }, status: "HIDDEN" }, _count: { _all: true } });
  for (const u of users)
    out.set(u.id, {
      id: u.id,
      displayName: u.displayName,
      suspended: !!u.suspendedAt,
      createdAt: u.createdAt.toISOString(),
      sharedBuilds: shared.find((s) => s.ownerId === u.id)?._count._all ?? 0,
      hiddenItems: hidden.find((h) => h.authorId === u.id)?._count._all ?? 0,
    });
  return out;
}

export async function getItem(id: string, origin: string): Promise<{ item: AdminItem; author: AdminAuthor | null } | null> {
  const item = (await loadItems([id], origin)).get(id);
  if (!item) return null;
  return { item, author: (await loadAuthors([item.authorId])).get(item.authorId) ?? null };
}

export async function getUserDetail(id: string) {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) return null;
  const [builds, sharedBuilds, hiddenItems, reportsAgainst] = await Promise.all([
    prisma.build.count({ where: { ownerId: id } }),
    prisma.build.count({ where: { ownerId: id, shareId: { not: null } } }),
    prisma.userContent.count({ where: { authorId: id, status: "HIDDEN" } }),
    prisma.report.count({ where: { build: { ownerId: id } } }),
  ]);
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    createdAt: u.createdAt.toISOString(),
    suspendedAt: u.suspendedAt?.toISOString() ?? null,
    suspendedReason: u.suspendedReason,
    builds,
    sharedBuilds,
    hiddenItems,
    reportsAgainst,
  };
}

// ───────── health and feed ─────────

export async function health() {
  const last = await prisma.moderationEvent.findFirst({ orderBy: { seq: "desc" }, select: { seq: true } });
  return { ok: true, version: 1, time: new Date().toISOString(), latestSeq: (last?.seq ?? BigInt(0)).toString() };
}

export const EVENT_TYPES = ["CONTENT_EXPOSED", "CONTENT_CHANGED", "FILTER_FLAGGED", "REPORTED", "AUTO_HIDDEN", "ACTION", "USER_SUSPENDED", "USER_RESTORED"] as const;
type EventType = (typeof EVENT_TYPES)[number];
/** Events younger than this are not served: sequence numbers are handed out before commit. */
export const FEED_DELAY_MS = 10_000;
export const EVENT_RETENTION_DAYS = 180;

export async function feed(params: URLSearchParams, origin: string) {
  const afterS = params.get("after") ?? "0";
  if (!/^\d{1,19}$/.test(afterS)) throw new ApiError(422, "bad_after", "after must be a sequence number (a decimal string).");
  const after = BigInt(afterS);
  const limitS = params.get("limit");
  const lim = limitS === null ? 100 : Number(limitS);
  if (!Number.isInteger(lim) || lim < 1 || lim > 200) throw new ApiError(422, "bad_limit", "limit must be 1 to 200.");
  let types: EventType[] | null = null;
  const typesS = params.get("types");
  if (typesS) {
    const t = typesS.split(",").map((s) => s.trim()).filter(Boolean);
    const bad = t.filter((x) => !(EVENT_TYPES as readonly string[]).includes(x));
    if (bad.length) throw new ApiError(422, "bad_types", `Unknown event types: ${bad.join(", ")}.`);
    types = t as EventType[];
  }

  const oldest = await prisma.moderationEvent.findFirst({ orderBy: { seq: "asc" }, select: { seq: true, createdAt: true } });
  if (after > BigInt(0) && oldest && after < oldest.seq - BigInt(1) && oldest.createdAt.getTime() < Date.now() - (EVENT_RETENTION_DAYS - 1) * 86400_000)
    throw new ApiError(410, "cursor_expired", "The cursor is older than the oldest kept event. Restart from oldestSeq - 1.", { oldestSeq: oldest.seq.toString() });

  const cutoff = new Date(Date.now() - FEED_DELAY_MS);
  const where = { seq: { gt: after }, createdAt: { lte: cutoff } };
  const rows = await prisma.moderationEvent.findMany({ where: { ...where, ...(types ? { type: { in: types } } : {}) }, orderBy: { seq: "asc" }, take: lim + 1 });
  const more = rows.length > lim;
  const page = rows.slice(0, lim);
  let nextAfter: bigint;
  if (more) nextAfter = page[page.length - 1].seq;
  else {
    // the cursor advances over the unfiltered stream: the last event old enough to be served
    const last = await prisma.moderationEvent.findFirst({ where, orderBy: { seq: "desc" }, select: { seq: true } });
    nextAfter = last?.seq ?? after;
  }

  const items = await loadItems([...new Set(page.map((e) => e.contentId).filter(Boolean))] as string[], origin);
  const authorIds = new Set<string>();
  for (const e of page) {
    const it = e.contentId ? items.get(e.contentId) : undefined;
    if (it) authorIds.add(it.authorId);
    else if (e.userId) authorIds.add(e.userId);
  }
  const authors = await loadAuthors([...authorIds]);
  const reportIds = page.map((e) => e.reportId).filter(Boolean) as string[];
  const reports = reportIds.length ? await prisma.report.findMany({ where: { id: { in: reportIds } }, select: { id: true, reason: true, note: true } }) : [];

  const events = page.map((e) => {
    const item = e.contentId ? items.get(e.contentId) ?? null : null;
    const authorId = item?.authorId ?? e.userId;
    return {
      seq: e.seq.toString(),
      type: e.type,
      at: e.createdAt.toISOString(),
      reason: e.reason,
      ...(e.action ? { action: e.action, actor: e.actor } : {}),
      ...(e.reportId ? { report: reports.find((r) => r.id === e.reportId) ?? null } : {}),
      eventTextHash: e.textHash,
      item,
      ...(e.contentId && !item ? { gone: true } : {}),
      ...(e.type === "USER_SUSPENDED" || e.type === "USER_RESTORED" ? { userId: e.userId } : {}),
      author: authorId ? authors.get(authorId) ?? null : null,
    };
  });
  return { events, nextAfter: nextAfter.toString(), more };
}

// ───────── actions ─────────

const ITEM_ACTIONS = ["hide", "restore", "approve", "flag"] as const;
const USER_ACTIONS = ["suspend", "unsuspend"] as const;

type ActionResult = Record<string, unknown> & { key: string; status: number };

const badAction = (key: string, message: string): ActionResult => ({ key, status: 422, error: { code: "bad_action", message } });

export function parseEnvelope(body: unknown): { actor: string; actions: unknown[] } {
  if (!isObj(body)) throw new ApiError(422, "bad_request", "The request body must be an object.");
  const { actor, actions } = body;
  if (typeof actor !== "string" || !/^[A-Za-z0-9._:@ -]{1,64}$/.test(actor)) throw new ApiError(422, "bad_actor", "actor must be 1 to 64 plain characters.");
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > 100) throw new ApiError(422, "bad_actions", "Send 1 to 100 actions.");
  return { actor, actions };
}

export async function runActions(actor: string, actions: unknown[], origin: string): Promise<ActionResult[]> {
  const out: ActionResult[] = [];
  for (const a of actions) out.push(await runOne(actor, a, origin));
  return out;
}

async function stored(key: string): Promise<ActionResult | null> {
  const e = await prisma.moderationEvent.findUnique({ where: { idemKey: key }, select: { result: true } });
  return e ? ({ ...(e.result as object), replayed: true } as unknown as ActionResult) : null;
}

async function runOne(actor: string, a: unknown, origin: string): Promise<ActionResult> {
  const key = isObj(a) && typeof a.key === "string" ? a.key : "";
  if (key.length < 8 || key.length > 128) return badAction(key, "key must be 8 to 128 characters.");
  const prior = await stored(key);
  if (prior) return prior;
  if (!isObj(a)) return badAction(key, "An action must be an object.");
  const target = a.target;
  const action = a.action;
  const reason = typeof a.reason === "string" ? a.reason.slice(0, 500) : null;
  const ifTextHash = typeof a.ifTextHash === "string" ? a.ifTextHash : null;
  if (!isObj(target) || typeof target.id !== "string" || target.id.length > 64 || (target.type !== "item" && target.type !== "user"))
    return badAction(key, 'target must be { type: "item" | "user", id }.');
  if (target.type === "item" && !(ITEM_ACTIONS as readonly unknown[]).includes(action)) return badAction(key, `Item actions: ${ITEM_ACTIONS.join(", ")}.`);
  if (target.type === "user" && !(USER_ACTIONS as readonly unknown[]).includes(action)) return badAction(key, `User actions: ${USER_ACTIONS.join(", ")}.`);

  try {
    let fullResult: ActionResult | null = null;
    await prisma.$transaction(async (tx) => {
      const { result, store, event } =
        target.type === "item"
          ? await itemAction(tx, key, target.id as string, action as (typeof ITEM_ACTIONS)[number], actor, reason, ifTextHash, origin)
          : await userAction(tx, key, target.id as string, action as (typeof USER_ACTIONS)[number], actor, reason);
      fullResult = result;
      await emit(tx, { type: "ACTION", ...event, action: action as string, reason, actor, idemKey: key, result: store as Prisma.InputJsonValue });
    });
    return fullResult!;
  } catch (e) {
    if (e instanceof P.PrismaClientKnownRequestError && e.code === "P2002") {
      const s = await stored(key);
      if (s) return s;
    }
    throw e;
  }
}

interface Outcome {
  /** returned to this call */
  result: ActionResult;
  /** stored for replays: never user text */
  store: ActionResult;
  event: { contentId?: string | null; buildId?: string | null; userId?: string | null; textHash?: string | null };
}

async function itemAction(
  tx: Tx,
  key: string,
  id: string,
  action: (typeof ITEM_ACTIONS)[number],
  actor: string,
  reason: string | null,
  ifTextHash: string | null,
  origin: string,
): Promise<Outcome> {
  const row = await tx.userContent.findUnique({ where: { id } });
  if (!row) {
    const r = { key, status: 404, error: { code: "not_found", message: "No such item." } };
    return { result: { ...r, replayed: false }, store: r, event: { contentId: id } };
  }
  const event = { contentId: row.id, buildId: row.buildId, userId: row.authorId, textHash: row.textHash };
  if (ifTextHash && ifTextHash !== row.textHash) {
    const current = (await loadItems([row.id], origin)).get(row.id)!;
    const err = { code: "text_changed", message: "The text changed after it was reviewed. Review the current text." };
    return {
      result: { key, status: 409, replayed: false, error: err, item: current },
      store: { key, status: 409, error: err, item: { id: row.id, status: row.status, textHash: row.textHash } },
      event,
    };
  }
  const now = new Date();
  const input: ModInput = action === "hide" ? { type: "hide", actor } : action === "restore" ? { type: "restore", now } : action === "approve" ? { type: "approve", now } : { type: "flag" };
  const res = nextStatus(row as ModState, input);
  if (res.invalid) {
    const r = badAction(key, `${action} does not apply to a hidden item; use restore.`);
    return { result: { ...r, replayed: false }, store: r, event };
  }
  if (res.changed) {
    await tx.userContent.update({ where: { id: row.id }, data: { status: res.row.status, hiddenBy: res.row.hiddenBy, reviewedAt: res.row.reviewedAt } });
  }
  void reason;
  const r = { key, status: 200, changed: res.changed, item: { id: row.id, status: res.row.status } };
  return { result: { ...r, replayed: false }, store: r, event };
}

async function userAction(tx: Tx, key: string, id: string, action: (typeof USER_ACTIONS)[number], actor: string, reason: string | null): Promise<Outcome> {
  const u = await tx.user.findUnique({ where: { id }, select: { id: true, email: true, suspendedAt: true } });
  if (!u) {
    const r = { key, status: 404, error: { code: "not_found", message: "No such user." } };
    return { result: { ...r, replayed: false }, store: r, event: { userId: id } };
  }
  let changed = false;
  if (action === "suspend") {
    if (!u.suspendedAt) {
      changed = true;
      await tx.user.update({ where: { id }, data: { suspendedAt: new Date(), suspendedReason: reason } });
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.suspendedEmail.upsert({ where: { emailHash: emailHash(u.email) }, create: { emailHash: emailHash(u.email), reason }, update: { reason } });
      await emit(tx, { type: "USER_SUSPENDED", userId: id, reason, actor });
    }
  } else if (u.suspendedAt) {
    changed = true;
    await tx.user.update({ where: { id }, data: { suspendedAt: null, suspendedReason: null } });
    await tx.suspendedEmail.deleteMany({ where: { emailHash: emailHash(u.email) } });
    await emit(tx, { type: "USER_RESTORED", userId: id, reason, actor });
  }
  const r = { key, status: 200, changed, user: { id, suspended: action === "suspend" } };
  return { result: { ...r, replayed: false }, store: r, event: { userId: id } };
}

// ───────── maintenance ─────────

export async function maintenance() {
  const now = new Date();
  const dayAgo = BigInt(now.getTime() - 86400_000);
  const [sessions, verifications, buckets, rl, testMail, events, reports] = await Promise.all([
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.rateBucket.deleteMany({ where: { expires: { lt: now } } }),
    prisma.rateLimit.deleteMany({ where: { lastRequest: { lt: dayAgo } } }),
    prisma.testMail.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 3600_000) } } }),
    prisma.moderationEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - EVENT_RETENTION_DAYS * 86400_000) } } }),
    prisma.report.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 365 * 86400_000) } } }),
  ]);
  return {
    deleted: {
      sessions: sessions.count,
      verifications: verifications.count,
      rateRows: buckets.count + rl.count,
      testMail: testMail.count,
      events: events.count,
      reports: reports.count,
    },
  };
}
