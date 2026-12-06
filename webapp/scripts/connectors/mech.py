#!/usr/bin/env python3
"""How every part moves, for the build tool's Run: data/mech.json.

    ~/gfdev/venv/bin/python webapp/scripts/connectors/mech.py            # all parts
    ~/gfdev/venv/bin/python webapp/scripts/connectors/mech.py PGC5MT CS5 # only these, printed

Run after bodies.py and detect.py. Reads data/bodies.json, data/connectors.json, the build meshes
and the hand file mechanics.json (repo root, or data/ once synced). Types: lib/mech.ts.

Derived (nothing keyed to a part name except through mechanics.json):

- frame: a body that carries a pin-short-pattern connector is held by the frame.
- conn: every connector's body. A printed core's sockets marked `free` (detect.py) are on the
  sun, the rest on the ring; any other part has one body, `main`.
- printed cores (parts with `teeth` in mechanics.json): main is the ring, the centred body the
  sun, the three off-centre bodies planet0..2. The stage axis runs through the sun's socket.
  Stations are the planet bores; their radius gives the module, 2 R / (Zs + Zp). Tooth peaks
  are counted on a cross-section of each gear and must agree with mechanics.json. Joints: sun
  and a virtual cage to the ring about the stage axis, each planet to the cage about its
  station. Meshes: sun-planet (external) and planet-ring (internal) with pitch point and
  tangent. Seats: the planet bores, on the cage (what sits in them turns with the carrier).
- journals: long pins (from their pin-long connectors), and the parts marked `journal`.
- seats on any other part: plain pin bores, round through-holes of radius 2.8 to 3.3 mm with no
  lip groove (CS5's cross hole, the planet sleeves' bores).
- input / output / sense: from mechanics.json.
- bevel gears (parts with `bevel` in mechanics.json: teeth, mate teeth, shaft angle, apex): one
  `gears` entry on the main body. Axis: the gear's 5:1 socket. `dir` points from the pitch-cone
  apex into the gear. `apex` (mechanics.json) is how far the apex lies from the socket's floor
  end, into the gear; it is read off the official omnibox assembly, where all six gear axes meet
  in one point. Pitch-cone angle from the tooth counts and shaft angle. Module from the outside
  diameter: tip radius = m z / 2 + m cos(cone) (addendum one module).
"""
import json
import math
import os
import sys
import warnings

import numpy as np
import trimesh
from shapely.geometry import Point

warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import detect  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
WEBAPP = os.path.dirname(os.path.dirname(HERE))
REPO = os.path.dirname(WEBAPP)
OUT = os.path.join(WEBAPP, "data", "mech.json")
CONNECTORS = os.path.join(WEBAPP, "data", "connectors.json")
HAND = [os.path.join(REPO, "mechanics.json"), os.path.join(WEBAPP, "data", "mechanics.json")]

STATION_R = 27.195  # measured on all four cores (design note); checked, not assumed
STATION_TOL = 0.05
BORE_R = (2.8, 3.3)


def r3(v):
    return [round(float(x), 4) for x in v]


def unit(v):
    v = np.asarray(v, dtype=float)
    return v / np.linalg.norm(v)


def family(pid):
    out = ""
    for ch in pid:
        if ch.isdigit():
            break
        out += ch
    return out or pid


def hand_for(hand, pid):
    out = dict(hand.get("families", {}).get(family(pid), {}))
    out.update(hand.get("parts", {}).get(pid, {}))
    return out


def body_mesh(mesh, start, count):
    m = mesh.submesh([np.arange(start, start + count)], append=True, repair=False)
    return m


def radial_profile(poly, centre, n=4000):
    """Radius of a closed boundary sampled evenly along its length, ordered by angle."""
    ring = poly.exterior
    pts = np.array([ring.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, n, endpoint=False)])
    d = pts - np.asarray(centre)
    ang = np.arctan2(d[:, 1], d[:, 0])
    r = np.linalg.norm(d, axis=1)
    o = np.argsort(ang)
    return r[o]


def count_teeth(r):
    """Tooth peaks of a radius profile over one turn: rises through the middle, with hysteresis."""
    lo, hi = np.percentile(r, 5), np.percentile(r, 95)
    mid, band = (lo + hi) / 2, (hi - lo) * 0.2
    r = np.roll(r, -int(np.argmin(r)))  # start in a low, so no rise is split by the seam
    state, ups = "low", 0
    for x in r:
        if x > mid + band and state == "low":
            ups += 1
            state = "high"
        elif x < mid - band:
            state = "low"
    return ups


