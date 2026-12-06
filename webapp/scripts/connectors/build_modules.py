#!/usr/bin/env python3
"""Check the detected connectors against the official assemblies, and write the
ready-made groups (planetary stage, crank, fan ...) the build tool offers.

    ~/gfdev/venv/bin/python webapp/scripts/connectors/build_modules.py        # check + write
    ~/gfdev/venv/bin/python webapp/scripts/connectors/build_modules.py -v     # list every mate
    ~/gfdev/venv/bin/python webapp/scripts/connectors/build_modules.py --dump DIR   # also write each
                                              # scene's raw placements (used by the browser test)

Also writes the build tool's library, data/assemblies.json (library.py), and the scenes of the
stages-only 2- and 3-stage stacks it needs (stage_scenes.py, data/derived-scenes/).

Reads data/connectors.json (run detect.py first) and public/scenes/cfg_*.json.
Writes data/build-modules.json: the groups, each part with its placement for the
STL frame, plus the validation report.

Validation: every part of a scene is placed where the scene puts it. A male
connector passes when a matching female connector of another part sits on it
(same spot, axes opposed). A pin pattern passes when at least two of its points
meet the points of a facing pattern.
"""
import glob
import json
import math
import os
import sys
import warnings

import numpy as np

warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene_frames import SCENE_DIR, WEBAPP, frames, scene_parts, scene_parts_kin  # noqa: E402

CONNECTORS = os.path.join(WEBAPP, "data", "connectors.json")
OUT = os.path.join(WEBAPP, "data", "build-modules.json")

POS_TOL = 0.5  # mm
PT_TOL = 0.35
AXIS_TOL = -0.985  # dot product of opposed axes

# Ready-made groups: which scene they come from and which parts belong.
# "pick": "lowest" keeps, for each part, only the instance that sits lowest in the
# scene (a scene with a crank at both ends gives the bottom one). The first part
# listed gives the group its picture.
MODULES = [
    {
        "id": "planetary-stage",
        "name": "Planetary stage",
        "blurb": "One 5:1 stage: core, carriers, covers, pins and output shaft.",
        "scene": "cfg_planetary_stage_single",
        "parts": ["PGC5MT", "PCB5", "PCT5", "PGSB62", "PL71", "PSC", "PS54", "DS5O"],
    },
    {
        "id": "crank",
        "name": "Crank",
        "blurb": "Crank plate, crank shaft, sleeve and handle.",
        "scene": "cfg_crank_2-stage",
        "parts": ["CP", "CS5", "CSS", "CH2"],
        "pick": "lowest",
    },
    {
        "id": "fan",
        "name": "Fan",
        "blurb": "Fan cage, funnel, prop and bearing.",
        "scene": "cfg_fan_2-stage",
        "parts": ["FC", "FF", "FP5CC", "RB-2"],
    },
    {
        "id": "carry-handle",
        "name": "Carry handle",
        "blurb": "Handle plate with both handle halves.",
        "scene": "cfg_fan_2-stage",
        "parts": ["HP2", "H"],
    },
]


def world_connectors(pid, M, cdata):
    out = []
    R = M[:3, :3]
    for c in cdata["parts"].get(pid, {}).get("connectors", []):
        w = dict(c)
        w["pos"] = R @ np.array(c["pos"]) + M[:3, 3]
        w["axis"] = R @ np.array(c["axis"])
        w["clock"] = R @ np.array(c["clock"])
        if "points" in c:
            w["points"] = np.array(c["points"]) @ R.T + M[:3, 3]
        out.append(w)
    return out


SHAFT_STOPS = {("flange", "open"), ("tip", "floor")}


def mate_error(a, b, play):
    """Distance (mm) by which male a misses female b, or None if they cannot mate."""
    if a["type"] != b["type"] or a["gender"] != "male" or b["gender"] != "female":
        return None
    if float(np.dot(a["axis"], b["axis"])) > AXIS_TOL:
        return None
    target = b["pos"]
    if a["type"] == "shaft5":
        if (a.get("stop"), b.get("stop")) not in SHAFT_STOPS:
            return None
        if a["stop"] == "tip":
            target = b["pos"] + play * b["axis"]
    return float(np.linalg.norm(a["pos"] - target))


