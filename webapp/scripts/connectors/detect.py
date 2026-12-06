#!/usr/bin/env python3
"""Find the Gearfinity connectors on every part STL and write data/connectors.json.

Run from anywhere:

    ~/gfdev/venv/bin/python webapp/scripts/connectors/detect.py            # all parts
    ~/gfdev/venv/bin/python webapp/scripts/connectors/detect.py DS5O PSC   # only these, verbose

Every *.stl in public/catalog/parts is read; nothing is keyed to a part name, so a
new file gets its connectors by running this again. Needs trimesh, numpy, scipy,
shapely (and DracoPy for build_modules.py).

How each kind is found (all from the mesh, slicing along the X, Y and Z axes):

  shaft5 male    a solid cross-section that matches SHAFT_PROFILE (design kit).
                 Consecutive matching slices make a shaft body; where it ends in
                 something wider the end is a "flange" stop, otherwise a "tip".
  shaft5 female  a hole that matches SHAFT_SOCKET_PROFILE. An end that opens to
                 free space is an "open" end, one that narrows or closes a "floor".
  pin sockets    round holes whose bore and lip groove match the design kit's
                 short (5.3 / 6.3 mm) or long (6.3 / 7.6 mm) socket. The groove
                 says where the pin's lip sits, which fixes the pin's centre.
  pins           a part whose length and width fit one of those sockets, with a
                 lip near each end.
  pin patterns   the pin sockets that share a face (same axis and plane), as one
                 connector with its member points.

Conventions: mm, part (STL) frame. `axis` points out of the part toward its mate
(for a male end: toward its tip). `clock` is a unit vector across the axis used
for turning. `steps` is how many turns give a different fit (0 = any angle).
"""
import json
import math
import os
import sys
import time
import warnings
from multiprocessing import Pool

import numpy as np
import trimesh
from shapely import affinity
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

warnings.filterwarnings("ignore")

HERE = os.path.dirname(os.path.abspath(__file__))
WEBAPP = os.path.dirname(os.path.dirname(HERE))
STL_DIR = os.path.join(WEBAPP, "public", "catalog", "parts")
OUT = os.path.join(WEBAPP, "data", "connectors.json")
HAND = os.path.join(WEBAPP, "data", "interfaces.json")
CACHE_DIR = os.path.join(HERE, ".cache")
BUILD_DIR = os.path.join(WEBAPP, "public", "catalog", "build")
BODIES = os.path.join(WEBAPP, "data", "bodies.json")
VERSION = 15  # bump to drop cached per-part results

# ---- design kit dimensions (gearfinity_b3d.py, measured 4 Dec 2026) ----
SHAFT_PROFILE = [(-5.019, -4), (5.019, -4), (5.615, -1.725), (0.289, 7.5), (-0.289, 7.5), (-5.615, -1.725)]
SHAFT_SOCKET_PROFILE = [(7.275, -4.2), (0, 8.4), (-7.275, -4.2)]
PIN = {
    # bore / groove radius, groove centre depth below the mating face, socket depth,
    # and how far the pin's centre sits from the groove centre
    "short": {"bore": 2.65, "groove": 3.15, "groove_depth": 2.625, "depth": (4.65, 4.95), "centre": 2.625,
              "pin_len": (8.7, 9.35)},
    "long": {"bore": 3.15, "groove": 3.8, "groove_depth": 2.025, "depth": (24.3,), "centre": 10.125,
             "pin_len": (23.7, 24.35)},
}
# A snap tip stops this far short of the socket floor in the official assemblies.
SHAFT_TIP_PLAY = 0.3

SH = Polygon(SHAFT_PROFILE)
SO = Polygon(SHAFT_SOCKET_PROFILE)
STEP = 0.25


def unit(v):
    v = np.asarray(v, dtype=float)
    n = np.linalg.norm(v)
    return v / n if n else v


def axis_vec(axis, sign=1):
    v = np.zeros(3)
    v[axis] = sign
    return v


def to3(axis, h, uv):
    p = np.zeros(3)
    p[axis] = h
    p[(axis + 1) % 3] = uv[0]
    p[(axis + 2) % 3] = uv[1]
    return p


def dir3(axis, uv):
    p = np.zeros(3)
    p[(axis + 1) % 3] = uv[0]
    p[(axis + 2) % 3] = uv[1]
    return unit(p)


