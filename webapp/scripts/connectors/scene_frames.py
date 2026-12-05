"""Line the print STLs up with the official assembly scenes.

The scenes in public/scenes place the GLB part models (SolidWorks part frames).
The STLs in public/catalog/parts are the same solids in their print frames, which
are often turned or shifted. For each part this finds the rigid move from the STL
frame to the GLB frame (one of the 24 axis-aligned turns plus a shift), so a scene
placement can be rewritten for the STL. The result is cached in
scripts/connectors/.cache/frames.json keyed by file sizes and times.
"""
import glob
import itertools
import json
import os

import numpy as np
import trimesh

from glb import load_glb

HERE = os.path.dirname(os.path.abspath(__file__))
WEBAPP = os.path.dirname(os.path.dirname(HERE))
STL_DIR = os.path.join(WEBAPP, "public", "catalog", "parts")
GLB_DIR = os.path.join(WEBAPP, "public", "parts")
SCENE_DIR = os.path.join(WEBAPP, "public", "scenes")
CACHE = os.path.join(HERE, ".cache", "frames.json")

# Display-only models in the scenes and the printed part that stands for them.
# The printed core is one print-in-place file holding the ring, planets and sun,
# so the display sun and planets have no part of their own.
DISPLAY_STANDINS = {
    "planetary_stage_core_mock_display": "PGC5MT",
    "planetary_stage_core_mock_display_outer": "PGC5OT",
    "planetary_stage_core_mock_display-sun": None,
    "planetary_gear_stage_core_bearing_5_tol_15_gear_mesh_planet3": None,
}


def stl_files():
    """id -> path. One file per ID: the shortest name wins (PS56_pin over PS56_pin_6),
    the same rule the catalogue uses."""
    out = {}
    for f in sorted(glob.glob(os.path.join(STL_DIR, "*.stl")), key=lambda p: (len(os.path.basename(p)), p)):
        pid = os.path.basename(f).split("_")[0]
        out.setdefault(pid, f)
    return out


def _rots24():
    out = []
    for p in itertools.permutations(range(3)):
        for s in itertools.product([1, -1], repeat=3):
            R = np.zeros((3, 3))
            for i in range(3):
                R[i, p[i]] = s[i]
            if np.linalg.det(R) > 0:
                out.append(R)
    return out


R24 = _rots24()


def register(stl, glb, n=400, loose=False):
    """Candidate fits with glb ~= R @ stl + t, best first: [(R, t, mean_mm, p95_mm)]."""
    np.random.seed(1)
    # a stand-in holds more than the display model does (the printed core also has
    # the planets and sun), so measure from the display model to the print instead
    ps = glb.sample(n) if loose else stl.sample(n)
    cs = stl.bounds.mean(0)
    cg = glb.bounds.mean(0)
    cands = []
    for R in R24:
        ext = np.abs(R) @ (stl.bounds[1] - stl.bounds[0])
        if np.abs(ext - (glb.bounds[1] - glb.bounds[0])).max() > (3.0 if loose else 1.0):
            continue
        t = cg - R @ cs
        if loose:
            _, d, _ = trimesh.proximity.closest_point(stl, (ps - t) @ R)
        else:
            _, d, _ = trimesh.proximity.closest_point(glb, ps @ R.T + t)
        cands.append((R, t, float(np.mean(d)), float(np.percentile(d, 95)), float(np.trace(R))))
    # best score first; among equal scores the turn closest to "no turn"
    cands.sort(key=lambda c: (round(c[2], 3), -c[4]))
    return [c[:4] for c in cands]


def _socket_out_dir(mesh):
    """Direction (unit vector) out of the open end of a mesh's 5:1 shaft socket, or None."""
    import detect

    sl = detect.Slicer(mesh)
    for axis in range(3):
        for c in detect.shaft_connectors(sl, axis, float(mesh.bounds[0][axis]), float(mesh.bounds[1][axis])):
            if c["gender"] == "female" and c["stop"] == "open":
                return np.array(c["axis"], dtype=float)
    return None


def _display_sun_dir():
    """Which way the display sun's socket opens, in the display core's frame. The printed
    core holds its own sun, so this picks between the fits a square core allows."""
    sun = "planetary_stage_core_mock_display-sun"
    path = os.path.join(GLB_DIR, sun + ".glb")
    if not os.path.exists(path):
        return {}
    d = _socket_out_dir(load_glb(path))
    if d is None:
        return {}
    out = {}
    for sc in sorted(glob.glob(os.path.join(SCENE_DIR, "cfg_*.json"))):
        parts = [p for p in json.load(open(sc)).get("parts", []) if "src" in p]
        suns = [p for p in parts if p["src"].replace(".SLDPRT", "") == sun]
        for p in parts:
            stem = p["src"].replace(".SLDPRT", "")
            if DISPLAY_STANDINS.get(stem) and stem not in out:
                M = scene_matrix(p["transform"])
                near = [s for s in suns if s.get("kin", {}).get("stage") == p.get("kin", {}).get("stage")]
                if near:
                    S = scene_matrix(near[0]["transform"])
                    out[stem] = np.linalg.inv(M)[:3, :3] @ S[:3, :3] @ d
    return out


