import sys
from relief import *; from scipy.spatial import cKDTree; from scipy.ndimage import map_coordinates
from trimesh.ray.ray_pyembree import RayMeshIntersector
A=f"{S}/"; body=json.load(open(A+"body.json"))
get=lambda n:(np.array(body[n]["P"]).reshape(-1,3),np.array(body[n]["N"]).reshape(-1,3),np.array(body[n]["U"]).reshape(-1,2),np.array(body[n]["I"]).reshape(-1,3))
def weld(p): _,f,i=np.unique(np.round(p*2e4).astype(int),axis=0,return_index=True,return_inverse=True); return i.ravel(),len(f)
def vn(p,t):
    i,k=weld(p); n=np.zeros((k,3)); q=np.cross(p[t[:,1]]-p[t[:,0]],p[t[:,2]]-p[t[:,0]])
    for c in t.T: np.add.at(n,i[c],q)
    return (n/np.maximum(1e-12,np.linalg.norm(n,axis=1,keepdims=True)))[i]
fade=lambda x:(lambda t:t*t*(3-2*t))(np.clip(x,0,1))
def band(reg):
    z=np.load(f"{S}/{reg}_h.npz"); H,K,hit,du,dv=[z[k].astype(np.float32) for k in("H","K","hit","du","dv")]; px=1/np.median(du[hit>0])
    lo=lambda s:blur(H*K,s*px)/np.maximum(.03,blur(K,s*px)); conf=np.clip(blur(K,20*px)*1.6,0,1); d=(lo(34)-lo(115))*conf
    print(reg,"band mm",np.percentile(d[(hit>0)],[1,10,50,90,99]).round(1)); return np.clip(d,-6,11)
def spread(p,t,d,n=2):
    i,k=weld(p); w=np.zeros(k);s=np.zeros(k); np.add.at(w,i,1);np.add.at(s,i,d); s/=w; e=np.vstack([i[t[:,[0,1]]],i[t[:,[1,2]]],i[t[:,[2,0]]]]); e=np.vstack([e,e[:,::-1]])
    for _ in range(n): a=np.zeros(k);c=np.zeros(k); np.add.at(a,e[:,0],s[e[:,1]]);np.add.at(c,e[:,0],1); s=.5*s+.5*a/np.maximum(c,1)
    return s[i]
def smooth(x,t,i,k,n):
    e=np.vstack([i[t[:,[0,1]]],i[t[:,[1,2]]],i[t[:,[2,0]]]]); e=np.unique(np.vstack([e,e[:,::-1]]),axis=0); e=e[e[:,0]!=e[:,1]]
    import scipy.sparse as sp; A=sp.csr_matrix((np.ones(len(e)),(e[:,0],e[:,1])),(k,k)); A=sp.diags(1/np.maximum(1,np.asarray(A.sum(1)).ravel()))@A
    for _ in range(n): x=.5*x+.5*(A@x)
    return x
def sag(reg,size):
    # the wide sags and swells of the real garment which are not in ours, in metres along our normal
    z=np.load(f"{S}/{reg}.npz"); x,p,t,main=z["x"],z["p"],z["tri"],z["main"]; u=z["uv"]; t=t[main[t].all(1)]
    i,k=weld(p); av=lambda a:np.stack([np.bincount(i,a[:,c],k)/np.bincount(i,minlength=k) for c in range(3)],1); X,P=av(x),av(p)
    nx,np_=vn(x,t),vn(p,t); n=60
    bx=((X-smooth(X,t,i,k,n))[i]*nx).sum(1); bp=((P-smooth(P,t,i,k,n))[i]*np_).sum(1); d=(bx-bp)
    B=band(reg); d+=map_coordinates(B,[u[:,1]*W-.5,u[:,0]*W-.5],order=1,mode="nearest")/1000
    print(reg,"sag mm",np.percentile(d[main]*1000,[1,10,50,90,99]).round(1)); return np.where(main,d,0)