def pattern_overlap(a, b):
    if a["type"] != b["type"] or a["gender"] != "neutral" or b["gender"] != "neutral":
        return 0
    if float(np.dot(a["axis"], b["axis"])) > AXIS_TOL:
        return 0
    n = 0
    for p in a["points"]:
        if np.min(np.linalg.norm(b["points"] - p, axis=1)) < PT_TOL:
            n += 1
    return n


def validate_scene(path, cdata, fr, verbose=False):
    parts, skipped = scene_parts(path, fr)
    play = cdata["types"]["shaft5"]["tipPlay"]
    inst = []
    for i, (pid, M) in enumerate(parts):
        inst.append((i, pid, world_connectors(pid, M, cdata)))
    res = {"scene": os.path.basename(path)[:-5], "parts": len(parts), "male": 0, "malePass": 0,
           "patterns": 0, "patternPass": 0, "turn": 0, "turnPass": 0, "fails": [], "byType": {}}
    for i, pid, conns in inst:
        # a pin has two ends on one centre; the part passes when its ends find sockets
        for a in conns:
            if a["gender"] == "male":
                best = None
                for j, qid, others in inst:
                    if j == i:
                        continue
                    for b in others:
                        e = mate_error(a, b, play)
                        if e is not None and (best is None or e < best[0]):
                            best = (e, qid, b["id"], b)
                key = a["type"] + (" " + a["stop"] if a.get("stop") else "")
                t = res["byType"].setdefault(key, [0, 0])
                t[1] += 1
                res["male"] += 1
                ok = best is not None and best[0] <= POS_TOL
                if ok and a["type"] == "shaft5" and not (pid.startswith("PGC") or best[1].startswith("PGC")):
                    # the turn: clocks must meet at one of the allowed steps. Printed cores are
                    # left out, their gears sit at the printed phase, not the scene's.
                    f = best[3]
                    n = max(a["steps"], f["steps"])
                    ang = math.degrees(math.atan2(float(np.dot(np.cross(a["clock"], f["clock"]), f["axis"])),
                                                  float(np.dot(a["clock"], f["clock"]))))
                    off = abs((ang + 180 / n) % (360 / n) - 180 / n)
                    res["turn"] += 1
                    if off < 3.0:
                        res["turnPass"] += 1
                    else:
                        res["fails"].append(f"{pid}.{a['id']} -> {best[1]}.{best[2]}: turned {ang:.1f} deg, {n} step(s) allowed")
                if ok:
                    res["malePass"] += 1
                    t[0] += 1
                    if verbose:
                        print(f"    ok   {pid}.{a['id']} {key} -> {best[1]}.{best[2]} ({best[0]:.2f} mm)")
                else:
                    near = f"nearest {best[1]}.{best[2]} at {best[0]:.2f} mm" if best else "no candidate"
                    res["fails"].append(f"{pid}.{a['id']} {key}: {near}")
            elif a["gender"] == "neutral":
                best = 0
                who = None
                for j, qid, others in inst:
                    if j == i:
                        continue
                    for b in others:
                        n = pattern_overlap(a, b)
                        if n > best:
                            best, who = n, f"{qid}.{b['id']}"
                res["patterns"] += 1
                t = res["byType"].setdefault(a["type"], [0, 0])
                t[1] += 1
                if best >= 2:
                    res["patternPass"] += 1
                    t[0] += 1
                    if verbose:
                        print(f"    ok   {pid}.{a['id']} {a['type']} ({len(a['points'])} pts) -> {who}, {best} points meet")
                elif verbose:
                    print(f"    free {pid}.{a['id']} {a['type']} ({len(a['points'])} pts)")
    res["skipped"] = sorted(set(skipped))
    return res


def _rot_about(origin, direction, angle):
    import trimesh

    return trimesh.transformations.rotation_matrix(angle, direction, origin)