def core_part(pid, conns, bodies_rec, mesh, teeth):
    k_axis = None
    socket = next(c for c in conns if c["type"] == "shaft5" and c.get("free"))
    d = unit(socket["axis"])
    k_axis = int(np.argmax(np.abs(d)))
    d = np.zeros(3)
    d[k_axis] = 1.0  # stage axis along +the core's thin axis
    kept = [b for b in bodies_rec["bodies"] if b["class"] in ("main", "moving")]
    ring = next(b for b in kept if b["class"] == "main")
    lo, hi = mesh.bounds
    mid_h = float((lo[k_axis] + hi[k_axis]) / 2)
    C = np.array(socket["pos"], dtype=float)
    C[k_axis] = mid_h

    def radial(p):
        v = np.asarray(p, dtype=float) - C
        return v - d * np.dot(v, d)

    moving = [b for b in kept if b["class"] == "moving"]
    sun = [b for b in moving if np.linalg.norm(radial(b["centroid"])) < 2.0]
    planets = [b for b in moving if np.linalg.norm(radial(b["centroid"])) >= 2.0]
    if len(sun) != 1 or len(planets) != 3:
        raise SystemExit(f"mech.py: {pid}: expected a sun and 3 planets, found {len(sun)} and {len(planets)}")
    sun = sun[0]
    u_ax, v_ax = (k_axis + 1) % 3, (k_axis + 2) % 3

    def ang(p):
        r = radial(p)
        return math.atan2(r[v_ax], r[u_ax])

    planets.sort(key=lambda b: ang(b["centroid"]) % (2 * math.pi))
    # stations: the planet bores, on a section at mid-height
    stations = []
    for b in planets:
        bm = body_mesh(mesh, b["start"], b["count"])
        sl = detect.Slicer(bm)
        best = None
        for P, hole in sl.rings(k_axis, mid_h):
            if hole and 4 * math.pi * P.area / P.length ** 2 > 0.96 and 20 < P.area < 120:
                best = P if best is None or P.area > best.area else best
        if best is None:
            raise SystemExit(f"mech.py: {pid}: no bore found in a planet")
        uv = np.array(best.centroid.coords[0])
        p3 = detect.to3(k_axis, mid_h, uv)
        ext = bm.bounds[1][k_axis] - bm.bounds[0][k_axis]
        stations.append({"body": b, "pos": p3, "r": math.sqrt(best.area / math.pi), "half": float(ext / 2), "mesh": bm})
    radii = [float(np.linalg.norm(radial(s["pos"]))) for s in stations]
    for R in radii:
        if abs(R - STATION_R) > STATION_TOL:
            raise SystemExit(f"mech.py: {pid}: planet station at radius {R:.3f} mm, expected {STATION_R}")
    R = float(np.mean(radii))
    Zs, Zp, Zr = teeth["sun"], teeth["planet"], teeth["ring"]
    if Zr != Zs + 2 * Zp:
        raise SystemExit(f"mech.py: {pid}: tooth counts {Zs}/{Zp}/{Zr} do not fit (ring = sun + 2 planets)")
    module = 2 * R / (Zs + Zp)
    # tooth counts from the mesh
    counted = {}
    sm = body_mesh(mesh, sun["start"], sun["count"])
    rings = detect.Slicer(sm).rings(k_axis, mid_h)
    outer = max((P for P, hole in rings if not hole), key=lambda P: P.area)
    counted["sun"] = count_teeth(radial_profile(outer, C[[u_ax, v_ax]]))
    s0 = stations[0]
    rings = detect.Slicer(s0["mesh"]).rings(k_axis, mid_h)
    outer = max((P for P, hole in rings if not hole), key=lambda P: P.area)
    counted["planet"] = count_teeth(radial_profile(outer, s0["pos"][[u_ax, v_ax]]))
    rm = body_mesh(mesh, ring["start"], ring["count"])
    centre_pt = Point(*C[[u_ax, v_ax]])
    rsl = detect.Slicer(rm)
    cavity = None
    # the ring's side windows open its wall around mid-height on some cores: try other heights
    for h in [mid_h] + [float(lo[k_axis] + f * (hi[k_axis] - lo[k_axis])) for f in (0.1, 0.9, 0.2, 0.8, 0.3, 0.7)]:
        cands = [P for P, hole in rsl.rings(k_axis, h) if P.contains(centre_pt) and P.area > math.pi * 30 ** 2]
        if cands:
            cavity = min(cands, key=lambda P: P.area)
            break
    if cavity is None:
        raise SystemExit(f"mech.py: {pid}: no closed ring cavity on any cross-section")
    counted["ring"] = count_teeth(radial_profile(cavity, C[[u_ax, v_ax]]))
    for k in ("sun", "planet", "ring"):
        if counted[k] != teeth[k]:
            raise SystemExit(f"mech.py: {pid}: counted {counted[k]} {k} teeth on the mesh, mechanics.json says {teeth[k]}")
    bodies = [
        {"id": "ring", "role": "main", "frame": any(c["type"] == "pin-short-pattern" for c in conns), "start": ring["start"], "count": ring["count"]},
        {"id": "sun", "role": "sun", "frame": False, "start": sun["start"], "count": sun["count"]},
    ]
    for i, s in enumerate(stations):
        bodies.append({"id": f"planet{i}", "role": "planet", "frame": False, "start": s["body"]["start"], "count": s["body"]["count"]})
    bodies.append({"id": "cage", "role": "cage", "frame": False, "start": 0, "count": 0, "virtual": True})
    joints = [{"body": "sun", "parent": "ring", "origin": r3(C), "dir": r3(d)},
              {"body": "cage", "parent": "ring", "origin": r3(C), "dir": r3(d)}]
    meshes = []
    seats = []
    for i, s in enumerate(stations):
        joints.append({"body": f"planet{i}", "parent": "cage", "origin": r3(s["pos"]), "dir": r3(d)})
        u = unit(radial(s["pos"]))
        t = np.cross(d, u)
        meshes.append({"a": "sun", "b": f"planet{i}", "za": Zs, "zb": Zp, "m": round(module, 6),
                       "pitch": r3(C + u * module * Zs / 2), "tangent": r3(t)})
        meshes.append({"a": f"planet{i}", "b": "ring", "za": Zp, "zb": Zr, "internal": True, "m": round(module, 6),
                       "pitch": r3(C + u * module * Zr / 2), "tangent": r3(t)})
        seats.append({"body": "cage", "origin": r3(s["pos"]), "dir": r3(d), "r": round(s["r"], 3), "half": round(s["half"], 3)})
    conn = {c["id"]: ("sun" if c.get("free") else "ring") for c in conns}
    info = {"stations": [round(x, 3) for x in radii], "module": round(module, 5), "teethCounted": counted}
    return {"bodies": bodies, "conn": conn, "joints": joints, "meshes": meshes, "seats": seats, "journals": []}, info


