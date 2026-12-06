"""The Gearfinity library of the build tool: data/assemblies.json.

Every entry is generated from an official scene (or a stages-only scene written by
stage_scenes.py); nothing is placed by hand. Each entry is a BuildDoc (lib/doc.ts) with
gf "assembly": parts with 12-number matrices in the scene frame (mm, Z up) and a tree.

How an entry is cut out of its scene:

1. Selectors claim the non-pin parts, in list order, first match wins. A selector is a
   "kind" (crank, fan, stage, handle, cover, carrier) that knows which parts it takes.
2. Pins follow what they hold: every pin is given to the deepest sub-assembly holding all
   the parts its ends sit in (measured with mate_error). A cover takes every pin with an
   end in it ("a cover with its pins"). A pin joining two different sub-assemblies stays
   with their common parent, which may be the top level.
3. Parts nothing claims stay at the top level of a module (the gearbox cover, for one).
   A group or building block keeps only what it claims.
4. Hard checks: every scene part is used exactly once in a module; every sub-assembly has
   the part counts of the group it copies (or its own "expect"); nothing is empty.
"""
import json
import math
import os
from collections import Counter

import numpy as np

from scene_frames import SCENE_DIR, WEBAPP, scene_parts_kin
from stage_scenes import DERIVED_DIR

OUT = os.path.join(WEBAPP, "data", "assemblies.json")
RUN_OUT = os.path.join(WEBAPP, "data", "run-expected.json")

STAGE_IDS = ("PGC", "PCB5", "PCT5", "PGSB62", "PSC")
CRANK_IDS = ("CP", "CSS", "CH2", "CH1")
# the Omnibox Core: cube frame and bevel train; its port cranks are claimed with it
OMNI_IDS = ("BCF", "BG20D", "BG15D", "BGS15", "BSP15", "BDS15")
PORT_PLATES = ("PCP2", "PCP1")
FAN_IDS = ("FC", "FF", "RB-2")


def is_pin(pid):
    return pid[:2] in ("PS", "PL") and pid[2:3].isdigit()


def scene_path(name):
    p = os.path.join(SCENE_DIR, name + ".json")
    return p if os.path.exists(p) else os.path.join(DERIVED_DIR, name + ".json")


def centre(p, cdata):
    box = np.array(cdata["parts"][p["id"]]["bbox"])
    return p["M"][:3, :3] @ box.mean(0) + p["M"][:3, 3]


# ---- what each kind of selector claims -------------------------------------------------
# Each returns (parts it claims as a node, inner shape). A node is
# {"name", "src", "parts": [indexes], "subs": [nodes], "touch": bool}.

def _nearest(parts, free, ids, at, cdata):
    """Of the free parts with one of these ids, the nearest of each id to point `at`."""
    out = []
    for pid in ids:
        best = None
        for i in free:
            if parts[i]["id"] == pid:
                d = float(np.linalg.norm(centre(parts[i], cdata) - at))
                if best is None or d < best[0]:
                    best = (d, i)
        if best:
            out.append(best[1])
    return out


def _shaft_into(parts, free, anchor, mates):
    """The free drive shaft whose end sits in the anchor part."""
    for i in free:
        if parts[i]["id"].startswith("DS5") and anchor in mates.get(i, set()):
            return i
    return None


