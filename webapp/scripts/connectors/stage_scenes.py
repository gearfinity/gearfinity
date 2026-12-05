"""Scenes for the stages-only modules (2 and 3 stages), which have no SolidWorks export.

Gearfinity sells the planetary stages on their own as 1, 2 and 3 stage stacks. The 1-stage
stack is cfg_planetary_stage_single. The 2- and 3-stage stacks are written here from the crank
scenes of the same size, taking out everything that belongs to the cranks and their housing:

- both cranks (CP, CSS, CS5, CH1/CH2 and the pin inside each crank handle), and the input
  shaft at the fast end (DS5IL), which only exists to lock into the crank;
- the gearbox cover (GC1/GC2/GC3) and the carry handle (HP*, H and its pin): the cover is held
  only by the two crank plates, so without them nothing holds it;
- the lockable output shaft DS5OL, keeping the plain DS5O the scene places in the same spot.

What ends the stack is then the same as on the single stage: a stage cover at each end, the
DS5O output shaft out of the slow end, and the open sun socket at the fast end. Every part keeps
the exact pose the crank scene gives it. Written to data/derived-scenes/ (public/scenes is
synced from the pipeline and is left alone).
"""
import json
import os

import numpy as np

from scene_frames import SCENE_DIR, WEBAPP, frames, scene_matrix

DERIVED_DIR = os.path.join(WEBAPP, "data", "derived-scenes")

CRANK_ONLY = {"CP", "CSS", "CS5", "CH1", "CH2", "DS5IL", "DS5OL", "GC1", "GC2", "GC3", "HP1", "HP2", "HP3", "H"}


def _pid(fr, part):
    f = fr.get(part["src"].replace(".SLDPRT", "")) if "src" in part else None
    return f["id"] if f else None


def derive(n, fr=None):
    """Write data/derived-scenes/cfg_stages_<n>-stage.json from cfg_crank_<n>-stage.json."""
    from build_modules import CONNECTORS, mate_error, POS_TOL, world_connectors

    fr = fr or frames()
    cdata = json.load(open(CONNECTORS))
    play = cdata["types"]["shaft5"]["tipPlay"]
    src = f"cfg_crank_{n}-stage.json"
    d = json.load(open(os.path.join(SCENE_DIR, src)))
    rows = []
    for k, p in enumerate(d["parts"]):
        pid = _pid(fr, p)
        M = scene_matrix(p["transform"]) @ np.array(fr[p["src"].replace(".SLDPRT", "")]["M"]) if pid else None
        rows.append((k, p, pid, M))
    drop = {k for k, p, pid, M in rows if pid in CRANK_ONLY}
    # long pins: kept only when they join two parts that stay (the carrier pins); the pin in each
    # crank handle and the one in the handle plate go with their parts
    conns = {k: world_connectors(pid, M, cdata) for k, p, pid, M in rows if pid}
    for k, p, pid, M in rows:
        if not pid or not pid.startswith("PL"):
            continue
        held = set()
        for a in conns[k]:
            if a["gender"] != "male":
                continue
            best = None
            for j, b_list in conns.items():
                if j == k:
                    continue
                for b in b_list:
                    e = mate_error(a, b, play)
                    if e is not None and e <= POS_TOL and (best is None or e < best[0]):
                        best = (e, j)
            if best:
                held.add(best[1])
        if not held or held & drop:
            drop.add(k)
    parts = [p for k, p, pid, M in rows if k not in drop]
    out = {
        "name": f"stages_{n}-stage",
        "drive": d.get("drive"),
        "direction": d.get("direction"),
        "parts": parts,
        "kinematics": d.get("kinematics"),
        "_derived": f"stages only, generated from {src} by scripts/connectors/stage_scenes.py (crank, gearbox "
                    "cover and carry handle taken out); not a SolidWorks export",
    }
    os.makedirs(DERIVED_DIR, exist_ok=True)
    path = os.path.join(DERIVED_DIR, f"cfg_stages_{n}-stage.json")
    with open(path, "w") as f:
        json.dump(out, f, indent=1)
    return path


def derive_all(fr=None):
    return [derive(n, fr) for n in (2, 3)]


if __name__ == "__main__":
    import warnings

    warnings.filterwarnings("ignore")
    for p in derive_all():
        print(os.path.relpath(p, WEBAPP))