def align_gear_phase(parts, axes):
    """Turn each stage's carrier to the gear phase the core was printed in.

    A scene shows the gear train at one moment; the printed core (ring, planets and
    sun in one file) holds the planets where they print. The carrier, its pins and
    sleeves and its output shaft turn together about the stage axis, so they are
    turned until the planet sleeves sit in the printed planet bores. Nothing is
    looked up by part name: the bores are the round holes off the core's centre,
    the sleeves are the carrier parts that fit them."""
    import math

    import trimesh

    import detect

    stls = detect.mesh_files()
    notes = []
    for core in [p for p in parts if p["standin"]]:
        if core["stage"] >= len(axes):
            continue
        origin, direction = axes[core["stage"]]
        mesh = trimesh.load(stls[core["id"]])
        sl = detect.Slicer(mesh)
        centre = mesh.bounds.mean(0)
        k = int(np.argmax(np.abs(np.linalg.inv(core["M"][:3, :3]) @ direction)))
        bores = []
        for P, hole in sl.rings(k, float(centre[k])):
            if hole and 4 * math.pi * P.area / P.length ** 2 > 0.96 and 30 < P.area < 80:
                uv = np.array(P.centroid.coords[0])
                p3 = detect.to3(k, float(centre[k]), uv)
                if np.linalg.norm(p3 - centre) > 8:
                    bores.append((core["M"][:3, :3] @ p3 + core["M"][:3, 3], math.sqrt(P.area / math.pi)))
        if not bores:
            continue
        movers = [p for p in parts if p["stage"] == core["stage"] and p["role"] in ("carrier", "planet") and p is not core]
        if not movers:
            continue
        # frame across the axis to measure angles in
        d = direction / np.linalg.norm(direction)
        x = np.cross(d, [1, 0, 0]) if abs(d[0]) < 0.9 else np.cross(d, [0, 1, 0])
        x /= np.linalg.norm(x)
        y = np.cross(d, x)

        def ang(p):
            v = p - origin
            return math.atan2(float(np.dot(v, y)), float(np.dot(v, x)))

        def radius(p):
            v = p - origin
            return float(np.linalg.norm(v - d * np.dot(v, d)))

        rb = radius(bores[0][0])
        sleeves = []
        for p in movers:
            m = trimesh.load(stls[p["id"]])
            ext = np.sort(m.bounds[1] - m.bounds[0])
            c = p["M"][:3, :3] @ m.bounds.mean(0) + p["M"][:3, 3]
            if abs(radius(c) - rb) < 1.0 and 2 * bores[0][1] - 1.2 <= ext[1] <= 2 * bores[0][1] and m.is_watertight:
                sleeves.append(c)
        if not sleeves:
            continue
        step = 2 * math.pi / len(bores)
        base = (ang(bores[0][0]) - ang(sleeves[0]) + step / 2) % step - step / 2
        samples = []
        for p in movers:
            m = trimesh.load(stls[p["id"]])
            np.random.seed(2)
            samples.append(m.sample(150) @ p["M"][:3, :3].T + p["M"][:3, 3])
        samples = np.vstack(samples)
        inv = np.linalg.inv(core["M"])
        best = None
        for delta in (base, base + step / 2, base - step / 2):
            R = _rot_about(origin, d, delta)
            pts = samples @ R[:3, :3].T + R[:3, 3]
            inside = int(mesh.contains(pts @ inv[:3, :3].T + inv[:3, 3]).sum())
            if best is None or inside < best[0]:
                best = (inside, delta, R)
        for p in movers:
            p["M"] = best[2] @ p["M"]
        notes.append(f"stage {core['stage']}: carrier turned {math.degrees(best[1]):.1f} deg to the printed gear phase")
    return notes