def claim(sel, parts, free, mates, cdata):
    kind = sel["kind"]
    if kind in ("crank", "crank-drive"):
        # the crank shaft turning with the carrier is the slow end, with the sun the fast end
        role = "carrier" if sel["end"] == "slow" else "sun"
        cs = [i for i in free if parts[i]["id"] == "CS5" and parts[i]["role"] == role]
        if not cs:
            return None
        a = cs[0]
        crank = [a] + _nearest(parts, free - {a}, CRANK_IDS, centre(parts[a], cdata), cdata)
        if kind == "crank":
            return {"name": sel["name"], "src": "crank", "parts": crank, "subs": []}
        shaft = _shaft_into(parts, free - set(crank), a, mates)
        inner = {"name": "Crank", "src": "crank", "parts": crank, "subs": []}
        if sel.get("inner_expect"):
            inner["expect"] = sel["inner_expect"]
        return {"name": sel["name"], "src": "crank-drive", "parts": [shaft] if shaft is not None else [], "subs": [inner]}
    if kind in ("fan", "fan-drive"):
        fp = [i for i in free if parts[i]["id"].startswith("FP5")]
        if not fp:
            return None
        a = fp[0]
        fan = [a] + _nearest(parts, free - {a}, FAN_IDS, centre(parts[a], cdata), cdata)
        if kind == "fan":
            return {"name": sel["name"], "src": "fan", "parts": fan, "subs": []}
        shaft = _shaft_into(parts, free - set(fan), a, mates)
        inner = {"name": "Fan", "src": "fan", "parts": fan, "subs": []}
        return {"name": sel["name"], "src": "fan-drive", "parts": [shaft] if shaft is not None else [], "subs": [inner]}
    if kind == "handle":
        hp = [i for i in free if parts[i]["id"].startswith("HP") or parts[i]["id"] == "H"]
        return {"name": sel["name"], "src": "carry-handle", "parts": hp, "subs": []} if hp else None
    if kind in ("stage", "carrier", "cover"):
        st = sel.get("stage", 0)
        mine = [i for i in free if parts[i]["stage"] == st and parts[i]["id"].startswith(STAGE_IDS)]
        carrier = [i for i in mine if parts[i]["id"] in ("PCB5", "PCT5", "PGSB62")]
        covers = sorted((i for i in mine if parts[i]["id"] == "PSC"), key=lambda i: centre(parts[i], cdata)[2])
        if kind == "carrier":
            return {"name": sel["name"], "src": "planet-carrier", "parts": carrier, "subs": []} if carrier else None
        if kind == "cover":
            return {"name": sel["name"], "src": "stage-cover", "parts": covers[:1], "subs": [], "touch": True} if covers else None
        rest = [i for i in mine if i not in carrier and i not in covers]
        # the output shaft of this stage: the one standing in its carrier top
        top = [i for i in carrier if parts[i]["id"] == "PCT5"]
        if top:
            s = _shaft_into(parts, free - set(mine), top[0], mates)
            if s is not None and parts[s]["id"] == "DS5O":
                rest.append(s)
        subs = [{"name": "Planet carrier", "src": "planet-carrier", "parts": carrier, "subs": []}]
        subs += [{"name": "Cover", "src": "stage-cover", "parts": [c], "subs": [], "touch": True} for c in covers]
        return {"name": sel["name"], "src": "planetary-stage", "parts": rest, "subs": subs}
    if kind in ("omnibox-core", "port-crank"):
        # a port crank: the crank shaft a BDS15C sits in, that shaft, and the sleeve, handle and port
        # plate nearest it. The top port's (PCP2) first, then the side ports' (PCP1)
        cranks = []
        for s in [i for i in free if parts[i]["id"] == "BDS15C"]:
            cs = [j for j in mates.get(s, set()) if j in free and parts[j]["id"] == "CS5"]
            if len(cs) != 1:
                continue
            at = centre(parts[cs[0]], cdata)
            rest = free - {s, cs[0]}
            # the sleeve and handle on the crank shaft's stage (the scene tags each port), else the nearest
            same = {i for i in rest if parts[i]["stage"] == parts[cs[0]]["stage"]}
            got = []
            for want in ("CSS", "CH2"):
                got += _nearest(parts, same if any(parts[i]["id"] == want for i in same) else rest, (want,), at, cdata)
            plate = _nearest(parts, rest - set(got), PORT_PLATES, at, cdata)
            plate = min(plate, key=lambda i: float(np.linalg.norm(centre(parts[i], cdata) - at))) if plate else None
            node = {"name": "", "src": "port-crank", "parts": [s, cs[0]] + got + ([plate] if plate is not None else []), "subs": [],
                    "touch": True}
            cranks.append((0 if plate is not None and parts[plate]["id"] == "PCP2" else 1, len(cranks), node))
        cranks.sort(key=lambda c: c[:2])
        for top, _, node in cranks:
            node["name"] = "Port crank, top" if top == 0 else "Port crank, side"
            if top:
                node["expect"] = PORT_CRANK_SIDE
        if kind == "port-crank":
            if not cranks:
                return None
            node = cranks[0][2]
            node["name"] = sel["name"]
            return node
        taken = set(i for _, _, n in cranks for i in n["parts"])
        mine = [i for i in free if parts[i]["id"] in OMNI_IDS and i not in taken]
        if not mine:
            return None
        return {"name": sel["name"], "src": "omnibox-core", "parts": mine, "subs": [n for _, _, n in cranks]}
    raise ValueError(f"unknown selector kind {kind}")


