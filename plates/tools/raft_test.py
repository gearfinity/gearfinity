"""Build raft-test-blue_v1.3mf: 12 small labelled rafts testing raft settings for short pins and
the roller bearing. Each raft is its own object with its own fine-layer range, so the slicer
treats every test independently. The print profile and printer settings come from a production
plate (stage-blue-2st_v2: 0.28 mm SUPERDRAFT, 5% infill, Neptune 3 "DaBomb").

Every raft carries its code (P1..P8, B1..B4) raised 0.6 mm on a strip along its front edge,
away from the parts. The key is in RAFT_TEST.md.
"""
import zipfile, re, json, numpy as np, trimesh
import manifold3d as m3d
from matplotlib.textpath import TextPath
from matplotlib.font_manager import FontProperties
from shapely.geometry import Polygon
from shapely.ops import unary_union

SRC = 'final/out/stage-blue-2st_v2.3mf'
OUT = 'final/raft-test-blue_v1.3mf'
PARTS = 'modern/_all_parts/'
FONT = FontProperties(fname='fonts/impact.ttf')
BED = 220.0

def load(name):
    m = trimesh.load(PARTS + name, force='mesh')
    m.apply_translation(-m.bounds[0])  # sit at origin, z from 0
    return m

PS54, PS56, RB2 = load('PS54_pin.STL'), load('PS56_pin.STL'), load('RB-2_roller_bearing.STL')

# code, kind, gap mm, raft thickness mm, fine 0.1 mm layers on/off
TESTS = [
    ('P1', 'pins', 0.15, 0.6, True), ('P2', 'pins', 0.175, 0.6, True), ('P3', 'pins', 0.20, 0.6, True), ('P4', 'pins', 0.25, 0.6, True),
    ('P5', 'pins', 0.175, 0.8, True), ('P6', 'pins', 0.20, 0.8, True), ('P7', 'pins', 0.175, 0.6, False), ('P8', 'pins', 0.20, 0.6, False),
    ('B1', 'bearing', 0.15, 0.6, True), ('B2', 'bearing', 0.20, 0.6, True), ('B3', 'bearing', 0.25, 0.6, True), ('B4', 'bearing', 0.20, 0.6, False),
]
MARGIN, LABEL_STRIP, LABEL_H, LABEL_Z = 2.5, 7.0, 5.0, 0.6

def label_mesh(text, x0, y0, z0):
    tp = TextPath((0, 0), text, size=LABEL_H, prop=FONT)
    polys = [Polygon(p) for p in tp.to_polygons() if len(p) >= 3]
    # outer rings minus holes (letters like P, B have holes): even-odd by area nesting
    polys.sort(key=lambda p: -p.area)
    shapes = []
    for p in polys:
        hole_of = next((s for s in shapes if s.contains(p)), None)
        if hole_of is not None:
            shapes[shapes.index(hole_of)] = hole_of.difference(p)
        else:
            shapes.append(p)
    g = unary_union(shapes)
    meshes = []
    for poly in (g.geoms if hasattr(g, 'geoms') else [g]):
        meshes.append(trimesh.creation.extrude_polygon(poly, LABEL_Z))
    lm = trimesh.util.concatenate(meshes)
    lm.apply_translation([x0 - lm.bounds[0][0], y0 - lm.bounds[0][1], z0])
    return lm

def cell(code, kind, gap, T, fine):
    """Parts laid out on a raft; returns (mesh with z from 0, footprint w, d, layer range or None)."""
    items = []
    if kind == 'pins':
        # 2 x PS54 + 2 x PS56, lying flat, 3 mm apart
        x = 0.0
        for p in (PS54, PS54, PS56, PS56):
            q = p.copy(); q.apply_translation([x, 0, 0]); items.append(q); x += p.extents[0] + 3.0
        content = trimesh.util.concatenate(items)
    else:
        content = RB2.copy()
    cw, cd = content.extents[0], content.extents[1]
    w = cw + 2 * MARGIN
    d = cd + 2 * MARGIN + LABEL_STRIP
    raft = trimesh.creation.box(extents=[w, d, T]); raft.apply_translation([w / 2, d / 2, T / 2])
    content.apply_translation([MARGIN - content.bounds[0][0], MARGIN + LABEL_STRIP - content.bounds[0][1], T + gap - content.bounds[0][2]])
    lab = label_mesh(code, MARGIN, 1.0, T)
    mesh = trimesh.util.concatenate([raft, content, lab])
    rng = (round(T - 0.1, 3), round(T + gap + 0.4, 3), 0.1) if fine else None
    return mesh, w, d, rng

