# Builds stage-grey-2st_v2 from v1: each PGSB62 sleeve bearing lifted 0.8 mm onto a 0.6 mm round raft (2 mm margin, 0.20 mm gap), with 0.1 mm layers from 0.5 to 1.2 mm. Run from the repo root.
import sys,zipfile,re,numpy as np,trimesh
sys.path.insert(0,'plates/tools'); from plate_tool2 import parse_obj, mesh_xml
T,G,MARGIN=0.6,0.20,2.0; R=[(0.5,1.2,0.1)]
src,dst='plates/stage-grey-2st_v1.3mf','plates/stage-grey-2st_v2.3mf'
zin=zipfile.ZipFile(src); files={n:zin.read(n) for n in zin.namelist()}
model=files['3D/3dmodel.model'].decode(); cfg=files['Metadata/Slic3r_PE_model.config'].decode()
B=[str(i) for i in range(9,18)]
for oid in B:
    m,V,F=parse_obj(model,oid)
    z0=V[:,2].min(); bot=V[V[:,2]<z0+0.05]
    c=(bot[:,:2].max(0)+bot[:,:2].min(0))/2; r=np.max(np.hypot(*(bot[:,:2]-c).T))
    V=V.copy(); V[:,2]+=T+G
    cyl=trimesh.creation.cylinder(radius=r+MARGIN,height=T,sections=64); cyl.apply_translation([c[0],c[1],z0+T/2])
    NV=np.vstack([V,cyl.vertices]); NF=np.vstack([F,cyl.faces+len(V)])
    model=model.replace(m.group(0),m.group(1)+mesh_xml(NV,NF),1)
    ob=re.search(r'<object id="%s" instances_count.*?</object>'%oid,cfg,re.S).group(0)
    nb=re.sub(r'lastid="\d+"','lastid="%d"'%(len(NF)-1),ob,1)
    nb=re.sub(r'(type="object" key="name" value=")[^"]*',r'\g<1>PGSB62 on raft',nb)
    cfg=cfg.replace(ob,nb)
    print(oid,'r',round(r,2),'raft dia',round(2*(r+MARGIN),2),'z0',round(z0,3))
files['3D/3dmodel.model']=model.encode(); files['Metadata/Slic3r_PE_model.config']=cfg.encode()
xml='<?xml version="1.0" encoding="utf-8"?>\n<objects>\n'
for oid in B:
    xml+=f' <object id="{oid}">\n'+''.join(f'  <range min_z="{lo:g}" max_z="{hi:g}">\n   <option opt_key="extruder">0</option>\n   <option opt_key="layer_height">{lh:g}</option>\n  </range>\n' for lo,hi,lh in R)+' </object>\n'
files['Metadata/Prusa_Slicer_layer_config_ranges.xml']=(xml+'</objects>\n').encode()
with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
    for n in files:
        if n=='Metadata/thumbnail.png': continue
        z.writestr(n,files[n])