# ---- building one entry -----------------------------------------------------------------

def pin_mates(parts, cdata):
    """index -> set of part indexes its male ends sit in (any part, shafts included)."""
    from build_modules import POS_TOL, mate_error, world_connectors

    play = cdata["types"]["shaft5"]["tipPlay"]
    W = [world_connectors(p["id"], p["M"], cdata) for p in parts]
    out = {}
    for i, p in enumerate(parts):
        held = set()
        for a in W[i]:
            if a["gender"] != "male":
                continue
            best = None
            for j in range(len(parts)):
                if j == i:
                    continue
                for b in W[j]:
                    e = mate_error(a, b, play)
                    if e is not None and e <= POS_TOL and (best is None or e < best[0]):
                        best = (e, j)
            if best:
                held.add(best[1])
        out[i] = held
    return out


def walk(node, path=()):
    yield node, path
    for s in node["subs"]:
        yield from walk(s, path + (id(node),))


def leaves(node):
    out = list(node["parts"])
    for s in node["subs"]:
        out += leaves(s)
    return out


def counts(parts, node):
    return Counter(parts[i]["id"] for i in leaves(node))


def build_entry(spec, cdata, fr, shapes):
    from build_modules import align_gear_phase, spin_sets

    parts, axes = scene_parts_kin(scene_path(spec["scene"]), fr)
    scene = json.load(open(scene_path(spec["scene"])))
    derived = scene.get("_derived")
    # a scene that lists both output shaft variants in one spot: keep the one this entry wants
    want = spec.get("shaft", "DS5OL")
    drop = set()
    for i, p in enumerate(parts):
        if p["id"] in ("DS5O", "DS5OL"):
            for j, q in enumerate(parts):
                if j != i and q["id"] in ("DS5O", "DS5OL") and q["id"] != p["id"] and np.allclose(p["M"][:3, 3], q["M"][:3, 3], atol=0.05):
                    if p["id"] != want:
                        drop.add(i)
    parts = [p for i, p in enumerate(parts) if i not in drop]
    for p in parts:
        p["sceneRole"] = p["role"]  # before a crank sleeve is given its shaft's role below
    mates = pin_mates(parts, cdata)
    free = {i for i, p in enumerate(parts) if not is_pin(p["id"])}
    root = {"name": spec["name"], "src": spec["id"], "parts": [], "subs": []}
    for sel in spec["subs"]:
        node = claim(sel, parts, free, mates, cdata)
        if node is None or not leaves(node):
            raise SystemExit(f"{spec['id']}: selector {sel} found nothing")
        if sel.get("expect"):
            node["expect"] = sel["expect"]
        free -= set(leaves(node))
        if spec.get("flat"):
            root["parts"] += leaves(node)
        elif spec.get("inline"):
            root["parts"] += node["parts"]
            root["subs"] += node["subs"]
            for k in ("touch",):
                if node.get(k):
                    root[k] = True
        else:
            root["subs"].append(node)
    if spec["tier"] == "module":
        root["parts"] += sorted(free)
    # pins follow what they hold
    nodes = list(walk(root))
    owner = {}
    for n, path in nodes:
        for i in n["parts"]:
            owner[i] = (n, path)
    for i, p in enumerate(parts):
        if not is_pin(p["id"]):
            continue
        held = [j for j in mates[i] if j in owner]
        touch = [owner[j][0] for j in held if owner[j][0].get("touch")]
        if touch:
            touch[0]["parts"].append(i)
            continue
        if len(held) < len(mates[i]) and spec["tier"] != "module":
            continue  # it holds something this entry does not have
        if not held:
            if spec["tier"] == "module":
                root["parts"].append(i)
            continue
        # the deepest node on every held part's path
        chains = []
        for j in held:
            n, path = owner[j]
            chains.append(list(path) + [id(n)])
        common = chains[0]
        for c in chains[1:]:
            k = 0
            while k < len(common) and k < len(c) and common[k] == c[k]:
                k += 1
            common = common[:k]
        target = next(n for n, _ in nodes if id(n) == common[-1]) if common else root
        target["parts"].append(i)
    used = leaves(root)
    if len(used) != len(set(used)):
        raise SystemExit(f"{spec['id']}: a part is used twice")
    if spec["tier"] == "module" and sorted(used) != list(range(len(parts))):
        raise SystemExit(f"{spec['id']}: {len(parts) - len(used)} scene parts not placed")
    for n, _ in nodes:
        if not leaves(n):
            raise SystemExit(f"{spec['id']}: {n['name']} is empty")
    # each sub-assembly has the parts of the group it copies
    for n, _ in nodes:
        if n is root:
            continue
        got = counts(parts, n)
        exp = Counter(n["expect"]) if n.get("expect") else shapes.get(n["src"])
        if exp is not None and got != exp:
            raise SystemExit(f"{spec['id']}: {n['name']} has {dict(got)}, expected {dict(exp)} (as {n['src']})")
    if spec.get("parts"):
        if sum(counts(parts, root).values()) != spec["parts"]:
            raise SystemExit(f"{spec['id']}: {sum(counts(parts, root).values())} parts, expected {spec['parts']}")
    shapes[spec["id"]] = counts(parts, root)

    # gear phase and free turning, as for the groups. A crank's sleeve is keyed to its shaft,
    # so it turns with it when the carrier is turned to the printed gear phase
    for n, _ in nodes:
        if n["src"] == "crank":
            shaft = [i for i in n["parts"] if parts[i]["id"] == "CS5"]
            for i in n["parts"]:
                if shaft and parts[i]["id"] == "CSS":
                    parts[i]["role"] = parts[shaft[0]]["role"]
    sub = [parts[i] for i in used]
    notes = align_gear_phase(sub, axes)
    notes += fit_sleeves(sub, cdata)
    spinning = spin_sets(sub, axes)

    order = []
    tree_of = {}

    def emit(node):
        out = []
        for s in node["subs"]:
            out.append({"n": s["name"], "src": s["src"], "c": emit(s)})
        for i in sorted(node["parts"], key=lambda i: (parts[i]["id"], i)):
            order.append(i)
            out.append(len(order))
        return out

    tree = emit(root)
    doc_parts = []
    for u, i in enumerate(order, 1):
        p = parts[i]
        M = p["M"]
        m = [round(float(v), 6) for v in M[0, :3]] + [round(float(M[0, 3]), 4)]
        m += [round(float(v), 6) for v in M[1, :3]] + [round(float(M[1, 3]), 4)]
        m += [round(float(v), 6) for v in M[2, :3]] + [round(float(M[2, 3]), 4)]
        m = [0.0 if abs(v) < 1e-9 else v for v in m]
        row = {"u": u, "p": p["id"], "m": m, "g": 1}
        if id(p) in spinning:
            key, origin, direction = spinning[id(p)]
            inv = np.linalg.inv(M)
            o = inv[:3, :3] @ origin + inv[:3, 3]
            d = inv[:3, :3] @ direction
            d = d / np.linalg.norm(d)
            row["s"] = {"k": key, "o": [round(float(v), 4) for v in o], "d": [round(float(v), 6) for v in d]}
        doc_parts.append(row)
    if spinning:
        notes.append("turns freely on its axis: " + " ".join(sorted({p["id"] for p in sub if id(p) in spinning})))
    tree_names = [t["n"] for t in tree if isinstance(t, dict)]
    doc = {"gf": "assembly", "v": 1, "name": spec["name"], "blurb": spec["blurb"], "parts": doc_parts, "tree": tree}
    expected = None
    if spec["tier"] == "module":
        doc["run"], expected = run_hint(spec, scene, parts, order, axes)
    return {
        "id": spec["id"],
        "tier": spec["tier"],
        "derived": bool(derived),
        "source": os.path.basename(scene_path(spec["scene"])),
        "notes": notes,
        "top": tree_names,
        "doc": doc,
        "_expected": expected,
    }