class Slicer:
    """Cross-sections of one mesh, cached per (axis, height)."""

    def __init__(self, mesh):
        self.mesh = mesh
        self.cache = {}

    def rings(self, axis, h):
        """[(Polygon, is_hole)]: closed loops of the section; is_hole = a void inside material."""
        key = (axis, round(float(h), 4))
        if key in self.cache:
            return self.cache[key]
        n = axis_vec(axis)
        try:
            s = self.mesh.section(plane_origin=n * h, plane_normal=n)
        except Exception:
            s = None
        out = []
        if s is not None:
            u, v = (axis + 1) % 3, (axis + 2) % 3
            polys = []
            for d in s.discrete:
                if len(d) < 4 or np.linalg.norm(d[0] - d[-1]) > 1e-3:
                    continue
                P = Polygon(d[:, [u, v]])
                if not P.is_valid:
                    P = P.buffer(0)
                if P.is_empty or P.geom_type != "Polygon" or P.area < 0.3:
                    continue
                polys.append(Polygon(P.exterior))
            for i, P in enumerate(polys):
                rp = P.representative_point()
                depth = sum(1 for j, Q in enumerate(polys) if j != i and Q.area > P.area and Q.contains(rp))
                out.append((P, depth % 2 == 1))
        self.cache[key] = out
        return out

    def material(self, axis, h, near=None, radius=14.0):
        """Solid area of the section (even-odd), optionally only near a point."""
        rings = self.rings(axis, h)
        if near is not None:
            disc = Point(near[0], near[1]).buffer(radius)
            rings = [(P, hole) for P, hole in rings if P.intersects(disc)]
        # even-odd fill: loops nest (ring, its bore, the sun inside, the sun's socket ...)
        m = Polygon()
        for P, _ in sorted(rings, key=lambda t: -t[0].area):
            m = m.symmetric_difference(P)
        if near is not None:
            m = m.intersection(disc)
        return m


def match_template(P, T, sym):
    """Fit template T (about its own origin) to polygon P. Returns (iou, angle_deg, centre_uv)."""
    if abs(P.area - T.area) / T.area > 0.05:
        return None
    c = np.array(P.centroid.coords[0])
    pts = np.array(P.exterior.coords)
    far = pts[np.argmax(np.linalg.norm(pts - c, axis=1))]
    a0 = math.degrees(math.atan2(far[1] - c[1], far[0] - c[0])) - 90.0
    best = None
    for k in range(sym):
        for da in (0.0, -1.0, 1.0, -2.0, 2.0, -0.5, 0.5, -3.0, 3.0):
            a = a0 + da + k * 360.0 / sym
            Q = affinity.rotate(T, a, origin=(0, 0))
            qc = np.array(Q.centroid.coords[0])
            shift = c - qc
            Q = affinity.translate(Q, shift[0], shift[1])
            iou = P.intersection(Q).area / P.union(Q).area
            if best is None or iou > best[0] + 1e-6:
                best = (iou, a % 360.0, shift)
        if best and best[0] > 0.985:
            break
    # a socket (sym 3) may carry a little clearance: BSS20's triangle hole is 0.3 mm looser
    # than the design-kit socket and keys the shaft all the same (IoU 0.954)
    return best if best and best[0] > (0.95 if sym == 3 else 0.955) else None


def template_at(T, angle, centre):
    Q = affinity.rotate(T, angle, origin=(0, 0))
    return affinity.translate(Q, centre[0], centre[1])


def levels(lo, hi, step):
    return np.arange(lo + 0.11, hi, step)


# ------------------------------------------------------------------ shafts
def find_shaft_runs(sl, axis, lo, hi, female):
    """Runs of slices matching the shaft (male) or socket (female) section.
    Returns [{c: centre uv, a: angle, h0, h1}] with ends refined to 0.02 mm."""
    T = SO if female else SH
    hits = []  # (h, centre, angle)
    for h in levels(lo, hi, 0.5):
        for P, hole in sl.rings(axis, h):
            if hole != female:
                continue
            m = match_template(P, T, 3 if female else 1)
            if m:
                hits.append((float(h), m[2], m[1]))
    lines = []
    for h, c, a in hits:
        for ln in lines:
            if np.linalg.norm(ln["c"] - c) < 0.4:
                ln["hs"].append(h)
                ln["as"].append(a)
                break
        else:
            lines.append({"c": c, "hs": [h], "as": [a]})
    runs = []
    for ln in lines:
        hs = sorted(ln["hs"])
        # the angle: circular mean (mod 120 for the socket)
        period = 120.0 if female else 360.0
        ang = np.array(ln["as"]) % period
        z = np.exp(1j * ang * 2 * np.pi / period).mean()
        a = (np.angle(z) * period / (2 * np.pi)) % period
        s = p = hs[0]
        segs = []
        for x in hs[1:]:
            if x - p > 0.75:
                segs.append((s, p))
                s = x
            p = x
        segs.append((s, p))

        def ok(h):
            for P, hole in sl.rings(axis, h):
                if hole != female:
                    continue
                if np.linalg.norm(np.array(P.centroid.coords[0]) - (ln["c"] + np.array(template_at(T, a, (0, 0)).centroid.coords[0]) * 0)) > 3.0:
                    continue
                if match_template(P, T, 3 if female else 1):
                    return True
            return False

        def refine(inside, outside):
            for _ in range(7):
                mid = (inside + outside) / 2
                if ok(mid):
                    inside = mid
                else:
                    outside = mid
            return (inside + outside) / 2

        for s, p in segs:
            h0 = refine(s, max(lo - 0.01, s - 0.5))
            h1 = refine(p, min(hi + 0.01, p + 0.5))
            runs.append({"c": ln["c"], "a": float(a), "h0": float(h0), "h1": float(h1)})
    return runs


