#!/usr/bin/env python3
"""Split every part STL into bodies and find the modelled-in print supports.

    ~/gfdev/venv/bin/python webapp/scripts/connectors/bodies.py          # all parts
    ~/gfdev/venv/bin/python webapp/scripts/connectors/bodies.py HPB1 HG  # only these, verbose
    ~/gfdev/venv/bin/python webapp/scripts/connectors/bodies.py --dry    # check, write nothing
    (GF_PRINT_SUPPORTS=<file> reads another review file; check/supports.test.mts uses it)

Run before detect.py. Writes:

- data/bodies.json: per part, `mesh` (URL of the build mesh, or null), `removedTriangles`, and
  `bodies: [{id, class, start, count, volume, centroid, bbox, gapMm, reason}]`. `class` is
  main, moving or support; `start` and `count` are the body's triangle range in the
  build mesh (null when the part has no build mesh, or for a body the build mesh leaves out).
- public/catalog/build/<ID>.stl for every part that loses a support: the same part frame,
  supports removed, triangles sorted by body (main first).

How bodies are found:

1. Weld vertices at 1e-4 mm and split into shells (connected by shared edges).
2. A shell with fewer than 4 triangles or under 0.5 mm2 of area is junk: it takes no part in
   the rules and goes with its nearest body afterwards (removed only with a support).
3. Shells cluster into bodies: two join when they come within 0.01 mm or one lies inside the
   other (snap tips, gear teeth, a bearing cage, internal discs).
4. The largest-volume body is main.
5. Another body is a support candidate when its gap to the main body is 0.15 to 1.0 mm (and no
   other body comes within 0.08 mm), its
   volume is at most 25% of main, and at least one of: 200 triangles or fewer; no two bounding
   box extents equal within 3%; wall thickness 2V/A under 1.0 mm.
6. Everything else is moving (print-in-place).

Rules propose and a reviewed file decides: print-supports.json (repo root, synced to data/)
holds one reviewed entry per multi-body part. An entry's bodies (matched by centroid within
1.0 mm) override the rule, and `expect` must match. The script exits non-zero when a multi-body
part has no reviewed entry, when `expect` does not match, or when an `at` matches nothing.
"""
import json
import os
import struct
import sys
import time
import warnings
from multiprocessing import Pool

import numpy as np
import trimesh

warnings.filterwarnings("ignore")

HERE = os.path.dirname(os.path.abspath(__file__))
WEBAPP = os.path.dirname(os.path.dirname(HERE))
REPO = os.path.dirname(WEBAPP)
STL_DIR = os.path.join(WEBAPP, "public", "catalog", "parts")
BUILD_DIR = os.path.join(WEBAPP, "public", "catalog", "build")
OUT = os.path.join(WEBAPP, "data", "bodies.json")
# per-face body map of the print file for every multi-body part, for the contact sheet
# (scripts/render-previews/render.mjs supports); not served
MAP_DIR = os.path.join(HERE, ".cache", "bodymaps")
REVIEW = os.path.join(REPO, "print-supports.json")
REVIEW_SYNCED = os.path.join(WEBAPP, "data", "print-supports.json")

WELD_DIGITS = 4  # 1e-4 mm
JUNK_TRIS = 4
JUNK_AREA = 0.5
JOIN_GAP = 0.01
GAP_LO, GAP_HI = 0.15, 1.0
NEAR_MIN = 0.08  # no other body this close: a support touches nothing (a bearing cage spacer sits 0.07 from the cage web)
MAX_VOL_FRAC = 0.25
FEW_TRIS = 200
SAME_EXTENT = 0.03
THIN_WALL = 1.0
AT_TOL = 1.0
CLASS_ORDER = {"main": 0, "moving": 1, "keep": 1, "support": 2, "junk": 3}


def stl_files():
    import glob

    out = {}
    for f in sorted(glob.glob(os.path.join(STL_DIR, "*.stl")), key=lambda p: (len(os.path.basename(p)), p)):
        out.setdefault(os.path.basename(f).split("_")[0], f)
    return out


def shells_of(path):
    """(raw mesh with the file's own triangle order, [face index arrays], welded mesh)."""
    raw = trimesh.load(path, process=False)
    w = trimesh.Trimesh(vertices=raw.vertices.copy(), faces=raw.faces.copy(), process=False)
    w.merge_vertices(digits_vertex=WELD_DIGITS)
    comps = trimesh.graph.connected_components(w.face_adjacency, nodes=np.arange(len(w.faces)), min_len=1)
    comps = sorted((np.sort(np.asarray(c)) for c in comps), key=lambda c: int(c[0]))
    return raw, comps, w


def submesh(w, faces):
    m = w.submesh([faces], append=True, repair=False)
    return m


