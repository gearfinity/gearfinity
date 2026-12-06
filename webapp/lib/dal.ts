import "server-only";
// Data access layer: every authorization decision and every database read and write for builds,
// sharing, reports and the profile. Route files contain no Prisma calls. Returns DTOs, never rows.
import { cleanName, DocError, parseDoc, type BuildDoc } from "@/lib/doc";
import { ApiError, ipKey, clientIp } from "@/lib/api";
import { auth, TERMS_VERSION } from "@/lib/auth";
import { knownPartIds } from "@/lib/builder-data";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Build, User, UserContent } from "@/lib/generated/prisma/client";
import { isBase62, newId } from "@/lib/ids";
import { applyReport, exposeBuild, servable, syncBuildContent, syncDisplayName, unexposeBuild } from "@/lib/moderation/content";
import { checkText } from "@/lib/moderation/filter";
import { prisma, type Tx } from "@/lib/prisma";

// ───────── DTOs ─────────

export type BuildSummary = {
  id: string;
  kind: "build" | "assembly";
  name: string;
  description: string | null;
  partCount: number;
  rev: number;
  updatedAt: string;
  visibility: "private" | "unlisted";
  shareId: string | null;
  moderation: "ok" | "hidden";
};
export type BuildFull = BuildSummary & { doc: BuildDoc; forkedFrom: string | null };
export type Me = { id: string; email: string; displayName: string | null; termsAccepted: boolean; displayNameHidden: boolean };
export type SharedBuild = { shareId: string; name: string; description: string | null; author: string | null; partCount: number; updatedAt: string; doc: BuildDoc };

type BuildRow = Build & { content: Pick<UserContent, "status">[] };

function summary(b: BuildRow): BuildSummary {
  return {
    id: b.id,
    kind: b.kind === "ASSEMBLY" ? "assembly" : "build",
    name: b.name,
    description: b.description,
    partCount: b.partCount,
    rev: b.rev,
    updatedAt: b.updatedAt.toISOString(),
    visibility: b.visibility === "PRIVATE" ? "private" : "unlisted",
    shareId: b.shareId,
    moderation: b.content.some((c) => c.status === "HIDDEN") ? "hidden" : "ok",
  };
}
const full = (b: BuildRow): BuildFull => ({ ...summary(b), doc: b.doc as unknown as BuildDoc, forkedFrom: b.forkedFromId });
const withStatus = { content: { select: { status: true } } } as const;

// ───────── viewer ─────────

export type Viewer = Pick<User, "id" | "email" | "displayName" | "termsAcceptedAt" | "termsVersion" | "suspendedAt" | "createdAt">;

/** The signed-in user for this request, or null. No cookie cache: a deleted session ends at once. */
export async function getViewer(req: Request): Promise<Viewer | null> {
  const s = await auth.api.getSession({ headers: req.headers }).catch(() => null);
  if (!s?.user?.id) return null;
  return prisma.user.findUnique({
    where: { id: s.user.id },
    select: { id: true, email: true, displayName: true, termsAcceptedAt: true, termsVersion: true, suspendedAt: true, createdAt: true },
  });
}

export async function requireUser(req: Request): Promise<Viewer> {
  const v = await getViewer(req);
  if (!v) throw new ApiError(401, "unauthorized", "Sign in first.");
  if (v.suspendedAt) throw new ApiError(403, "suspended", "This account is suspended.");
  return v;
}

export const termsAccepted = (u: Pick<User, "termsAcceptedAt" | "termsVersion">) => !!u.termsAcceptedAt && u.termsVersion === TERMS_VERSION;

export function requireTerms(u: Viewer): void {
  if (!termsAccepted(u)) throw new ApiError(403, "terms_required", "Accept the terms before saving to your account.");
}

/** The rate-limit subject for this request: the user id when signed in, otherwise a one-way IP code. */
export const subjectOf = (req: Request, v: { id: string } | null) => (v ? `u:${v.id}` : `ip:${ipKey(clientIp(req))}`);

// ───────── validation ─────────

export const LIMITS = { builds: 200, assemblies: 100, description: 500, importItems: 25 } as const;
const KINDS = { build: "BUILD", assembly: "ASSEMBLY" } as const;
type KindIn = keyof typeof KINDS;

export function parseKind(k: unknown): KindIn {
  if (k !== "build" && k !== "assembly") throw new ApiError(422, "bad_kind", 'The kind must be "build" or "assembly".');
  return k;
}