def classify_beyond(sl, axis, h, c, a, female, lo, hi):
    """What lies at height h on the shaft line.
    male:   'none' | 'smaller' (inside the profile: a tip or lock groove) | 'larger' (a flange)
    female: 'open' (nothing in the socket triangle) | 'blocked'"""
    if h <= lo or h >= hi:
        return "open" if female else "none"
    m = sl.material(axis, h, near=c, radius=13.0)
    if female:
        tri = template_at(SO, a, c).buffer(-0.35)
        return "blocked" if m.intersection(tri).area > 2.0 else "open"
    if m.area < 0.5:
        return "none"
    prof = template_at(SH, a, c).buffer(0.2)
    return "larger" if m.difference(prof).area > 1.5 else "smaller"


def tip_key(sl, axis, end, sign, c, a, female):
    """Unit direction (section frame) from the shaft line to the tip tab (male) or to the
    slot in the socket floor (female), read just past the shoulder / floor. None if absent."""
    best = None
    for d in (0.6, 1.0, 1.5):
        m = sl.material(axis, end + sign * d, near=c, radius=13.0)
        if female:
            shape = template_at(SO, a, c).buffer(-0.3).difference(m)
        else:
            shape = m.intersection(template_at(SH, a, c).buffer(0.3))
        parts = [g for g in getattr(shape, "geoms", [shape]) if g.geom_type == "Polygon" and g.area > 1.5]
        if not parts:
            continue
        g = max(parts, key=lambda q: q.area)
        v = np.array(g.centroid.coords[0]) - np.asarray(c)
        if np.linalg.norm(v) > 0.8 and (best is None or g.area > best[0]):
            best = (g.area, v / np.linalg.norm(v))
    return None if best is None else best[1]


def shaft_connectors(sl, axis, lo, hi):
    out = []
    for female in (False, True):
        runs = find_shaft_runs(sl, axis, lo, hi, female)
        lines = []
        for r in runs:
            for ln in lines:
                if np.linalg.norm(ln[0]["c"] - r["c"]) < 0.4:
                    ln.append(r)
                    break
            else:
                lines.append([r])
        for ln in lines:
            ln.sort(key=lambda r: r["h0"])
            bodies = [dict(ln[0])]
            for r in ln[1:]:
                b = bodies[-1]
                gap = [classify_beyond(sl, axis, h, b["c"], b["a"], female, lo, hi)
                       for h in np.arange(b["h1"] + 0.3, r["h0"] - 0.29, 0.5)]
                joinable = all(g == ("open" if female else "smaller") for g in gap) if gap else True
                if joinable:
                    b["h1"] = r["h1"]
                else:
                    bodies.append(dict(r))
            for b in bodies:
                length = b["h1"] - b["h0"]
                if length < 1.5:
                    continue
                a = math.radians(b["a"])
                clock = dir3(axis, (-math.sin(a), math.cos(a)))
                tc = np.array(template_at(SO if female else SH, b["a"], (0, 0)).centroid.coords[0])
                centre = b["c"] + tc * 0  # b["c"] already places the template origin
                for end, sign in ((b["h0"], -1), (b["h1"], 1)):
                    probes = [classify_beyond(sl, axis, end + sign * d, b["c"], b["a"], female, lo, hi) for d in (0.3, 0.8)]
                    if female:
                        stop = "floor" if "blocked" in probes else "open"
                        # axis: out of the socket through this end if open; back toward the body if a floor
                        ax = axis_vec(axis, sign if stop == "open" else -sign)
                    else:
                        stop = "flange" if "larger" in probes else "tip"
                        # axis: the way the shaft slides into its mate
                        ax = axis_vec(axis, -sign if stop == "flange" else sign)
                    c_clock, steps, conf, note = clock, (3 if female else 1), "ok", None
                    method = "cross-section match to SHAFT_SOCKET_PROFILE" if female else "cross-section match to SHAFT_PROFILE"
                    if stop in ("floor", "tip"):
                        # A snap tip carries a tab on the side away from the apex, and a socket
                        # floor has one slot for it: that pair goes together one way only.
                        key = tip_key(sl, axis, end, sign, b["c"], b["a"], female)
                        if key is None:
                            conf, note = "doubtful", ("no slot found in the socket floor" if female else "no tab found past the tip shoulder")
                        elif female:
                            turns = [math.radians(b["a"] + 120 * k) for k in range(3)]
                            best = max(turns, key=lambda t: -(-math.sin(t) * key[0] + math.cos(t) * key[1]))
                            c_clock, steps = dir3(axis, (-math.sin(best), math.cos(best))), 1
                            method += "; turn fixed by the slot in the floor"
                        elif -(-math.sin(a) * key[0] + math.cos(a) * key[1]) < 0.9:
                            conf, note = "doubtful", "tip tab is not opposite the apex"
                    out.append({
                        "type": "shaft5",
                        "gender": "female" if female else "male",
                        "stop": stop,
                        "pos": to3(axis, end, centre),
                        "axis": ax,
                        "clock": c_clock,
                        "steps": steps,
                        "length": round(length, 2),
                        "method": method,
                        "confidence": conf,
                        **({"note": note} if note else {}),
                    })
    return out


