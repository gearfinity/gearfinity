import zipfile,re,sys,glob,numpy as np,trimesh
mods={}
for p in glob.glob('modern/_all_parts/*'):
    m=trimesh.load(p); mods[p.split('/')[-1]]=(abs(m.volume),np.sort(m.extents),len(m.faces))
def objmeshes(f):
    z=zipfile.ZipFile(f); mdl=z.read('3D/3dmodel.model').decode()
    cfg=z.read('Metadata/Slic3r_PE_model.config').decode()
    names={a:re.search(r'key="name" value="([^"]*)"',b).group(1) for a,b in re.findall(r'<object id="(\d+)" instances_count="\d+">(.*?)</object>',cfg,re.S)}
    for oid,body in re.findall(r'<object id="(\d+)" type="model">(.*?)</object>',mdl,re.S):
        V=np.array(re.findall(r'<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"',body),float)
        F=np.array(re.findall(r'<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"',body),int)
        yield oid,names.get(oid,'?'),trimesh.Trimesh(V,F,process=False)
if __name__=="__main__":
    seen={}
    for f in sys.argv[1:]:
      print('==',f.split('/')[-1])
      for oid,nm,m in objmeshes(f):
          v=abs(m.volume); e=np.sort(m.extents)
          best=sorted(mods.items(),key=lambda kv: abs(kv[1][0]-v)/max(v,1)+np.abs(kv[1][1]-e).sum()/10)[0]
          bv,be,bf=best[1]
          same = abs(bv-v)/v<0.003 and np.abs(be-e).max()<0.05
          print(f'  {oid:>2} {nm:45s} vol={v:9.1f} ext={np.round(e,2)} -> {best[0]:38s} dvol={100*(bv-v)/v:+.2f}% dext={np.round(be-e,2)} {"SAME" if same else "DIFF"}')
