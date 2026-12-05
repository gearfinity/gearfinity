// Builds kept in this browser (localStorage), before there are accounts. Every call is
// wrapped: a full or blocked store, or bad data in it, never breaks the build tool.
import { parseDoc, type BuildDoc } from "./doc";

export interface SavedBuild {
  id: string;
  name: string;
  updated: number;
  doc: BuildDoc;
}

export interface LocalStore {
  v: 1;
  draft: BuildDoc | null;
  /** the saved build the draft is a copy of, if any */
  draftOf?: string | null;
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
      if (b && typeof b.id === "string" && typeof b.name === "string") out.push({ id: b.id, name: b.name, updated: Number(b.updated) || 0, doc: parseDoc(b.doc) });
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
    return { v: 1, draft, draftOf: typeof d?.draftOf === "string" ? d.draftOf : null, builds: valid(d?.builds), assemblies: valid(d?.assemblies) };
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
export function saveDraft(doc: BuildDoc | null, of: string | null = null): void {
  const s = loadStore();
  s.draft = doc;
  s.draftOf = doc ? of : null;
  write(s);
}

/** Save (or, with an id, overwrite) a build. Throws StoreError when the list is full. */
export function saveBuild(name: string, doc: BuildDoc, id?: string): SavedBuild {
  const s = loadStore();
  const at = id ? s.builds.findIndex((b) => b.id === id) : -1;
  if (at < 0 && s.builds.length >= MAX_BUILDS) {
    throw new StoreError(`${MAX_BUILDS} builds are saved in this browser, the most it keeps. Delete one in Open, or export this one as a file.`);
  }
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
