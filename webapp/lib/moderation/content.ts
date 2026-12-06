// The only writer of UserContent and ModerationEvent (design 8.2). The status rules are a pure
// reducer, `nextStatus`, importable by Node without Prisma (check/moderation-state.test.mts); the
// database functions take a transaction client and import Prisma types only.
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Tx } from "@/lib/prisma";
import { ApiError, sha256 } from "../api.ts";
import { newId } from "../ids.ts";
import { blockedMessage, checkText, NAME_BLOCKED_MESSAGE, type Field, type Verdict } from "./filter.ts";

export type ModStatus = "UNREVIEWED" | "FLAGGED" | "APPROVED" | "HIDDEN";

export interface ModState {
  status: ModStatus;
  verdict: Verdict;
  reportCount: number;
  hiddenBy: string | null;
  reviewedAt: Date | null;
}

export type ModInput =
  | { type: "text_changed"; verdict: Verdict }
  | { type: "report" }
  | { type: "hide"; actor: string }
  | { type: "restore"; now: Date }
  | { type: "approve"; now: Date }
  | { type: "flag" };

export interface ModResult {
  row: ModState;
  /** something about the row changed */
  changed: boolean;
  /** this report crossed the auto-hide line */
  autoHidden?: boolean;
  /** the action does not apply to the row's status (approve or flag on a hidden row) */
  invalid?: boolean;
}

/** Reports from this many distinct reporters hide an item that is not APPROVED. */
export const AUTO_HIDE_REPORTS = 3;

/** The status table of design 8.2 as a pure function. */
export function nextStatus(row: ModState, ev: ModInput): ModResult {
  const same = (next: ModState): ModResult => ({
    row: next,
    changed: next.status !== row.status || next.verdict !== row.verdict || next.reportCount !== row.reportCount || next.hiddenBy !== row.hiddenBy || +(next.reviewedAt ?? 0) !== +(row.reviewedAt ?? 0),
  });
  switch (ev.type) {
    case "text_changed":
      // A hidden row stays hidden when its text changes: only the operator restores it.
      if (row.status === "HIDDEN") return same({ ...row, verdict: ev.verdict });
      return same({ status: ev.verdict === "OK" ? "UNREVIEWED" : "FLAGGED", verdict: ev.verdict, reportCount: 0, hiddenBy: null, reviewedAt: null });
    case "report": {
      const reportCount = row.reportCount + 1;
      if (row.status === "APPROVED" || row.status === "HIDDEN") return same({ ...row, reportCount });
      if (reportCount >= AUTO_HIDE_REPORTS) return { ...same({ ...row, reportCount, status: "HIDDEN", hiddenBy: "auto" }), autoHidden: true };
      return same({ ...row, reportCount, status: "FLAGGED" });
    }
    case "hide":
      if (row.status === "HIDDEN") return { row, changed: false };
      return same({ ...row, status: "HIDDEN", hiddenBy: ev.actor });
    case "restore":
      if (row.status === "APPROVED") return { row, changed: false };
      return same({ ...row, status: "APPROVED", hiddenBy: null, reviewedAt: ev.now });
    case "approve":
      if (row.status === "HIDDEN") return { row, changed: false, invalid: true };
      if (row.status === "APPROVED") return { row, changed: false };
      return same({ ...row, status: "APPROVED", reviewedAt: ev.now });
    case "flag":
      if (row.status === "HIDDEN") return { row, changed: false, invalid: true };
      if (row.status === "FLAGGED") return { row, changed: false };
      return same({ ...row, status: "FLAGGED" });
  }
}

/** The status a brand-new row starts with. */
export const initialStatus = (verdict: Verdict): ModStatus => (verdict === "OK" ? "UNREVIEWED" : "FLAGGED");

// ───────── build text ─────────

type Part = "name" | "description" | "tree";
const FIELD: Record<Part, Field> = { name: "BUILD_NAME", description: "BUILD_DESCRIPTION", tree: "BUILD_TREE_NAMES" };

/** The distinct assembly names of a document's tree, joined by "\n", at most 4000 characters. */
export function treeText(tree: unknown): string {
  const names: string[] = [];
  const seen = new Set<string>();
  const walk = (nodes: unknown) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      if (n && typeof n === "object" && typeof (n as { n?: unknown }).n === "string") {
        const s = (n as { n: string }).n.trim();
        if (s && !seen.has(s)) {
          seen.add(s);
          names.push(s);
        }
        walk((n as { c?: unknown }).c);
      }
    }
  };
  walk(tree);
  return names.join("\n").slice(0, 4000);
}