def spin_sets(parts, axes):
    """Which parts of a group turn together on the stage axis, so the build tool may turn
    them to meet a keyed shaft. From the scene's own roles (anything not static turns).
    A group with a printed core has none: its gears are fixed in the print. A static part
    that a turning part would cut into when turned (a sleeve keyed to its shaft) turns too."""
    import trimesh

    import detect
    import fastinside

    if any(p["standin"] for p in parts):
        return {}
    stls = detect.mesh_files()
    out = {}
    for p in parts:
        if p["role"] != "static" and p["stage"] < len(axes):
            o, d = axes[p["stage"]]
            out[id(p)] = (f"{p['role']}{p['stage']}", o, d / np.linalg.norm(d))
    meshes = {}

    def mesh(p):
        if id(p) not in meshes:
            m = trimesh.load(stls[p["id"]])
            m.apply_transform(p["M"])
            meshes[id(p)] = m
        return meshes[id(p)]

    hits = {}
    changed = True
    while changed:
        changed = False
        for q in parts:
            if id(q) in out:
                continue
            for p in parts:
                if id(p) not in out:
                    continue
                key, o, d = out[id(p)]
                # a pair's answer does not change between passes: work it out once
                memo_key = (id(p), id(q))
                if memo_key in hits:
                    hit = hits[memo_key]
                    if hit >= 8:
                        out[id(q)] = (key, o, d)
                        changed = True
                        break
                    continue
                hit = 0
                for deg in (20, 45, 70):
                    R = _rot_about(o, d, np.radians(deg))
                    np.random.seed(3)
                    pts = mesh(p).sample(2500)
                    pts = pts @ R[:3, :3].T + R[:3, 3]
                    # only points inside q's bounding box can be inside q: test just those (same
                    # result, and big scenes like the omnibox stay fast)
                    lo, hi = mesh(q).bounds
                    pts = pts[np.all((pts >= lo - 1e-6) & (pts <= hi + 1e-6), axis=1)]
                    if len(pts) < 4:
                        continue
                    ins = fastinside.inside(mesh(q), pts)
                    if ins.sum() >= 4:
                        deep = np.abs(trimesh.proximity.signed_distance(mesh(q), pts[ins])) > 0.45
                        hit = max(hit, int(deep.sum()))
                hits[memo_key] = hit
                if hit >= 8:
                    out[id(q)] = (key, o, d)
                    changed = True
                    break
    return out


def build_module(spec, cdata, fr):
    parts, axes = scene_parts_kin(os.path.join(SCENE_DIR, spec["scene"] + ".json"), fr)
    parts = [p for p in parts if p["id"] in spec["parts"]]
    if not parts:
        return None
    if spec.get("pick") == "lowest":
        low = {}
        for p in parts:
            box = np.array(cdata["parts"][p["id"]]["bbox"])
            z = float((p["M"][:3, :3] @ box.mean(0) + p["M"][:3, 3])[2])
            if p["id"] not in low or z < low[p["id"]][0]:
                low[p["id"]] = (z, p)
        parts = [v[1] for v in low.values()]
    # only a group that holds a printed core has a gear phase to match
    notes = align_gear_phase(parts, axes)
    spinning = spin_sets(parts, axes)
    parts.sort(key=lambda p: spec["parts"].index(p["id"]))
    # keep the scene's own frame (Z up, as the assembly stands); the build tool rests
    # the group on the ground and centres it when it is the first thing placed
    out = []
    for p in parts:
        L = p["M"].copy()
        L[np.abs(L) < 1e-9] = 0.0
        row = {"part": p["id"], "matrix": np.round(L, 5).reshape(-1).tolist()}
        if id(p) in spinning:
            key, origin, direction = spinning[id(p)]
            row["spin"] = {"key": key, "origin": np.round(origin, 4).tolist(), "dir": np.round(direction, 6).tolist()}
        out.append(row)
    if spinning:
        notes.append("turns freely on its axis: " + " ".join(sorted({p["id"] for p in parts if id(p) in spinning})))
    return {"id": spec["id"], "name": spec["name"], "blurb": spec["blurb"], "source": spec["scene"] + ".json",
            "notes": notes, "parts": out}