# ------------------------------------------------------------------ pin sockets
def hole_stacks(sl, axis, lo, hi):
    """Round holes along one axis as stacks of (h, radius) at a shared centre."""
    stacks = []
    for h in levels(lo, hi, STEP):
        for P, hole in sl.rings(axis, h):
            if not hole:
                continue
            a = P.area
            if a < 15.0 or a > 60.0:
                continue
            if 4 * math.pi * a / (P.length ** 2) < 0.965:
                continue
            c = np.array(P.centroid.coords[0])
            r = math.sqrt(a / math.pi)
            for st in stacks:
                if np.linalg.norm(st["c"] - c) < 0.3 and h - st["hs"][-1] < 0.6:
                    st["hs"].append(float(h))
                    st["rs"].append(r)
                    break
            else:
                stacks.append({"c": c, "hs": [float(h)], "rs": [r]})
    return stacks


def refine_hole_end(sl, axis, c, inside, outside, rmin):
    def ok(h):
        for P, hole in sl.rings(axis, h):
            if hole and np.linalg.norm(np.array(P.centroid.coords[0]) - c) < 0.4 and P.area > math.pi * (rmin - 0.3) ** 2 * 0.9:
                return True
        return False

    for _ in range(6):
        mid = (inside + outside) / 2
        if ok(mid):
            inside = mid
        else:
            outside = mid
    return (inside + outside) / 2


def end_is_open(mesh, axis, c, h, sign, r):
    """True when there is no material just beyond a hole end (within the bore)."""
    pts = []
    for d in (0.03, 0.12, 0.25):
        for k in range(7):
            if k == 0:
                uv = c
            else:
                ang = k * math.pi / 3
                uv = c + 0.55 * r * np.array([math.cos(ang), math.sin(ang)])
            pts.append(to3(axis, h + sign * d, uv))
    try:
        inside = mesh.contains(np.array(pts))
    except Exception:
        return None
    per = inside.reshape(3, 7).sum(axis=1)
    return bool(per.max() < 4)


