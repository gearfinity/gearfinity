// Fails the build when connectors.json names a build mesh (a part file with its print supports
// removed, scripts/connectors/bodies.py) that is not in public/. The builder would fall back to the
// print file, supports and all, and its collision checks would be wrong. Run by `prebuild`.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, "data", "connectors.json");
if (!existsSync(file)) {
  console.error("assert-meshes: data/connectors.json is missing (run the pipeline first)");
  process.exit(1);
}
const parts = JSON.parse(readFileSync(file, "utf-8")).parts;
const problems = [];
let n = 0;
for (const [id, p] of Object.entries(parts)) {
  if (!p.mesh) continue;
  n++;
  const f = join(root, "public", p.mesh);
  if (!existsSync(f)) problems.push(`${id}: ${p.mesh} is missing`);
  else {
    const size = statSync(f).size;
    const tris = size >= 84 ? readFileSync(f).readUInt32LE(80) : -1;
    if (size !== 84 + 50 * tris || (p.triangles && tris !== p.triangles)) problems.push(`${id}: ${p.mesh} has ${tris} triangles, connectors.json says ${p.triangles}`);
  }
}
if (problems.length) {
  for (const p of problems) console.error(`assert-meshes: ${p}`);
  process.exit(1);
}
console.log(`assert-meshes: ok (${n} build meshes)`);
