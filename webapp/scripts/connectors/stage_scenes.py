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


# The Omnibox Core is sold on its own and is the middle of the Omnibox Module: its scene is cut out of
# the module's (cfg_omnibox_module, the SolidWorks omnibox_v2_cranks assembly).
OMNI_CORE = {"BCF", "BG20D", "BG15D", "BGS15", "BSP15", "BDS15", "BDS15C", "PCP2", "PCP1"}


def derive_omnibox_core(fr=None):
    """Write data/derived-scenes/cfg_omnibox_core.json from cfg_omnibox_module.json: the cube frame,
    its bevel gears, sleeves, spacers and shafts, and the three port cranks (the crank shaft each
    BDS15C sits in, with the sleeve and handle nearest it) with the pins that join them to the cube.
    Stage 0 is the top port's crank, the one a person turns; rates are per turn of it."""
    from build_modules import CONNECTORS, mate_error, POS_TOL, world_connectors

    fr = fr or frames()
    cdata = json.load(open(CONNECTORS))
    play = cdata["types"]["shaft5"]["tipPlay"]
    src = "cfg_omnibox_module.json"
    path = os.path.join(SCENE_DIR, src)
    if not os.path.exists(path):
        return None
    d = json.load(open(path))
    rows = []
    for k, p in enumerate(d["parts"]):
        pid = _pid(fr, p)
        M = scene_matrix(p["transform"]) @ np.array(fr[p["src"].replace(".SLDPRT", "")]["M"]) if pid else None
        rows.append((k, p, pid, M))
    conns = {k: world_connectors(pid, M, cdata) for k, p, pid, M in rows if pid}

    def held_by(k):
        out = set()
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
                out.add(best[1])
        return out

    keep = {k for k, p, pid, M in rows if pid in OMNI_CORE}
    centre = {k: M[:3, 3] for k, p, pid, M in rows if pid}
    for k, p, pid, M in rows:
        if pid != "BDS15C":
            continue
        cs = [j for j in held_by(k) if rows[j][2] == "CS5"]
        if len(cs) != 1:
            raise SystemExit(f"{src}: a BDS15C sits in {len(cs)} crank shafts")
        keep.add(cs[0])
        st = (rows[cs[0]][1].get("kin") or {}).get("stage")
        for want in ("CSS", "CH2"):
            # the sleeve and handle the export gives the crank shaft's stage, else the nearest
            pool = [j for j, q, qid, _ in rows if qid == want and j not in keep]
            same = [j for j in pool if (rows[j][1].get("kin") or {}).get("stage") == st]
            near = min(same or pool, key=lambda j: float(np.linalg.norm(centre[j] - centre[cs[0]])))
            keep.add(near)
    pins = set()
    for k, p, pid, M in rows:
        if pid and pid[:2] in ("PS", "PL") and pid[2:3].isdigit():
            h = held_by(k)
            if h and h <= keep:
                pins.add(k)
    keep |= pins
    stages = d["kinematics"]["stages"]
    # the stages a 15-tooth bevel port turns about, the top one (+Z) first, then the 20-tooth gears
    port_of = {}
    for k in keep:
        p, pid = rows[k][1], rows[k][2]
        if pid == "BG15D":
            port_of[p["kin"]["stage"]] = stages[p["kin"]["stage"]]
    ports = sorted(port_of, key=lambda s: (-stages[s]["axis"]["dir"][2], s))
    rate_of = lambda st, role: st["rates"][role]
    top = ports[0]
    scale = 1.0 / rate_of(stages[top], "sun")
    new_stages, remap = [], {}
    for s in ports:
        remap[s] = len(new_stages)
        new_stages.append({"axis": stages[s]["axis"], "rates": {"sun": 0.0, "carrier": rate_of(stages[s], "sun") * scale, "planet": 0.0, "ring": 0.0}})
    parts = []
    for k in sorted(keep):
        p = json.loads(json.dumps(rows[k][1]))
        kin = p.get("kin") or {"role": "static", "stage": 0}
        if rows[k][2] == "BG20D":
            st = stages[kin["stage"]]
            new_stages.append({"axis": st["axis"], "rates": {"sun": 0.0, "carrier": rate_of(st, kin["role"]) * scale, "planet": 0.0, "ring": 0.0}})
            p["kin"] = {"role": "carrier", "stage": len(new_stages) - 1}
        elif kin["role"] != "static":
            if kin["stage"] not in remap:
                raise SystemExit(f"{src}: {p['src']} turns on stage {kin['stage']}, which is not a bevel port")
            p["kin"] = {"role": "carrier", "stage": remap[kin["stage"]]}
        else:
            p["kin"] = {"role": "static", "stage": 0}
        parts.append(p)
    out = {
        "name": "omnibox_core",
        "drive": "carrier",
        "direction": 1,
        "parts": parts,
        "kinematics": {"stages": new_stages},
        "_derived": f"Omnibox Core, generated from {src} by scripts/connectors/stage_scenes.py (cube frame, bevel train, "
                    "the three port cranks and their pins; poses unchanged); not a SolidWorks export",
        "_note": "Rates per turn of the top port crank: each 15-tooth bevel 1 about its port's outward axis, each 20-tooth "
                 "gear 3/4 about the stack axis.",
    }
    os.makedirs(DERIVED_DIR, exist_ok=True)
    path = os.path.join(DERIVED_DIR, "cfg_omnibox_core.json")
    with open(path, "w") as f:
        json.dump(out, f, indent=1)
    return path


def derive_all(fr=None):
    out = [derive(n, fr) for n in (2, 3)]
    core = derive_omnibox_core(fr)
    return out + ([core] if core else [])


if __name__ == "__main__":
    import warnings

    warnings.filterwarnings("ignore")
    for p in derive_all():
        print(os.path.relpath(p, WEBAPP))
