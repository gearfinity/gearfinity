// Part geometry for the build tool: STL loading, caching, and custom-length shafts.
import * as THREE from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshBVH } from "three-mesh-bvh";
import { stretchShaftDefs, type ConnectorDef, type CustomShaft } from "@/lib/build3d";
import { makeSolid, type Solid } from "@/lib/collide";
import { SHAFT_TEMPLATES, stretchShaft, zRange } from "@/lib/shaft";
import { readStl, soupToGeometry, type Soup } from "@/lib/stl";

export interface Loaded {
  /** what is drawn (and picked): smooth normals across shallow edges, see displayGeometry */
  geometry: THREE.BufferGeometry;
  solid: Solid;
  soup: Soup;
}
const loadCache = new Map<string, Promise<Loaded>>();
const soupCache = new Map<string, Promise<Soup>>();

export function loadSoup(url: string): Promise<Soup> {
  let p = soupCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url}: ${r.status}`))))
      .then(readStl);
    soupCache.set(url, p);
  }
  return p;
}

/** edges sharper than this stay sharp in the drawn mesh; shallower ones are smoothed */
export const CREASE_ANGLE = (30 * Math.PI) / 180;

/** A triangle soup as it is drawn: the same triangles, with each vertex normal averaged over the
 *  faces that meet there within CREASE_ANGLE (a cylinder reads round, a box keeps its edges), as the
 *  configurator's GLBs are. Picked through its own BVH. For display only: collisions and hole
 *  finding read the raw soup and the flat-normal solid (finish). */
export function displayGeometry(positions: Float32Array): THREE.BufferGeometry {
  const g = toCreasedNormals(soupToGeometry({ positions: positions.slice() }), CREASE_ANGLE);
  (g as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(g);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export function finish(soup: Soup): Loaded {
  const raw = soupToGeometry({ positions: soup.positions.slice() });
  const solid = makeSolid(raw);
  return { geometry: displayGeometry(soup.positions), solid, soup };
}

export function shaftTemplate(c: CustomShaft) {
  const t = SHAFT_TEMPLATES.find((x) => x.baseId === c.baseId)!;
  const opt = t.options.find((o) => o.id === c.optionId) ?? t.options[0];
  return { t, opt };
}

export const geoKey = (p: { file: string; custom?: CustomShaft }) =>
  p.custom ? `custom:${p.custom.baseId}:${p.custom.optionId}:${p.custom.length}` : p.file;

// print file URL -> build mesh URL (print supports removed). Filled once from the tray parts;
// geoKey stays the print file, and Placed.file is never changed, so downloads keep the supports.
const meshFor = new Map<string, string>();

export function registerBuildMeshes(parts: Record<string, { file: string | null; mesh?: string | null }>) {
  for (const p of Object.values(parts)) if (p.file && p.mesh) meshFor.set(p.file, p.mesh);
}

/** the URL the builder loads for a part file: its build mesh when there is one */
export const meshUrl = (file: string) => meshFor.get(file) ?? file;

export function loadGeometry(p: { file: string; custom?: CustomShaft }): Promise<Loaded> {
  const key = geoKey(p);
  let l = loadCache.get(key);
  if (!l) {
    if (p.custom) {
      const { t, opt } = shaftTemplate(p.custom);
      const len = p.custom.length;
      l = loadSoup(t.url).then((s) => finish(stretchShaft(s, t, opt, len)));
    } else {
      const mesh = meshFor.get(p.file);
      // a build mesh that is missing (a deploy that never ran the pipeline) falls back to the print file
      l = (mesh ? loadSoup(mesh).catch(() => loadSoup(p.file)) : loadSoup(p.file)).then(finish);
    }
    loadCache.set(key, l);
  }
  return l;
}

/** Connectors of a stretched shaft: each one moves exactly as the mesh around it does. */
export function stretchConnectors(defs: ConnectorDef[], c: CustomShaft, soup: Soup): ConnectorDef[] {
  const { t } = shaftTemplate(c);
  const [lo, hi] = zRange(soup.positions);
  return stretchShaftDefs(defs, t, c.optionId, c.length, lo, hi);
}
