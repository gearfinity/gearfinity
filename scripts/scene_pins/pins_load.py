import json,struct,numpy as np,DracoPy,sys
def load(path):
    b=open(path,'rb').read()
    n=struct.unpack('<I',b[12:16])[0]; j=json.loads(b[20:20+n]); off=20+n
    bl=struct.unpack('<I',b[off:off+4])[0]; bin_=b[off+8:off+8+bl]
    V=[];F=[]
    for m in j['meshes']:
        for p in m['primitives']:
            d=p['extensions']['KHR_draco_mesh_compression']; bv=j['bufferViews'][d['bufferView']]
            mesh=DracoPy.decode(bin_[bv.get('byteOffset',0):bv.get('byteOffset',0)+bv['byteLength']])
            v=np.array(mesh.points).reshape(-1,3); f=np.array(mesh.faces).reshape(-1,3)
            F.append(f+sum(len(x) for x in V)); V.append(v)
    # node transforms ignored if identity
    nodes=j.get('nodes',[])
    return np.vstack(V),np.vstack(F),nodes
if __name__=='__main__':
    for f in sys.argv[1:]:
        v,fc,nodes=load(f); print(f, v.shape, v.min(0).round(4), v.max(0).round(4), [ {k:x[k] for k in x if k!='mesh'} for x in nodes][:3])
