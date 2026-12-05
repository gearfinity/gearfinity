// Renders the card pictures in public/previews/ from the part STLs and plate 3MFs.
// Run from webapp/ with playwright-core available: serve webapp/ on a port
// (python3 -m http.server 8765), then node scripts/render-previews/render.mjs . http://localhost:8765
import { chromium } from "playwright-core";
import { readdirSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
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
if (process.argv[4] === "groups") {
  // Group and library pictures only: node render.mjs . http://localhost:8765 groups
  mkdirSync(join(out, "groups"), { recursive: true });
  for (const m of JSON.parse(readFileSync(join(root, "data", "build-modules.json"), "utf-8")).modules) {
    const items = m.parts.filter((x) => fileOf[x.part]).map((x, i) => ({ url: `/public/catalog/parts/${fileOf[x.part]}`, matrix: x.matrix, shade: i % 2 }));
    try { save(join(out, "groups", `${m.id}.webp`), await p.evaluate(([it]) => window.renderGroup(it, ["#7f8cff", "#b4bcff"]), [items])); console.log("group", m.id, items.length); }
    catch (e) { console.log("FAIL group", m.id, String(e).slice(0, 200)); }
  }
  // the library in the tray (data/assemblies.json): BuildDocs, 12-number matrices
  mkdirSync(join(out, "assemblies"), { recursive: true });
  for (const e of JSON.parse(readFileSync(join(root, "data", "assemblies.json"), "utf-8")).assemblies) {
    const items = e.doc.parts.filter((x) => fileOf[x.p]).map((x, i) => ({ url: `/public/catalog/parts/${fileOf[x.p]}`, matrix: [...x.m, 0, 0, 0, 1], shade: i % 2 }));
    try { save(join(out, "assemblies", `${e.id}.webp`), await p.evaluate(([it]) => window.renderGroup(it, ["#7f8cff", "#b4bcff"], 0.8), [items])); console.log("assembly", e.id, items.length); }
    catch (err) { console.log("FAIL assembly", e.id, String(err).slice(0, 200)); }
  }
  await b.close(); process.exit(0);
}
for (const f of readdirSync(join(root, "public/catalog/parts")).sort((a, b) => a.length - b.length || a.localeCompare(b))) {
  if (!f.endsWith(".stl")) continue; const id = f.split("_")[0]; if (seen.has(id)) continue; seen.add(id);
  try { save(join(out, "parts", `${id}.webp`), await p.evaluate(([u]) => window.renderPart(u, "#7f8cff"), [`/public/catalog/parts/${f}`])); }
  catch (e) { console.log("FAIL part", f, String(e).slice(0, 200)); }
}
const col = { blue: "#4b60ca", grey: "#9a9ca3" };
for (const f of readdirSync(join(root, "public/catalog/plates"))) {
  const k = f.replace(/\.3mf$/, "");
  try { save(join(out, "plates", `${k}.webp`), await p.evaluate(([u, c]) => window.renderPlate(u, c), [`/public/catalog/plates/${f}`, col[plates[k]?.colour] ?? "#9a9ca3"])); }
  catch (e) { console.log("FAIL plate", f, String(e).slice(0, 200)); }
}
console.log("parts", seen.size); await b.close();
