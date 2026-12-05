// Part geometry for the build tool: STL loading, caching, and custom-length shafts.
import * as THREE from "three";
import type { ConnectorDef, CustomShaft } from "@/lib/build3d";
import { makeSolid, type Solid } from "@/lib/collide";
import { SHAFT_TEMPLATES, stretchShaft, zRange } from "@/lib/shaft";
import { readStl, soupToGeometry, type Soup } from "@/lib/stl";

export interface Loaded {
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

export function finish(soup: Soup): Loaded {
  const geometry = soupToGeometry({ positions: soup.positions.slice() });
  const solid = makeSolid(geometry);
  geometry.computeBoundingSphere();
  return { geometry, solid, soup };
}

export function shaftTemplate(c: CustomShaft) {
  const t = SHAFT_TEMPLATES.find((x) => x.baseId === c.baseId)!;
  const opt = t.options.find((o) => o.id === c.optionId) ?? t.options[0];
  return { t, opt };
}

export const geoKey = (p: { file: string; custom?: CustomShaft }) =>
  p.custom ? `custom:${p.custom.baseId}:${p.custom.optionId}:${p.custom.length}` : p.file;

export function loadGeometry(p: { file: string; custom?: CustomShaft }): Promise<Loaded> {
  const key = geoKey(p);
  let l = loadCache.get(key);
  if (!l) {
    if (p.custom) {
      const { t, opt } = shaftTemplate(p.custom);
      const len = p.custom.length;
      l = loadSoup(t.url).then((s) => finish(stretchShaft(s, t, opt, len)));
    } else {
      l = loadSoup(p.file).then(finish);
    }
    loadCache.set(key, l);
  }
  return l;
}

/** Connectors of a stretched shaft: each one moves exactly as the mesh around it does. */
export function stretchConnectors(defs: ConnectorDef[], c: CustomShaft, soup: Soup): ConnectorDef[] {
  const { t, opt } = shaftTemplate(c);
  const [lo, hi] = zRange(soup.positions);
  const per = (c.length - (hi - lo)) / opt.bands.length;
  const cuts = opt.bands.map(([a, b]) => (a + b) / 2);
  const mapZ = (z: number) => z + cuts.filter((x) => z > x).length * per - lo;
  void t;
  return defs.map((d) => ({
    ...d,
    pos: [d.pos[0], d.pos[1], mapZ(d.pos[2])],
    length: d.type === "shaft5" && d.length ? Math.round((d.length + c.length - (hi - lo)) * 100) / 100 : d.length,
  }));
}
