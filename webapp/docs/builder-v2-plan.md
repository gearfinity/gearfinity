# Gearfinity build tool v2: plan

Version 1.0, 5 December 2026. Plan only; no code has been changed. Written for the model that will build it.

## Summary

Four upgrades, shipped in this order so each is useful on its own.

1. **See before you click.** Pointing at a connector marker lights it up and shows a see-through copy of the part exactly where a click would put it. On a phone, the first tap shows the preview and a second tap places it.
2. **A real assembly tree.** "Parts in this build" becomes a tree like the SolidWorks explorer: assemblies, sub-assemblies and parts. Rows expand down to single parts. Pointing at a row lights the part up in the 3D view, and the reverse. Users can group, rename and ungroup.
3. **A Gearfinity library.** Ready-made assemblies from small groups up to the seven full official modules, generated from the official scenes.
4. **Save and share.** First with no login: builds save in the browser, export to a file, and share as a link that holds the whole build. Then accounts, so builds follow the user between devices and get short links.

Everything before accounts needs nothing from Justin. Accounts need his decisions (section 9.5) and three outside accounts: database, email sending, Google sign-in. Total build time: about 13 to 17 working days.

---

## 1. What is there today (ground truth read from the code)

| Thing | Where | Notes that shape the plan |
|---|---|---|
| Whole builder | `components/Builder3D.tsx`, 1,399 lines | One `BuildScene` class plus one React component. Too big to keep growing; Phase 0 splits it. |
| A placed part | `Placed` in `lib/build3d.ts` | `matrix` is part frame to build frame (world). Connectors, mates and collisions all read world matrices. **This stays.** |
| Groups | `Placed.group: number \| null` | Used for three different jobs: click-selects-the-group, the collision skip in `findCollisions` (parts placed together are designed to fit), and the spin scope in `settleSpin`. |
| Marker hit test | `BuildScene.pick()` | Screen-space nearest marker within 18 to 30 px, then a BVH raycast for parts. Only called on pointer up. |
| Placement choice | `clickMarker()` | Tries up to 12 fits, scores each with a full `findMates` over the whole build, skips scoring above 60 parts. |
| Parts list | `rows` memo + `<ul>` in the panel | Aggregated by part id over the whole build. |
| Ready-made groups | `data/build-modules.json` from `scripts/connectors/build_modules.py` | 4 groups. Matrices are row-major 4x4 in the scene frame, mm, Z up. |
| Official scenes | `public/scenes/cfg_*.json` | 7 scenes. Each part has `kin.role` and `kin.stage`. The 1-stage and 3-stage crank and fan scenes carry `_derived: "approximation ... not a SolidWorks export"`. All 7 validate with 0 failed mates except one shaft end in `planetary_stage_single` (29 of 30). |
| Page | `app/assemble/page.tsx` | Server component, reads JSON from disk at build time, statically rendered. |
| Tests | `/Users/dabombstudio/gfdev/check/b3d-*.mjs` | Playwright with software GL, driven through `window.__gfBuild` and `data-testid`s. |
| Next.js | 16.2.10 | `params` and `searchParams` are Promises, `cookies()` and `headers()` are async, middleware is now `proxy.ts`. Read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`, `16-proxy.md` and `02-guides/authentication.md` before Phase 4. |

Two things the builder must know before starting:

- **The git worktree is broken.** `git` in `/Users/dabombstudio/gfdev/wt/webapp` fails with "gitfile does not point to a valid repository" (`wt/.git` points at a path that no longer exists). Repair or re-create the worktree first, or nothing can be committed.
- **`Placed.group` keeps its meaning.** From now on it means only "placed together as one unit that is known to fit" (collision skip and spin scope). Everything about hierarchy, names and selection moves to the new tree. Keeping the two apart is what lets connectors and collisions carry on untouched.

---

## 2. Phases at a glance

| Phase | What ships | Login? | Needs Justin? | Effort |
|---|---|---|---|---|
| 0 | Split `Builder3D.tsx` into files, no behaviour change | no | no | 0.5 to 1 day |
| 1 | Marker hover + ghost preview; assembly tree with hover both ways, group, rename, ungroup | no | no | 4 to 5 days |
| 2 | Curated library: groups, sub-assemblies, 7 full modules; tray redesign | no | one soft confirm (D9) | 2.5 to 3 days |
| 3 | Save in browser, export and import file, share link that holds the build, autosave | no | no | 2 days |
| 4 | Accounts, cloud saves, short share links, shared-build page | yes | D1 to D8 | 4 to 6 days, plus account setup |

Each phase ends deployed to a Vercel preview, tested, and shown to Justin before the next begins.

---

## 3. Data model

### 3.1 Runtime: parts stay flat, the tree sits beside them

Parts keep world matrices. The tree is pure hierarchy: it says who belongs to what, and holds no transforms.

Why no "transform relative to parent": every assembly instance in a build is its own copy (there are no linked instances that share one definition), so a parent transform would only be a second way to store what the part matrices already say, and every connector and collision routine would have to compose it. Moving a sub-assembly is "multiply every leaf's matrix", which `startMove` already does. Linked instances are out of scope (section 11).

New file `lib/tree.ts`. It imports nothing from `three` and uses only erasable TypeScript (no enums, no parameter properties), so it can be unit-tested directly under Node 24 the same way `check/gen.mts` imports `lib/shaft.ts`.

```ts
/** One slot in an assembly: a part (by uid) or a sub-assembly (by id). */
export type Child = { part: number } | { asm: string };

export interface Asm {
  id: string;              // "a1", "a2", ... unique within the build
  name: string;            // shown in the tree; user can rename
  parent: string | null;   // null = top level
  children: Child[];       // ordered
  src?: string;            // library id it came from, e.g. "crank-2-stage"; cleared never, informational
}

export interface BuildTree {
  root: Child[];
  asms: Record<string, Asm>;
  nextAsm: number;         // counter for ids
}

export const emptyTree: BuildTree;

/** Make the tree agree with the parts that exist: drop uids that are gone, append
 *  unknown uids to the root, delete assemblies left empty. Returns the same object
 *  when nothing changed (so it is safe inside useMemo). */
export function reconcile(tree: BuildTree, uids: number[]): BuildTree;

export function leaves(tree: BuildTree, asmId: string): number[];
/** Assembly ids from outermost to innermost that contain this part. */
export function pathOf(tree: BuildTree, uid: number): string[];

/** Add a template (section 3.3) whose part indexes map to `uids`. */
export function insertTemplate(tree: BuildTree, tpl: TplNode[], uids: number[], name: string, src?: string): BuildTree;

/** New assembly under the lowest common parent of the selection. An assembly whose
 *  leaves are all selected moves in whole; otherwise its selected parts are pulled out. */
