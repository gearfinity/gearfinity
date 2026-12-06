// Builds kept in this browser (localStorage), before there are accounts. Every call is
// wrapped: a full or blocked store, or bad data in it, never breaks the build tool.
import { parseDoc, type BuildDoc } from "./doc";

export interface SavedBuild {
  id: string;
  name: string;
  updated: number;
  doc: BuildDoc;
  /** the id of its copy in the signed-in account, once uploaded */
  cloud?: string;
}

export interface LocalStore {
  v: 1;
  draft: BuildDoc | null;
  /** the saved build the draft is a copy of, if any: a local id, or "c:<id>" for a build in
   *  the account (the one way a cloud document is ever kept in this browser) */
  draftOf?: string | null;
  /** for a cloud draft: the account revision it started from, so a later save can spot a conflict */
  draftRev?: number | null;
  builds: SavedBuild[];
  assemblies: SavedBuild[];
}

export const STORE_KEY = "gf.builds.v1";
export const MAX_BUILDS = 50;

const empty = (): LocalStore => ({ v: 1, draft: null, builds: [], assemblies: [] });

/** Thrown when the browser will not keep what was asked. */
export class StoreError extends Error {}

function valid(list: unknown): SavedBuild[] {
  if (!Array.isArray(list)) return [];
  const out: SavedBuild[] = [];
  for (const b of list) {
    try {
      if (b && typeof b.id === "string" && typeof b.name === "string") out.push({ id: b.id, name: b.name, updated: Number(b.updated) || 0, doc: parseDoc(b.doc), ...(typeof b.cloud === "string" ? { cloud: b.cloud } : {}) });
    } catch {
      // one bad entry is dropped, the rest stay
    }
  }
  return out;
}

export function loadStore(): LocalStore {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return empty();
    const d = JSON.parse(raw);
    let draft: BuildDoc | null = null;
    try {
      draft = d?.draft ? parseDoc(d.draft) : null;
    } catch {
      draft = null;
    }
    return { v: 1, draft, draftOf: typeof d?.draftOf === "string" ? d.draftOf : null, draftRev: Number.isInteger(d?.draftRev) ? d.draftRev : null, builds: valid(d?.builds), assemblies: valid(d?.assemblies) };
  } catch {
    return empty();
  }
}

function write(s: LocalStore) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    throw new StoreError("This browser would not save the build. Export it as a file instead.");
  }
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** The build being worked on, kept after every change so a reload loses nothing. */
export function saveDraft(doc: BuildDoc | null, of: string | null = null, rev: number | null = null): void {
  const s = loadStore();
  s.draft = doc;
  s.draftOf = doc ? of : null;
  s.draftRev = doc && of?.startsWith(CLOUD_DRAFT) ? rev : null;
  write(s);
}

/** Save (or, with an id, overwrite) a build. Throws StoreError when the list is full. */
export function saveBuild(name: string, doc: BuildDoc, id?: string): SavedBuild {
  const s = loadStore();
  const at = id ? s.builds.findIndex((b) => b.id === id) : -1;
  if (at < 0 && s.builds.length >= MAX_BUILDS) {
    throw new StoreError(`${MAX_BUILDS} builds are saved in this browser, the most it keeps. Delete one in Open, or export this one as a file.`);
  }
  // an edit after upload no longer matches the account copy, so the tag goes
  const b: SavedBuild = { id: at >= 0 ? s.builds[at].id : newId(), name: name || doc.name, updated: Date.now(), doc: { ...doc, name: name || doc.name } };
  if (at >= 0) s.builds.splice(at, 1);
  s.builds.unshift(b);
  write(s);
  return b;
}

export function renameBuild(id: string, name: string): void {
  const s = loadStore();
  const b = s.builds.find((x) => x.id === id);
  if (!b || !name.trim()) return;
  b.name = name.trim().slice(0, 80);
  b.doc = { ...b.doc, name: b.name };
  write(s);
}

export function deleteBuild(id: string): void {
  const s = loadStore();
  s.builds = s.builds.filter((b) => b.id !== id);
  write(s);
}

/** An assembly kept for reuse; it shows in the tray under "My assemblies". */
export function saveAssembly(name: string, doc: BuildDoc): SavedBuild {
  const s = loadStore();
  if (s.assemblies.length >= MAX_BUILDS) throw new StoreError(`${MAX_BUILDS} assemblies are saved in this browser, the most it keeps. Delete one from the tray first.`);
  const b: SavedBuild = { id: newId(), name, updated: Date.now(), doc: { ...doc, gf: "assembly", name } };
  s.assemblies.unshift(b);
  write(s);
  return b;
}

export function deleteAssembly(id: string): void {
  const s = loadStore();
  s.assemblies = s.assemblies.filter((b) => b.id !== id);
  write(s);
}

// ---- accounts (Phase 4)

export const CLOUD_DRAFT = "c:";

/** Mark local builds or assemblies as uploaded to the account: { localId: cloudId }. */
export function markCloud(ids: Record<string, string>): void {
  const s = loadStore();
  for (const b of [...s.builds, ...s.assemblies]) if (ids[b.id]) b.cloud = ids[b.id];
  write(s);
}

/** On sign-out: a cloud build must not stay on a shared computer as the draft. */
export function clearCloudDraft(): boolean {
  const s = loadStore();
  if (!s.draftOf?.startsWith(CLOUD_DRAFT)) return false;
  s.draft = null;
  s.draftOf = null;
  s.draftRev = null;
  try {
    write(s);
  } catch {
    // nothing to clear in a store that cannot be written
  }
  return true;
}

/** Remove every build and assembly kept in this browser (the delete-account box). */
export function forgetLocal(): void {
  try {
    window.localStorage.removeItem(STORE_KEY);
  } catch {
    // already unreachable
  }
}

/** Whether this browser asked a user about adding its builds to their account:
 *  gf.migrate.v1 = { [userId]: "done" | "later" }. */
export const MIGRATE_KEY = "gf.migrate.v1";
export type MigrateChoice = "done" | "later";
export function migrateChoice(userId: string): MigrateChoice | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(MIGRATE_KEY) || "{}")?.[userId];
    return v === "done" || v === "later" ? v : null;
  } catch {
    return null;
  }
}
export function setMigrateChoice(userId: string, choice: MigrateChoice | null): void {
  try {
    const all = JSON.parse(window.localStorage.getItem(MIGRATE_KEY) || "{}") || {};
    if (choice) all[userId] = choice;
    else delete all[userId];
    window.localStorage.setItem(MIGRATE_KEY, JSON.stringify(all));
  } catch {
    // asked again next time
  }
}

/** A one-time notice for the next page (e.g. after deleting the account), read by the builder. */
export const NOTICE_KEY = "gf.notice.v1";
export function setNextNotice(text: string): void {
  try {
    window.sessionStorage.setItem(NOTICE_KEY, text);
  } catch {
    // no notice
  }
}
export function takeNextNotice(): string | null {
  try {
    const v = window.sessionStorage.getItem(NOTICE_KEY);
    window.sessionStorage.removeItem(NOTICE_KEY);
    return v;
  } catch {
    return null;
  }
}