def min_gap(a, b):
    """Smallest distance between two shells (vertex to surface, both ways). Skips far pairs."""
    lo = np.maximum(a.bounds[0], b.bounds[0])
    hi = np.minimum(a.bounds[1], b.bounds[1])
    if np.any(lo - hi > GAP_HI + 0.5):
        return float("inf")
    best = float("inf")
    for p, q in ((a, b), (b, a)):
        v = p.vertices
        sel = np.all((v >= q.bounds[0] - GAP_HI - 0.5) & (v <= q.bounds[1] + GAP_HI + 0.5), axis=1)
        if not sel.any():
            continue
        _, d, _ = trimesh.proximity.closest_point(q, v[sel])
        best = min(best, float(d.min()))
    return best


def inside(small, big):
    """True when the small shell lies inside the big one's solid."""
    if not big.is_watertight:
        return False
    if np.any(small.bounds[0] < big.bounds[0] - 1e-3) or np.any(small.bounds[1] > big.bounds[1] + 1e-3):
        return False
    pts = small.vertices
    if len(pts) > 40:
        pts = pts[np.linspace(0, len(pts) - 1, 40).astype(int)]
    try:
        return bool(big.contains(pts).mean() > 0.9)
    except Exception:
        return False


def shell_volume(m):
    try:
        return abs(float(m.volume))
    except Exception:
        return 0.0


def classify(path):
    """Bodies of one part by the rules (no review applied)."""
    raw, comps, w = shells_of(path)
    shells = []
    for faces in comps:
        m = submesh(w, faces)
        area = float(m.area)
        shells.append({"faces": faces, "mesh": m, "area": area, "junk": len(faces) < JUNK_TRIS or area < JUNK_AREA})
    good = [i for i, s in enumerate(shells) if not s["junk"]]
    # cluster
    parent = {i: i for i in good}

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    gaps = {}
    for x in range(len(good)):
        for y in range(x + 1, len(good)):
            i, j = good[x], good[y]
            g = min_gap(shells[i]["mesh"], shells[j]["mesh"])
            gaps[(i, j)] = g
            join = g < JOIN_GAP
            if not join:
                a, b = shells[i]["mesh"], shells[j]["mesh"]
                small, big = (a, b) if shell_volume(a) < shell_volume(b) else (b, a)
                join = inside(small, big)
            if join:
                parent[find(i)] = find(j)
    groups = {}
    for i in good:
        groups.setdefault(find(i), []).append(i)
    bodies = []
    for members in groups.values():
        faces = np.sort(np.concatenate([shells[i]["faces"] for i in members]))
        m = submesh(w, faces)
        vol = sum(shell_volume(shells[i]["mesh"]) for i in members)
        area = sum(shells[i]["area"] for i in members)
        try:
            cen = m.center_mass if m.is_watertight and vol > 1e-6 else m.triangles_center.T @ m.area_faces / max(m.area, 1e-9)
        except Exception:
            cen = m.bounds.mean(0)
        bodies.append({"shells": members, "faces": faces, "mesh": m, "volume": vol, "area": area,
                       "centroid": np.asarray(cen, dtype=float), "bbox": m.bounds.copy()})
    def body_gap(a, b):
        g = float("inf")
        for i in bodies[a]["shells"]:
            for j in bodies[b]["shells"]:
                g = min(g, gaps.get((i, j) if i < j else (j, i), float("inf")))
        return g

    main = max(range(len(bodies)), key=lambda k: bodies[k]["volume"]) if bodies else None
    # gap of each body to the main body (a support hangs off the part it holds up), and to
    # its nearest other body (reported)
    for a in range(len(bodies)):
        bodies[a]["gap"] = 0.0 if a == main else body_gap(a, main)
        others = [body_gap(a, b) for b in range(len(bodies)) if b != a]
        bodies[a]["nearest"] = min(others) if others else float("inf")
    for k, b in enumerate(bodies):
        if k == main:
            b["class"], b["reason"] = "main", "largest volume"
            continue
        ext = b["bbox"][1] - b["bbox"][0]
        tris = len(b["faces"])
        round_ = any(abs(ext[x] - ext[y]) <= SAME_EXTENT * max(ext[x], ext[y]) for x in range(3) for y in range(x + 1, 3))
        wall = 2 * b["volume"] / max(b["area"], 1e-9)
        why = []
        if tris <= FEW_TRIS:
            why.append(f"{tris} triangles")
        if not round_:
            why.append("not a body of revolution")
        if wall < THIN_WALL:
            why.append(f"wall {wall:.2f} mm")
        gap_ok = GAP_LO <= b["gap"] <= GAP_HI and b["nearest"] >= NEAR_MIN
        vol_ok = b["volume"] <= MAX_VOL_FRAC * bodies[main]["volume"]
        if gap_ok and vol_ok and why:
            b["class"], b["reason"] = "support", f"gap {b['gap']:.2f} mm; {', '.join(why)}"
        else:
            no = []
            if not gap_ok:
                no.append(f"gap to main {b['gap']:.2f} mm, to nearest body {b['nearest']:.2f} mm" if np.isfinite(b["gap"]) else "far from main")
            if not vol_ok:
                no.append(f"volume {100 * b['volume'] / bodies[main]['volume']:.0f}% of main")
            if not why:
                no.append("round, many triangles, thick walls")
            b["class"], b["reason"] = "moving", "print-in-place: " + "; ".join(no)
    # Junk shells are mostly scraps of a real surface that welding left unattached (the sun of
    # PGC5MT loses part of its socket wall without them), so each goes with its nearest body:
    # kept in the build mesh with a kept body, removed with a support.
    junk = [shells[i]["faces"] for i, s in enumerate(shells) if s["junk"]]
    for faces in junk:
        pts = w.vertices[np.unique(w.faces[faces])]
        best = None
        for b in bodies:
            lo, hi = b["bbox"][0] - 2.0, b["bbox"][1] + 2.0
            if not np.any(np.all((pts >= lo) & (pts <= hi), axis=1)):
                continue
            _, d, _ = trimesh.proximity.closest_point(b["mesh"], pts)
            if best is None or d.min() < best[0]:
                best = (float(d.min()), b)
        if best is None and bodies:
            best = (None, bodies[main])
        if best:
            best[1]["faces"] = np.sort(np.concatenate([best[1]["faces"], faces]))
            best[1]["junk"] = best[1].get("junk", 0) + len(faces)
    return raw, bodies, junk


