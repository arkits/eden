import numpy as np, json, os
ROOT=os.path.abspath(os.path.dirname(os.path.abspath(__file__))+"/../../../..")
S=ROOT+"/tools/out/scans"   # working files; the scans themselves are unpacked into scan/ in here
BEFORE="45b4777"            # the commit with the simulated drape, which fills in where a scan has nothing to say
def scan(name,lod=0):
    c=f"{S}/{name}_{lod}.npz"
    if os.path.exists(c): z=np.load(c); return z["v"],z["c"],z["f"]
    p=name.split("-")[0]; path=f"{S}/scan/{name}/{name}_LOD{lod}.obj"
    v=[];f=[]
    for l in open(path):
        if l.startswith("v "): v.append([float(x) for x in l.split()[1:7]])
        elif l.startswith("f "):
            q=[int(a.split("/")[0])-1 for a in l.split()[1:]]
            for i in range(1,len(q)-1): f.append([q[0],q[i],q[i+1]])
    v=np.array(v);f=np.array(f); V=np.stack([-v[:,0],v[:,2],v[:,1]],1); V[:,1]-=V[:,1].min()
    np.savez(c,v=V,c=v[:,3:],f=f); return V,v[:,3:],f
def ours(path,key):
    d=json.load(open(path)); k=[x for x in d if x.startswith(key)][0]; d=d[k]
    return np.array(d["P"]).reshape(-1,3),np.array(d["U"]).reshape(-1,2),np.array(d["I"]).reshape(-1,3)
