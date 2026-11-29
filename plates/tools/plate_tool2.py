"""PrusaSlicer 3MF plate editor (v2).
ops per object id:
  swap: {oid: stl}              replace each volume's mesh with the STL, auto-aligned (24 axis rotations) to the old shape, kept at the old volume's centre
  infill: {oid: '100%'}         object-level fill_density
  pingap: {oid: gap}            rafted pin block: move every body above the raft so raft-top -> pin-bottom = gap
  ranges: {oid: [(lo,hi,lh)]}   layer-height ranges (merged with existing ones)
Item z translations are corrected so each object still sits on the bed."""
import zipfile,re,itertools,numpy as np,trimesh
from scipy.spatial import cKDTree

def rots():
    out=[]
    for p in itertools.permutations(range(3)):
        for s in itertools.product([1,-1],repeat=3):
            R=np.zeros((3,3))
            for i in range(3): R[i,p[i]]=s[i]
            if np.isclose(np.linalg.det(R),1): out.append(R)
    return out
ROTS=rots()

def align(newV,newF,oldV,oldF):
    old=trimesh.Trimesh(oldV,oldF,process=False); new=trimesh.Trimesh(newV,newF,process=False)
    oc=old.bounds.mean(0); tree=cKDTree(trimesh.sample.sample_surface(old,4000,seed=1)[0]-oc)
    pts=trimesh.sample.sample_surface(new,3000,seed=2)[0]-new.bounds.mean(0)
    best=min(ROTS,key=lambda R: tree.query(pts@R.T)[0].mean())
    err=tree.query(pts@best.T)[0].mean()
    return (newV-new.bounds.mean(0))@best.T+oc, err

def parse_obj(model,oid):
    m=re.search(r'(<object id="%s" type="model">\s*)<mesh>(.*?)</mesh>'%oid,model,re.S)
    body=m.group(2)
    V=np.array(re.findall(r'<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"',body),float)
    F=np.array(re.findall(r'<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"',body),int)
    return m,V,F

def mesh_xml(V,F,ind='   '):
    vs=''.join(f'{ind}  <vertex x="{x:.7g}" y="{y:.7g}" z="{z:.7g}"/>\n' for x,y,z in V)
    ts=''.join(f'{ind}  <triangle v1="{a}" v2="{b}" v3="{c}"/>\n' for a,b,c in F)
    return f'<mesh>\n{ind} <vertices>\n{vs}{ind} </vertices>\n{ind} <triangles>\n{ts}{ind} </triangles>\n{ind}</mesh>'