def fit_sleeves(sub, cdata):
    """A crank sleeve (CSS) the scene poses at a turn where its crank shaft (CS5) cuts into it
    (the fan scenes do) is turned about the shaft until they fit, the least turn that does."""
    import trimesh

    import detect
    import fastinside
    from build_modules import _rot_about, world_connectors

    stls = detect.mesh_files()
    notes = []

    def placed(p):
        m = trimesh.load(stls[p["id"]])
        m.apply_transform(p["M"])
        return m

    def cut(shaft_pts, sleeve):
        lo, hi = sleeve.bounds  # only points in its bounding box can be inside it
        shaft_pts = shaft_pts[np.all((shaft_pts >= lo - 1e-6) & (shaft_pts <= hi + 1e-6), axis=1)]
        if len(shaft_pts) < 4:
            return 0
        ins = fastinside.inside(sleeve, shaft_pts)
        if ins.sum() < 4:
            return 0
        return int((np.abs(trimesh.proximity.signed_distance(sleeve, shaft_pts[ins])) > 0.45).sum())

    for q in [p for p in sub if p["id"] == "CSS"]:
        shafts = [p for p in sub if p["id"] == "CS5"]
        if not shafts:
            continue
        cs = min(shafts, key=lambda p: float(np.linalg.norm(p["M"][:3, 3] - q["M"][:3, 3])))
        np.random.seed(5)
        pts = placed(cs).sample(4000)
        sleeve0 = placed(q)
        if cut(pts, sleeve0) < 8:
            continue
        ax = next((c for c in world_connectors("CS5", cs["M"], cdata) if c["type"] == "shaft5"), None)
        if ax is None:
            continue
        origin, d = ax["pos"], ax["axis"] / np.linalg.norm(ax["axis"])
        best = None
        for deg in sorted(range(-180, 180), key=abs):
            R = _rot_about(origin, d, math.radians(deg))
            s = sleeve0.copy()
            s.apply_transform(R)
            if cut(pts, s) == 0:
                best = (deg, R)
                break
        if best:
            q["M"] = best[1] @ q["M"]
            notes.append(f"crank sleeve turned {best[0]} deg about its shaft: the scene poses the shaft cutting into it")
        else:
            notes.append("WARNING: crank sleeve still cut by its shaft")
    return notes