def frames(verbose=False):
    """stem (GLB name without .glb) -> {id, M (4x4 STL->GLB frame), mean, p95}"""
    stls = stl_files()
    sig = {"_version": 5}
    for g in sorted(glob.glob(os.path.join(GLB_DIR, "*.glb"))):
        st = os.stat(g)
        sig[os.path.basename(g)] = [st.st_size, int(st.st_mtime)]
    for pid, f in stls.items():
        st = os.stat(f)
        sig[os.path.basename(f)] = [st.st_size, int(st.st_mtime)]
    if os.path.exists(CACHE):
        c = json.load(open(CACHE))
        if c.get("sig") == sig:
            return c["frames"]
    out = {}
    sun_dir = _display_sun_dir()
    for g in sorted(glob.glob(os.path.join(GLB_DIR, "*.glb"))):
        stem = os.path.basename(g)[:-4]
        if stem in DISPLAY_STANDINS:
            pid = DISPLAY_STANDINS[stem]
            loose = True
        else:
            pid = stem.split("_")[0]
            loose = False
        if not pid or pid not in stls:
            continue
        stl = trimesh.load(stls[pid])
        cands = register(stl, load_glb(g), loose=loose)
        if not cands:
            if verbose:
                print(f"  {stem}: no fit")
            continue
        r = cands[0]
        note = ""
        if loose and stem in sun_dir:
            own = _socket_out_dir(stl)
            if own is not None:
                for c in cands:
                    if c[2] <= cands[0][2] + 0.3 and float(np.dot(c[0] @ own, sun_dir[stem])) > 0.9:
                        r = c
                        note = " (turned to match the display sun)" if c is not cands[0] else ""
                        break
        M = np.eye(4)
        M[:3, :3] = r[0]
        M[:3, 3] = r[1]
        out[stem] = {"id": pid, "M": M.tolist(), "mean": round(r[2], 4), "p95": round(r[3], 4), "standin": loose}
        if verbose:
            print(f"  {stem[:44]:44s} -> {pid:7s} mean {r[2]:.3f} p95 {r[3]:.3f} mm{note}")
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    json.dump({"sig": sig, "frames": out}, open(CACHE, "w"))
    return out


def scene_matrix(a):
    """Scene transform ([r0..r8, x, y, z], metres, row-vector rotation) -> 4x4 in mm."""
    M = np.eye(4)
    M[:3, :3] = np.array(a[:9], dtype=float).reshape(3, 3).T
    M[:3, 3] = np.array(a[9:12], dtype=float) * 1000.0
    return M


def scene_parts(path, fr=None):
    """Parts of one scene as [(part id, 4x4 STL frame -> assembly frame, mm)]."""
    fr = fr or frames()
    d = json.load(open(path))
    out = []
    skipped = []
    for p in d.get("parts", []):
        if "src" not in p or "transform" not in p:
            continue
        stem = p["src"].replace(".SLDPRT", "")
        f = fr.get(stem)
        if not f:
            skipped.append(stem)
            continue
        out.append((f["id"], scene_matrix(p["transform"]) @ np.array(f["M"])))
    return out, skipped


def scene_parts_kin(path, fr=None):
    """Like scene_parts, with each part's role and stage, and the stage axes (mm)."""
    fr = fr or frames()
    d = json.load(open(path))
    out = []
    for p in d.get("parts", []):
        if "src" not in p or "transform" not in p:
            continue
        f = fr.get(p["src"].replace(".SLDPRT", ""))
        if not f:
            continue
        kin = p.get("kin") or {}
        out.append({"id": f["id"], "M": scene_matrix(p["transform"]) @ np.array(f["M"]),
                    "role": kin.get("role", "static"), "stage": kin.get("stage", 0), "standin": f.get("standin", False)})
    axes = []
    for st in d.get("kinematics", {}).get("stages", []):
        ax = st.get("axis") or {"origin": [0, 0, 0], "dir": [0, 0, 1]}
        axes.append((np.array(ax["origin"], dtype=float) * 1000.0, np.array(ax["dir"], dtype=float)))
    return out, axes


if __name__ == "__main__":
    import warnings

    warnings.filterwarnings("ignore")
    frames(verbose=True)
