// The assembly tree of a build: who belongs to what. Parts keep their own world
// matrices (lib/build3d); this file holds hierarchy only, with no transforms, so
// connectors and collisions never need to know about it. Pure and free of
// `three` (and of non-erasable TypeScript) so Node can test it directly.

/** One slot in an assembly: a part (by uid) or a sub-assembly (by id). */
export type Child = { part: number } | { asm: string };

export interface Asm {
  /** "a1", "a2", ... unique within the build */
  id: string;
  /** shown in the tree; the user can rename it */
  name: string;
  /** null = top level */
  parent: string | null;
  /** ordered */
  children: Child[];
  /** library id it came from, e.g. "crank"; informational */
  src?: string;
}

export interface BuildTree {
  root: Child[];
  asms: Record<string, Asm>;
  /** counter for ids */
  nextAsm: number;
}

/** A template node: a part index (1-based, DocPart.u) or a named sub-assembly. */
export type TplNode = number | { n: string; src?: string; c: TplNode[] };

export const emptyTree: BuildTree = { root: [], asms: {}, nextAsm: 1 };

const MAX_NAME = 60;

const isPart = (c: Child): c is { part: number } => "part" in c;

function childrenOf(tree: BuildTree, container: string | null): Child[] {
  return container === null ? tree.root : (tree.asms[container]?.children ?? []);
}

/** A deep enough copy to edit freely. */
function copy(tree: BuildTree): BuildTree {
  const asms: Record<string, Asm> = {};
  for (const [id, a] of Object.entries(tree.asms)) asms[id] = { ...a, children: [...a.children] };
  return { root: [...tree.root], asms, nextAsm: tree.nextAsm };
}

function setChildren(tree: BuildTree, container: string | null, children: Child[]) {
  if (container === null) tree.root = children;
  else tree.asms[container].children = children;
}

/** Make the tree agree with the parts that exist: drop uids that are gone, append
 *  unknown uids to the root, delete assemblies left empty. Returns the same object
 *  when nothing changed (so it is safe inside useMemo). */
export function reconcile(tree: BuildTree, uids: number[]): BuildTree {
  const live = new Set(uids);
  const seen = new Set<number>();
  const reached = new Set<string>();
  let changed = false;
  const asms: Record<string, Asm> = {};
  const clean = (children: Child[], parent: string | null): Child[] => {
    const out: Child[] = [];
    for (const c of children) {
      if (isPart(c)) {
        if (!live.has(c.part) || seen.has(c.part)) {
          changed = true;
          continue;
        }
        seen.add(c.part);
        out.push(c);
      } else {
        const a = tree.asms[c.asm];
        if (!a || reached.has(c.asm)) {
          changed = true;
          continue;
        }
        reached.add(c.asm);
        const kids = clean(a.children, c.asm);
        if (!kids.length) {
          changed = true;
          continue;
        }
        if (kids.length !== a.children.length || a.parent !== parent) changed = true;
        asms[c.asm] = kids.length !== a.children.length || a.parent !== parent ? { ...a, parent, children: kids } : a;
        out.push(c);
      }
    }
    return out;
  };
  const root = clean(tree.root, null);
  for (const u of uids) {
    if (!seen.has(u)) {
      seen.add(u);
      root.push({ part: u });
      changed = true;
    }
  }
  if (Object.keys(tree.asms).length !== reached.size) changed = true;
  return changed ? { root, asms, nextAsm: tree.nextAsm } : tree;
}

export function leaves(tree: BuildTree, asmId: string): number[] {
  const out: number[] = [];
  const walk = (children: Child[]) => {
    for (const c of children) {
      if (isPart(c)) out.push(c.part);
      else if (tree.asms[c.asm]) walk(tree.asms[c.asm].children);
    }
  };
  if (tree.asms[asmId]) walk(tree.asms[asmId].children);
  return out;
}

