// Sync pipeline outputs into the webapp.
//
// The SolidWorks -> web pipeline (scripts/gen_kinematic_scene.py etc.) writes
// scenes + per-part GLBs under <repo>/web/. This script copies them into
// webapp/public so Next.js serves them, plus the config model + parts catalog
// into webapp/data for build-time imports. Wired into predev/prebuild.
import { mkdirSync, existsSync, readdirSync, copyFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const pub = join(here, "..", "public");
const data = join(here, "..", "data");

const jobs = [
  { from: join(repo, "web", "scenes"), to: join(pub, "scenes"), ext: ".json" },
  { from: join(repo, "web", "parts"), to: join(pub, "parts"), ext: ".glb" },
];

// Catalogue downloads: every part file (_all_parts/*.STL) and every print plate
// (plates/*.3mf). GF_PARTS_DIR / GF_PLATES_DIR point elsewhere when this checkout
// is sparse (the files are LFS and large). Served from public/catalog/.
const partsDir = process.env.GF_PARTS_DIR || join(repo, "_all_parts");
const platesDir = process.env.GF_PLATES_DIR || join(repo, "plates");
jobs.push(
  { from: partsDir, to: join(pub, "catalog", "parts"), ext: ".stl", lower: true },
  { from: platesDir, to: join(pub, "catalog", "plates"), ext: ".3mf", only: publishedPlates() },
);

// Only the plates a module set uses are published (plates.json); test and
// superseded plates in plates/ stay private.
function publishedPlates() {
  const p = existsSync(join(repo, "plates.json")) ? join(repo, "plates.json") : join(data, "plates.json");
  if (!existsSync(p)) return new Set();
  const j = JSON.parse(readFileSync(p, "utf-8"));
  return new Set(j.sets.flatMap((s) => s.plates.map((x) => x.file)));
}

let copied = 0;
for (const { from, to, ext, lower, only } of jobs) {
  if (!existsSync(from)) {
    console.warn(`sync-data: missing ${from} (run the pipeline first)`);
    continue;
  }
  // drop plates no longer published (only when the source is here to refill it)
  if (only) rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from)) {
    if (f.toLowerCase().endsWith(ext) && (!only || only.has(f))) {
      // .STL -> .stl so URLs are predictable
      const name = lower ? f.slice(0, -ext.length) + ext : f;
      copyFileSync(join(from, f), join(to, name));
      copied++;
    }
  }
}

mkdirSync(data, { recursive: true });
// print-supports.json (reviewed supports, scripts/connectors/bodies.py) and mechanics.json (hand data
// for scripts/connectors/mech.py) travel too, so the pipeline also runs from a webapp-only upload.
for (const f of ["modules.config.json", "parts.csv", "interfaces.json", "plates.json", "print-supports.json", "mechanics.json"]) {
  // On Vercel's remote builder only webapp/ is uploaded - the repo root is
  // absent, but the synced files travel with the upload. Skip, don't fail.
  if (existsSync(join(repo, f))) {
    copyFileSync(join(repo, f), join(data, f));
    copied++;
  } else if (!existsSync(join(data, f))) {
    console.warn(`sync-data: ${f} missing and not previously synced`);
  }
}

console.log(`sync-data: ${copied} files -> public/{scenes,parts,catalog} + data/`);
