import sys
from source import *
import scipy.sparse as sp, scipy.sparse.linalg as sl
from scipy.spatial import cKDTree
import trimesh, cv2
def normals(p,t):
    n=np.zeros_like(p); a,b,c=p[t[:,0]],p[t[:,1]],p[t[:,2]]; q=np.cross(b-a,c-a)
    for i in t.T: np.add.at(n,i,q)
    return n/np.maximum(1e-12,np.linalg.norm(n,axis=1,keepdims=True))
def ramp(x,a,b):
    t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
kind,name,out=sys.argv[1:4]; mirror=len(sys.argv)>4 and sys.argv[4]=="mirror"
pose=sys.argv[5] if len(sys.argv)>5 else f"{S}/idle.json"
p,uv,tri=ours(pose,"M_Shirt" if kind=="shirt" else "M_Trousers")
v,c,f=scan(name)
if mirror: v=v*[-1,1,1]; f=f[:,::-1]
# which scan points are the garment
tree=cKDTree(v); near=tree.query(v,k=24,workers=-1)[1]; soft=np.median(c[near],1)
r,g,b=soft.T; lum=soft.mean(1)
skin=(r>b+.08)
if name.startswith("HSR0040"): cloth=(lum<.27)&(b>r-.01)&(v[:,1]>.915)&(v[:,1]<1.66) if kind=="shirt" else (lum>.2)&(b>r+.03)&(v[:,1]<1.05)&(v[:,1]>.45)
else:
    cloth=~skin&(v[:,1]>.80)&(v[:,1]<1.44) if kind=="shirt" else ~skin&(v[:,1]<.93)&(v[:,1]>.1)&(lum>.55)
print("garment points",cloth.sum(), v[cloth].min(0),v[cloth].max(0))
vn=normals(v,f)
# line the two garments up roughly
main=(uv[:,1]<.66)|((uv[:,1]>.67)&(uv[:,1]<.89)) if kind=="shirt" else uv[:,1]>.07
q=p.copy(); src=p[main]; lo,hi=np.percentile(v[cloth],[.3,99.7],axis=0); a,z=src.min(0),src.max(0)
size=(hi-lo)/(z-a); size[1]=size[1]
if kind=="shirt": # the collars differ, so use the hem and the points of the shoulders
    pass
q=(p-(a+z)/2)*size+(lo+hi)/2
if kind=="shirt":
    # hem and shoulder heights, chest width, and the middle of each cuff
    H={"HSR0040-Body-074":dict(y=(.94,1.57),cx=-.028,cz=.03,w=1.17,cuff={-1:(-.255,1.305,-.045),1:(.228,1.305,.05)}),
       "HSR0040-Body-086":dict(y=(.94,1.56),cx=-.06,cz=-.02,w=1.17,cuff={-1:(-.275,1.305,-.09),1:(.185,1.305,.02)})}[name]
    if mirror: H=dict(H,cx=-H["cx"],cuff={-k:(-a_,b_,c_) for k,(a_,b_,c_) in H["cuff"].items()})
    q=np.stack([p[:,0]*H["w"]+H["cx"],H["y"][0]+(p[:,1]-.915)*(H["y"][1]-H["y"][0])/(1.5-.915),(p[:,2]-.01)*1.1+H["cz"]],1)
    arm=(uv[:,1]>.66)&(uv[:,1]<.898)|((uv[:,1]>.95)&(abs(p[:,0])>.15)&(p[:,1]<1.22)&(p[:,1]>1.1))
    drop=np.where(uv[:,1]<.898,ramp(uv[:,1],.66,.89),1)
    for s_ in(-1,1):
        m=arm&(np.sign(p[:,0])==s_); ring=m&(uv[:,1]>.88)&(uv[:,1]<.898); q[m]+=(np.array(H["cuff"][s_])-(q[ring].min(0)+q[ring].max(0))/2)*drop[m,None]