export function groupSelection(tree: BuildTree, selected: number[], name: string): { tree: BuildTree; id: string };
/** Children move up into the parent, at the assembly's position. */
export function dissolve(tree: BuildTree, asmId: string): BuildTree;
export function rename(tree: BuildTree, asmId: string, name: string): BuildTree;   // trims, max 60 chars
export function moveInto(tree: BuildTree, nodes: Child[], toAsm: string | null, index?: number): BuildTree; // refuses cycles

/** What a plain click on a part in the 3D view selects (drill-down, section 6.3). */
export function clickTarget(tree: BuildTree, uid: number, selected: number[]): number[];
/** The assembly whose leaves are exactly the selection, outermost first, else null. */
export function exactAsm(tree: BuildTree, selected: number[]): string | null;

export type Row =
  | { kind: "asm"; key: string; depth: number; id: string; name: string; uids: number[]; open: boolean }
  | { kind: "parts"; key: string; depth: number; partId: string; custom?: number; uids: number[]; open: boolean } // n identical siblings
  | { kind: "part"; key: string; depth: number; partId: string; custom?: number; uid: number; instance: number };
/** The rows to draw, top to bottom, given what is expanded. */
export function visibleRows(tree: BuildTree, parts: { uid: number; partId: string; custom?: number }[], open: Set<string>): Row[];
```

How it plugs into the component with the least risk:

- New state `const [treeState, setTreeState] = useState(emptyTree)`.
- `const tree = useMemo(() => reconcile(treeState, placed.map(p => p.uid)), [treeState, placed])`. Because of `reconcile`, the many existing `setPlaced` call sites (delete, add pins, clear, `loadRaw`, swap, shaft length) need **no change**: deleted parts fall out of the tree and new loose parts land at the root.
- Only two places write the tree on placement: `begin()` (first item) and `clickMarker()`. When the item was a library assembly and is new (no `uid` on its parts), call `insertTemplate` with the new uids. Moves (`startMove`) keep their uids, so tree membership survives a move for free.
- `clickPart` switches from `group` to `clickTarget(tree, uid, selected)`.
- Selection stays `number[]` of uids. "Which assembly is selected" is derived with `exactAsm`. No second selection state.

### 3.2 Migration of today's flat `placed` + `group`

There is no stored data yet, so migration is a runtime rule plus the `loadRaw` hook:

- `reconcile` puts any uid it has not seen at the root, so a build made the old way (or by `__gfBuild.loadRaw`) is a flat tree of parts.
- For the saved-file format, a document with no `tree` field is read as: one assembly per distinct non-null `g` value (named `groupName` if present, else "Group n"), everything else at the root. Function `treeFromGroups(parts)` in `lib/doc.ts`.
- `Placed.groupName` stops being read by the UI (the tree's assembly name replaces it) and can be deleted at the end of Phase 1.

### 3.3 One file format for everything: `BuildDoc` v1

The same JSON shape is used for curated library assemblies, saved builds, exported files, share links and cloud rows. New file `lib/doc.ts` (pure, no `three`).

```ts
export const DOC_VERSION = 1;

export interface DocPart {
  u: number;                       // id within this document (1..n)
  p: string;                       // catalogue part id, e.g. "PGC5MT"
  m: number[];                     // 12 numbers: rows 0..2 of the row-major 4x4 (bottom row is 0 0 0 1). Rotation 6 dp, translation 4 dp, mm.
  g?: number;                      // fit set (today's `group`); omitted = none
  c?: { b: string; o: string; l: number };   // custom shaft: baseId, optionId, length
  x?: 1;                           // modified after placing (swapped or resized)
  s?: { k: string; o: number[]; d: number[] }; // spin: key, origin, dir, in the part frame
  k?: "ghost" | "hidden";          // look; omitted = solid
}
export type TplNode = number | { n: string; src?: string; c: TplNode[] };  // number = DocPart.u

export interface BuildDoc {
  gf: "build" | "assembly";        // assembly = meant to be dropped into other builds
  v: 1;
  name: string;                    // max 80 chars
  blurb?: string;                  // library entries only
  catalog?: string;                // connectors.json version it was made against
  parts: DocPart[];
  tree: TplNode[];                 // every u appears exactly once
}

export function serialize(placed: PlainPart[], tree: BuildTree, look: Record<number, string>, meta: { name: string; gf?: "build" | "assembly" }): BuildDoc;
/** Checks shape, version, limits (<= 600 parts, name length, finite numbers, each u once). Throws DocError with a plain message. */
export function parseDoc(input: unknown): BuildDoc;
export function migrate(doc: unknown): BuildDoc;   // v -> DOC_VERSION chain; rejects newer versions with "made by a newer version of the build tool"
export function treeFromGroups(parts: DocPart[]): TplNode[];
```

Rules:

- **Connectors are never stored.** On load they are re-read from the catalogue by part id. A custom shaft re-derives its connectors with the existing `stretchConnectors` after its template is loaded, so loading a document is async: `hydrate(doc): Promise<{ placed: Placed[]; tree: BuildTree; look; skipped: string[] }>` lives in the component layer (it needs `three` and the loaders).
- A part id the catalogue no longer has is skipped and reported in one notice ("2 parts in this build are no longer in the catalogue: ABC, XYZ").
- uids are renumbered on load from the module-level `nextUid`; `g` values are renumbered from `nextGroup`.
- Precision matters: mates need positions within 0.5 mm and axes within about 10 degrees, so 6 and 4 decimal places are far inside tolerance. The round trip test (section 10) asserts that mates and collisions are identical after save and load.
- Measured size: the 99-part crank 3-stage scene is about 10 KB as JSON and about 2.2 KB once compressed and URL-encoded. This is why a share link can hold a whole build (section 8.2).

---

## 4. Phase 0: split the file (no behaviour change)

Move code, change nothing. Target layout:

```
components/builder/
  Builder3D.tsx        state, handlers, layout (what is left)
  BuildScene.ts        the BuildScene class + MARKER_COLOR, RED, Look, GHOST_OPACITY
  geometry.ts          loadSoup, loadGeometry, finish, geoKey, shaftTemplate, stretchConnectors, Loaded
  LookSwitch.tsx       LOOKS + LookSwitch
  Tray.tsx             tray column (props: parts, modules, tab, pending label, callbacks)
  SelectionPanel.tsx   the "Selected" section
  PartsPanel.tsx       the "Parts in this build" section (still the flat list at this point)
  testHook.ts          builds the window.__gfBuild object