/** Assembly ids from outermost to innermost that contain this part. */
export function pathOf(tree: BuildTree, uid: number): string[] {
  const walk = (children: Child[], path: string[]): string[] | null => {
    for (const c of children) {
      if (isPart(c)) {
        if (c.part === uid) return path;
      } else if (tree.asms[c.asm]) {
        const r = walk(tree.asms[c.asm].children, [...path, c.asm]);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(tree.root, []) ?? [];
}

/** Take these parts and assemblies out of wherever they sit; assemblies left empty go too
 *  (except `keep`). Edits `t` in place. */
function detach(t: BuildTree, parts: Set<number>, asmIds: Set<string>, keep?: string | null) {
  const strip = (container: string | null): boolean => {
    const kids: Child[] = [];
    for (const c of childrenOf(t, container)) {
      if (isPart(c)) {
        if (!parts.has(c.part)) kids.push(c);
      } else if (!asmIds.has(c.asm) && t.asms[c.asm]) {
        if (strip(c.asm) || c.asm === keep) kids.push(c);
        else delete t.asms[c.asm];
      }
    }
    setChildren(t, container, kids);
    return kids.length > 0;
  };
  strip(null);
}

/** Add a template whose part numbers (1-based) map to `uids`, as one new top-level assembly. */
export function insertTemplate(tree: BuildTree, tpl: TplNode[], uids: (number | undefined)[], name: string, src?: string): BuildTree {
  const t = copy(tree);
  detach(t, new Set(uids.filter((u): u is number => u !== undefined)), new Set());
  const make = (nodes: TplNode[], nm: string, parent: string | null, from?: string): string => {
    const id = `a${t.nextAsm++}`;
    const a: Asm = { id, name: cleanName(nm) || "Assembly", parent, children: [], src: from };
    t.asms[id] = a;
    for (const n of nodes) {
      if (typeof n === "number") {
        const u = uids[n - 1];
        if (u !== undefined) a.children.push({ part: u });
      } else a.children.push({ asm: make(n.c, n.n, id, n.src) });
    }
    return id;
  };
  const id = make(tpl, name, null, src);
  if (!t.asms[id].children.length) {
    delete t.asms[id];
    return t;
  }
  t.root.push({ asm: id });
  return reconcile(t, allUids(t));
}

function allUids(t: BuildTree): number[] {
  const out: number[] = [];
  const walk = (children: Child[]) => {
    for (const c of children) {
      if (isPart(c)) out.push(c.part);
      else if (t.asms[c.asm]) walk(t.asms[c.asm].children);
    }
  };
  walk(t.root);
  return out;
}

/** Ancestor chain of a container, itself first, root (null) last. */
function chain(t: BuildTree, container: string | null): (string | null)[] {
  const out: (string | null)[] = [];
  let c = container;
  while (c !== null) {
    out.push(c);
    c = t.asms[c]?.parent ?? null;
  }
  out.push(null);
  return out;
}

/** The selection as whole units: an assembly whose leaves are all selected counts as one. */
function units(t: BuildTree, sel: Set<number>): { node: Child; container: string | null }[] {
  const out: { node: Child; container: string | null }[] = [];
  const walk = (container: string | null) => {
    for (const c of childrenOf(t, container)) {
      if (isPart(c)) {
        if (sel.has(c.part)) out.push({ node: c, container });
      } else if (t.asms[c.asm]) {
        const lv = leaves(t, c.asm);
        if (lv.length && lv.every((u) => sel.has(u))) out.push({ node: c, container });
        else if (lv.some((u) => sel.has(u))) walk(c.asm);
      }
    }
  };
  walk(null);
  return out;
}

const sameNode = (a: Child, b: Child) => (isPart(a) ? isPart(b) && a.part === b.part : !isPart(b) && a.asm === b.asm);

/** New assembly under the lowest common parent of the selection. An assembly whose
 *  leaves are all selected moves in whole; otherwise its selected parts are pulled out. */
export function groupSelection(tree: BuildTree, selected: number[], name: string): { tree: BuildTree; id: string } {
  const t = copy(tree);
  const us = units(t, new Set(selected));
  if (!us.length) return { tree, id: "" };
  // lowest common parent of every unit's container
  let common = chain(t, us[0].container);
  for (const u of us.slice(1)) {
    const c = new Set(chain(t, u.container));
    common = common.filter((x) => c.has(x));
  }
  const lca = common[0] ?? null;
  // where the new assembly goes: at the first child of the common parent that holds a unit
  const holds = (c: Child): boolean =>
    us.some((u) => sameNode(u.node, c)) || (!isPart(c) && us.some((u) => chain(t, u.container).includes(c.asm)));
  const id = `a${t.nextAsm++}`;
  const anchorIdx = childrenOf(t, lca).findIndex(holds);
  const parts = new Set(us.filter((u) => isPart(u.node)).map((u) => (u.node as { part: number }).part));
  const asmIds = new Set(us.filter((u) => !isPart(u.node)).map((u) => (u.node as { asm: string }).asm));
  // a placeholder keeps the spot while the units are taken out
  const marker: Child = { asm: id };
  t.asms[id] = { id, name: cleanName(name) || `Group ${t.nextAsm - 1}`, parent: lca, children: us.map((u) => u.node) };
  const kids = childrenOf(t, lca);
  setChildren(t, lca, [...kids.slice(0, anchorIdx), marker, ...kids.slice(anchorIdx)]);
  // take the units out everywhere except inside the new assembly
  const saved = t.asms[id].children;
  t.asms[id].children = [{ part: -1 }];
  detach(t, parts, asmIds, lca);
  t.asms[id].children = saved;
  for (const a of asmIds) t.asms[a].parent = id;
  return { tree: t, id };
}

/** Children move up into the parent, at the assembly's position. */
export function dissolve(tree: BuildTree, asmId: string): BuildTree {
  const a = tree.asms[asmId];
  if (!a) return tree;
  const t = copy(tree);
  const kids = childrenOf(t, a.parent);
  const i = kids.findIndex((c) => !isPart(c) && c.asm === asmId);
  if (i < 0) return tree;
  setChildren(t, a.parent, [...kids.slice(0, i), ...a.children, ...kids.slice(i + 1)]);
  for (const c of a.children) if (!isPart(c) && t.asms[c.asm]) t.asms[c.asm].parent = a.parent;
  delete t.asms[asmId];
  return t;
}

function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
}

/** Trims, max 60 characters; an empty name leaves it as it was. */
export function rename(tree: BuildTree, asmId: string, name: string): BuildTree {
  const a = tree.asms[asmId];
  const n = cleanName(name);
  if (!a || !n || n === a.name) return tree;
  return { ...tree, asms: { ...tree.asms, [asmId]: { ...a, name: n } } };
}

/** Move parts or assemblies into an assembly (null = top level). Refuses to put an
 *  assembly inside itself or its own descendants (returns the tree unchanged). */
export function moveInto(tree: BuildTree, nodes: Child[], toAsm: string | null, index?: number): BuildTree {
  if (toAsm !== null && !tree.asms[toAsm]) return tree;
  const t = copy(tree);
  const into = chain(t, toAsm);
  for (const n of nodes) if (!isPart(n) && into.includes(n.asm)) return tree;
  const parts = new Set(nodes.filter(isPart).map((n) => n.part));
  const asmIds = new Set(nodes.filter((n): n is { asm: string } => !isPart(n)).map((n) => n.asm));
  // keep the target alive while its own children leave it
  const kids0 = childrenOf(t, toAsm);
  setChildren(t, toAsm, [...kids0, { part: -1 }]);
  detach(t, parts, asmIds, toAsm);
  if (toAsm !== null && !t.asms[toAsm]) return tree;
  const kids = childrenOf(t, toAsm).filter((c) => !(isPart(c) && c.part === -1));
  const at = index === undefined ? kids.length : Math.max(0, Math.min(index, kids.length));
  setChildren(t, toAsm, [...kids.slice(0, at), ...nodes, ...kids.slice(at)]);
  for (const a of asmIds) if (t.asms[a]) t.asms[a].parent = toAsm;
  return reconcile(t, allUids(t));
}

const sameSet = (a: number[], b: number[]) => {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
};

/** What a plain click on a part in the 3D view selects (drill-down): the outermost
 *  assembly holding it, then one level inward per click while that level is selected,
 *  then the part alone, then back to the outside. */
export function clickTarget(tree: BuildTree, uid: number, selected: number[]): number[] {
  const levels: number[][] = [];
  for (const a of pathOf(tree, uid)) {
    const lv = leaves(tree, a);
    if (!levels.length || !sameSet(levels[levels.length - 1], lv)) levels.push(lv);
  }
  if (!levels.length || !sameSet(levels[levels.length - 1], [uid])) levels.push([uid]);
  const at = levels.findIndex((lv) => sameSet(lv, selected));
  if (at < 0 || at === levels.length - 1) return levels[0];
  return levels[at + 1];
}

/** The assembly whose leaves are exactly the selection, outermost first, else null. */
export function exactAsm(tree: BuildTree, selected: number[]): string | null {
  if (!selected.length) return null;
  let found: string | null = null;
  const walk = (children: Child[]) => {
    for (const c of children) {
      if (found) return;
      if (isPart(c) || !tree.asms[c.asm]) continue;
      if (sameSet(leaves(tree, c.asm), selected)) {
        found = c.asm;
        return;
      }
      walk(tree.asms[c.asm].children);
    }
  };
  walk(tree.root);
  return found;
}

export type Row =
  | { kind: "asm"; key: string; depth: number; id: string; name: string; uids: number[]; open: boolean }
  /** n identical siblings */
  | { kind: "parts"; key: string; depth: number; partId: string; custom?: number; uids: number[]; open: boolean }
  /** instance 0 = a lone part (no number shown) */
  | { kind: "part"; key: string; depth: number; partId: string; custom?: number; uid: number; instance: number };

/** The rows to draw, top to bottom, given what is expanded. Within a container the
 *  sub-assemblies come first in their order, then parts by id; identical parts
 *  (same id and length) under one parent are one row. */
export function visibleRows(tree: BuildTree, parts: { uid: number; partId: string; custom?: number }[], open: Set<string>): Row[] {
  const byUid = new Map(parts.map((p) => [p.uid, p]));
  const rows: Row[] = [];
  const walk = (children: Child[], depth: number, parentKey: string) => {
    const groups = new Map<string, { partId: string; custom?: number; uids: number[] }>();
    for (const c of children) {
      if (!isPart(c)) continue;
      const p = byUid.get(c.part);
      if (!p) continue;
      const k = `${p.partId}~${p.custom ?? ""}`;
      const g = groups.get(k);
      if (g) g.uids.push(c.part);
      else groups.set(k, { partId: p.partId, custom: p.custom, uids: [c.part] });
    }
    for (const c of children) {
      if (isPart(c) || !tree.asms[c.asm]) continue;
      const a = tree.asms[c.asm];
      const key = `a:${a.id}`;
      const isOpen = open.has(key);
      rows.push({ kind: "asm", key, depth, id: a.id, name: a.name, uids: leaves(tree, a.id), open: isOpen });
      if (isOpen) walk(a.children, depth + 1, key);
    }
    const sorted = [...groups.entries()].sort((x, y) => x[1].partId.localeCompare(y[1].partId) || (x[1].custom ?? 0) - (y[1].custom ?? 0));
    for (const [k, g] of sorted) {
      const key = `${parentKey}/p:${k}`;
      if (g.uids.length === 1) {
        rows.push({ kind: "part", key, depth, partId: g.partId, custom: g.custom, uid: g.uids[0], instance: 0 });
        continue;
      }
      const isOpen = open.has(key);
      rows.push({ kind: "parts", key, depth, partId: g.partId, custom: g.custom, uids: g.uids, open: isOpen });
      if (isOpen) {
        g.uids.forEach((u, i) => rows.push({ kind: "part", key: `${key}#${u}`, depth: depth + 1, partId: g.partId, custom: g.custom, uid: u, instance: i + 1 }));
      }
    }
  };
  walk(tree.root, 0, "");
  return rows;
}

/** Every key that can be expanded (for "expand all"). */
export function allKeys(tree: BuildTree, parts: { uid: number; partId: string; custom?: number }[]): string[] {
  const all = new Set<string>();
  // open everything, level by level, until no new rows appear
  for (let i = 0; i < 12; i++) {
    const before = all.size;
    for (const r of visibleRows(tree, parts, all)) if (r.kind !== "part") all.add(r.key);
    if (all.size === before) break;
  }
  return [...all];
}

/** The tree as nested plain data, for the test hook and, later, the saved file. */
export type Nested = number | { id: string; name: string; src?: string; children: Nested[] };
export function nested(tree: BuildTree): Nested[] {
  const walk = (children: Child[]): Nested[] =>
    children.map((c) => {
      if (isPart(c)) return c.part;
      const a = tree.asms[c.asm];
      return { id: a.id, name: a.name, ...(a.src ? { src: a.src } : {}), children: walk(a.children) };
    });
  return walk(tree.root);
}

/** A whole build's tree from a template whose part numbers (1-based) map to `uids`:
 *  the template's top level becomes the build's top level. */
export function fromTemplate(tpl: TplNode[], uids: (number | undefined)[]): BuildTree {
  const t: BuildTree = { root: [], asms: {}, nextAsm: 1 };
  const fill = (nodes: TplNode[], parent: string | null): Child[] => {
    const out: Child[] = [];
    for (const n of nodes) {
      if (typeof n === "number") {
        const u = uids[n - 1];
        if (u !== undefined) out.push({ part: u });
        continue;
      }
      const id = `a${t.nextAsm++}`;
      t.asms[id] = { id, name: cleanName(n.n) || "Assembly", parent, children: [], ...(n.src ? { src: n.src } : {}) };
      t.asms[id].children = fill(n.c, id);
      out.push({ asm: id });
    }
    return out;
  };
  t.root = fill(tpl, null);
  return reconcile(t, allUids(t));
}

/** The tree (or one assembly of it) as a template: part numbers 1..n in the order the
 *  parts are met, and that order as uids. Parts not in the tree are left out. */
export function toTemplate(tree: BuildTree, asmId: string | null = null): { tpl: TplNode[]; order: number[] } {
  const order: number[] = [];
  const walk = (children: Child[]): TplNode[] =>
    children.flatMap((c): TplNode[] => {
      if (isPart(c)) {
        order.push(c.part);
        return [order.length];
      }
      const a = tree.asms[c.asm];
      if (!a) return [];
      return [{ n: a.name, ...(a.src ? { src: a.src } : {}), c: walk(a.children) }];
    });
  const tpl = walk(asmId === null ? tree.root : (tree.asms[asmId]?.children ?? []));
  return { tpl, order };
}
