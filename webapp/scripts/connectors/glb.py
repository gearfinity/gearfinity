"""Read a (Draco-compressed) GLB into one trimesh, in mm. Used only to line the
print STLs up with the official assembly scenes, whose placements are given for
the GLB part frames."""
import json
import struct

import numpy as np
import trimesh


def _node_matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"], dtype=float).reshape(4, 4).T
    M = np.eye(4)
    if "scale" in n:
        M = np.diag(list(n["scale"]) + [1.0]) @ M
    if "rotation" in n:
        x, y, z, w = n["rotation"]
        M = trimesh.transformations.quaternion_matrix([w, x, y, z]) @ M
    if "translation" in n:
        T = np.eye(4)
        T[:3, 3] = n["translation"]
        M = T @ M
    return M


def load_glb(path):
    import DracoPy

    b = open(path, "rb").read()
    jl = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20 : 20 + jl])
    off = 20 + jl
    bl = struct.unpack("<I", b[off : off + 4])[0]
    binb = b[off + 8 : off + 8 + bl]
    V, F = [], []
    base = 0

    def accessor(i):
        a = j["accessors"][i]
        bv = j["bufferViews"][a["bufferView"]]
        dt = {5126: "<f4", 5123: "<u2", 5125: "<u4", 5121: "u1"}[a["componentType"]]
        nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        o = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(binb, dt, a["count"] * nc, o).reshape(-1, nc)

    def walk(i, M):
        nonlocal base
        n = j["nodes"][i]
        M2 = M @ _node_matrix(n)
        if "mesh" in n:
            for p in j["meshes"][n["mesh"]]["primitives"]:
                ext = p.get("extensions", {}).get("KHR_draco_mesh_compression")
                if ext:
                    bv = j["bufferViews"][ext["bufferView"]]
                    o = bv.get("byteOffset", 0)
                    d = DracoPy.decode(binb[o : o + bv["byteLength"]])
                    pts = np.array(d.points, dtype=float).reshape(-1, 3)
                    fc = np.array(d.faces, dtype=int).reshape(-1, 3)
                else:
                    pts = accessor(p["attributes"]["POSITION"]).astype(float)
                    fc = accessor(p["indices"]).reshape(-1, 3).astype(int)
                pts = pts @ M2[:3, :3].T + M2[:3, 3]
                V.append(pts)
                F.append(fc + base)
                base += len(pts)
        for c in n.get("children", []):
            walk(c, M2)

    for r in j["scenes"][j.get("scene", 0)]["nodes"]:
        walk(r, np.eye(4))
    return trimesh.Trimesh(np.vstack(V) * 1000.0, np.vstack(F), process=False)