/** The pieces of user text a build has: name, description if present, tree names if any. */
export function buildTexts(b: { name: string; description: string | null; doc: unknown }): Partial<Record<Part, string>> {
  const out: Partial<Record<Part, string>> = { name: b.name };
  if (b.description) out.description = b.description;
  const t = treeText((b.doc as { tree?: unknown } | null)?.tree);
  if (t) out.tree = t;
  return out;
}

export const contentKey = (buildId: string, part: Part) => `build:${buildId}:${part}`;
const partOfKey = (key: string) => key.split(":")[2] as Part;

export interface EventInput {
  type: "CONTENT_EXPOSED" | "CONTENT_CHANGED" | "FILTER_FLAGGED" | "REPORTED" | "AUTO_HIDDEN" | "ACTION" | "USER_SUSPENDED" | "USER_RESTORED";
  contentId?: string | null;
  buildId?: string | null;
  userId?: string | null;
  reportId?: string | null;
  textHash?: string | null;
  action?: string | null;
  reason?: string | null;
  actor?: string | null;
  idemKey?: string | null;
  result?: Prisma.InputJsonValue;
}

export async function emit(tx: Tx, e: EventInput) {
  return tx.moderationEvent.create({ data: { ...e, result: e.result ?? undefined } });
}

export interface SyncOptions {
  /** the build is shared now (its text is exposed) */
  exposed: boolean;
  /** refuse (422 text_blocked) when a new or changed piece of text has verdict BLOCK */
  rejectBlocked: boolean;
  /** the build was just created: it has no rows yet (saves a read) */
  fresh?: boolean;
}

/** Upserts the build's UserContent rows by key, deletes rows whose text no longer exists, and
 *  writes events for exposed text that changed. Throws 422 `text_blocked` (rolling the caller's
 *  transaction back) when `rejectBlocked` and a new or changed piece is blocked. */
export async function syncBuildContent(
  tx: Tx,
  build: { id: string; ownerId: string; name: string; description: string | null; doc: unknown },
  opts: SyncOptions,
): Promise<void> {
  const want = buildTexts(build);
  const rows = opts.fresh ? [] : await tx.userContent.findMany({ where: { buildId: build.id } });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const blocked: Part[] = [];
  const events: EventInput[] = [];

  for (const part of ["name", "description", "tree"] as Part[]) {
    const text = want[part];
    const key = contentKey(build.id, part);
    const row = byKey.get(key);
    if (text === undefined) continue;
    const textHash = sha256(text);
    if (row && row.textHash === textHash) continue;
    const f = checkText(text, FIELD[part]);
    if (f.verdict === "BLOCK") blocked.push(part);
    if (!row) {
      const id = newId(16);
      await tx.userContent.create({
        data: { id, key, field: FIELD[part], authorId: build.ownerId, buildId: build.id, text, textHash, exposed: opts.exposed, status: initialStatus(f.verdict), verdict: f.verdict, rules: f.rules },
      });
      if (opts.exposed) {
        events.push({ type: "CONTENT_EXPOSED", contentId: id, buildId: build.id, userId: build.ownerId, textHash });
        if (f.verdict === "FLAG") events.push({ type: "FILTER_FLAGGED", contentId: id, buildId: build.id, userId: build.ownerId, textHash, reason: f.rules.join(",") });
      }
    } else {
      const next = nextStatus(row as ModState, { type: "text_changed", verdict: f.verdict }).row;
      await tx.userContent.update({
        where: { id: row.id },
        data: { text, textHash, rules: f.rules, verdict: next.verdict, status: next.status, reportCount: next.reportCount, hiddenBy: next.hiddenBy, reviewedAt: next.reviewedAt, exposed: opts.exposed },
      });
      if (opts.exposed) {
        events.push({ type: "CONTENT_CHANGED", contentId: row.id, buildId: build.id, userId: build.ownerId, textHash });
        if (f.verdict === "FLAG") events.push({ type: "FILTER_FLAGGED", contentId: row.id, buildId: build.id, userId: build.ownerId, textHash, reason: f.rules.join(",") });
      }
    }
  }
  if (opts.rejectBlocked && blocked.length) throw new ApiError(422, "text_blocked", blockedMessage(blocked), { fields: blocked });
  const gone = rows.filter((r) => want[partOfKey(r.key)] === undefined).map((r) => r.id);
  if (gone.length) await tx.userContent.deleteMany({ where: { id: { in: gone } } });
  for (const e of events) await emit(tx, e);
}