def soft(d,lo,hi): return np.where(d<0,-lo*np.tanh(-d/lo),hi*np.tanh(d/hi))
def deltas():
    out={}; raw={"Shirt":sag("s74",0),"Trousers":sag("t42",0)}; ref={}
    for name in body:
        kind=name.split("_")[0]
        if kind not in raw: continue
        p,n,u,t=get(name); v=u[:,1]
        if name==kind:
            if kind=="Shirt": g=fade((.885-v)/.03)*np.where(v<.66,.35+.65*fade((.655-v)/.07),1)*np.where(v<.66,fade((v+.01)/.05),1); d=soft(raw[kind]*g,.006,.013)
            else: g=fade((v-.2)/.09)*(.5+.5*fade((1-v)/.06)); d=soft(raw[kind]*g,.007,.016)
            assert len(d)==len(p); d=spread(p,t,d,2); face=(v<.885) if kind=="Shirt" else (v>.07)
            # the turned-up hems and cuffs move with the cloth they are sewn behind
            vec=n*d[:,None]
            if kind=="Shirt":
                tree=cKDTree(p[face]); dist,i=tree.query(p[~face]); near=vec[face][i]*fade((.03-dist)/.015)[:,None]*(p[~face][:,1:2]<1.38); vec[~face]=near
            ref[kind]=(cKDTree(p[face]),vec[face])
        else:
            dist,i=ref[kind][0].query(p,k=4); w=1/(dist+1e-4); w/=w.sum(1,keepdims=True); vec=(ref[kind][1][i]*w[:,:,None]).sum(1)*(np.where((v>.885)&(p[:,1]>1.38),0,1) if kind=="Shirt" else fade((v-.2)/.09))[:,None]
        q=p+vec; m=n+vn(q,t)-vn(p,t); m/=np.linalg.norm(m,axis=1,keepdims=True); out[name]={"P":q.ravel().tolist(),"N":m.ravel().tolist()}
        print(name,"mm",np.percentile(np.linalg.norm(vec,axis=1)*1000,[0,10,50,90,100]).round(1))
    for name in body:
        if name.startswith("Decal"):
            p,n,u,t=get(name); dist,i=ref["Shirt"][0].query(p,k=4); w=1/(dist+1e-4); w/=w.sum(1,keepdims=True); q=p+(ref["Shirt"][1][i]*w[:,:,None]).sum(1); m=n+vn(q,t)-vn(p,t); m/=np.linalg.norm(m,axis=1,keepdims=True); out[name]={"P":q.ravel().tolist(),"N":m.ravel().tolist()}
    json.dump(out,open(A+"new.json","w"))
def ao(target,others,R,rays=96,size=512,pose="idle"):
    global W; keep=W; W=size; import relief; relief.W=size
    path=f"{S}/{pose}.json"; p,u,t=ours(path,target); n=vn(p,t); F,hit=raster(u,t,np.c_[p,n]); W=keep; relief.W=keep
    V=[];T=[];o=0
    for k in others: a,_,b=ours(path,k); V.append(a);T.append(b+o);o+=len(a)
    ray=RayMeshIntersector(trimesh.Trimesh(np.vstack(V),np.vstack(T),process=False)); P,N=F[hit][:,:3],F[hit][:,3:]; N/=np.linalg.norm(N,axis=1,keepdims=True)
    occ=np.zeros(len(P)); rng=np.random.default_rng(1); h=np.where(abs(N[:,:1])<.7,[[1.,0,0]],[[0,1.,0]]); X=np.cross(N,h);X/=np.linalg.norm(X,axis=1,keepdims=True);Y=np.cross(N,X)
    for k in range(rays):
        r=np.sqrt((k+.5)/rays); a=k*2.39996+rng.random(len(P))*.6; D=X*(r*np.cos(a))[:,None]+Y*(r*np.sin(a))[:,None]+N*np.sqrt(1-r*r)
        loc,ri,ti=ray.intersects_location(P+N*.0035,D,multiple_hits=False); d=np.linalg.norm(loc-P[ri],axis=1); occ[ri]+=np.clip(1-d/R,0,1)**.7
    f=np.zeros((size,size),np.float32); f[hit]=1-occ/rays; w=hit.astype(np.float32); g=cv2.GaussianBlur(f,(0,0),2.2)/np.maximum(cv2.GaussianBlur(w,(0,0),2.2),1e-3)
    m=(cv2.GaussianBlur(w,(0,0),2.2)>.02); g=np.where(m,g,1); print(target,"ao",np.percentile(f[hit],[1,10,50,90]).round(2)); np.save(A+f"{target}_{pose}.npy",g); return g
if __name__=="__main__":
    deltas()
    if len(sys.argv)>1: sys.exit()
    s="M_Shirt_5752";t="M_Trousers_4692";a="M_Skin_13036"
    r=[ao(s,[s,a],.22),ao(t,[s,t],.22),ao(a,[s],.10)]
    cv2.imwrite(A+"ao.png",np.uint8(np.clip(np.concatenate(r,1),0,1)*255))