# ---- the library ------------------------------------------------------------------------
# Order matters twice: it is the tray order within a tier, and a group must come before
# any entry that copies its shape (its part counts are what the copies are checked against).

def _stages(n, first=1):
    return [{"kind": "stage", "stage": k, "name": f"Stage {k + 1}"} for k in range(first - 1, n)]


# crank and fan modules: the slow-end crank's DS5OL replaces the stage's own DS5O, so
# stage 1 of a crank or fan module has one part fewer than a planetary stage
STAGE_NO_SHAFT = {"PGC5MT": 1, "PCB5": 1, "PCT5": 1, "PGSB62": 3, "PSC": 2, "PL71": 6, "PS54": 8}
CORE_O = {"PGC5OT": 1, "PCB5": 1, "PCT5": 1, "PGSB62": 3, "PSC": 2, "DS5O": 1, "PL71": 6, "PS54": 8}
HANDLE = {n: {f"HP{n}": 1, "H": 2, "PL71": 1} for n in (1, 2, 3)}
FAST_CRANK = {"CP": 1, "CSS": 1, "CS5": 1, "CH2": 1, "PL71": 1, "DS5IL": 1}


def _crank_module(n):
    subs = [{"kind": "crank-drive", "end": "slow", "name": "Crank, slow end"}]
    for k in range(n):
        s = {"kind": "stage", "stage": k, "name": f"Stage {k + 1}"}
        if k == 0:
            s["expect"] = STAGE_NO_SHAFT
        elif n == 3 and k == 1:
            s["expect"] = CORE_O
        subs.append(s)
    subs.append({"kind": "crank-drive", "end": "fast", "name": "Crank, fast end", "expect": FAST_CRANK})
    subs.append({"kind": "handle", "name": "Carry handle", "expect": HANDLE[n]})
    return subs