export function cleanDescription(d: unknown): string | null {
  if (d === undefined || d === null) return null;
  if (typeof d !== "string") throw new ApiError(422, "bad_description", "The description must be text.");
  const s = d.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (s.length > LIMITS.description) throw new ApiError(422, "description_too_long", `The description is longer than ${LIMITS.description} characters.`);
  return s || null;
}

export function parseName(n: unknown): string {
  if (typeof n !== "string") throw new ApiError(422, "bad_name", "The build needs a name.");
  const s = cleanName(n);
  if (!s) throw new ApiError(422, "bad_name", "The build needs a name.");
  return s;
}

/** Steps 1 to 3 of the server-side validation: shape, known parts, kind; doc.name forced to name. */
export function validateDoc(input: unknown, kind: KindIn, name: string): BuildDoc {
  let doc: BuildDoc;
  try {
    doc = parseDoc(input);
  } catch (e) {
    if (e instanceof DocError) throw new ApiError(422, "bad_doc", e.message);
    throw e;
  }
  const known = knownPartIds();
  const unknown = new Set<string>();
  for (const p of doc.parts) {
    if (!known.has(p.p)) unknown.add(p.p);
    if (p.c && !known.has(p.c.b)) unknown.add(p.c.b);
  }
  if (unknown.size) {
    const ids = [...unknown].slice(0, 5);
    throw new ApiError(422, "unknown_part", `The build uses parts the catalogue does not have: ${ids.join(", ")}.`, { ids });
  }
  if (doc.gf !== kind) throw new ApiError(422, "kind_mismatch", `The document is ${doc.gf === "assembly" ? "an assembly" : "a build"}, not ${kind === "assembly" ? "an assembly" : "a build"}.`);
  const out = { ...doc, name } as BuildDoc;
  delete out.blurb;
  return out;
}

function parseClientKey(k: unknown): string | null {
  if (k === undefined || k === null) return null;
  if (typeof k !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(k)) throw new ApiError(422, "bad_client_key", "The local id is not valid.");
  return k;
}