def pin_socket_connectors(sl, mesh, axis, lo, hi):
    out = []
    for st in hole_stacks(sl, axis, lo, hi):
        hs = np.array(st["hs"])
        rs = np.array(st["rs"])
        if len(hs) < 8:
            continue
        rmin = float(np.percentile(rs, 15))
        kind = None
        for k, d in PIN.items():
            if abs(rmin - d["bore"]) <= 0.13:
                kind = k
        if not kind:
            continue
        d = PIN[kind]
        bump = rs - rmin
        if bump.max() < (d["groove"] - d["bore"]) - 0.2 or bump.max() > (d["groove"] - d["bore"]) + 0.25:
            continue  # a plain bore of the right size, but no lip groove
        w = np.where(bump > 0.08, bump, 0.0)
        gi = np.where(bump > 0.25)[0]
        if len(gi) == 0 or (hs[gi[-1]] - hs[gi[0]]) > 3.0:
            continue
        gc = float((hs * w).sum() / w.sum())
        h0 = refine_hole_end(sl, axis, st["c"], hs[0], max(lo - 0.01, hs[0] - STEP), rmin)
        h1 = refine_hole_end(sl, axis, st["c"], hs[-1], min(hi + 0.01, hs[-1] + STEP), rmin)
        e0, e1 = gc - h0, h1 - gc
        open0 = end_is_open(mesh, axis, st["c"], h0, -1, rmin)
        open1 = end_is_open(mesh, axis, st["c"], h1, 1, rmin)
        conf, note = "ok", None
        if kind == "short":
            # the mating face is the open end, 2.625 mm from the groove
            if open0 and not open1:
                sign, method = -1, "bore and lip groove radius; open end by inside test"
            elif open1 and not open0:
                sign, method = 1, "bore and lip groove radius; open end by inside test"
            else:
                sign = -1 if abs(e0 - d["groove_depth"]) < abs(e1 - d["groove_depth"]) else 1
                method = "bore and lip groove radius; open end by groove depth"
                if abs(abs(e0 - d["groove_depth"]) - abs(e1 - d["groove_depth"])) < 0.12:
                    conf, note = "doubtful", "could not tell which end of the socket is the mating face"
            face = h0 if sign < 0 else h1
            # the pin's centre is 2.625 mm from the groove: on the mating face of a flat plate
            pos_h = gc + sign * d["centre"]
            snapped = abs(face - pos_h) < 0.3
            if snapped:
                pos_h = face
            else:
                method += "; pin centre 2.625 mm from the groove (face is not flat here)"
        else:
            # A long pin has a lip 2.05 mm from each end, so its two grooves are 20.25 mm
            # apart. One groove alone cannot say which way the pin runs; pairing does that
            # afterwards (pair_long_sockets). Until then assume the body runs through the
            # longer stretch of bore.
            sign = 1 if e1 > e0 else -1
            method = "bore and lip groove radius; pin runs through the longer bore, centre 10.125 mm from the groove"
            near = min(e0, e1)
            if not (1.4 <= near <= 2.6):
                conf, note = "doubtful", f"lip groove is {near:.2f} mm from the near end, expected about 2"
            pos_h = gc + sign * d["centre"]
            far_end = h1 if sign > 0 else h0
            snapped = abs(far_end - pos_h) < 0.3
            if snapped:
                pos_h = far_end
        c = {
            "type": f"pin-{kind}",
            "gender": "female",
            "pos": to3(axis, pos_h, st["c"]),
            "axis": axis_vec(axis, sign),
            "clock": axis_vec((axis + 1) % 3),
            "steps": 0,
            "method": method,
            "confidence": conf,
            "_snapped": snapped,
            "_groove": gc,
            "_axis": axis,
            "_c": st["c"],
        }
        if note:
            c["note"] = note
        out.append(c)
    pair_long_sockets(out)
    return out


def pair_long_sockets(conns):
    """Two long-pin grooves on one line, 20.25 mm apart, hold one pin between them
    (crank handle forks, handle plates). Point both at the pin's centre."""
    gap = PIN["long"]["depth"][0] - 2 * PIN["long"]["groove_depth"]
    longs = [c for c in conns if c["type"] == "pin-long"]
    used = set()
    for i, a in enumerate(longs):
        for j, b in enumerate(longs):
            if j <= i or i in used or j in used:
                continue
            if a["_axis"] != b["_axis"] or np.linalg.norm(a["_c"] - b["_c"]) > 0.3:
                continue
            if abs(abs(a["_groove"] - b["_groove"]) - gap) > 1.2:
                continue
            used.update((i, j))
            lo, hi = (a, b) if a["_groove"] < b["_groove"] else (b, a)
            mid = (lo["_groove"] + hi["_groove"]) / 2
            for c, sign in ((lo, 1), (hi, -1)):
                c["pos"] = to3(c["_axis"], mid, c["_c"])
                c["axis"] = axis_vec(c["_axis"], sign)
                c["method"] = "bore and lip groove radius; paired with the groove 20 mm along the same line"
                c["confidence"] = "ok"
                c.pop("note", None)
                c["_snapped"] = False


def pattern_connectors(conns):
    """Group pin sockets that share a face into one neutral pattern connector each."""
    out = []
    groups = {}
    for i, c in enumerate(conns):
        if c["gender"] != "female" or not c["type"].startswith("pin-"):
            continue
        ax = tuple(int(round(x)) for x in c["axis"])
        plane = float(np.dot(c["pos"], c["axis"]))
        placed = False
        for key, g in groups.items():
            if key[0] == c["type"] and key[1] == ax and abs(g["plane"] - plane) < 0.35:
                g["members"].append(i)
                placed = True
                break
        if not placed:
            groups[(c["type"], ax, len(groups))] = {"plane": plane, "members": [i]}
    for (ctype, ax, _), g in groups.items():
        if len(g["members"]) < 2:
            continue
        axis = np.array(ax, dtype=float)
        mem = [conns[i] for i in g["members"]]
        snapped = [float(np.dot(c["pos"], axis)) for c in mem if c.get("_snapped")]
        plane = min(snapped) if snapped else min(float(np.dot(c["pos"], axis)) for c in mem)
        pts = []
        for c in mem:
            p = np.array(c["pos"], dtype=float)
            p = p + axis * (plane - float(np.dot(p, axis)))
            pts.append(p)
        pts = np.array(pts)
        centre = pts.mean(axis=0)
        rel = pts - centre
        far = rel[np.argmax(np.linalg.norm(rel, axis=1))]
        clock = unit(far) if np.linalg.norm(far) > 1e-6 else axis_vec((int(np.argmax(np.abs(axis))) + 1) % 3)
        # rotational symmetry of the point set about its centre
        sym = 1
        for n in (8, 6, 4, 3, 2):
            ang = 2 * math.pi / n
            K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
            R = np.eye(3) + math.sin(ang) * K + (1 - math.cos(ang)) * (K @ K)
            rot = rel @ R.T
            if all(np.min(np.linalg.norm(rel - q, axis=1)) < 0.15 for q in rot):
                sym = n
                break
        conf = "doubtful" if any(c["confidence"] != "ok" for c in mem) else "ok"
        out.append({
            "type": f"{ctype}-pattern",
            "gender": "neutral",
            "pos": centre,
            "axis": axis,
            "clock": clock,
            "steps": sym,
            "points": pts,
            "members": list(g["members"]),
            "method": "pin sockets sharing a face",
            "confidence": conf,
        })
    return out


