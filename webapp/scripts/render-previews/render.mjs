// Renders the card pictures in public/previews/ from the part STLs and plate 3MFs.
// Run from webapp/ with playwright-core available: serve webapp/ on a port
// (python3 -m http.server 8765), then node scripts/render-previews/render.mjs . http://localhost:8765
import { chromium } from "playwright-core";
import { readdirSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[2], base = process.argv[3];
const out = join(root, "public", "previews");
mkdirSync(join(out, "parts"), { recursive: true }); mkdirSync(join(out, "plates"), { recursive: true });
const plates = JSON.parse(readFileSync(join(root, "data", "plates.json"), "utf-8")).plates;
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 800, height: 600 } });
p.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
await p.goto(`${base}/scripts/render-previews/render.html`); await p.waitForFunction(() => window.ready);
const save = (f, d) => writeFileSync(f, Buffer.from(d.split(",")[1], "base64"));
const seen = new Set();
const fileOf = {};
for (const f of readdirSync(join(root, "public/catalog/parts")).sort((a, b) => a.length - b.length || a.localeCompare(b))) {
  const id = f.split("_")[0]; if (f.endsWith(".stl") && !fileOf[id]) fileOf[id] = f;
}
// Build meshes (supports removed, scripts/connectors/bodies.py): part pictures show them.
const bodiesPath = join(root, "data", "bodies.json");
const bodies = existsSync(bodiesPath) ? JSON.parse(readFileSync(bodiesPath, "utf-8")).parts : {};
const meshUrl = (id, f) => (bodies[id]?.mesh ? `/public${bodies[id].mesh}` : `/public/catalog/parts/${f}`);
if (process.argv[4] === "supports") {
  // The supports contact sheet: every multi-body part (and HPB3, whose notes claim built-in
  // supports) with support bodies in red, two views each, as PNGs in argv[5] (default
  // ../check/build3d): node render.mjs . http://localhost:8765 supports [outdir]
  const dir = process.argv[5] || join(root, "..", "..", "check", "build3d");
  mkdirSync(dir, { recursive: true });
  const maps = join(root, "scripts", "connectors", ".cache", "bodymaps");
  const ids = new Set(readdirSync(maps).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)));
  if (fileOf.HPB3) ids.add("HPB3");
  for (const id of [...ids].sort()) {
    const map = existsSync(join(maps, `${id}.json`))
      ? JSON.parse(readFileSync(join(maps, `${id}.json`), "utf-8"))
      : { bodies: [{ id: "b0", class: "main" }], runs: [[0, bodies[id]?.sourceTriangles ?? 1e9]] };
    const n = (c) => map.bodies.filter((b) => b.class === c).length;
    const cap = [`${id}: ${n("support")} support${n("support") === 1 ? "" : "s"} (red)`,
      `${map.bodies.length} bodies: main (see-through blue), ${n("moving")} moving (green), ${n("support")} support. Print file ${fileOf[id]}.`];
    try { save(join(dir, `supports-${id}.png`), await p.evaluate(([u, m, c]) => window.renderBodies(u, m, c), [`/public/catalog/parts/${fileOf[id]}`, map, cap])); console.log("sheet", id, cap[0]); }
    catch (e) { console.log("FAIL sheet", id, String(e).slice(0, 300)); }
  }
  await b.close(); process.exit(0);
}
if (process.argv[4] === "groups") {
  // Group and library pictures only: node render.mjs . http://localhost:8765 groups
  mkdirSync(join(out, "groups"), { recursive: true });
  for (const m of JSON.parse(readFileSync(join(root, "data", "build-modules.json"), "utf-8")).modules) {
    const items = m.parts.filter((x) => fileOf[x.part]).map((x, i) => ({ url: meshUrl(x.part, fileOf[x.part]), matrix: x.matrix, shade: i % 2 }));
    try { save(join(out, "groups", `${m.id}.webp`), await p.evaluate(([it]) => window.renderGroup(it, ["#7f8cff", "#b4bcff"]), [items])); console.log("group", m.id, items.length); }
    catch (e) { console.log("FAIL group", m.id, String(e).slice(0, 200)); }
  }
  // the library in the tray (data/assemblies.json): BuildDocs, 12-number matrices
  mkdirSync(join(out, "assemblies"), { recursive: true });
  for (const e of JSON.parse(readFileSync(join(root, "data", "assemblies.json"), "utf-8")).assemblies) {
    const items = e.doc.parts.filter((x) => fileOf[x.p]).map((x, i) => ({ url: meshUrl(x.p, fileOf[x.p]), matrix: [...x.m, 0, 0, 0, 1], shade: i % 2 }));
    try { save(join(out, "assemblies", `${e.id}.webp`), await p.evaluate(([it]) => window.renderGroup(it, ["#7f8cff", "#b4bcff"], 0.8), [items])); console.log("assembly", e.id, items.length); }
    catch (err) { console.log("FAIL assembly", e.id, String(err).slice(0, 200)); }
  }
  await b.close(); process.exit(0);
}
// node render.mjs . http://localhost:8765 parts HPB1 PGC5M ...: only these part pictures, no plates
const onlyParts = process.argv[4] === "parts" ? new Set(process.argv.slice(5)) : null;
for (const f of readdirSync(join(root, "public/catalog/parts")).sort((a, b) => a.length - b.length || a.localeCompare(b))) {
  if (!f.endsWith(".stl")) continue; const id = f.split("_")[0]; if (seen.has(id)) continue; seen.add(id);
  if (onlyParts && onlyParts.size && !onlyParts.has(id)) continue;
  try { save(join(out, "parts", `${id}.webp`), await p.evaluate(([u]) => window.renderPart(u, "#7f8cff"), [meshUrl(id, f)])); }
  catch (e) { console.log("FAIL part", f, String(e).slice(0, 200)); }
}
if (onlyParts) { console.log("parts", onlyParts.size || seen.size); await b.close(); process.exit(0); }
const col = { blue: "#4b60ca", grey: "#9a9ca3" };
for (const f of readdirSync(join(root, "public/catalog/plates"))) {
  const k = f.replace(/\.3mf$/, "");
  try { save(join(out, "plates", `${k}.webp`), await p.evaluate(([u, c]) => window.renderPlate(u, c), [`/public/catalog/plates/${f}`, col[plates[k]?.colour] ?? "#9a9ca3"])); }
  catch (e) { console.log("FAIL plate", f, String(e).slice(0, 200)); }
}
console.log("parts", seen.size); await b.close();
