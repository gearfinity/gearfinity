// A BuildDoc (lib/doc) back into parts the build tool can hold. One loader for the
// library, saved builds, imported files and share links. Connectors come from the
// catalogue by part id; a custom shaft re-derives its connectors from its template, so
// loading is async. Part ids the catalogue no longer has are skipped and named.
import * as THREE from "three";
import { matrixFromRowMajor, type CustomShaft, type PendingPart } from "@/lib/build3d";
import { rowMajor, type BuildDoc } from "@/lib/doc";
import { SHAFT_TEMPLATES } from "@/lib/shaft";
import type { Look } from "./BuildScene";
import { loadSoup, stretchConnectors } from "./geometry";
import type { TrayPart } from "./types";

export interface DocItem {
  /** DocPart.u */
  u: number;
  part: PendingPart;
  /** fit set within the document */
  g?: number;
  look?: Look;
  modified?: boolean;
}

export async function docParts(doc: BuildDoc, parts: Record<string, TrayPart>): Promise<{ list: DocItem[]; skipped: string[] }> {
  const list: DocItem[] = [];
  const skipped: string[] = [];
  for (const d of doc.parts) {
    let base = parts[d.p];
    let custom: CustomShaft | undefined;
    let connectors = base?.connectors ?? [];
    if (d.c) {
      const t = SHAFT_TEMPLATES.find((x) => x.baseId === d.c!.b);
      base = parts[d.c.b];
      if (t && base?.file) {
        custom = { kind: t.kind, baseId: t.baseId, optionId: t.options.some((o) => o.id === d.c!.o) ? d.c.o : t.options[0].id, length: d.c.l };
        try {
          connectors = stretchConnectors(base.connectors, custom, await loadSoup(t.url));
        } catch {
          connectors = base.connectors;
        }
      }
    }
    if (!base?.file) {
      skipped.push(d.p);
      continue;
    }
    const local = matrixFromRowMajor(rowMajor(d.m));
    list.push({
      u: d.u,
      part: {
        partId: base.id,
        file: base.file,
        local,
        connectors,
        custom,
        spin: d.s && { key: d.s.k, origin: new THREE.Vector3(...d.s.o), dir: new THREE.Vector3(...d.s.d).normalize() },
      },
      g: d.g,
      look: d.k,
      modified: d.x === 1,
    });
  }
  return { list, skipped: [...new Set(skipped)] };
}

/** "2 parts in this build are no longer in the catalogue: ABC, XYZ" */
export function skippedNotice(skipped: string[], what = "this build"): string | null {
  if (!skipped.length) return null;
  return `${skipped.length === 1 ? "1 part" : `${skipped.length} parts`} in ${what} ${skipped.length === 1 ? "is" : "are"} no longer in the catalogue: ${skipped.join(", ")}.`;
}

/** uid per template number (DocPart.u), for insertTemplate / fromTemplate */
export function uidsByU(list: { u: number }[], uids: number[]): (number | undefined)[] {
  const out: (number | undefined)[] = [];
  list.forEach((x, k) => {
    out[x.u - 1] = uids[k];
  });
  return out;
}