# ------------------------------------------------------------------ pins
def pin_connectors(mesh, sl):
    ext = mesh.bounds[1] - mesh.bounds[0]
    order = np.argsort(ext)
    thin, wide, long_ = (int(order[0]), int(order[1]), int(order[2]))
    L, W, T = float(ext[long_]), float(ext[wide]), float(ext[thin])
    if mesh.body_count != 1 if mesh.is_watertight else False:
        return []
    for kind, d in PIN.items():
        if not (d["pin_len"][0] <= L <= d["pin_len"][1]):
            continue
        if not (2 * d["bore"] < W < 2 * d["groove"]) or T > W:
            continue
        # lip check: the widest slices sit near both ends, not in the middle
        lo, hi = mesh.bounds[0][long_], mesh.bounds[1][long_]
        widths = []
        for h in np.arange(lo + 0.2, hi, 0.2):
            rings = sl.rings(long_, h)
            if not rings:
                widths.append((h, 0.0))
                continue
            k = 0 if (long_ + 1) % 3 == wide else 1
            xs = np.concatenate([np.array(P.exterior.coords)[:, k] for P, _ in rings])
            widths.append((h, float(xs.max() - xs.min())))
        hs = np.array([w[0] for w in widths])
        ws = np.array([w[1] for w in widths])
        mid = (lo + hi) / 2
        lips_ok = False
        if len(ws) > 6:
            a = ws[hs < mid]
            b = ws[hs > mid]
            centre_w = float(np.median(ws[np.abs(hs - mid) < L * 0.15])) if np.any(np.abs(hs - mid) < L * 0.15) else 0
            lips_ok = a.max() >= W - 0.15 and b.max() >= W - 0.15 and centre_w <= W
        centre = mesh.bounds.mean(axis=0)
        out = []
        for sign in (1, -1):
            out.append({
                "type": f"pin-{kind}",
                "gender": "male",
                "pos": centre,
                "axis": axis_vec(long_, sign),
                "clock": axis_vec(wide),
                "steps": 0,
                "length": round(L, 2),
                "width": round(W, 2),
                "method": "length and width fit the socket" + ("; lip near each end" if lips_ok else ""),
                "confidence": "ok" if lips_ok else "doubtful",
                **({} if lips_ok else {"note": "size fits a pin socket but no lip was found near both ends"}),
            })
        return out
    return []


# ------------------------------------------------------------------ per part
def mark_free_bodies(mesh, conns):
    """A print-in-place part holds several separate bodies (a ring with its sun and
    planets). A shaft socket on one of the smaller bodies turns inside the part, so a
    keyed tip can always be turned to meet it: mark it free."""
    sockets = [c for c in conns if c["type"] == "shaft5" and c["gender"] == "female"]
    if not sockets:
        return
    bodies = [b for b in mesh.split(only_watertight=False) if len(b.faces) >= 500]
    if len(bodies) < 2:
        return
    vol = lambda b: float(np.prod(b.bounds[1] - b.bounds[0]))
    biggest = max(bodies, key=vol)
    for c in sockets:
        p = np.asarray(c["pos"], dtype=float)
        holding = [b for b in bodies if np.all(p >= b.bounds[0] - 1.0) and np.all(p <= b.bounds[1] + 1.0)]
        if holding and min(holding, key=vol) is not biggest:
            c["free"] = True
            c["method"] += "; on a separate body that turns inside the part"


def find_connectors(mesh):
    sl = Slicer(mesh)
    pins = pin_connectors(mesh, sl)
    if pins:
        return pins
    conns = []
    for axis in range(3):
        lo, hi = float(mesh.bounds[0][axis]), float(mesh.bounds[1][axis])
        conns += shaft_connectors(sl, axis, lo, hi)
        conns += pin_socket_connectors(sl, mesh, axis, lo, hi)
    conns += pattern_connectors(conns)
    mark_free_bodies(mesh, conns)
    return conns