# Lay the cells out in rows across the bed
cells = [(t, *cell(*t)) for t in TESTS]
placed, x, y, rowd = [], 10.0, 10.0, 0.0
for t, mesh, w, d, rng in cells:
    if x + w > BED - 10:
        x, y, rowd = 10.0, y + rowd + 6.0, 0.0
    placed.append((t, mesh, x, y, rng))
    x += w + 6.0; rowd = max(rowd, d)
assert y + rowd < BED - 10, 'does not fit the bed'

# ---- write the 3MF from the template's settings ----
zin = zipfile.ZipFile(SRC)
model = zin.read('3D/3dmodel.model').decode()
head = model[:model.index('<resources>') + len('<resources>')]
tail_build = '\n </resources>\n <build>\n'
objs, items, cfg_objs, ranges = [], [], [], []
for i, (t, mesh, x, y, rng) in enumerate(placed, start=1):
    code, kind, gap, T, fine = t
    V, F = mesh.vertices, mesh.faces
    vx = ''.join(f'     <vertex x="{a:.5f}" y="{b:.5f}" z="{c:.5f}"/>\n' for a, b, c in V)
    tx = ''.join(f'     <triangle v1="{a}" v2="{b}" v3="{c}"/>\n' for a, b, c in F)
    objs.append(f'  <object id="{i}" type="model">\n   <mesh>\n    <vertices>\n{vx}    </vertices>\n    <triangles>\n{tx}    </triangles>\n   </mesh>\n  </object>\n')
    items.append(f'  <item objectid="{i}" transform="1 0 0 0 1 0 0 0 1 {x:.4f} {y:.4f} 0" printable="1"/>\n')
    name = f'{code} {kind} gap {gap} raft {T}' + (' fine' if fine else ' no-fine')
    cfg_objs.append(f' <object id="{i}" instances_count="1">\n  <metadata type="object" key="name" value="{name}"/>\n  <volume firstid="0" lastid="{len(F) - 1}">\n   <metadata type="volume" key="name" value="{name}"/>\n   <metadata type="volume" key="volume_type" value="ModelPart"/>\n   <metadata type="volume" key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n   <mesh edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n  </volume>\n </object>\n')
    if rng:
        lo, hi, lh = rng
        ranges.append(f' <object id="{i}">\n  <range min_z="{lo:g}" max_z="{hi:g}">\n   <option opt_key="extruder">0</option>\n   <option opt_key="layer_height">{lh:g}</option>\n  </range>\n </object>\n')
new_model = head + '\n' + ''.join(objs) + ' </resources>\n <build>\n' + ''.join(items) + ' </build>\n</model>\n'
new_cfg = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' + ''.join(cfg_objs) + '</config>\n'
new_rng = '<?xml version="1.0" encoding="utf-8"?>\n<objects>\n' + ''.join(ranges) + '</objects>\n'
zout = zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED)
for it in zin.infolist():
    if it.filename in ('3D/3dmodel.model', 'Metadata/Slic3r_PE_model.config', 'Metadata/Prusa_Slicer_layer_config_ranges.xml', 'Metadata/thumbnail.png'):
        continue
    zout.writestr(it, zin.read(it.filename))
zout.writestr('3D/3dmodel.model', new_model)
zout.writestr('Metadata/Slic3r_PE_model.config', new_cfg)
zout.writestr('Metadata/Prusa_Slicer_layer_config_ranges.xml', new_rng)
zout.close()
key = [{'code': t[0], 'parts': '2x PS54 + 2x PS56' if t[1] == 'pins' else '1x RB-2', 'gap_mm': t[2], 'raft_mm': t[3], 'fine_layers': t[4],
        'fine_range': (f'{t[3]-0.1:.2f}-{t[3]+t[2]+0.4:.2f} mm at 0.1 mm' if t[4] else 'none')} for t in TESTS]
json.dump(key, open('final/raft-test-key.json', 'w'), indent=1)
print('wrote', OUT, 'objects', len(placed), 'rows end y', round(y + rowd, 1))
for (t, mesh, x, y, rng) in placed: print(t[0], 'at', round(x, 1), round(y, 1), 'size', [round(v, 1) for v in mesh.extents], 'range', rng)