components/Builder3D.tsx   re-exports default + TrayPart, Look from ./builder/Builder3D (keeps the page import working)
```

Acceptance: `b3d-e2e`, `b3d-phone`, `b3d-look`, `b3d-feedback`, `b3d-smoke`, `b3d-scenes`, `b3d-len`, `b3d-fbphone` all pass unchanged; `next build` and `eslint` clean.

---

## 5. Phase 1a: marker highlight and ghost preview

### 5.1 Behaviour

While placing or moving (a `pending` item exists):

- Pointer over a marker: that marker grows (scale 1.5, opacity 1, white ring), the cursor becomes a pointer, and a see-through copy of the pending item appears in the exact pose a click would produce. The pending bar text changes to "Click to place here."
- Pointer leaves: ghost and highlight go away.
- Click: places it. The result is identical to the ghost because both come from the same cached calculation.
- With "Show connectors" on and nothing pending: hovering a marker only highlights it and shows a small label, for example "5 mm shaft socket on PSC". No ghost.

### 5.2 One calculation shared by hover and click

Lift the search out of `clickMarker` into `lib/build3d.ts`:

```ts
export interface Fit { which: number; rot: number; frame: THREE.Matrix4; score: number; }

/** The fit a click on this candidate gives: of up to `limit` (12) options, the one that
 *  joins the most connectors between the incoming item and the build. */
export function bestFit(cur: Placed[], item: PendingItem, cand: Candidate, types: Record<string, ConnectorType>, limit?: number): Fit | null;

/** Mates between two sets of parts only (not within either). Same pair rules as findMates. */
export function crossMates(a: Placed[], b: Placed[], types: Record<string, ConnectorType>): number;
```

- `bestFit` scores with `crossMates(cur, made)` instead of `findMates(next)` over everything. The score is the same number (the old code filtered to exactly the pairs that cross), but the cost drops from all-pairs to incoming-times-existing. This also lets the "more than 60 parts: do not score" shortcut go. The unit test in section 10 proves old and new agree.
- `settleSpin` stays inside the scoring loop as it is today (it can change which fit wins).
- In the component: `const fitCache = useRef(new Map<number, Fit | null>())`, cleared whenever `pending` changes. `fitFor(i)` fills it lazily. `clickMarker(i)` uses `fitFor(i)`; hover uses `fitFor(i)`.

### 5.3 Rendering the ghost

Add to `BuildScene`:

```ts
previewRoot = new THREE.Group();                         // child of root, never raycast
setPreview(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] | null): void;
setActiveMarker(i: number | null): void;                 // scale + opacity + ring on one marker, no rebuild
pickMarker(clientX: number, clientY: number): number;    // the marker half of pick(); -1 if none
```

- `setPreview` keeps a pool of meshes and reuses them; it never clones geometry (it uses the same cached `BufferGeometry` the real part will use). Material per mesh: `MeshStandardMaterial`, part colour, `transparent: true`, `opacity: 0.45`, `depthWrite: false`, `renderOrder: 2`, `emissive 0x1f4fd8` at 0.25 so it reads as "not placed yet". Preview meshes are not in `meshes`, so `pick`, `fit` and the test hook's `meshes()` ignore them.
- Geometry is preloaded when placement begins: in `begin()` and `startMove()`, call `loadGeometry` for every part of the item and store the results in `loaded`. If a geometry is still loading when the pointer arrives, skip that mesh this frame and retry when it resolves.
- The ghost shows the incoming item only. If placing would also turn a freely spinning part already in the build (`settleSpin`), that turn is not previewed. Accepted limit.

### 5.4 Pointer handling and performance

- `onPointerMove` on the canvas holder. Ignore when a button is down (so orbiting stays smooth), ignore `pointerType === "touch"`. Store the latest event position in a ref and process once per animation frame.
- When pending: `pickMarker` only (a few dozen projected points; cheap). When not pending: full `pick` for part hover (section 6.4).
- First hover on a marker computes its fit once (worst case 12 options; with `crossMates` a few milliseconds on a 100-part build). Later hovers are a map lookup plus matrix copies.
- **No collision check on hover.** The real check runs after the click as it does today. Not doing it keeps hover instant, and a ghost that overlaps a neighbour is already visible to the eye.
- `onPointerLeave` clears marker hover, ghost and part hover.

### 5.5 Touch

There is no hover on touch, so placement becomes two taps, decided here and easy to reverse (`const TOUCH_PREVIEW = true` in `Builder3D.tsx`):

- First tap on a marker: ghost appears, marker highlighted, pending bar shows a primary button "Place here" (`data-testid="place-here"`) and the existing Cancel.
- Tap the same marker again, or tap "Place here": places it.
- Tap a different marker: the preview moves there. Tap empty space: the preview clears (placement stays pending).
- Exception: sticky items (pins, which place repeatedly) keep single-tap placement. Eight pins should not cost sixteen taps.
- Mouse and pen are unchanged: hover previews, one click places.

### 5.6 Test hook additions

`__gfBuild.state()` gains `hoverMarker: number | null`, `preview: { partId: string; m: number[] }[] | null`, `hover: number[]`. New method `previewMeshes(): { visible: boolean; opacity: number }[]`.

---

## 6. Phase 1b: the assembly tree

### 6.1 Layout

The right panel stays 17rem (272 px; 248 px inside the padding). The "Parts in this build" section becomes:

```
PARTS IN THIS BUILD            [Tree | Totals]   Show all
v Crank 2-stage                         (o)(::)(/)
  > Crank                               (o)(::)(/)
  v Stage 1                             (o)(::)(/)
    > Planet carrier                    (o)(::)(/)
      PGC5MT                            (o)(::)(/)
    > PSC  x2                           (o)(::)(/)
    v PS54 x8                           (o)(::)(/)
        PS54 <1>                        (o)(::)(/)
        PS54 <2>                        (o)(::)(/)
  DS5O, 90 mm                           (o)(::)(/)