def same_order(conns, ref):
    """conns reordered to follow the matching connectors of ref (same type, gender, stop, spot
    and axis); the rest after them in their own order. Pattern members are renumbered."""
    def same(a, b):
        return (a["type"] == b["type"] and a["gender"] == b["gender"] and a.get("stop") == b.get("stop")
                and np.linalg.norm(np.asarray(a["pos"], float) - np.asarray(b["pos"], float)) < 0.05
                and float(np.dot(a["axis"], b["axis"])) > 0.999)

    order, taken = [], set()
    for r in ref:
        for i, c in enumerate(conns):
            if i not in taken and same(c, r):
                order.append(i)
                taken.add(i)
                break
    order += [i for i in range(len(conns)) if i not in taken]
    new_of = {old: new for new, old in enumerate(order)}
    out = []
    for i in order:
        c = dict(conns[i])
        if "members" in c:
            pairs = sorted(zip((new_of[m] for m in c["members"]), range(len(c["members"]))))
            if "points" in c and len(c["points"]) == len(c["members"]):
                c["points"] = np.asarray(c["points"])[[k for _, k in pairs]]
            c["members"] = [m for m, _ in pairs]
        out.append(c)
    return out


def bodies_data():
    """data/bodies.json (written by bodies.py), or {} when it has not been run."""
    if not os.path.exists(BODIES):
        return {}
    return json.load(open(BODIES)).get("parts", {})


def build_mesh_path(pid, bodies=None):
    """The build mesh (supports removed) of a part, or None when the print file is the mesh."""
    b = (bodies if bodies is not None else bodies_data()).get(pid)
    if not b or not b.get("mesh"):
        return None
    p = os.path.join(WEBAPP, "public", b["mesh"].lstrip("/"))
    return p if os.path.exists(p) else None


def support_boxes(pid, bodies=None):
    b = (bodies if bodies is not None else bodies_data()).get(pid) or {}
    return [x["bbox"] for x in b.get("bodies", []) if x["class"] == "support"]


def detect_part(path):
    pid = os.path.basename(path).split("_")[0]
    bodies = bodies_data()
    build = build_mesh_path(pid, bodies)
    st = os.stat(path)
    cache = os.path.join(CACHE_DIR, f"{os.path.basename(path)}.json")
    sig = [VERSION, st.st_size, int(st.st_mtime)]
    if build:
        bst = os.stat(build)
        sig += [bst.st_size, int(bst.st_mtime)]
    if os.path.exists(cache):
        try:
            c = json.load(open(cache))
            if c.get("sig") == sig:
                return c["part"]
        except Exception:
            pass
    t0 = time.time()
    # detection runs on the build mesh (supports removed) when there is one: a support can
    # block a socket's open end or fill a cavity, and the build tool shows and collides the
    # build mesh. `file` stays the print STL (what a user downloads and prints).
    mesh = trimesh.load(build or path)
    conns = find_connectors(mesh)
    if build:
        # keep the connector ids the print file gives (section loops come in another order
        # once the supports are gone, which would renumber the same connectors)
        conns = same_order(conns, find_connectors(trimesh.load(path)))
    notes = []
    if not mesh.is_watertight:
        notes.append("mesh is not watertight; sections may miss loops")
    part = {
        "id": pid,
        "file": f"/catalog/parts/{os.path.basename(path)}",
        "bbox": [np.round(mesh.bounds[0], 3).tolist(), np.round(mesh.bounds[1], 3).tolist()],
        "triangles": int(len(mesh.faces)),
        "connectors": [],
        "notes": notes,
    }
    if build:
        part["mesh"] = f"/catalog/build/{os.path.basename(build)}"
        # a connector inside a removed support would mean the support was functional
        for box in support_boxes(pid, bodies):
            lo, hi = np.array(box[0]) - 0.05, np.array(box[1]) + 0.05
            for c in conns:
                pts = [np.asarray(c["pos"], dtype=float)] + [np.asarray(q, dtype=float) for q in c.get("points", [])]
                for q in pts:
                    if np.all(q >= lo) and np.all(q <= hi):
                        raise SystemExit(f"detect.py: {pid}: connector {c['type']} at {np.round(q, 3).tolist()} lies inside "
                                         f"a removed print support {box}; review print-supports.json")
    for i, c in enumerate(conns):
        o = {"id": f"c{i}"}
        for k, v in c.items():
            if k.startswith("_"):
                continue
            if k == "members":
                o[k] = [f"c{j}" for j in v]
            elif isinstance(v, np.ndarray):
                o[k] = np.round(v, 3).tolist()
            else:
                o[k] = v
        part["connectors"].append(o)
    part["seconds"] = round(time.time() - t0, 1)
    os.makedirs(CACHE_DIR, exist_ok=True)
    json.dump({"sig": sig, "part": part}, open(cache, "w"))
    return part


