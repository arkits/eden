import sys
from source import *; import cv2, trimesh, ctypes
W=2048
def blur(a,s):
    if s>6:
        k=max(1,int(s/3)); h,w=a.shape[:2]; b=cv2.resize(a,(w//k,h//k),interpolation=cv2.INTER_AREA); return cv2.resize(cv2.GaussianBlur(b,(0,0),s/k),(w,h))
    return cv2.GaussianBlur(a,(0,0),s)
def raster(uv,tri,val):
    out=np.zeros((W,W,val.shape[1]),np.float32); hit=np.zeros((W,W),bool); P=uv*W-.5
    for t in tri:
        a,b,c=P[t]; x0,y0=np.floor(np.minimum(np.minimum(a,b),c)).astype(int); x1,y1=np.ceil(np.maximum(np.maximum(a,b),c)).astype(int)
        x0,y0=max(x0,0),max(y0,0); x1,y1=min(x1,W-1),min(y1,W-1)
        if x1<x0 or y1<y0: continue
        X,Y=np.meshgrid(np.arange(x0,x1+1),np.arange(y0,y1+1)); d=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1])
        if abs(d)<1e-9: continue
        w1=((X-a[0])*(c[1]-a[1])-(c[0]-a[0])*(Y-a[1]))/d; w2=((b[0]-a[0])*(Y-a[1])-(X-a[0])*(b[1]-a[1]))/d; w0=1-w1-w2
        m=(w0>-.01)&(w1>-.01)&(w2>-.01); out[Y[m],X[m]]=w0[m][:,None]*val[t[0]]+w1[m][:,None]*val[t[1]]+w2[m][:,None]*val[t[2]]; hit[Y[m],X[m]]=1
    return out,hit
def field(reg):
    z=np.load(f"{S}/{reg}.npz"); x,uv,tri,p=z["x"],z["uv"],z["tri"],z["p"]; v,c,f=scan(str(z["name"]))
    if z["mirror"]: v=v*[-1,1,1]; f=f[:,::-1]
    main=z["main"]; t=tri[main[tri].all(1)]
    key=np.round(p*1e4).astype(int); _,fi,we=np.unique(key,axis=0,return_index=True,return_inverse=True); we=we.ravel()
    n=np.zeros((len(fi),3)); xx=x[fi]; wt=we[tri]; q=np.cross(xx[wt[:,1]]-xx[wt[:,0]],xx[wt[:,2]]-xx[wt[:,0]])
    for i in wt.T: np.add.at(n,i,q)
    n/=np.maximum(1e-12,np.linalg.norm(n,axis=1,keepdims=True)); n=n[we]
    F,hit=raster(uv,t,np.c_[x,n,p])
    # take the facets of the game mesh out of the surface that the folds are measured from
    _,lab=cv2.connectedComponents(np.uint8(hit)); out=F.copy()
    for l in range(1,lab.max()+1):
        m=(lab==l).astype(np.float32); 
        if m.sum()<500: continue
        y,x_=np.nonzero(m); y0,y1,x0,x1=max(0,y.min()-90),y.max()+90,max(0,x_.min()-90),x_.max()+90; sl=(slice(y0,y1),slice(x0,x1)); mm=m[sl]; ff=F[sl][:,:,:6]*mm[:,:,None]
        for sg in (26,):
            w=cv2.GaussianBlur(mm,(0,0),sg)+1e-6; g=np.stack([cv2.GaussianBlur(ff[:,:,k],(0,0),sg)/w for k in range(6)],2)
        inner=mm>0; tmp=out[sl]; tmp[:,:,:6][inner]=g[inner]; out[sl]=tmp
    F=out
    pos,nn=F[hit][:,:3],F[hit][:,3:6]; nn/=np.linalg.norm(nn,axis=1,keepdims=True)
    cloth=z["solid"]; fc=cloth[f].all(1); lo,hi=x.min(0)-.1,x.max(0)+.1; fc&=((v[f[:,0]]>lo)&(v[f[:,0]]<hi)).all(1)
    m=trimesh.Trimesh(v,f[fc],process=False)
    h=np.full(len(pos),np.nan)
    from trimesh.ray.ray_pyembree import RayMeshIntersector
    ray=RayMeshIntersector(m)
    for sgn in (1,-1):   # nearest crossing in either direction, starting inside
        loc,ri,ti=ray.intersects_location(pos-nn*1e-5*sgn,nn*sgn,multiple_hits=False)
        d=((loc-pos[ri])*nn[ri]).sum(1); face=(m.face_normals[ti]*nn[ri]).sum(1)>.05; ok=face&(abs(d)<.03)
        r,dd=ri[ok],d[ok]; better=np.isnan(h[r])|(abs(dd)<abs(h[r])); h[r[better]]=dd[better]
    H=np.zeros((W,W),np.float32); K=np.zeros((W,W),np.float32); good=~np.isnan(h); yy,xx_=np.nonzero(hit); H[yy[good],xx_[good]]=h[good]*1000; K[yy[good],xx_[good]]=1
    # millimetres per texel along u and v on our own cloth
    P=F[:,:,6:9]*1000
    du=np.linalg.norm(np.gradient(P,axis=1),axis=2); dv=np.linalg.norm(np.gradient(P,axis=0),axis=2)
    fill=lambda a:np.where(hit,np.clip(a,.05,3),0); norm=blur(hit.astype(np.float32),12)+1e-4; du=blur(fill(du).astype(np.float32),12)/norm; dv=blur(fill(dv).astype(np.float32),12)/norm
    print(reg,"covered",round(good.mean(),3),"mm/texel",np.median(du[hit]).round(2),np.median(dv[hit]).round(2)); return H,K,hit,du,dv
if __name__=="__main__":
    for reg in sys.argv[1:]:
        H,K,hit,du,dv=field(reg); np.savez(f"{S}/{reg}_h.npz",H=H,K=K,hit=hit,du=du,dv=dv)
        # fill the holes from around them
        G=H*K;w=K.copy()
        for s in (3,8,20,60):
            a=blur(G if s==3 else H*K,s);b=blur(K,s); H=np.where(K>0,H,np.where(b>1e-3,a/np.maximum(b,1e-3),H))
        px=1/np.median(du[hit]); s=32*px; low=blur(H*hit,s)/np.maximum(1e-3,blur(hit.astype(np.float32),s)); D=(H-low)*hit
        print("relief mm",np.percentile(D[hit],[1,10,50,90,99]).round(1)); cv2.imwrite(f"{S}/{reg}_h.png",np.uint8(np.clip(128+D*18,0,255)))