def review_file():
    if os.environ.get("GF_PRINT_SUPPORTS"):  # a test points at its own copy
        p = os.environ["GF_PRINT_SUPPORTS"]
        return json.load(open(p)), p
    for p in (REVIEW, REVIEW_SYNCED):
        if os.path.exists(p):
            return json.load(open(p)), p
    return {"version": 1, "parts": {}}, None


def apply_review(pid, bodies, entry, errors):
    """Overrides from the reviewed entry; checks expect and at."""
    multi = len(bodies) > 1
    if multi and (not entry or not entry.get("reviewed")):
        errors.append(f"{pid}: {len(bodies)} bodies but no reviewed entry in print-supports.json")
    if not entry:
        return
    for o in entry.get("bodies", []):
        at = np.asarray(o["at"], dtype=float)
        hit = [b for b in bodies if np.linalg.norm(b["centroid"] - at) <= AT_TOL]
        if not hit:
            errors.append(f"{pid}: reviewed body at {o['at']} matches nothing (has the STL changed?)")
            continue
        for b in hit:
            if b["class"] == "main":
                if o["is"] == "support":
                    errors.append(f"{pid}: reviewed body at {o['at']} is the main body, it cannot be a support")
                continue
            want = "support" if o["is"] == "support" else "moving"
            if want != b["class"]:
                b["reason"] = f"reviewed as {o['is']} (rule said {b['class']}: {b['reason']})"
            else:
                b["reason"] += "; reviewed"
            b["class"] = want
    exp = entry.get("expect", {})
    for cls, n in exp.items():
        got = sum(1 for b in bodies if b["class"] == cls)
        if got != n:
            errors.append(f"{pid}: expected {n} {cls} bodies, found {got}")


def write_stl(path, tris):
    tris = np.asarray(tris, dtype=np.float32)
    v1, v2 = tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]
    n = np.cross(v1, v2)
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    n = np.where(ln > 0, n / np.where(ln > 0, ln, 1), 0).astype(np.float32)
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"] = n
    rec["v"] = tris
    data = b"Gearfinity build mesh (supports removed)".ljust(80, b" ") + struct.pack("<I", len(tris)) + rec.tobytes()
    if os.path.exists(path) and open(path, "rb").read() == data:
        return  # unchanged: keep the mtime, so detect.py's cache stays valid
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def part_result(args):
    pid, path = args
    t0 = time.time()
    raw, bodies, junk = classify(path)
    return pid, path, raw, bodies, junk, time.time() - t0


def r3(a):
    return [round(float(x), 3) for x in a]