def stl_files():
    import glob

    out = {}
    for f in sorted(glob.glob(os.path.join(STL_DIR, "*.stl")), key=lambda p: (len(os.path.basename(p)), p)):
        out.setdefault(os.path.basename(f).split("_")[0], f)
    return out


def mesh_files():
    """id -> the mesh the build tool shows: the build mesh (supports removed) when there is
    one, else the print STL. Same part frame either way."""
    bodies = bodies_data()
    out = {}
    for pid, f in stl_files().items():
        out[pid] = build_mesh_path(pid, bodies) or f
    return out


HAND_TYPES = {"shaft5": "shaft5", "pin-short": "pin-short", "pin-long": "pin-long"}


def cross_check(parts):
    """Compare with the hand-written interfaces.json. Geometry wins; differences are reported,
    and a hand entry with no geometry behind it is kept as an unplaced note on the part."""
    if not os.path.exists(HAND):
        return []
    hand = json.load(open(HAND)).get("parts", {})
    diffs = []
    for pid, p in parts.items():
        found = {(c["type"], c["gender"]) for c in p["connectors"] if c["gender"] != "neutral"}
        listed = set()
        for iid, side in hand.get(pid, []):
            if iid in HAND_TYPES:
                for s in (["male", "female"] if side == "both" else [side]):
                    listed.add((HAND_TYPES[iid], s))
        for t in sorted(listed - found):
            diffs.append({"part": pid, "issue": f"interfaces.json lists {t[0]} ({t[1]}) but no such geometry was found"})
            p.setdefault("unplaced", []).append({"type": t[0], "gender": t[1], "method": "interfaces.json (hand data, no position)"})
        for t in sorted(found - listed):
            if pid in hand:
                diffs.append({"part": pid, "issue": f"geometry shows {t[0]} ({t[1]}), not listed in interfaces.json"})
    return diffs


def main():
    files = stl_files()
    only = [a for a in sys.argv[1:] if not a.startswith("-")]
    if only:
        files = {k: v for k, v in files.items() if k in only}
    t0 = time.time()
    with Pool(min(8, os.cpu_count() or 2)) as pool:
        results = pool.map(detect_part, list(files.values()))
    parts = {p["id"]: p for p in results}
    if only:
        for p in results:
            print(json.dumps(p, indent=1))
        return
    diffs = cross_check(parts)
    counts = {}
    doubtful = []
    for p in parts.values():
        for c in p["connectors"]:
            key = f"{c['type']} {c['gender']}"
            counts[key] = counts.get(key, 0) + 1
            if c["confidence"] != "ok":
                doubtful.append({"part": p["id"], "connector": c["id"], "type": c["type"], "note": c.get("note", "")})
    none = sorted(pid for pid, p in parts.items() if not p["connectors"])
    out = {
        "version": 1,
        "about": "Generated by scripts/connectors/detect.py from the part STLs. Do not edit by hand; run the script again.",
        "units": "mm, part STL frame",
        "types": {
            "shaft5": {"name": "5:1 drive shaft", "mates": "male with female; flange stop on an open end, tip on a floor",
                       "clearRadius": 9.0, "tipPlay": SHAFT_TIP_PLAY},
            "pin-short": {"name": "Short pin", "mates": "male with female", "clearRadius": 4.2},
            "pin-long": {"name": "Long pin", "mates": "male with female", "clearRadius": 4.6},
            "pin-short-pattern": {"name": "Short pin pattern", "mates": "pattern with a congruent pattern", "clearRadius": 4.2, "pin": "PS56"},
            "pin-long-pattern": {"name": "Long pin pattern", "mates": "pattern with a congruent pattern", "clearRadius": 4.6, "pin": "PL71"},
        },
        "parts": {k: parts[k] for k in sorted(parts)},
        "report": {"counts": counts, "doubtful": doubtful, "noConnectors": none, "handDataDifferences": diffs},
    }
    for p in out["parts"].values():
        p.pop("seconds", None)
    json.dump(out, open(OUT, "w"), indent=1)
    print(f"{len(parts)} parts in {time.time() - t0:.0f}s -> {os.path.relpath(OUT, WEBAPP)}")
    for k in sorted(counts):
        print(f"  {k:28s} {counts[k]}")
    print(f"  parts with no connectors ({len(none)}): {' '.join(none)}")
    print(f"  doubtful connectors: {len(doubtful)}")
    for d in doubtful:
        print(f"    {d['part']} {d['connector']} {d['type']}: {d['note']}")
    print(f"  differences from interfaces.json: {len(diffs)}")
    for d in diffs:
        print(f"    {d['part']}: {d['issue']}")


if __name__ == "__main__":
    main()
