import sys,json,numpy as np
sys.path.insert(0,sys.argv[1]); from pins_load import load
D=sys.argv[2]
def RT(a): R=np.array(a[:9]).reshape(3,3); return R, np.array(a[9:12])   # world = local @ R + t
def world(a,p): R,t=RT(a); return np.asarray(p)@R+t
def wdir(a,d): R,_=RT(a); return np.asarray(d)@R
# hole definitions in part-local metres: (center, axis)
HOLES={'CS5':[((0,0,0.005),(1,0,0)),((0,0,0.02485),(0,1,0))], 'H':[((0,0,0.00726),(0,1,0))]}
PIN_C=np.array([0,0,0.00215]); PIN_AX=np.array([0,1,0])
chv={k:load(f'{D}/{k}_crank_handle.glb')[0] for k in ('CH1','CH2')}
def pin_transform(c,d):
    d=d/np.linalg.norm(d)
    # rows of R are images of local x,y,z: y -> d
    up=np.array([0,0,1.0]) if abs(d[2])<0.9 else np.array([1.0,0,0])
    x=np.cross(d,up); x/=np.linalg.norm(x); z=np.cross(x,d)
    R=np.vstack([x,d,z]); t=c-PIN_C@R
    return [round(float(v),6) for v in list(R.ravel())+list(t)]
for name in ['crank_1-stage','crank_2-stage','crank_3-stage','fan_1-stage','fan_2-stage','fan_3-stage']:
    s=json.load(open(f'{D}/{name}.json'))
    parts=[p for p in s['parts'] if not p.get('_pin_added')]
    chs=[p for p in parts if p['url'].split('/')[-1][:3] in ('CH1','CH2')]
    new=[]; seen=[]
    for p in parts:
        pid=p['url'].split('/')[-1].split('_')[0]
        if pid not in HOLES: continue
        for c,ax in HOLES[pid]:
            wc=world(p['transform'],c); wd=wdir(p['transform'],ax)
            if pid=='CS5':
                # only the hole that sits inside a crank handle hub
                inside=False
                for h in chs:
                    w=chv[h['url'].split('/')[-1][:3]].astype(float)@RT(h['transform'])[0]+RT(h['transform'])[1]
                    if np.all(wc>w.min(0)) and np.all(wc<w.max(0)): inside=True
                if not inside: continue
            if any(np.linalg.norm(wc-q)<0.002 for q in seen): continue
            seen.append(wc)
            new.append({'src':'PL71_pin.SLDPRT','url':'parts/PL71_pin.glb','transform':pin_transform(wc,wd),'kin':p.get('kin',{'role':'static','stage':0}),'_pin_added':pid})
    s['parts']=parts+new
    json.dump(s,open(f'{D}/out_{name}.json','w'))
    print(name, [(n['_pin_added'],n['kin'],[round(x*1000,1) for x in n['transform'][9:]]) for n in new])