def plain_bores(mesh):
    """Round through-holes of radius 2.8 to 3.3 mm with no lip groove."""
    sl = detect.Slicer(mesh)
    out = []
    for axis in range(3):
        lo, hi = float(mesh.bounds[0][axis]), float(mesh.bounds[1][axis])
        for st in detect.hole_stacks(sl, axis, lo, hi):
            hs, rs = np.array(st["hs"]), np.array(st["rs"])
            if len(hs) < 8:
                continue
            rmin = float(np.percentile(rs, 15))
            if not (BORE_R[0] <= rmin <= BORE_R[1]) or rs.max() - rmin > 0.2:
                continue
            h0 = detect.refine_hole_end(sl, axis, st["c"], hs[0], max(lo - 0.01, hs[0] - detect.STEP), rmin)
            h1 = detect.refine_hole_end(sl, axis, st["c"], hs[-1], min(hi + 0.01, hs[-1] + detect.STEP), rmin)
            if not (detect.end_is_open(mesh, axis, st["c"], h0, -1, rmin) and detect.end_is_open(mesh, axis, st["c"], h1, 1, rmin)):
                continue
            out.append({"body": "main", "origin": r3(detect.to3(axis, (h0 + h1) / 2, st["c"])), "dir": r3(detect.axis_vec(axis)),
                        "r": round(rmin, 3), "half": round((h1 - h0) / 2, 3)})
    return out


def tube_journal(mesh):
    """A sleeve: axis along its longest extent, outer radius from the other two."""
    ext = mesh.bounds[1] - mesh.bounds[0]
    k = int(np.argmax(ext))
    other = [ext[i] for i in range(3) if i != k]
    return {"origin": r3(mesh.bounds.mean(0)), "dir": r3(detect.axis_vec(k)), "r": round(float(np.mean(other)) / 2, 3),
            "half": round(float(ext[k]) / 2, 3)}


