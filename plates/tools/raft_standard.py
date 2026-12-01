import sys,zipfile,re,numpy as np,trimesh
sys.path.insert(0,'.')
from plate_tool2 import edit, parse_obj, mesh_xml
G=0.20; R=[(0.5,1.2,0.1)]
edit('in/stage-blue-2st_v2.3mf','out/stage-blue-2st_v3.3mf',pingap={'7':G},ranges={'7':R})
edit('in/crank-blue-kit_v2.3mf','out/crank-blue-kit_v3.3mf',pingap={'13':G},ranges={'13':R})
edit('in/fan-blue-kit_v2.3mf','out/fan-blue-kit_v3.3mf',pingap={'11':G},ranges={'11':R,'12':R})

# stage-blue-3st: put the loose pins on a standard raft block (0.6 mm raft, 0.20 mm gap, 2 mm margin)
src,dst='in/stage-blue-3st_v3.3mf','out/stage-blue-3st_v4.3mf'
zin=zipfile.ZipFile(src); files={n:zin.read(n) for n in zin.namelist()}
model=files['3D/3dmodel.model'].decode(); cfg=files['Metadata/Slic3r_PE_model.config'].decode()
T,MARGIN=0.6,2.0
for oid,newname in (('2','pin raft block - 20x PS54'),('3','pin raft block - 10x PL71')):
    m,V,F=parse_obj(model,oid)
    z0=V[:,2].min(); V=V.copy(); V[:,2]+=T+G   # lift pins: bottom at z0+0.8
    lo=V.min(0); hi=V.max(0)
    box=trimesh.creation.box(extents=[hi[0]-lo[0]+2*MARGIN, hi[1]-lo[1]+2*MARGIN, T])
    box.apply_translation([(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,z0+T/2])
    NV=np.vstack([V,box.vertices]); NF=np.vstack([F,box.faces+len(V)])
    model=model.replace(m.group(0),m.group(1)+mesh_xml(NV,NF),1)
    ob=re.search(r'<object id="%s" instances_count.*?</object>'%oid,cfg,re.S).group(0)
    nb=re.sub(r'lastid="\d+"','lastid="%d"'%(len(NF)-1),ob,1)
    nb=re.sub(r'(key="name" value=")[^"]*',r'\g<1>'+newname,nb)
    cfg=cfg.replace(ob,nb)
    print(oid,'pins z',V[:,2].min()-z0,'box',box.extents.round(2))
files['3D/3dmodel.model']=model.encode(); files['Metadata/Slic3r_PE_model.config']=cfg.encode()
xml='<?xml version="1.0" encoding="utf-8"?>\n<objects>\n'
for oid in ('2','3'):
    xml+=f' <object id="{oid}">\n'+''.join(f'  <range min_z="{lo:g}" max_z="{hi:g}">\n   <option opt_key="extruder">0</option>\n   <option opt_key="layer_height">{lh:g}</option>\n  </range>\n' for lo,hi,lh in R)+' </object>\n'
files['Metadata/Prusa_Slicer_layer_config_ranges.xml']=(xml+'</objects>\n').encode()
with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
    for n in files:
        if n=='Metadata/thumbnail.png': continue
        z.writestr(n,files[n])