async function checkQuota(tx: Tx, ownerId: string, kind: "BUILD" | "ASSEMBLY") {
  const n = await tx.build.count({ where: { ownerId, kind } });
  const max = kind === "ASSEMBLY" ? LIMITS.assemblies : LIMITS.builds;
  if (n >= max) throw new ApiError(409, "quota", `Your account holds at most ${max} ${kind === "ASSEMBLY" ? "assemblies" : "builds"}. Delete some to save more.`);
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const notFound = () => new ApiError(404, "not_found", "No such build.");

async function ownBuild(tx: Tx, user: Viewer, id: string): Promise<BuildRow> {
  if (!isBase62(id, 12)) throw notFound();
  const b = await tx.build.findFirst({ where: { id, ownerId: user.id }, include: withStatus });
  if (!b) throw notFound();
  return b;
}

// ───────── builds ─────────

export async function listBuilds(user: Viewer, kind: KindIn | null): Promise<BuildSummary[]> {
  const rows = await prisma.build.findMany({
    where: { ownerId: user.id, ...(kind ? { kind: KINDS[kind] } : {}) },
    orderBy: { updatedAt: "desc" },
    include: withStatus,
  });
  return rows.map(summary);
}

export interface NewBuild {
  kind: KindIn;
  name: string;
  description: string | null;
  doc: BuildDoc;
  clientKey: string | null;
  forkedFromId?: string | null;
}

/** Parses the body of POST /api/builds (and one import item). */
export function parseNewBuild(body: Record<string, unknown>): NewBuild {
  const kind = parseKind(body.kind);
  const name = parseName(body.name);
  const description = cleanDescription(body.description);
  const doc = validateDoc(body.doc, kind, name);
  return { kind, name, description, doc, clientKey: parseClientKey(body.clientKey) };
}

/** Creates a private build. Returns [summary, created]; an existing clientKey returns that row. */
export async function createBuild(user: Viewer, nb: NewBuild): Promise<[BuildSummary, boolean]> {
  if (nb.clientKey) {
    const existing = await prisma.build.findUnique({ where: { ownerId_clientKey: { ownerId: user.id, clientKey: nb.clientKey } }, include: withStatus });
    if (existing) return [summary(existing), false];
  }
  try {
    const b = await prisma.$transaction(async (tx) => {
      await checkQuota(tx, user.id, KINDS[nb.kind]);
      const id = newId(12);
      const row = await tx.build.create({
        data: {
          id,
          ownerId: user.id,
          kind: KINDS[nb.kind],
          name: nb.name,
          description: nb.description,
          doc: nb.doc as unknown as Prisma.InputJsonValue,
          docVersion: nb.doc.v,
          partCount: nb.doc.parts.length,
          clientKey: nb.clientKey,
          forkedFromId: nb.forkedFromId ?? null,
        },
      });
      await syncBuildContent(tx, { id, ownerId: user.id, name: nb.name, description: nb.description, doc: nb.doc }, { exposed: false, rejectBlocked: false, fresh: true });
      return { ...row, content: [] }; // a new build has no hidden text
    });
    return [summary(b), true];
  } catch (e) {
    if (nb.clientKey && isUnique(e)) {
      const existing = await prisma.build.findUnique({ where: { ownerId_clientKey: { ownerId: user.id, clientKey: nb.clientKey } }, include: withStatus });
      if (existing) return [summary(existing), false];
    }
    throw e;
  }
}

export async function getBuild(user: Viewer, id: string): Promise<BuildFull> {
  return full(await ownBuild(prisma, user, id));
}

export async function updateBuild(user: Viewer, id: string, body: Record<string, unknown>): Promise<BuildSummary> {
  const rev = body.rev;
  if (!Number.isInteger(rev)) throw new ApiError(422, "bad_rev", "The request must say which version (rev) it changes.");
  return prisma.$transaction(async (tx) => {
    const b = await ownBuild(tx, user, id);
    if (b.rev !== rev) throw new ApiError(409, "conflict", "This build was changed somewhere else.", { current: summary(b) });
    const kind: KindIn = b.kind === "ASSEMBLY" ? "assembly" : "build";
    const name = body.name !== undefined ? parseName(body.name) : b.name;
    const description = body.description !== undefined ? cleanDescription(body.description) : b.description;
    const doc = body.doc !== undefined ? validateDoc(body.doc, kind, name) : ({ ...(b.doc as unknown as BuildDoc), name } as BuildDoc);
    const shared = b.visibility !== "PRIVATE" && !!b.shareId;
    await syncBuildContent(tx, { id: b.id, ownerId: user.id, name, description, doc }, { exposed: shared, rejectBlocked: shared });
    const n = await tx.build.updateMany({
      where: { id: b.id, ownerId: user.id, rev: b.rev },
      data: { name, description, doc: doc as unknown as Prisma.InputJsonValue, docVersion: doc.v, partCount: doc.parts.length, rev: { increment: 1 } },
    });
    if (n.count !== 1) {
      const cur = await tx.build.findUniqueOrThrow({ where: { id: b.id }, include: withStatus });
      throw new ApiError(409, "conflict", "This build was changed somewhere else.", { current: summary(cur) });
    }
    return summary(await tx.build.findUniqueOrThrow({ where: { id: b.id }, include: withStatus }));
  });
}

export async function deleteBuild(user: Viewer, id: string): Promise<void> {
  if (!isBase62(id, 12)) throw notFound();
  const n = await prisma.build.deleteMany({ where: { id, ownerId: user.id } });
  if (!n.count) throw notFound();
}

// ───────── sharing ─────────

export async function shareBuild(user: Viewer, id: string, origin: string): Promise<{ shareId: string; url: string }> {
  return prisma.$transaction(async (tx) => {
    const b = await ownBuild(tx, user, id);
    await exposeBuild(tx, b);
    if (b.shareId && b.visibility !== "PRIVATE") return { shareId: b.shareId, url: `${origin}/b/${b.shareId}` };
    const shareId = newId(10);
    await tx.build.update({ where: { id: b.id }, data: { shareId, visibility: "UNLISTED", sharedAt: new Date() } });
    return { shareId, url: `${origin}/b/${shareId}` };
  });
}

export async function unshareBuild(user: Viewer, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const b = await ownBuild(tx, user, id);
    await tx.build.update({ where: { id: b.id }, data: { shareId: null, visibility: "PRIVATE", sharedAt: null } });
    await unexposeBuild(tx, b.id);
  });
}

const sharedInclude = {
  content: { select: { status: true } },
  owner: { select: { id: true, suspendedAt: true, displayName: true, content: { where: { field: "DISPLAY_NAME" }, select: { status: true } } } },
} as const;

async function servableByShareId(shareId: string) {
  if (!isBase62(shareId, 10)) return null;
  const b = await prisma.build.findUnique({ where: { shareId }, include: sharedInclude });
  if (!b || !servable(b)) return null;
  return b;
}

/** The shared build as anyone with the link sees it, or null (unknown, stopped, hidden, suspended). */
export async function getSharedBuild(shareId: string): Promise<SharedBuild | null> {
  const b = await servableByShareId(shareId);
  if (!b) return null;
  const nameRow = b.owner.content[0];
  const author = b.owner.displayName && nameRow && nameRow.status !== "HIDDEN" ? b.owner.displayName : null;
  return { shareId: b.shareId!, name: b.name, description: b.description, author, partCount: b.partCount, updatedAt: b.updatedAt.toISOString(), doc: b.doc as unknown as BuildDoc };
}