def edit(src,dst,swap=None,infill=None,pingap=None,ranges=None,log=print):
    swap=swap or {}; infill=infill or {}; pingap=pingap or {}; ranges=ranges or {}
    zin=zipfile.ZipFile(src); files={n:zin.read(n) for n in zin.namelist()}
    model=files['3D/3dmodel.model'].decode(); cfg=files['Metadata/Slic3r_PE_model.config'].decode()
    zshift={}
    for oid in set(swap)|set(pingap):
        m,V,F=parse_obj(model,oid); oldmin=V[:,2].min()
        opat=re.compile(r'<object id="%s" instances_count[^>]*>.*?</object>'%oid,re.S); ob=opat.search(cfg).group(0)
        if oid in swap:
            stl=swap[oid]; name=stl.split('/')[-1]
            nm=trimesh.load(stl,process=True)
            vols=list(re.finditer(r'<volume firstid="(\d+)" lastid="(\d+)">',ob))
            NV=[];NF=[];nb=ob;off=0;tri=0
            for vm in vols:
                a,b=int(vm.group(1)),int(vm.group(2))
                sub=F[a:b+1]; used=np.unique(sub); remap={u:i for i,u in enumerate(used)}
                oV=V[used]; oF=np.vectorize(remap.get)(sub)
                aV,err=align(np.asarray(nm.vertices),np.asarray(nm.faces),oV,oF)
                log(f'   obj {oid} vol {a}-{b}: -> {name} fit err {err:.3f} mm')
                NV.append(aV); NF.append(np.asarray(nm.faces)+off); off+=len(aV)
                nb=nb.replace(vm.group(0),'<volume firstid="%d" lastid="%d">'%(tri,tri+len(nm.faces)-1),1); tri+=len(nm.faces)
            V=np.vstack(NV); F=np.vstack(NF)
            nb=re.sub(r'(<metadata type="volume" key="name" value=")[^"]*(")',lambda mm: mm.group(1)+name+mm.group(2),nb)
            if ob.count('<volume ')==1:
                nb=re.sub(r'(<metadata type="object" key="name" value=")[^"]*(")',lambda mm: mm.group(1)+name+mm.group(2),nb)
            nb=re.sub(r'(key="source_file" value=")[^"]*(")',lambda mm: mm.group(1)+name+mm.group(2),nb)
            cfg=cfg.replace(ob,nb); ob=nb
        if oid in pingap:
            parts=trimesh.Trimesh(V,F,process=False).split(only_watertight=False)
            raft=min(parts,key=lambda p:p.bounds[0,2]); rtop=raft.bounds[1,2]
            above=V[:,2]>rtop+1e-3; pinbot=V[above,2].min()
            d=pingap[oid]-(pinbot-rtop); V=V.copy(); V[above,2]+=d
            log(f'   obj {oid}: pin gap {pinbot-rtop:.3f} -> {pingap[oid]:.3f} mm')
        model=model.replace(m.group(0),m.group(1)+mesh_xml(V,F),1)
        zshift[oid]=oldmin-V[:,2].min()
    def fixitem(mm):
        oid=mm.group(1); t=mm.group(2).split()
        if oid in zshift and abs(zshift[oid])>1e-6: t[11]=f'{float(t[11])+zshift[oid]:.7g}'
        return f'<item objectid="{oid}" transform="{" ".join(t)}"'
    model=re.sub(r'<item objectid="(\d+)" transform="([^"]+)"',fixitem,model)
    for oid,val in infill.items():
        opat=re.compile(r'<object id="%s" instances_count[^>]*>.*?</object>'%oid,re.S); ob=opat.search(cfg).group(0)
        if 'key="fill_density"' in ob: nb=re.sub(r'(key="fill_density" value=")[^"]*',r'\g<1>'+val,ob)
        else: nb=re.sub(r'(<metadata type="object" key="name" value="[^"]*"/>)',r'\1\n  <metadata type="object" key="fill_density" value="%s"/>'%val,ob,1)
        cfg=cfg.replace(ob,nb)
    if ranges:
        LR='Metadata/Prusa_Slicer_layer_config_ranges.xml'
        old=files[LR].decode() if LR in files else ''
        cur={o:re.findall(r'min_z="([^"]+)" max_z="([^"]+)">\s*<option opt_key="extruder">0</option>\s*<option opt_key="layer_height">([^<]+)<',b) for o,b in re.findall(r'<object id="(\d+)">(.*?)</object>',old,re.S)}
        cur={o:[tuple(map(float,r)) for r in rs] for o,rs in cur.items()}
        cur.update(ranges)
        xml='<?xml version="1.0" encoding="utf-8"?>\n<objects>\n'
        for oid in sorted(cur,key=int):
            xml+=f' <object id="{oid}">\n'+''.join(f'  <range min_z="{lo:g}" max_z="{hi:g}">\n   <option opt_key="extruder">0</option>\n   <option opt_key="layer_height">{lh:g}</option>\n  </range>\n' for lo,hi,lh in cur[oid])+' </object>\n'
        files[LR]=(xml+'</objects>\n').encode()
    files['3D/3dmodel.model']=model.encode(); files['Metadata/Slic3r_PE_model.config']=cfg.encode()
    with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
        for n in files: z.writestr(n,files[n])