def _fan_module(n):
    subs = [{"kind": "crank-drive", "end": "slow", "name": "Crank", "expect": {"CP": 1, "CSS": 1, "CS5": 1, "CH1": 1, "PL71": 1, "DS5OL": 1},
             "inner_expect": {"CP": 1, "CSS": 1, "CS5": 1, "CH1": 1, "PL71": 1}}]
    for k in range(n):
        s = {"kind": "stage", "stage": k, "name": f"Stage {k + 1}"}
        if k == 0:
            s["expect"] = STAGE_NO_SHAFT
        elif n == 3 and k == 1:
            s["expect"] = CORE_O
        subs.append(s)
    subs.append({"kind": "fan-drive", "name": "Fan drive"})
    subs.append({"kind": "handle", "name": "Carry handle", "expect": HANDLE[n]})
    return subs


def _stack(n):
    subs = []
    for k in range(n):
        s = {"kind": "stage", "stage": k, "name": f"Stage {k + 1}"}
        if n == 3 and k == 1:
            s["expect"] = CORE_O
        subs.append(s)
    return subs


ONE_COVER = {"PSC": 1, "PS54": 4}

# the omnibox: the side ports' cranks carry a PCP1 (5 pins) where the top one has a PCP2 (10).
# Each crank handle's PL71 is added by the scene prep (the omnibox assembly does not model it)
PORT_CRANK_SIDE = {"BDS15C": 1, "CS5": 1, "CSS": 1, "CH2": 1, "PL71": 1, "PCP1": 1, "PS54": 5}
OMNI_CRANK = {"CP": 1, "CSS": 1, "CS5": 1, "CH2": 1, "PL71": 1}


def _omnibox_module():
    return [
        {"kind": "omnibox-core", "name": "Omnibox core"},
        {"kind": "crank-drive", "end": "slow", "name": "Crank, slow end", "expect": {**OMNI_CRANK, "DS5OL": 1}, "inner_expect": OMNI_CRANK},
        {"kind": "stage", "stage": 0, "name": "Stage 1", "expect": STAGE_NO_SHAFT},
        {"kind": "stage", "stage": 1, "name": "Stage 2", "expect": STAGE_NO_SHAFT},
        {"kind": "crank-drive", "end": "fast", "name": "Crank, fast end", "expect": {**OMNI_CRANK, "DS5IL": 1}, "inner_expect": OMNI_CRANK},
        {"kind": "handle", "name": "Carry handle", "expect": {"HP3": 1, "HPB3": 1, "H": 2}},
    ]