export async function forkShared(user: Viewer, shareId: string): Promise<BuildSummary> {
  const b = await servableByShareId(shareId);
  if (!b) throw new ApiError(404, "not_found", "This build is not shared any more.");
  const kind: KindIn = b.kind === "ASSEMBLY" ? "assembly" : "build";
  const name = cleanName(`Copy of ${b.name}`);
  const doc = { ...(b.doc as unknown as BuildDoc), name } as BuildDoc;
  const [s] = await createBuild(user, { kind, name, description: b.description, doc, clientKey: null, forkedFromId: b.id });
  return s;
}

// ───────── reports ─────────

export const REPORT_REASONS = ["inappropriate", "personal_info", "spam", "copyright", "other"] as const;

/** Stores a report if the build is shared and this reporter has not reported it; silent otherwise. */
export async function fileReport(shareId: string, reason: string, note: string | null, reporterKey: string): Promise<void> {
  const b = await servableByShareId(shareId);
  if (!b) return;
  try {
    await prisma.$transaction(async (tx) => {
      const report = await tx.report.create({ data: { id: newId(16), buildId: b.id, reason, note, reporterKey } });
      await applyReport(tx, { id: b.id, ownerId: b.ownerId }, report);
    });
  } catch (e) {
    if (isUnique(e)) return; // a repeat is a no-op
    throw e;
  }
}

// ───────── profile ─────────

export async function getMe(user: Viewer): Promise<Me> {
  const row = await prisma.userContent.findUnique({ where: { key: `user:${user.id}:displayName` }, select: { status: true } });
  return { id: user.id, email: user.email, displayName: user.displayName, termsAccepted: termsAccepted(user), displayNameHidden: row?.status === "HIDDEN" };
}

export function cleanDisplayName(d: unknown): string | null {
  if (d === null) return null;
  if (typeof d !== "string") throw new ApiError(422, "bad_name", "The display name must be text.");
  const s = d.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (s.length > 40) throw new ApiError(422, "name_too_long", "A display name has at most 40 characters.");
  return s === "" ? null : s;
}

export async function patchMe(user: Viewer, body: Record<string, unknown>): Promise<Me> {
  if (body.acceptTerms !== undefined && body.acceptTerms !== TERMS_VERSION) throw new ApiError(422, "bad_terms", "Those are not the current terms. Reload the page.");
  const dn = body.displayName !== undefined ? cleanDisplayName(body.displayName) : undefined;
  if (dn) {
    // checked before the transaction too, so a blocked name never opens one
    if (checkText(dn, "DISPLAY_NAME").verdict === "BLOCK") throw new ApiError(422, "name_blocked", "That name cannot be used. Try another.");
  }
  await prisma.$transaction(async (tx) => {
    if (body.acceptTerms === TERMS_VERSION) await tx.user.update({ where: { id: user.id }, data: { termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION } });
    if (dn !== undefined) await syncDisplayName(tx, user, dn);
  });
  const fresh = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { id: true, email: true, displayName: true, termsAcceptedAt: true, termsVersion: true, suspendedAt: true, createdAt: true },
  });
  return getMe(fresh);
}

export async function exportMe(user: Viewer) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const builds = await prisma.build.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" }, include: withStatus });
  return {
    exportedAt: new Date().toISOString(),
    profile: {
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      createdAt: u.createdAt.toISOString(),
      termsAcceptedAt: u.termsAcceptedAt?.toISOString() ?? null,
      termsVersion: u.termsVersion,
    },
    builds: builds.map((b) => ({ ...full(b), createdAt: b.createdAt.toISOString(), sharedAt: b.sharedAt?.toISOString() ?? null })),
  };
}

/** Deletes the account (design 9). Moderation events stay (no text, no foreign keys). */
export async function deleteMe(user: Viewer): Promise<void> {
  const email = user.email.toLowerCase();
  await prisma.$transaction(async (tx) => {
    await tx.verification.deleteMany({ where: { OR: [{ identifier: { contains: email, mode: "insensitive" } }, { value: { contains: email, mode: "insensitive" } }] } });
    const filed = await tx.report.findMany({ where: { reporterKey: `u:${user.id}` }, select: { id: true } });
    for (const r of filed) await tx.report.update({ where: { id: r.id }, data: { reporterKey: `deleted:${newId(12)}` } });
    await tx.user.delete({ where: { id: user.id } });
  });
}

