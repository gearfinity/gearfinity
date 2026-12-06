"""Check fastinside.contains() against trimesh's contains() on random points near every part pair
of a scene (run: python check_fastinside.py cfg_omnibox_module cfg_fan_3-stage)."""
import sys, time, numpy as np, trimesh, warnings
warnings.filterwarnings("ignore")
import detect, fastinside
from scene_frames import frames
from library import scene_parts_kin, scene_path
fr = frames(); stls = detect.mesh_files()
for name in sys.argv[1:]:
    parts, _ = scene_parts_kin(scene_path(name), fr)
    seen, bad, tot, t_fast, t_tm, opened = set(), 0, 0, 0.0, 0.0, 0
    for p in parts:
        if p["standin"] or p["id"] in seen:
            continue
        seen.add(p["id"])
        m = trimesh.load(stls[p["id"]]); m.apply_transform(p["M"])
        lo, hi = m.bounds
        rng = np.random.default_rng(1)
        pts = np.vstack([rng.uniform(lo, hi, (600, 3)), m.sample(400) + rng.normal(0, 0.3, (400, 3))])
        t = time.time(); a = fastinside.contains(m, pts); t_fast += time.time() - t
        t = time.time(); b = m.contains(pts); t_tm += time.time() - t
        d = int((a != b).sum()); tot += len(pts)
        if m.is_watertight:
            bad += d
            if d: print(f"  {name} {p['id']}: {d}/{len(pts)} points differ (watertight: a real disagreement)")
        else:
            opened += 1  # inside() hands open meshes to trimesh, so they never take the fast path
    print(f"{name}: {len(seen)} part shapes ({opened} open, left to trimesh by inside()), {tot} points; "
          f"watertight shapes: {bad} points differ; fast {t_fast:.1f} s, trimesh {t_tm:.1f} s")