[Joined faces still need 4 pins.  Add the pins]
[Download STLs (zip)]
```

- **Row contents, left to right:** indent (12 px per level, capped at 5 levels of indent), expand caret (16 px, only on rows with children), label, quantity, the existing compact `LookSwitch` (three small buttons, about 84 px).
- **Labels.** Assembly: its name, in white. Part: the part id in mono as a link to `/parts/ID` (as today), with the part name as the hover title, plus ", 90 mm" for a custom shaft. At depth 0 the part name is also shown after the id when it fits (truncate with ellipsis).
- **Identical siblings collapse.** Parts with the same id (and same custom length) directly under the same parent show as one row with "x8". Its caret expands to instance rows labelled `PS54 <1>`, `PS54 <2>` (SolidWorks style). This is how a user reaches one single part from the list.
- **Totals tab.** The old whole-build list (one row per part id with total quantity) stays as a second view, because it is the shopping and printing list. Its rows use `data-testid="bom-row"`. The download keeps using these totals.
- **Height.** The tree scrolls inside `max-h-[46vh]` on desktop and `max-h-[40vh]` on phone, so the download button stays reachable.
- **Phone.** The panel already stacks under the view. Rows get `min-h-9` (36 px) on coarse pointers. Nothing else changes.
- **Expanded state** is `useState<Set<string>>`, UI only, not saved. A newly placed top-level assembly starts open with its sub-assemblies closed; aggregated rows start closed.

`data-testid`s: part and aggregated rows keep `parts-row`, `parts-row-select`, `row-look` and `row-look-{solid,ghost,hidden}` and the `data-look` attribute (this is what keeps `b3d-look` working). Assembly rows use `asm-row`, `asm-row-select`, `asm-look`, with `data-asm="<id>"`. Carets use `row-caret`. Every row has `data-hover="true|false"` and `data-selected`.

### 6.2 Component

New `components/builder/BuildTree.tsx`:

```ts
interface BuildTreeProps {
  rows: Row[];                               // from visibleRows()
  parts: Record<string, { name: string }>;
  selected: Set<number>;
  hover: Set<number>;
  lookOf: (uids: number[]) => Look | null;
  onLook: (uids: number[], lk: Look) => void;
  onSelect: (uids: number[], mode: "replace" | "toggle" | "range", rowKey: string) => void;
  onHover: (uids: number[] | null) => void;
  onToggleOpen: (key: string) => void;
  onRename: (asmId: string, name: string) => void;
  onMenu: (row: Row, action: "group" | "dissolve" | "rename" | "delete" | "save-assembly") => void;
}
```

Accessibility: `role="tree"`, rows `role="treeitem"` with `aria-level`, `aria-expanded`, `aria-selected`. Keys: Up/Down move focus, Right opens or steps in, Left closes or steps out, Enter or Space selects, F2 renames, Delete removes.

### 6.3 Selecting

- **Click a row:** selects its parts (assembly: all leaves; aggregated row: all its instances; instance row: that one part). The selected row scrolls into view when the selection came from the 3D view.
- **Ctrl or Cmd click:** adds or removes that row's parts. **Shift click:** selects every visible row between the last clicked row and this one.
- **Click in the 3D view (drill-down, replaces today's two-step group click):** a plain click selects the outermost assembly holding the part. Clicking the same part again while that assembly is fully selected selects the next assembly inward, and finally the single part. Clicking once more starts again from the outside. A part not in any assembly is just selected. Ctrl or Cmd click in 3D toggles the single part.
- **A row counts as selected** when all of its parts are selected; an assembly with some parts selected shows a faint left border.
- The "Selected" panel title becomes the assembly's name when `exactAsm` finds one, "PS54 x8" style for same-id selections, "n parts" otherwise.

### 6.4 Hover, both directions

New state `hover: number[]` (uids).

- **Row to view:** `onMouseEnter` sets hover to the row's parts; `onMouseLeave` clears it.
- **View to row:** on pointer move with nothing pending, `pick()` gives a uid; hover becomes that part alone. The tree highlights the deepest visible row that contains it (if its assembly is closed, the assembly row lights up). No auto-scroll on hover; it would make the list jump under the pointer.
- **Painting.** `paint(selected, colliding, look, hover?: Set<number>)`. A hovered part gets `emissive 0xffffff` at intensity 0.22 (a clear brightening that is distinct from the blue of selection; if also selected, selection colour wins and intensity rises to 0.75). A hovered part that is **hidden** is drawn as a ghost while hovered, and a hovered **ghost** part rises to opacity 0.55, so the list can always show the user where a part is. Collision red still wins over the base colour.
- Hover never changes selection and is cleared on pointer leave, on blur, and when `placed` changes.

### 6.5 Group, rename, ungroup

Buttons live in the "Selected" panel (next to Move and Delete) and in a "..." menu on assembly rows.

| Action | Enabled when | Result | Shortcut |
|---|---|---|---|
| Group | 2 or more parts selected and they are not exactly one existing assembly | `groupSelection`; new assembly "Group n", open, name field focused for typing | Ctrl/Cmd+G |
| Ungroup | selection is exactly one assembly | `dissolve`; its children move up one level; the parts stay selected | Ctrl/Cmd+Shift+G |
| Rename | selection is exactly one assembly | inline text field; Enter saves, Escape cancels; also double-click the name | F2 |
| Delete | anything selected | removes the parts (existing `remove`), the tree reconciles | Delete |
| Move into... | anything selected | small menu listing assemblies (and "Top level"); calls `moveInto` | none |

- Grouping changes the tree only. It never sets `Placed.group`, so parts a user groups by hand are still checked against each other for collisions. Ungrouping a library assembly leaves its `group` numbers alone, so its parts keep their "designed to fit" status.
- Drag and drop to regroup is deliberately left out of this plan; "Move into..." covers the need with far less risk on touch. See section 11.

### 6.6 Test hook additions

`state()` gains `tree` (nested: `{ name, id, src, children: [...] } | uid`), and `open: string[]`. New methods: `expandAll()`, `collapseAll()`, `group(uids, name)`, `dissolve(asmId)`.

---

## 7. Phase 2: curated library

### 7.1 What ships

Three tiers, all generated, none hand-placed. The tray tab "Groups" is renamed "Assemblies" and shows the tiers as headed sections (Modules, Groups, Building blocks); in Phase 3 a fourth section "My assemblies" appears.

| Tier | id | Parts | Source scene | Tree inside |
|---|---|---|---|---|
| Building block | `planet-carrier` | PCB5, PCT5, PGSB62 x3, PL71 x6 | planetary_stage_single | flat |
| Building block | `stage-cover` | PSC, PS54 x4 (one cover with its pins) | planetary_stage_single, lowest cover | flat |
| Group | `planetary-stage` (exists) | 23 parts | planetary_stage_single | Planet carrier, Cover x2 (each with its 4 pins), core, DS5O |
| Group | `crank` (exists) | CP, CS5, CSS, CH2 | crank_2-stage, lowest | flat |
| Group | `crank-drive` | crank + DS5OL + GC2 gear cover | crank_2-stage, stage 0 | Crank, then DS5OL, GC2 |
| Group | `fan` (exists) | FC, FF, FP5CC, RB-2 | fan_2-stage | flat |
| Group | `fan-drive` | fan + DS5I | fan_2-stage, stage 1 | Fan, then DS5I |
| Group | `carry-handle` (exists) | HP2, H x2 (+ its PL71 pin) | fan_2-stage | flat |
| Module | `planetary-stage-single` | same as group; listed once, under Groups | | |
| Module | `crank-1-stage`, `crank-2-stage`, `crank-3-stage` | 40, 63, 87 | cfg_crank_N-stage | Crank drive, Stage 1..N (each as the planetary-stage tree), Carry handle, second Crank where the scene has one, loose joining pins at top level |
| Module | `fan-1-stage`, `fan-2-stage`, `fan-3-stage` | 39, 62, 86 | cfg_fan_N-stage | Crank drive, Stage 1..N, Carry handle, Fan drive |

The four existing ids keep their ids and their `tray-group-<id>` test ids. Part lists above are read from the scenes' `kin.stage` and `kin.role`; the builder must confirm each against the generator's own assertion (below) rather than trust this table.

### 7.2 Generator

Extend `scripts/connectors/build_modules.py` (keep its validation and its current output file untouched so `app/assemble/page.tsx` and `b3d-scenes` keep working) with a second output, `data/assemblies.json`:

```json
{ "about": "Generated by scripts/connectors/build_modules.py. Do not edit by hand.",
  "assemblies": [ { "id": "crank-2-stage", "tier": "module", "derived": false,
                    "doc": { "gf": "assembly", "v": 1, "name": "Crank, 2 stages", "blurb": "...", "parts": [...], "tree": [...] } } ] }