def main():
    only = [a for a in sys.argv[1:] if not a.startswith("-")]
    dry = "--dry" in sys.argv  # check only: write nothing
    files = stl_files()
    if only:
        files = {k: v for k, v in files.items() if k in only}
    review, review_path = review_file()
    entries = review.get("parts", {})
    t0 = time.time()
    results = []
    with Pool(min(8, os.cpu_count() or 2)) as pool:
        # biggest files first so the slow ones start early; progress as each finishes
        order = sorted(files.items(), key=lambda kv: -os.path.getsize(kv[1]))
        for k, r in enumerate(pool.imap_unordered(part_result, order), 1):
            results.append(r)
            print(f"  [{k}/{len(order)}] {r[0]:8s} {len(r[3])} bodies  {r[5]:.1f}s  ({time.time() - t0:.0f}s)", flush=True)
    errors = []
    out_parts = {}
    os.makedirs(BUILD_DIR, exist_ok=True)
    for pid, path, raw, bodies, junk, _ in sorted(results, key=lambda r: r[0]):
        apply_review(pid, bodies, entries.get(pid), errors)
        bodies.sort(key=lambda b: (CLASS_ORDER[b["class"]], -b["volume"], *np.round(b["centroid"], 2)))
        removed = sum(len(b["faces"]) for b in bodies if b["class"] == "support")
        changed = removed > 0
        removed_total = removed
        mesh_url = None
        start = 0
        recs = []
        tris = []
        for k, b in enumerate(bodies):
            rec = {"id": f"b{k}", "class": b["class"], "start": None, "count": None,
                   "volume": round(b["volume"], 1), "centroid": r3(b["centroid"]), "bbox": [r3(b["bbox"][0]), r3(b["bbox"][1])],
                   "gapMm": None if not np.isfinite(b["gap"]) else round(b["gap"], 3),
                   "nearestMm": None if not np.isfinite(b["nearest"]) else round(b["nearest"], 3), "reason": b["reason"]}
            if changed and b["class"] in ("main", "moving"):
                rec["start"], rec["count"] = start, int(len(b["faces"]))
                start += len(b["faces"])
                tris.append(raw.triangles[b["faces"]])
            elif not changed:
                rec["count"] = int(len(b["faces"]))
            recs.append(rec)
        build_file = os.path.join(BUILD_DIR, f"{pid}.stl")
        if changed:
            if not dry:
                write_stl(build_file, np.concatenate(tris))
            mesh_url = f"/catalog/build/{pid}.stl"
        elif os.path.exists(build_file):
            if not dry:
                os.remove(build_file)
        out_parts[pid] = {
            "file": f"/catalog/parts/{os.path.basename(path)}",
            "mesh": mesh_url,
            "sourceTriangles": int(len(raw.faces)),
            "removedTriangles": int(removed_total),
            "junkTriangles": int(sum(len(j) for j in junk)),
            "bodies": recs,
        }
        if len(bodies) > 1 and not dry:
            owner = np.full(len(raw.faces), -1, dtype=int)
            for k, b in enumerate(bodies):
                owner[b["faces"]] = k
            runs = []
            for x in owner.tolist():
                if runs and runs[-1][0] == x:
                    runs[-1][1] += 1
                else:
                    runs.append([x, 1])
            os.makedirs(MAP_DIR, exist_ok=True)
            json.dump({"id": pid, "file": out_parts[pid]["file"], "bodies": [{"id": r["id"], "class": r["class"]} for r in recs],
                       "runs": runs}, open(os.path.join(MAP_DIR, f"{pid}.json"), "w"))
        if only or changed or len(bodies) > 1:
            cls = {}
            for b in recs:
                cls[b["class"]] = cls.get(b["class"], 0) + 1
            print(f"{pid:8s} {len(raw.faces):6d} tris  {cls}  removed {removed_total}  mesh {mesh_url}")
            if only:
                for b in recs:
                    print(f"    {b['id']:4s} {b['class']:8s} vol {b['volume']:9.1f} at {b['centroid']} gap {b['gapMm']}  {b['reason']}")
    if not only:
        for pid in sorted(entries):
            if pid not in out_parts:
                errors.append(f"{pid}: reviewed in print-supports.json but no such part file")
    if only or dry:
        print(f"({'dry run' if dry else f'only {len(files)} parts'}: data/bodies.json not written)")
    elif errors:
        print("data/bodies.json not written: fix print-supports.json first", file=sys.stderr)
    else:
        out = {"version": 1,
               "about": "Generated by scripts/connectors/bodies.py from the part STLs and print-supports.json. Do not edit by hand.",
               "review": os.path.relpath(review_path, REPO) if review_path else None,
               "parts": out_parts}
        tmp = OUT + ".tmp"
        json.dump(out, open(tmp, "w"), indent=1)
        os.replace(tmp, OUT)
        n_sup = {pid: sum(1 for b in p["bodies"] if b["class"] == "support") for pid, p in out_parts.items()}
        print(f"{len(out_parts)} parts in {time.time() - t0:.0f}s -> {os.path.relpath(OUT, WEBAPP)}")
        print("  supports: " + ", ".join(f"{k} {v}" for k, v in sorted(n_sup.items()) if v) + "; all others 0")
    if errors:
        print(f"bodies.py: {len(errors)} problem(s):", file=sys.stderr)
        for e in errors:
            print(f"  {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