key=np.round(p*1e4).astype(int); _,first,weld=np.unique(key,axis=0,return_index=True,return_inverse=True); weld=weld.ravel()
wt=weld[tri]; wt=wt[(wt[:,0]!=wt[:,1])&(wt[:,1]!=wt[:,2])&(wt[:,0]!=wt[:,2])]; n=len(first); x0=q[first]
e=np.unique(np.sort(np.concatenate([wt[:,[0,1]],wt[:,[1,2]],wt[:,[2,0]]]),1),axis=0)
ln=np.linalg.norm(x0[e[:,0]]-x0[e[:,1]],axis=1); w=1/np.maximum(ln,.002)
W=sp.coo_matrix((np.r_[w,w],(np.r_[e[:,0],e[:,1]],np.r_[e[:,1],e[:,0]])),(n,n)).tocsr()
deg=np.asarray(W.sum(1)).ravel(); L=sp.diags(1/deg)@(sp.diags(deg)-W)
area=np.bincount(wt.ravel(),np.repeat(np.linalg.norm(np.cross(x0[wt[:,1]]-x0[wt[:,0]],x0[wt[:,2]]-x0[wt[:,0]]),axis=1)/6,3),n)
usable=np.zeros(n,bool); usable[weld[main]]=True
ids=np.flatnonzero(cloth); kd=cKDTree(v[ids])
x=x0.copy(); LL=(L.T@sp.diags(area)@L); G=(sp.diags(deg)-W)
for it,(stiff,reach) in enumerate([(3e1,.12),(1e1,.11),(3e0,.11),(1e0,.11),(3e-1,.10),(1e-1,.08),(1e-1,.07),(4e-2,.06),(4e-2,.05),(2e-2,.05),(2e-2,.05),(1e-2,.045),(1e-2,.045)]):
    nn=normals(x,wt); d,j=kd.query(x,k=30,workers=-1); cand=ids[j]; dot=(vn[cand]*nn[:,None]).sum(2)
    cost=d+np.where(dot>.45,0,9); best=cost.argmin(1); t=cand[np.arange(n),best]; ok=usable&(cost.min(1)<reach)
    tn=vn[t]; u=area*ok
    A=sp.lil_matrix((1,1)); blocks=[[None]*3 for _ in range(3)]
    for r_ in range(3):
        for s_ in range(3):
            m=sp.diags(u*(tn[:,r_]*tn[:,s_]*.9+(.1 if r_==s_ else 0)))
            blocks[r_][s_]=m+(stiff*1e2*LL*1e0+ (1e-6)*G+1e-8*sp.identity(n) if r_==s_ else 0)
    H=sp.bmat(blocks).tocsc(); gap=v[t]-x0
    rhs=np.concatenate([u*((gap*tn).sum(1)*tn[:,r_]*.9+gap[:,r_]*.1) for r_ in range(3)])
    disp=sl.spsolve(H,rhs).reshape(3,-1).T; x=x0+disp
    print(it,"ok",ok.sum(),"of",usable.sum(),"gap mm",round(1000*np.median(np.abs(((v[t]-x)*tn).sum(1))[ok]),2),flush=True)
solid=(~skin)&(v[:,1]>.925)&(v[:,1]<1.7) if kind=='shirt' else cloth&(v[:,1]<.865)
if name=='HSR0040-Body-074': solid&=~((lum>.33)&(v[:,1]<1.0))
np.savez(f"{S}/{out}.npz",solid=solid,x=x[weld],p=p,uv=uv,tri=tri,cloth=cloth,main=main,mirror=mirror,name=name,ok=ok[weld])
# picture: ours over the scan
def draw(P,C,ax,W=560,H=700,y0=.75 if kind=="shirt" else .0):
    im=np.full((H,W,3),40,np.uint8); k=750
    X=P[:,0] if ax==0 else -P[:,0] if ax==1 else -P[:,2]; Z=P[:,2] if ax==0 else -P[:,2] if ax==1 else P[:,0]
    o=np.argsort(Z); a=np.int32(W/2+X[o]*k); b=np.int32(H-(P[o,1]-y0)*k); g=(a>=0)&(a<W)&(b>=0)&(b<H); im[b[g],a[g]]=C[o][g]*255; return im
S1=np.concatenate([(x[wt]*w[:,:,None]).sum(1) for w in np.random.dirichlet([1,1,1],(40,len(wt)))]); sh=normals(x,wt)[wt[:,0]]; sh=np.tile(sh,(40,1))
shade=lambda n:np.clip(n@np.array([.5,.5,.7])*.6+.35,0,1)[:,None]*[1,1,1]
row=[draw(S1,shade(sh)*[1,.7,.4],a) for a in(0,1,2)]+[draw(v[cloth],shade(vn[cloth]),a) for a in (0,1,2)]
cv2.imwrite(f"{S}/{out}.jpg",np.concatenate([np.concatenate(row[:3],1),np.concatenate(row[3:],1)],0))