def main():
    verbose = "-v" in sys.argv
    cdata = json.load(open(CONNECTORS))
    fr = frames()
    report = []
    tm = tp = pm = pp = 0
    for path in sorted(glob.glob(os.path.join(SCENE_DIR, "cfg_*.json"))):
        if verbose:
            print(os.path.basename(path))
        r = validate_scene(path, cdata, fr, verbose)
        report.append(r)
        tm += r["male"]
        tp += r["malePass"]
        pm += r["patterns"]
        pp += r["patternPass"]
        print(f"{r['scene']:30s} parts {r['parts']:3d}  shaft and pin ends mated {r['malePass']}/{r['male']}  patterns mated {r['patternPass']}/{r['patterns']}")
        for k in sorted(r["byType"]):
            print(f"      {k:22s} {r['byType'][k][0]}/{r['byType'][k][1]}")
        for f in r["fails"]:
            print(f"      FAIL {f}")
    tt, ttp = sum(r["turn"] for r in report), sum(r["turnPass"] for r in report)
    print(f"TOTAL shaft and pin ends mated {tp}/{tm}; patterns mated {pp}/{pm}; shaft turns right {ttp}/{tt}")
    for r in report:
        for f in r["fails"]:
            print(f"  {r['scene']}: {f}")
    if "--dump" in sys.argv:
        # every scene as raw STL-frame placements, for the browser collision check
        out_dir = sys.argv[sys.argv.index("--dump") + 1]
        os.makedirs(out_dir, exist_ok=True)
        for path in sorted(glob.glob(os.path.join(SCENE_DIR, "cfg_*.json"))):
            parts, _ = scene_parts(path, fr)
            rows = [{"part": pid, "matrix": np.round(M, 5).reshape(-1).tolist()} for pid, M in parts]
            json.dump(rows, open(os.path.join(out_dir, os.path.basename(path)), "w"))
    modules = [m for m in (build_module(s, cdata, fr) for s in MODULES) if m]
    for m in modules:
        for n in m["notes"]:
            print(f"  {m['id']}: {n}")
    if "--dump" in sys.argv:
        for m in modules:
            json.dump(m["parts"], open(os.path.join(sys.argv[sys.argv.index("--dump") + 1], f"group_{m['id']}.json"), "w"))
    stand = {k: v["id"] for k, v in fr.items() if v.get("standin")}
    out = {
        "about": "Generated by scripts/connectors/build_modules.py from public/scenes. Do not edit by hand.",
        "modules": modules,
        "validation": {"scenes": report, "maleMated": tp, "maleTotal": tm, "patternsMated": pp, "patternsTotal": pm, "turnsRight": ttp, "turnsTotal": tt,
                       "displayStandIns": stand},
    }
    json.dump(out, open(OUT, "w"), indent=1)
    print(f"{len(modules)} groups -> {os.path.relpath(OUT, WEBAPP)}")

    # the library (data/assemblies.json): groups, sub-assemblies and the official modules,
    # including the stages-only stacks, whose scenes are written first
    from library import OUT as LIB_OUT, build_library
    from stage_scenes import DERIVED_DIR, derive_all

    derived = derive_all(fr)
    for path in derived:
        r = validate_scene(path, cdata, fr)
        print(f"{r['scene']:30s} parts {r['parts']:3d}  shaft and pin ends mated {r['malePass']}/{r['male']}  patterns mated {r['patternPass']}/{r['patterns']}  (derived)")
        for f in r["fails"]:
            print(f"      FAIL {f}")
    if "--dump" in sys.argv:
        out_dir = sys.argv[sys.argv.index("--dump") + 1]
        for path in derived:
            parts, _ = scene_parts(path, fr)
            rows = [{"part": pid, "matrix": np.round(M, 5).reshape(-1).tolist()} for pid, M in parts]
            json.dump(rows, open(os.path.join(out_dir, os.path.basename(path)), "w"))
    lib = build_library(cdata, fr)
    print(f"{len(lib)} library entries -> {os.path.relpath(LIB_OUT, WEBAPP)} (stages-only scenes in {os.path.relpath(DERIVED_DIR, WEBAPP)})")


if __name__ == "__main__":
    main()
