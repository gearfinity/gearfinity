// Minimal STL reading and writing. Works on plain triangle soups
// (Float32Array of xyz, 9 numbers per triangle) so the same data feeds the
// viewer, the drive shaft generator and the download.
import * as THREE from "three";

export interface Soup {
  /** 9 floats per triangle */
  positions: Float32Array;
}

function isAscii(buf: ArrayBuffer): boolean {
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(256, buf.byteLength)));
  if (!head.trimStart().startsWith("solid")) return false;
  // a binary file may also start with "solid": trust the size check
  if (buf.byteLength >= 84) {
    const n = new DataView(buf).getUint32(80, true);
    if (84 + n * 50 === buf.byteLength) return false;
  }
  return true;
}

export function readStl(buf: ArrayBuffer): Soup {
  if (isAscii(buf)) {
    const text = new TextDecoder().decode(buf);
    const nums: number[] = [];
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
    return { positions: new Float32Array(nums) };
  }
  const dv = new DataView(buf);
  const n = dv.getUint32(80, true);
  const pos = new Float32Array(n * 9);
  let o = 84;
  for (let t = 0; t < n; t++) {
    o += 12; // normal: recomputed
    for (let k = 0; k < 9; k++) {
      pos[t * 9 + k] = dv.getFloat32(o, true);
      o += 4;
    }
    o += 2;
  }
  return { positions: pos };
}

export function soupToGeometry(s: Soup): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(s.positions, 3));
  g.computeVertexNormals();
  return g;
}

export function parseStl(buf: ArrayBuffer): { soup: Soup; geometry: THREE.BufferGeometry } {
  const soup = readStl(buf);
  return { soup, geometry: soupToGeometry(soup) };
}

/** Binary STL with facet normals, header text up to 80 bytes. */
export function writeStl(s: Soup, header = "Gearfinity"): ArrayBuffer {
  const n = s.positions.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const h = new TextEncoder().encode(header.slice(0, 80));
  new Uint8Array(buf, 0, h.length).set(h);
  dv.setUint32(80, n, true);
  let o = 84;
  const p = s.positions;
  for (let t = 0; t < n; t++) {
    const i = t * 9;
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
    const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    o += 12;
    for (let k = 0; k < 9; k++) {
      dv.setFloat32(o, p[i + k], true);
      o += 4;
    }
    o += 2;
  }
  return buf;
}

export function downloadBlob(data: BlobPart, filename: string, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