```

The `doc` is a `BuildDoc` (section 3.3), so the library, saved builds and share links all load through the same `hydrate`.

A declarative `ASSEMBLIES` list replaces nothing; it sits next to `MODULES`. Each entry: `id`, `name`, `blurb`, `tier`, `scene`, and an ordered list of sub-assembly selectors:

```python
{"id": "crank-2-stage", "tier": "module", "scene": "cfg_crank_2-stage", "name": "Crank, 2 stages", "blurb": "...",
 "subs": [
   {"name": "Crank drive", "use": "crank-drive", "where": {"stage": 0, "ids": ["CP", "CSS", "CS5", "CH2", "DS5OL", "GC2"]}},
   {"name": "Stage 1", "use": "planetary-stage", "where": {"stage": 0}},
   {"name": "Stage 2", "use": "planetary-stage", "where": {"stage": 1, "roles": ["carrier", "planet", "ring"], "ids_static": ["PSC", "PS54"]}},
   {"name": "Carry handle", "use": "carry-handle", "where": {"stage": 1, "ids": ["HP2", "H"]}},
   {"name": "Crank", "use": "crank", "where": {"stage": 1, "roles": ["sun", "static"], "ids": ["CP", "CSS", "CS5", "CH2", "DS5IL"]}},
 ]}
