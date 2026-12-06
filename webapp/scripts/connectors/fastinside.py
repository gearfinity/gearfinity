"""Point-in-mesh test for closed meshes: ray parity along X, Y and Z, majority of the three.
trimesh's own contains() runs its ray engine in Python and takes seconds per call on a big part
(the omnibox cube frame BCF has 45k faces); this buckets the faces on a grid per axis and is
much faster. On watertight meshes it agrees with trimesh's contains() on every point tried
(scripts/connectors/check_fastinside.py, omnibox and fan scenes); an open mesh has no well-defined
inside, so inside() hands those to trimesh unchanged."""
import numpy as np

_cache = {}


def _grid(mesh, axis):
    key = (id(mesh), axis)
    g = _cache.get(key)
    if g is not None and g[0] is mesh:
        return g[1]
    u, v = [a for a in range(3) if a != axis]
    tri = np.asarray(mesh.triangles)
    lo = tri[:, :, [u, v]].min(1)
    hi = tri[:, :, [u, v]].max(1)
    b0 = lo.min(0)
    n = 96
    h = max(float((hi.max(0) - b0).max()) / n, 1e-6)
    i0 = np.floor((lo - b0) / h).astype(int)
    i1 = np.floor((hi - b0) / h).astype(int)
    cells = {}
    for f in range(len(tri)):
        for a in range(i0[f, 0], i1[f, 0] + 1):
            for b in range(i0[f, 1], i1[f, 1] + 1):
                cells.setdefault((a, b), []).append(f)
    cells = {k: np.array(x) for k, x in cells.items()}
    g = (tri, u, v, b0, h, cells)
    _cache[key] = (mesh, g)
    return g


def _parity(mesh, pts, axis):
    tri, u, v, b0, h, cells = _grid(mesh, axis)
    out = np.zeros(len(pts), dtype=bool)
    idx = np.floor((pts[:, [u, v]] - b0) / h).astype(int)
    for k in range(len(pts)):
        fs = cells.get((idx[k, 0], idx[k, 1]))
        if fs is None:
            continue
        T = tri[fs]
        pu, pv, pa = pts[k, u], pts[k, v], pts[k, axis]
        x0, y0 = T[:, 0, u] - pu, T[:, 0, v] - pv
        x1, y1 = T[:, 1, u] - pu, T[:, 1, v] - pv
        x2, y2 = T[:, 2, u] - pu, T[:, 2, v] - pv
        w0 = x1 * y2 - x2 * y1
        w1 = x2 * y0 - x0 * y2
        w2 = x0 * y1 - x1 * y0
        s = w0 + w1 + w2
        hit = ((w0 > 0) & (w1 > 0) & (w2 > 0)) | ((w0 < 0) & (w1 < 0) & (w2 < 0))
        if not hit.any():
            continue
        z = (w0 * T[:, 0, axis] + w1 * T[:, 1, axis] + w2 * T[:, 2, axis])[hit] / s[hit]
        out[k] = (z > pa).sum() % 2 == 1
    return out


def contains(mesh, pts):
    pts = np.asarray(pts, dtype=float)
    if len(pts) == 0:
        return np.zeros(0, dtype=bool)
    lo, hi = mesh.bounds
    inb = np.all((pts >= lo) & (pts <= hi), axis=1)
    out = np.zeros(len(pts), dtype=bool)
    if inb.any():
        q = pts[inb]
        votes = _parity(mesh, q, 0).astype(int) + _parity(mesh, q, 1) + _parity(mesh, q, 2)
        out[inb] = votes >= 2
    return out


def inside(mesh, pts):
    """contains() for a watertight mesh, trimesh's own for an open one: the same answers, faster."""
    return contains(mesh, pts) if mesh.is_watertight else mesh.contains(pts)