ASSEMBLIES = [
    # building blocks
    {"id": "planet-carrier", "tier": "block", "scene": "cfg_planetary_stage_single", "name": "Planet carrier",
     "blurb": "Carrier bottom and top, three planet sleeves and their six long pins.",
     "subs": [{"kind": "carrier", "name": "Planet carrier"}], "flat": True, "parts": 11},
    {"id": "stage-cover", "tier": "block", "scene": "cfg_planetary_stage_single", "name": "Stage cover",
     "blurb": "One stage cover with its four short pins.",
     "subs": [{"kind": "cover", "name": "Cover"}], "inline": True, "parts": 5},
    # groups
    {"id": "planetary-stage", "tier": "module", "scene": "cfg_planetary_stage_single", "name": "Planetary stage",
     "blurb": "Stages only, 1 stage: core, planet carrier, two covers, pins and output shaft.",
     "subs": [{"kind": "stage", "stage": 0, "name": "Planetary stage"}], "inline": True, "parts": 23, "shaft": "DS5O"},
    {"id": "crank", "tier": "group", "scene": "cfg_crank_2-stage", "name": "Crank",
     "blurb": "Crank plate, crank shaft, sleeve and handle with its pin.",
     "subs": [{"kind": "crank", "end": "slow", "name": "Crank"}], "inline": True, "parts": 5},
    {"id": "crank-drive", "tier": "group", "scene": "cfg_crank_2-stage", "name": "Crank with shaft",
     "blurb": "A crank with the lockable DS5OL shaft that turns a stage's carrier.",
     "subs": [{"kind": "crank-drive", "end": "slow", "name": "Crank with shaft"}], "inline": True, "parts": 6},
    {"id": "stage-with-crank", "tier": "group", "scene": "cfg_crank_1-stage", "name": "Stage with crank",
     "blurb": "A planetary stage turned by a crank on its slow side.",
     "subs": [{"kind": "crank-drive", "end": "slow", "name": "Crank, slow end"},
              {"kind": "stage", "stage": 0, "name": "Stage 1", "expect": STAGE_NO_SHAFT}], "parts": 28},
    {"id": "fan", "tier": "group", "scene": "cfg_fan_2-stage", "name": "Fan",
     "blurb": "Fan cage, funnel, prop and bearing.",
     "subs": [{"kind": "fan", "name": "Fan"}], "inline": True, "parts": 4},
    {"id": "fan-drive", "tier": "group", "scene": "cfg_fan_2-stage", "name": "Fan with shaft",
     "blurb": "The fan with the DS5I shaft that goes into a stage's sun.",
     "subs": [{"kind": "fan-drive", "name": "Fan with shaft"}], "inline": True, "parts": 5},
    {"id": "carry-handle", "tier": "group", "scene": "cfg_fan_2-stage", "name": "Carry handle",
     "blurb": "Handle plate with both handle halves and its pin.",
     "subs": [{"kind": "handle", "name": "Carry handle"}], "inline": True, "parts": 4},
    {"id": "port-crank", "tier": "group", "scene": "cfg_omnibox_core", "name": "Port crank",
     "blurb": "An omnibox port crank: port plate PCP2 with its ten pins, sleeve, crank shaft, handle with its pin, and the BDS15C shaft into the bevel gear.",
     "subs": [{"kind": "port-crank", "name": "Port crank"}], "inline": True, "parts": 16},
    # the official modules (planetary-stage above is "stages only, 1 stage")
    {"id": "stages-2-stage", "tier": "module", "scene": "cfg_stages_2-stage", "name": "Stages only, 2 stages",
     "blurb": "Two planetary stages stacked, about 26:1. Ends in a stage cover each side.", "subs": _stack(2), "shaft": "DS5O"},
    {"id": "stages-3-stage", "tier": "module", "scene": "cfg_stages_3-stage", "name": "Stages only, 3 stages",
     "blurb": "Three planetary stages stacked, about 136:1. Ends in a stage cover each side.", "subs": _stack(3), "shaft": "DS5O"},
    {"id": "crank-1-stage", "tier": "module", "scene": "cfg_crank_1-stage", "name": "Crank, 1 stage",
     "blurb": "Crank module: one stage between two cranks, gearbox cover GC1, carry handle.", "subs": _crank_module(1)},
    {"id": "crank-2-stage", "tier": "module", "scene": "cfg_crank_2-stage", "name": "Crank, 2 stages",
     "blurb": "Crank module: two stages between two cranks, gearbox cover GC2, carry handle.", "subs": _crank_module(2)},
    {"id": "crank-3-stage", "tier": "module", "scene": "cfg_crank_3-stage", "name": "Crank, 3 stages",
     "blurb": "Crank module: three stages between two cranks, gearbox cover halves GC3, carry handle.", "subs": _crank_module(3)},
    {"id": "fan-1-stage", "tier": "module", "scene": "cfg_fan_1-stage", "name": "Fan, 1 stage",
     "blurb": "Fan module: a crank turns one stage and the fan, gearbox cover GC1, carry handle.", "subs": _fan_module(1)},
    {"id": "fan-2-stage", "tier": "module", "scene": "cfg_fan_2-stage", "name": "Fan, 2 stages",
     "blurb": "Fan module: a crank turns two stages and the fan, gearbox cover GC2, carry handle.", "subs": _fan_module(2)},
    {"id": "fan-3-stage", "tier": "module", "scene": "cfg_fan_3-stage", "name": "Fan, 3 stages",
     "blurb": "Fan module: a crank turns three stages and the fan, gearbox cover halves GC3, carry handle.", "subs": _fan_module(3)},
    {"id": "omnibox-core", "tier": "module", "scene": "cfg_omnibox_core", "name": "Omnibox Core",
     "blurb": "The bevel cube: frame, two 20-tooth and four 15-tooth bevel gears, and a crank on the top and both side ports. "
              "Any crank turns all the others.",
     "subs": [{"kind": "omnibox-core", "name": "Omnibox core"}], "inline": True, "parts": 54},
    {"id": "omnibox-module", "tier": "module", "scene": "cfg_omnibox_module", "name": "Omnibox Module",
     "blurb": "The Omnibox Core between two planetary stages, a crank at each end, two GC1 covers and the carry handle. "
              "About 26:1 end to end; the port cranks turn at 4/3 of the core's 20-tooth gears.",
     "subs": _omnibox_module()},
]