```

Generator rules:

1. **First match wins**, in list order. A part no selector claims stays at the module's top level (joining pins and the like, as fasteners sit at the top level in SolidWorks).
2. **Pins follow what they hold.** After selector matching, each unclaimed pin is given to the sub-assembly that owns both parts it mates with (using the existing `mate_error` test); a pin joining two different sub-assemblies stays at the top level.
3. **`use`** names the group whose inner tree shape the sub-assembly copies (so "Stage 1" contains "Planet carrier" and two "Cover" nodes).
4. **Hard assertions**, failing the script: every scene part placed exactly once; each sub-assembly's part-id counts equal the counts of the group it `use`s (or an explicit `expect` map where a scene legitimately differs, such as CH1 in the fan scenes' crank); no assembly is empty.
5. `align_gear_phase` runs per stage exactly as today (it already loops over every printed core). `spin_sets` keeps today's rule: an assembly containing a printed core gets no spin data. Small groups without a core (crank, fan, crank-drive, fan-drive) keep theirs.
6. Every part of one library assembly shares one `g` (fit set), because the whole scene was validated together.
7. `derived: true` is copied from the scene's `_derived` field. The tray shows no badge for it by default (see D9).

Pictures: extend the `groups` mode of `scripts/render-previews/render.mjs` to read `data/assemblies.json` and write `public/previews/assemblies/<id>.webp` (it can use the same `renderGroup`, expanding the 12-number `m` to 16). Keep writing the four existing `public/previews/groups/*.webp`.

### 7.3 App side

- `app/assemble/page.tsx` reads `data/assemblies.json` and passes `assemblies: { id, tier, doc }[]` to the builder. `modules` (from `build-modules.json`) stops being passed once the tray reads assemblies; `validation` is still read from `build-modules.json`.
- `pickModule` becomes `pickAssembly(entry)`: builds `PendingPart[]` from `doc.parts` (12-number matrix to `Matrix4`, spin already in part frame), `makeItem(...)`, and stores the entry's `tree` on the pending item (`PendingItem.tpl?: TplNode[]`, `PendingItem.src?: string`) so placement can call `insertTemplate`.
- Placing a 99-part module onto an existing build works through the same path: `makeItem` finds its free connectors, markers appear, the ghost shows all 99 parts.

### 7.4 Acceptance for every library entry (test `b3d-library.mjs`)

For each id: placed alone it lands with the expected part count; loaded ungrouped through `loadRaw` (so the collision skip is off) it has **zero collisions**; its tree has the expected top-level names; and for each group-tier entry, placing it onto a planetary stage yields at least one candidate marker. A module that fails the zero-collision check is not shipped; it is listed in the phase report instead.

---

## 8. Phase 3: save and share with no login

### 8.1 Saving

New `lib/store.ts` (browser only):

```ts
interface LocalStore { v: 1; draft: BuildDoc | null; builds: SavedBuild[]; assemblies: SavedBuild[]; }
interface SavedBuild { id: string; name: string; updated: number; doc: BuildDoc; }
export function loadStore(): LocalStore;                 // localStorage key "gf.builds.v1"; bad data = empty store, never a crash
export function saveDraft(doc: BuildDoc | null): void;   // called 800 ms after the last change
export function saveBuild(name: string, doc: BuildDoc, id?: string): SavedBuild;   // cap 50 builds; over the cap asks to delete one
export function deleteBuild(id: string): void;
```

UI: a "Build" bar above the canvas with the build's name (click to rename), then **Save**, **Open**, **Share**, **New**. "Open" is a dialog listing saved builds (name, part count, date; Open, Rename, Delete, Export) with an "Import a file" button.

- **Autosave.** The current build is written to `draft` after every change. On load, a non-empty draft is restored silently, with a notice "Picked up where you left off. Start new" so a stale build is one click from gone. This also removes the worst current failure: a reload loses everything.
- **Export and import.** Export downloads `<name>.gfbuild.json` (the `BuildDoc`, pretty-printed). Import reads a file through `parseDoc` and `migrate`.
- **My assemblies.** With an assembly selected, "Save as assembly" stores it with `gf: "assembly"` (matrices re-based so the first part's frame is the origin, exactly what `startMove` computes). It then appears in the tray under "My assemblies" and places like any library entry.

### 8.2 Sharing by link

The link holds the build; nothing is stored on a server.

- Format: `https://<host>/assemble#b1=<payload>`. Payload = `BuildDoc` JSON, compressed with the browser's built-in `CompressionStream("deflate-raw")`, base64url encoded. Where `CompressionStream` is missing, write `#j1=<base64url of the JSON>`; readers accept both.
- New `lib/share.ts`: `encodeShare(doc: BuildDoc): Promise<string>`, `decodeShare(hash: string): Promise<BuildDoc | null>`.
- Measured: 27 parts gives about 1,000 characters, 99 parts about 2,200. If a link passes 6,000 characters, the Share dialog says so and offers the file export instead.
- Opening a link: the builder decodes it, loads the build, saves the visitor's previous draft into their saved list as "Before opening shared build" (so nothing is lost), clears the hash from the address bar with `history.replaceState`, and shows "Opened a shared build: NAME". The visitor is editing their own copy; the sender's build cannot be changed by anyone.
- **Privacy:** the part of a URL after `#` is never sent to the server, so Gearfinity and Vercel never see shared builds in this phase. A link contains only part ids, positions, the tree and the names the user typed.
- Share dialog: the link, a Copy button, and where available the system share sheet (`navigator.share`).

### 8.3 Test hook additions

`__gfBuild.doc()` returns the current `BuildDoc`; `__gfBuild.load(doc)` hydrates one; `__gfBuild.shareUrl()` returns the link.

---

## 9. Phase 4: accounts, cloud saves, short links

Nothing in this phase starts until Justin has answered D1 to D8.

### 9.1 Recommendation

**Better Auth, with users stored in our own Neon Postgres database, accessed through Prisma. Sign-in by Google or by an emailed link. No passwords.**

| Option | For | Against |
|---|---|---|
| **Better Auth + Neon + Prisma (recommended)** | User records live in our database, not at a vendor. No per-user fee at any size. Same database and ORM family as the Gearfinity inventory app (Neon + Prisma on Vercel), so one skill set. No third-party branding on the sign-in screen. Easy to delete a user and everything of theirs in one transaction. | More to build and own: sign-in screens, email sending, rate limits. We carry the security upkeep (library updates). |
| Clerk (Vercel Marketplace) | Fastest to ship: ready-made sign-in screens, hosted security, bot protection, env vars provisioned automatically. | User identities sit with a third party. Free up to a monthly user allowance, then billed per user. Its look and its account pages are theirs. Harder to leave later. |
| Auth.js (NextAuth) | Familiar. | Its maintainers now point new projects at Better Auth. No reason to start here. |

The deciding points for Gearfinity: the audience includes hobbyists, schools and possibly minors, so holding the least data ourselves, with no third party in the middle, is the safer position; and a free tool should not grow a per-user bill.

**Why no passwords:** emailed links and Google sign-in mean we never store a password, which removes the largest class of account risk.

### 9.2 Storage

One Neon Postgres database, its own Neon project (not the inventory app's database: a problem in one should not reach the other). Provisioned through the Vercel Marketplace so `DATABASE_URL` lands in the project's env vars. Builds are small JSON documents (10 to 20 KB), stored as `jsonb`. No file storage, no user-uploaded images.

```prisma
// plus the user / session / account / verification models Better Auth generates (npx auth@latest generate)
model Build {
  id          String   @id            // nanoid, 12 chars
  ownerId     String
  kind        String   @default("build")      // "build" | "assembly"
  name        String                           // <= 80 chars
  doc         Json                             // BuildDoc
  docVersion  Int
  partCount   Int
  visibility  String   @default("private")    // "private" | "unlisted"
  shareId     String?  @unique                 // nanoid, 10 chars; set while shared
  forkedFrom  String?                          // shareId it was copied from
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@index([ownerId, updatedAt])
}
model Report { id String @id; shareId String; reason String; createdAt DateTime @default(now()) }
```

### 9.3 Routes (Next 16 conventions)

All under `app/api/`, each a `route.ts`. Dynamic segments read `const { id } = await ctx.params` with `ctx: RouteContext<'/api/builds/[id]'>`. Sessions are read with `auth.api.getSession({ headers: await headers() })` inside each handler through one helper, `lib/dal.ts: requireUser()`. **No `proxy.ts` is needed**: the Next docs say Proxy is for optimistic redirects, not for real authorization, and the builder page has no pages to gate.

| Route | Who | Does |
|---|---|---|
| `GET, POST /api/auth/[...all]` | anyone | Better Auth handler (`toNextJsHandler(auth)`) |
| `GET /api/builds` | signed in | list own: id, kind, name, partCount, updatedAt, visibility, shareId |
| `POST /api/builds` | signed in | create from `{ name, kind, doc }`; validates with `parseDoc`; 201 `{ id }` |
| `GET /api/builds/[id]` | owner | full row |
| `PUT /api/builds/[id]` | owner | update name, doc, or visibility; sends `updatedAt` back and gets 409 if the row changed elsewhere |
| `DELETE /api/builds/[id]` | owner | delete |
| `POST, DELETE /api/builds/[id]/share` | owner | create or remove `shareId` |
| `GET /api/shared/[shareId]` | anyone | `{ name, doc, author? }` for unlisted builds only |
| `POST /api/reports` | anyone | `{ shareId, reason }`; rate limited |
| `DELETE /api/me` | signed in | delete the account and every build in one transaction |

Server-side limits: document at most 300 KB and 600 parts; every `p` must be a known catalogue id; name stripped of control characters and capped; 200 builds per user; write routes limited to 60 a minute per user (Better Auth's rate limiter set to database storage for auth routes, a small per-user counter for the rest).

Pages:

- `/assemble` stays statically rendered. The account button and "My builds" fetch on the client (`authClient.useSession()`, `/api/builds`), so the page itself never becomes dynamic.
- `/b/[shareId]` (new, server component): loads the shared document, renders the builder with `initialDoc`, a banner "Shared build: NAME. You are working on a copy.", and "Save to my builds". `generateMetadata` sets the title to the build name and `robots: { index: false }`.
- `/sign-in` (new): two buttons, "Continue with Google" and "Email me a sign-in link".
- `/privacy` and `/terms` (new): text from D6.

### 9.4 How local and cloud fit together

- Signed out: everything from Phase 3 keeps working forever. An account is never required to build, save locally, or share by link.
- On first sign-in: "You have 3 builds saved in this browser. Add them to your account?" Yes copies them up; the local copies stay.
- Signed in: Save writes to the account; the draft autosave stays local. Share offers the short link (`/b/<shareId>`) first and the self-contained link second.
- Shared builds are snapshots of the row; "Stop sharing" removes the `shareId` and the link stops working.

### 9.5 Decisions for Justin

Each has a recommendation; the build follows the recommendation unless he says otherwise.

| # | Decision | Recommendation | Why it is his |
|---|---|---|---|
| D1 | Sign-in service: Better Auth in our own database, or Clerk | Better Auth | Privacy position and long-term cost |
| D2 | Sign-in methods | Google + emailed link, no passwords | What users will see |
| D3 | Who can see a shared build | Anyone with the link; never listed or searchable. No public gallery in this plan. | What a stranger with a link can see |
| D4 | Is the author shown on a shared build | No name by default; optional display name the user types | Privacy |
| D5 | Moderation of user text (build and assembly names, display names are the only user text; there are no uploads) | A "Report" link on shared builds, reports reach an inbox, an admin can unshare or delete. No automatic filter at launch. | Brand risk |
| D6 | Privacy policy and terms pages | Luna drafts both from primary sources for his approval before any email address is collected | He publishes them |
| D7 | Young users | Collect email only, no birth date, no profile; state in the terms that an account needs to be 13 or older (16 in the EU), or a parent's or teacher's account | Legal position for a kit used in schools |
| D8 | Outside accounts and cost (below) | Approve the three | Money and accounts |
| D9 | Ship the 1-stage and 3-stage crank and fan modules, whose scenes are marked "approximation, not a SolidWorks export" | Ship them if they pass the zero-collision test, with no badge | He knows whether they match the real assemblies |

D9 belongs to Phase 2 and blocks only those four modules.

### 9.6 Outside accounts and cost

Prices change; each line says what to confirm at signup.

| Service | Purpose | Expected cost | Who sets it up |
|---|---|---|---|
| Neon Postgres (via Vercel Marketplace, team sagemind) | users and builds | Free tier should cover launch (builds are a few KB each). Paid plans are usage-based; confirm the current free limits and the first paid step. | Luna, after D8 |
| Resend, or another email sender | sign-in link emails from an address on the Gearfinity domain | Free tier covers a few thousand emails a month; confirm. Needs DNS records added on the domain that serves `app.gearfinity.xyz`. | Luna, after D8; needs DNS access to that domain |
| Google Cloud OAuth client | "Continue with Google" | Free. Needs a consent screen with the app name, logo and privacy policy link (so D6 comes first). | Luna, after D8 |
| Vercel | hosting, already in place | Function calls for the API routes are small next to current traffic; no new plan expected. | none |
| Clerk (only if D1 goes that way) | replaces Resend and the Google client | Free up to a monthly user allowance, then per user; confirm. | Luna |

Env vars (Better Auth route): `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (Production only; leave unset on Preview so preview URLs work), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`. Google sign-in on previews needs one stable preview alias registered as a redirect address.

---

## 10. Tests

All in `/Users/dabombstudio/gfdev/check`, same harness (`b3d-lib.mjs`).

### 10.1 Existing tests

| Test | After Phase 0 | After Phase 1 | After Phase 2 | Change needed |
|---|---|---|---|---|
| `b3d-e2e` | passes | passes with edits | passes with edits | Line 64 ("one part inside a group can be selected") follows the new drill-down: same two clicks today because groups are one level deep; after Phase 2 the planetary stage is nested, so use `__gfBuild.select`. Line 117 reads `parts-row` text: call `__gfBuild.expandAll()` first, and compare against `bom-row` totals where it checks quantities. |
| `b3d-look` | passes | passes | passes with one edit | Add `expandAll()` after placing, because PL71 and PSC move inside sub-assemblies in Phase 2. The count check (`row-look` equals `parts-row`) holds because assembly rows use `asm-*` ids. |
| `b3d-phone` | passes | **needs edit** | passes | Tapping a marker now previews; add the second tap (or tap `place-here`). The `marker()` helper in `b3d-lib.mjs` gains an option `{ tap: true, confirm: true }`. |
| `b3d-feedback`, `b3d-fbphone`, `b3d-len`, `b3d-smoke` | pass | pass | pass | none expected |
| `b3d-scenes` | passes | passes | passes | none (`loadRaw` and `build-modules.json` are untouched) |

`tray-group-planetary-stage` and `tray-group-crank` must keep working in every phase.

### 10.2 New tests

| File | Phase | Checks |
|---|---|---|
| `tree.test.mts` (Node, no browser) | 1 | `reconcile` (drops, appends, removes empty), `groupSelection` (whole assembly moves in; partial selection pulls parts out; lowest common parent), `dissolve`, `moveInto` refuses a cycle, `clickTarget` drill-down order on a 3-level tree, `visibleRows` aggregation and instance numbering, every uid appears exactly once after each operation (property check over 200 random operation sequences) |
| `fit.test.mts` (Node) | 1 | For a planetary stage plus crank: `crossMates` score equals the old `findMates`-filter score for every option of every candidate; `bestFit` picks the same `which` and `rot` as the old loop |
| `b3d-hover.mjs` | 1 | Mouse over a marker: `hoverMarker` set, `preview` has the item's part count, preview meshes have opacity below 0.6, real `placed` count unchanged; move away: preview null; click: the placed matrices equal the previewed matrices to 1e-3; no collision check ran during hover (`checking` never true); a 99-part scene hover completes its first frame within 150 ms |
| `b3d-tree.mjs` | 1 | Place planetary stage: one `asm-row`, open, child rows present; expand `PS54 x8` gives 8 instance rows; click an instance selects 1 uid; Ctrl-click adds; Shift-click range; hover a row sets `hover` and `data-hover` and the mesh emissive changes; hover a hidden part's row shows it as a ghost; mouse over a part in the canvas sets `data-hover` on its row (or on its closed parent); Group two loose parts, rename, Ungroup; delete an assembly removes its parts; drill-down click order in the view |
| `b3d-phone.mjs` additions | 1 | First tap previews and places nothing; second tap places; tapping another marker moves the preview; a pin still places on one tap; tree rows are at least 36 px tall and the panel does not overflow at 390 px wide |
| `b3d-library.mjs` | 2 | Section 7.4 for every entry; every tray picture loads (no 404) |
| `doc.test.mts` (Node) | 3 | `parseDoc` rejects bad shapes with plain messages; `migrate` rejects a newer version; `treeFromGroups` |
| `b3d-save.mjs` | 3 | Build, reload: draft restored; Save, New, Open: same parts, matrices to 1e-3, same tree names, same looks, same collisions and mates; custom 90 mm shaft survives; export then import gives the same document; a document naming an unknown part loads the rest and shows the notice |
| `b3d-share.mjs` | 3 | `shareUrl()` opened in a fresh browser context reproduces the build; the hash is cleared after load; the visitor's earlier draft is in their saved list; link length for the 99-part module is under 6,000 |
| `b3d-account.mjs` | 4 | With a test-only sign-in (email and password enabled only when `GF_TEST_LOGIN=1`, set on Preview only): sign in, save, list, reopen on a second context, share, open `/b/<id>` signed out, stop sharing gives 404, another user gets 404 on the first user's build, oversized and malformed documents are refused, delete account removes the rows |

Before each phase is called done: all listed tests pass against a Vercel preview at 1440x950 and 390x844, `next build` and `eslint` are clean, and screenshots of the new surface at both sizes are attached to the phase report.

---

## 11. Risks, open questions, and what is left out

**Risks**

| Risk | Where | Handling |
|---|---|---|
| The drill-down click changes a habit (first click used to take the group, second the part; now it steps inward one level at a time) | 1b | Same result for one-level groups. The Selected panel says what the next click will select. |
| Two taps to place on a phone feels slower | 1a | One constant turns it off; pins stay one tap. |
| A full module's parts collide or miss mates once gear phase is aligned across stages | 2 | The generator's assertions plus the zero-collision test per entry; a failing module is held back and reported, not shipped. |
| Sub-assembly selectors assign a pin to the wrong owner | 2 | "Every part exactly once" and per-sub-assembly count assertions fail the script. |
| Hover picking costs frames on large builds | 1 | One pick per animation frame, none while a button is down; BVH raycast is already in place. Test has a time budget. |
| Tree rows are cramped at 248 px with deep nesting | 1b | Indent capped at 5 levels; part rows show the short id; names on hover. If it still reads badly, widen the panel to 19rem at the `xl` breakpoint. |
| The catalogue changes under a saved build (part renamed, connectors re-detected, matrices no longer mate) | 3, 4 | `catalog` stamp in the document; unknown ids are skipped with a notice; positions are absolute so a build still loads even if a mate no longer registers. Part renames should add an alias map (`data/part-aliases.json`) when they happen. |
| `localStorage` is cleared by the browser or is full | 3 | Every store call is wrapped; failure shows "This browser would not save the build. Export it as a file." |
| Abuse of the save and share endpoints | 4 | Size and count limits, catalogue-id validation, rate limits, no uploads, report link. |
| Email sign-in links land in spam | 4 | SPF and DKIM records from the email service on the Gearfinity domain; Google sign-in as the second route. |
| The broken worktree | 0 | Fix before any commit. |

**Open questions the builder settles by measuring, not by asking**

- Exact hover colour and ghost opacity: start from the values here, adjust on the screenshots.
- Whether `planet-carrier` and `stage-cover` are worth tray space as "Building blocks": ship them, and report whether they place sensibly onto a bare core.
- Which instance of a part "pick: lowest" should keep for `stage-cover`.

**Deliberately not in this plan**

- Drag and drop in the tree (covered by "Move into...").
- Undo and redo. Worth doing next: once `serialize` exists, an undo stack is a list of documents.
- Linked instances (edit one sub-assembly, all copies follow), mates as editable objects, exploded views, motion of full modules in the builder.
- A public gallery of shared builds (needs D3 and D5 revisited).
- Thumbnails for saved builds (a user-uploaded image would be the first moderated upload; lists show name, part count and date instead).

---

## 12. Ordered build checklist

Each item is done only when its acceptance line is met.

**Phase 0**

1. Repair the git worktree. *Accept:* `git status` works in `wt/webapp`; a branch `builder-v2` exists.
2. Split `Builder3D.tsx` as in section 4. *Accept:* all eight existing tests pass unchanged; build and lint clean.

**Phase 1a: preview**

3. Add `crossMates` and `bestFit` to `lib/build3d.ts`; `clickMarker` uses `bestFit` through a per-pending cache. *Accept:* `fit.test.mts` passes; `b3d-e2e` unchanged and passing.
4. `BuildScene.pickMarker`, `setActiveMarker`, `setPreview`, `previewRoot`. *Accept:* preview meshes never appear in `meshes()` or affect `fit()`.
5. Pointer-move handling, geometry preload in `begin` and `startMove`, ghost on hover, pending-bar text. *Accept:* `b3d-hover.mjs` passes.
6. Marker hover label when "Show connectors" is on. *Accept:* label names the connector type and part.
7. Touch two-step with `place-here`, pins exempt. *Accept:* updated `b3d-phone.mjs` passes.

**Phase 1b: tree**

8. `lib/tree.ts` with all functions in section 3.1. *Accept:* `tree.test.mts` passes.
9. Wire `treeState` and `reconcile`; `insertTemplate` on placement of today's four groups (flat template); `clickPart` uses `clickTarget`. *Accept:* `state().tree` shows one assembly after placing a group; `b3d-e2e` line 64 still passes.
10. `BuildTree.tsx` with rows, carets, aggregation, instance rows, look switches, Tree and Totals tabs. *Accept:* `b3d-look` passes unchanged; tree part of `b3d-tree.mjs` passes.
11. Selection from rows (replace, toggle, range) and scroll-into-view. *Accept:* selection cases in `b3d-tree.mjs`.
12. Hover both directions; `paint` hover argument; hidden-part reveal. *Accept:* hover cases in `b3d-tree.mjs`.
13. Group, Ungroup, Rename, Move into, shortcuts, keyboard navigation. *Accept:* remaining `b3d-tree.mjs` cases; tab-only keyboard run-through works.
14. Phone pass at 390x844 and deploy a preview. *Accept:* all Phase 1 tests pass against the preview; screenshots attached.

**Phase 2: library**

15. `ASSEMBLIES` spec, selector logic, pin ownership, assertions, `data/assemblies.json`. *Accept:* script exits 0; every scene part appears exactly once; `build-modules.json` is byte-identical to before.
16. Pictures for every entry. *Accept:* one `.webp` per id.
17. Page and tray read assemblies; `pickAssembly`; template carried on the pending item. *Accept:* the four old test ids still work; placing `crank-2-stage` shows the tree of section 7.1.
18. `b3d-library.mjs`; hold back any module that fails; record D9. *Accept:* test passes for every shipped entry.

**Phase 3: save and share, no login**

19. `lib/doc.ts` (`serialize`, `parseDoc`, `migrate`, `treeFromGroups`) and `hydrate`. *Accept:* `doc.test.mts` passes; the library loads through `hydrate` (so Phase 2's loader and this one are the same code).
20. `lib/store.ts`, autosave draft, Build bar, Open dialog, export and import. *Accept:* `b3d-save.mjs` passes.
21. "Save as assembly" and "My assemblies" in the tray. *Accept:* a saved assembly places onto another build with its tree intact.
22. `lib/share.ts`, Share dialog, opening a link. *Accept:* `b3d-share.mjs` passes.

**Phase 4: accounts** (after D1 to D8)

23. Provision the database, email sender and Google client; set env vars. *Accept:* `GET /api/auth/ok` returns ok on a preview.
24. Better Auth config (`lib/auth.ts`, `lib/auth-client.ts`, handler route), Prisma schema and migration, `/sign-in`. *Accept:* sign in by Google and by emailed link on the preview.
25. `lib/dal.ts` and the build routes with limits. *Accept:* API cases of `b3d-account.mjs`.
26. Account button, "My builds", first-sign-in import of local builds, Save to account. *Accept:* a build saved on one device opens on another.
27. Short links, `/b/[shareId]`, stop sharing, report link. *Accept:* sharing cases of `b3d-account.mjs`.
28. `/privacy`, `/terms`, delete account. *Accept:* approved text is live; deleting an account removes its rows.
29. Full run of every test at both sizes on the preview, then ask Justin for the production deployment with a summary of what will go live. *Accept:* his yes.
