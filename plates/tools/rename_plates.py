# Copies each production plate to its approved name and names every object by catalogue ID.
# Geometry and settings are untouched: only the object "name" metadata changes.
import zipfile, re, sys, os
from match import objmeshes, mods
import numpy as np
OUT = {
 'planetary_stabe_assembly_blues_2_rafted_v2.3mf': 'stage-blue-2st_v2.3mf',
 'planetary_stabe_assembly_blues_3_v2.3mf': 'stage-blue-3st_v2.3mf',
 'planetary_stabe_assembly_grays_2.3mf': 'stage-grey-2st_v1.3mf',
 'crank_assembly_blues_rafted_v2.3mf': 'crank-blue-kit_v2.3mf',
 'crank_assembly_grays_1_v2.3mf': 'crank-grey-1st_v2.3mf',
 'crank_assembly_grays_2_v2.3mf': 'crank-grey-2st_v2.3mf',
 'crank_assembly_grays_3_v2.3mf': 'crank-grey-3st_v2.3mf',
 'fan_assembly_blues_v2.3mf': 'fan-blue-kit_v2.3mf',
 'fan_assembly_grays_1.3mf': 'fan-grey-1st_v1.3mf',
 'fan_assembly_grays_2.3mf': 'fan-grey-2st_v1.3mf',
 'fan_assembly_grays_3.3mf': 'fan-grey-3st_v1.3mf',
 'fan_module_bracket+gear_cover.3mf': 'bracket-grey-hpb3-gc3_v1.3mf',
 'handle_plate_bracket-1.3mf': 'bracket-grey-hpb2_v1.3mf',
 'handle_plate_bracket-2.3mf': 'bracket-grey-hpb1_v1.3mf',
}
# Objects the catalogue meshes can't name (merged objects, raft blocks, the grip whose catalogue STL is empty).
SPECIAL = {
 ('stage-blue-2st_v2.3mf', 'planetary_stage_assembly_blues_2_pins_only_rafted.STL'): 'pin raft block - 35x PS56 + 10x PL71',
 ('stage-blue-3st_v2.3mf', 'pin-1_20-count.STL'): '20x PS54',
 ('stage-blue-3st_v2.3mf', 'pin-2_10-count.STL'): '10x PL71',
 ('stage-blue-3st_v2.3mf', 'Merged'): '2x DS5O',
 ('crank-blue-kit_v2.3mf', 'fan_assembly_blues_pins_only_with_raft.stl'): 'pin raft block - 65x PS54 + 6x PL71',
 ('fan-blue-kit_v2.3mf', 'fan_assembly_blues_pins_only_with_raft.stl'): 'pin raft block - 65x PS54 + 6x PL71',
 ('fan-blue-kit_v2.3mf', 'Merged'): '3x RB-2 rafted',
}
src, dst = sys.argv[1], sys.argv[2]
for f, newname in OUT.items():
    names = {}
    for oid, nm, m in objmeshes(os.path.join(src, f)):
        if (newname, nm) in SPECIAL: names[oid] = SPECIAL[(newname, nm)]; continue
        if nm.startswith('crank_handle-grip'): names[oid] = 'CHG'; continue
        v = abs(m.volume); e = np.sort(m.extents)
        best = sorted(mods.items(), key=lambda kv: abs(kv[1][0]-v)/max(v,1)+np.abs(kv[1][1]-e).sum()/10)[0]
        bv, be, _ = best[1]
        if not (abs(bv-v)/v < 0.003 and np.abs(be-e).max() < 0.05): raise SystemExit(f'unmatched {f} {oid} {nm}')
        pid = best[0].split('_')[0]
        if pid in ('FP5C', 'FP5CC'): pid = 'FP5CC' if '5CC' in nm else 'FP5C'  # mirror pair: same volume and size
        names[oid] = pid
    zin = zipfile.ZipFile(os.path.join(src, f)); zout = zipfile.ZipFile(os.path.join(dst, newname), 'w', zipfile.ZIP_DEFLATED)
    for it in zin.infolist():
        data = zin.read(it.filename)
        if it.filename == 'Metadata/Slic3r_PE_model.config':
            s = data.decode()
            def fix(mo):
                oid = mo.group(1)
                return re.sub(r'(<metadata type="object" key="name" value=")[^"]*(")', lambda x: x.group(1)+names[oid]+x.group(2), mo.group(0), count=1)
            s = re.sub(r'<object id="(\d+)" instances_count="\d+">.*?</object>', fix, s, flags=re.S)
            data = s.encode()
        zout.writestr(it, data)
    zout.close()
    print(f'{newname:32s}', ', '.join(f'{v}' for v in names.values()))