# tray order: modules (stages only, crank, fan), then groups, then building blocks
TIER_ORDER = {"module": 0, "group": 1, "block": 2}


CRANK_FAMILIES = ("CH", "CA", "CSP", "CS")  # mechanics.json: input "crank"


def run_hint(spec, scene, parts, order, axes):
    """The BuildDoc run hint of a module, from the scene's drive and direction, so a module opened
    alone runs as the configurator runs it; and its expectations for check/kin.test.mts."""
    drive, direction = scene.get("drive"), scene.get("direction") or 1
    u_of = {i: u for u, i in enumerate(order, 1)}
    if not axes:
        raise SystemExit(f"{spec['id']}: the scene has no stage axes")
    w = np.asarray(axes[0][1], dtype=float)
    w = direction * w / np.linalg.norm(w)
    hint = {}
    if drive == "sun":
        core = next(i for i in order if parts[i]["standin"] and parts[i]["stage"] == 0)
        hint = {"i": u_of[core], "b": "sun"}
    else:
        cands = [i for i in order if parts[i]["sceneRole"] == drive and parts[i]["stage"] == 0 and not is_pin(parts[i]["id"])]
        if not cands:
            raise SystemExit(f"{spec['id']}: no part turns with the scene's drive ({drive})")

        def rank(i):
            pid = parts[i]["id"]
            fam = "".join(ch for ch in pid if not ch.isdigit())
            # a crank handle first (what a person holds), then any crank part, then by number
            return (0 if fam == "CH" else 1 if fam in CRANK_FAMILIES else 2, u_of[i])

        hint = {"i": u_of[min(cands, key=rank)]}
    hint["w"] = [round(float(x), 3) + 0.0 for x in w]
    expected = {
        "id": spec["id"],
        "input": {"u": hint["i"], "b": hint.get("b")},
        "w": hint["w"],
        "drive": drive,
        "direction": direction,
        "parts": [{"u": u_of[i], "p": parts[i]["id"], "role": parts[i]["sceneRole"], "stage": parts[i]["stage"],
                   "standin": bool(parts[i]["standin"])} for i in order],
        "stages": [st.get("rates") for st in (scene.get("kinematics") or {}).get("stages", [])],
        "teeth": [st.get("teeth") for st in (scene.get("kinematics") or {}).get("stages", [])],
        "axes": [(st.get("axis") or {}).get("dir") for st in (scene.get("kinematics") or {}).get("stages", [])],
    }
    return hint, expected


def build_library(cdata, fr):
    shapes = {}
    entries = []
    for spec in ASSEMBLIES:
        e = build_entry(spec, cdata, fr, shapes)
        entries.append(e)
        print(f"  {e['id']:18s} {e['tier']:6s} {len(e['doc']['parts']):3d} parts  top: {', '.join(e['top']) or '(flat)'}"
              f"{'  [derived scene]' if e['derived'] else ''}")
        for n in e["notes"]:
            print(f"      {n}")
    entries.sort(key=lambda e: TIER_ORDER[e["tier"]])  # stable: keeps list order within a tier
    expected = [e.pop("_expected") for e in entries]
    expected = [x for x in expected if x]
    out = {"about": "Generated by scripts/connectors/build_modules.py (library.py). Do not edit by hand.",
           "assemblies": entries}
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    run = {"about": "Generated by scripts/connectors/library.py: for each module, the run hint written into its BuildDoc "
                    "and what the scene says every part does (scene role, stage, the stage rates). Read by check/kin.test.mts.",
           "modules": expected}
    with open(RUN_OUT, "w") as f:
        json.dump(run, f, indent=1)
    return entries


__all__ = ["build_library", "OUT", "ASSEMBLIES", "math"]