def bevel_gear(pid, conns, mesh, b):
    """The gears entry of a bevel gear from its socket, its mesh and its mechanics.json `bevel`."""
    floor = [c for c in conns if c["type"] == "shaft5" and c["gender"] == "female" and c.get("stop") == "floor"]
    if len(floor) != 1:
        raise SystemExit(f"mech.py: {pid}: a bevel gear needs exactly one 5:1 socket floor, found {len(floor)}")
    d = unit(floor[0]["axis"])
    apex = np.array(floor[0]["pos"], dtype=float) - d * float(b["apex"])
    z, zm = int(b["teeth"]), int(b["mate"])
    sigma = math.radians(float(b.get("shaftAngle", 90)))
    cone = math.atan2(math.sin(sigma), zm / z + math.cos(sigma))
    v = mesh.vertices - apex
    r_tip = float(np.max(np.linalg.norm(v - np.outer(v @ d, d), axis=1)))
    m = 2 * r_tip / (z + 2 * math.cos(cone))
    gear = {"body": "main", "kind": "bevel", "z": z, "m": round(m, 4), "apex": r3(apex), "dir": r3(d), "cone": round(cone, 6)}
    return gear, {"teeth": z, "mate": zm, "coneDeg": round(math.degrees(cone), 3), "tipRadius": round(r_tip, 3), "module": round(m, 4)}


def pin_journals(conns):
    out = []
    for c in conns:
        if c["type"] == "pin-long" and c["gender"] == "male":
            p = np.array(c["pos"], dtype=float)
            if any(np.linalg.norm(np.array(j["origin"]) - p) < 1e-3 for j in out):
                continue  # a pin has one connector per end, on one centre
            out.append({"origin": r3(p), "dir": r3(unit(c["axis"])), "r": round(c.get("width", 6.3) / 2, 3),
                        "half": round(c.get("length", 24.0) / 2, 3)})
    return out


def main():
    only = [a for a in sys.argv[1:] if not a.startswith("-")]
    hand_path = next((p for p in HAND if os.path.exists(p)), None)
    if not hand_path:
        raise SystemExit("mech.py: mechanics.json not found")
    hand = json.load(open(hand_path))
    cdata = json.load(open(CONNECTORS))["parts"]
    bodies = detect.bodies_data()
    files = detect.mesh_files()
    parts = {}
    report = {}
    ids = sorted(cdata) if not only else [p for p in sorted(cdata) if p in only]
    for n, pid in enumerate(ids, 1):
        c = cdata[pid]
        conns = c["connectors"]
        h = hand_for(hand, pid)
        mesh = trimesh.load(files[pid])
        frame = any(x["type"] == "pin-short-pattern" for x in conns)
        if h.get("teeth"):
            if not c.get("mesh"):
                raise SystemExit(f"mech.py: {pid}: a printed core needs its build mesh (run bodies.py)")
            part, info = core_part(pid, conns, bodies[pid], mesh, h["teeth"])
            report[pid] = info
        else:
            part = {"bodies": [{"id": "main", "role": "main", "frame": frame, "start": 0, "count": int(len(mesh.faces))}],
                    "conn": {x["id"]: "main" for x in conns}, "joints": [], "meshes": [],
                    "seats": plain_bores(mesh), "journals": pin_journals(conns)}
            if h.get("journal"):
                part["journals"].append(tube_journal(mesh))
            if h.get("bevel"):
                g, info = bevel_gear(pid, conns, mesh, h["bevel"])
                part["gears"] = [g]
                report[pid] = info
        for k in ("input", "output", "sense"):
            if k in h:
                part[k] = h[k]
        parts[pid] = part
        tag = f"{len(part['bodies'])} bodies" + (f", {len(part['seats'])} seats" if part["seats"] else "") + \
              (f", {len(part['journals'])} journals" if part["journals"] else "") + (f", {len(part['meshes'])} meshes" if part["meshes"] else "") + \
              (f", bevel gear z{part['gears'][0]['z']}" if part.get("gears") else "")
        print(f"  [{n}/{len(ids)}] {pid:8s} {tag}{'  ' + json.dumps(report[pid]) if pid in report else ''}", flush=True)
    if only:
        for pid in ids:
            print(json.dumps({pid: parts[pid]}, indent=1)[:3000])
        return
    if not any(abs(s["r"] - 2.99) < 0.05 for s in parts["CS5"]["seats"]):
        raise SystemExit("mech.py: CS5 has no cross-bore seat")
    out = {"version": 1, "about": "Generated by scripts/connectors/mech.py from bodies.json, connectors.json and mechanics.json. Do not edit by hand.",
           "parts": parts, "report": report}
    tmp = OUT + ".tmp"
    json.dump(out, open(tmp, "w"), separators=(",", ":"))
    os.replace(tmp, OUT)
    print(f"{len(parts)} parts -> {os.path.relpath(OUT, WEBAPP)} ({os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