/** Share: refuse blocked or hidden text, else mark every row exposed with one CONTENT_EXPOSED each. */
export async function exposeBuild(tx: Tx, build: { id: string; ownerId: string }): Promise<void> {
  const rows = await tx.userContent.findMany({ where: { buildId: build.id } });
  const blocked = rows.filter((r) => r.verdict === "BLOCK").map((r) => partOfKey(r.key));
  if (blocked.length) throw new ApiError(422, "text_blocked", blockedMessage(blocked), { fields: blocked });
  if (rows.some((r) => r.status === "HIDDEN"))
    throw new ApiError(403, "hidden", "This build's link was turned off by a moderator. Change its name or description and contact us to have it looked at again.");
  for (const r of rows) {
    if (r.exposed) continue;
    await tx.userContent.update({ where: { id: r.id }, data: { exposed: true } });
    await emit(tx, { type: "CONTENT_EXPOSED", contentId: r.id, buildId: build.id, userId: build.ownerId, textHash: r.textHash });
  }
}

export async function unexposeBuild(tx: Tx, buildId: string): Promise<void> {
  await tx.userContent.updateMany({ where: { buildId }, data: { exposed: false } });
}

// ───────── display name ─────────

/** Sets or clears a user's display name and its content row. 422 `name_blocked` on BLOCK. */
export async function syncDisplayName(tx: Tx, user: { id: string }, displayName: string | null): Promise<void> {
  const key = `user:${user.id}:displayName`;
  const row = await tx.userContent.findUnique({ where: { key } });
  if (displayName === null) {
    if (row) await tx.userContent.delete({ where: { id: row.id } });
    await tx.user.update({ where: { id: user.id }, data: { displayName: null } });
    return;
  }
  const f = checkText(displayName, "DISPLAY_NAME");
  if (f.verdict === "BLOCK") throw new ApiError(422, "name_blocked", NAME_BLOCKED_MESSAGE);
  const textHash = sha256(displayName);
  await tx.user.update({ where: { id: user.id }, data: { displayName } });
  if (row && row.textHash === textHash) return;
  let id: string;
  if (!row) {
    id = newId(16);
    await tx.userContent.create({ data: { id, key, field: "DISPLAY_NAME", authorId: user.id, text: displayName, textHash, exposed: true, status: initialStatus(f.verdict), verdict: f.verdict, rules: f.rules } });
    await emit(tx, { type: "CONTENT_EXPOSED", contentId: id, userId: user.id, textHash });
  } else {
    id = row.id;
    const next = nextStatus(row as ModState, { type: "text_changed", verdict: f.verdict }).row;
    await tx.userContent.update({
      where: { id },
      data: { text: displayName, textHash, rules: f.rules, verdict: next.verdict, status: next.status, reportCount: next.reportCount, hiddenBy: next.hiddenBy, reviewedAt: next.reviewedAt, exposed: true },
    });
    await emit(tx, { type: "CONTENT_CHANGED", contentId: id, userId: user.id, textHash });
  }
  if (f.verdict === "FLAG") await emit(tx, { type: "FILTER_FLAGGED", contentId: id, userId: user.id, textHash, reason: f.rules.join(",") });
}

// ───────── reports ─────────

/** One report already stored: counts it on the build's name row, flags or auto-hides, writes events. */
export async function applyReport(tx: Tx, build: { id: string; ownerId: string }, report: { id: string; reason: string }): Promise<void> {
  const row = await tx.userContent.findUnique({ where: { key: contentKey(build.id, "name") } });
  if (!row) return;
  const r = nextStatus(row as ModState, { type: "report" });
  await tx.userContent.update({ where: { id: row.id }, data: { reportCount: r.row.reportCount, status: r.row.status, hiddenBy: r.row.hiddenBy } });
  await emit(tx, { type: "REPORTED", contentId: row.id, buildId: build.id, userId: build.ownerId, reportId: report.id, textHash: row.textHash, reason: report.reason });
  if (r.autoHidden) await emit(tx, { type: "AUTO_HIDDEN", contentId: row.id, buildId: build.id, userId: build.ownerId, textHash: row.textHash, actor: "system", reason: "reports" });
}

// ───────── serving ─────────

/** The one serving rule: shared (not PRIVATE), owner not suspended, no content row HIDDEN. */
export function servable(build: { visibility: string; shareId?: string | null; owner: { suspendedAt: Date | null }; content: { status: string }[] }): boolean {
  return build.visibility !== "PRIVATE" && !!build.shareId && build.owner.suspendedAt === null && !build.content.some((c) => c.status === "HIDDEN");
}
