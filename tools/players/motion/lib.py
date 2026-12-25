"""Pose and motion helpers shared by the motion scripts. Work files live in ~/.cache/eden-motion."""
import sys, time, zlib, pathlib
HERE = pathlib.Path(__file__).parent; WORK = pathlib.Path.home() / ".cache/eden-motion"; RAW = WORK / "raw"; RAW.mkdir(exist_ok=True)
sys.path.insert(0, str(HERE))
import kim, view, numpy as np, torch
hash_ = lambda s: zlib.crc32(s.encode()) % 100000
from kimodo.skeleton import SOMASkeleton30
from kimodo.constraints import FullBodyConstraintSet,Root2DConstraintSet
S=SOMASkeleton30(); N=[n for n,_ in S.bone_order_names_with_parents]; I={n:i for i,n in enumerate(N)}
PAR=[I[p] if p else -1 for _,p in S.bone_order_names_with_parents]
F=np.load(HERE / 'poses.npz'); FK={k:i for i,k in enumerate(F['keys'])}
def Ry(a): c,s=np.cos(a),np.sin(a); return np.array([[c,0,s],[0,1,0],[-s,0,c]],'f4')
def ax(v):
    v=np.asarray(v,'f8'); a=np.linalg.norm(v)
    if a<1e-9: return np.eye(3)
    x,y,z=v/a; K=np.array([[0,-z,y],[z,0,-x],[-y,x,0]]); return np.eye(3)+np.sin(a)*K+(1-np.cos(a))*K@K
def fk(L,root):
    g,x,_=S.fk(torch.tensor(np.asarray(L),dtype=torch.float32)[None],torch.tensor(np.asarray(root),dtype=torch.float32)[None]); return g[0].numpy(),x[0].numpy()
def pose(name,pin=None,at=(0,0),yaw=0,rot=None,up=0,mirror=False):
    """A fitted pose. pin: joint placed at floor point `at`; rot: {joint: axis-angle added in the parent frame, degrees}"""
    L=F['L'][FK[name]].astype('f8').copy(); r=F['root'][FK[name]].astype('f8').copy()
    for j,v in (rot or {}).items(): L[I[j]]=ax(np.radians(v))@L[I[j]]
    if mirror:
        M=np.diag([-1.,1,1]); q=L.copy()
        for n in N:
            m=n.replace('Left','@').replace('Right','Left').replace('@','Right'); q[I[n]]=M@L[I[m]]@M
        L=q; r=r*[-1,1,1]
    if yaw: R=Ry(np.radians(yaw)); L[0]=R@L[0]; r=R@r
    g,x=fk(L,r)
    if pin is not None:
        c=x[[I[p] for p in ([pin] if isinstance(pin,str) else pin)]].mean(0); r[0]+=at[0]-c[0]; r[2]+=at[1]-c[2]
    r[1]+=up
    return L,r
def heading(L): f=L[0]@[0,0,1.]; return np.arctan2(f[0],f[2])
def gen(prompt,n,keys,samples=2,steps=60,seed=0,cfg=(2.,2.),path=None,post=False):
    """keys: [(frame,(L,root))]; returns global rotations, joints in the keys' own space"""
    m=kim.model(); torch.manual_seed(seed)
    h=heading(keys[0][1][0]) if keys else 0; o=keys[0][1][1]*[1,0,1] if keys else np.zeros(3); R=Ry(-h).astype('f8')
    cs=[]
    if keys:
        G,X=[],[]
        for f,(L,r) in keys:
            L=L.copy(); L[0]=R@L[0]; g,x=fk(L,R@(r-o)); G.append(g); X.append(x)
        cs=[FullBodyConstraintSet(m.skeleton,torch.tensor([f for f,_ in keys]),torch.tensor(np.stack(X)),torch.tensor(np.stack(G)))]
    out=m(prompt,n,steps,num_samples=samples,constraint_lst=cs,cfg_weight=list(cfg),return_numpy=True,post_processing=post,progress_bar=lambda x:x)
    g=np.einsum('ij,btnjk->btnik',R.T,out['global_rot_mats']); x=np.einsum('ij,btnj->btni',R.T,out['posed_joints'])+o
    return dict(G=g,X=x,contacts=out['foot_contacts'])
TMP = str(RAW / '_s.png')
def names77():
    sk=kim.model().output_skeleton; return [a for a,_ in sk.bone_order_names_with_parents],[p for _,p in sk.bone_order_names_with_parents]
def sheet(o,file,marks=None,title='',views=((2,1),(0,1))):
    n,p=names77(); par=[n.index(q) if q else -1 for q in p]
    view.SIDE[:]=[[i for i,a in enumerate(n) if a.startswith('Left')],[i for i,a in enumerate(n) if a.startswith('Right')]]
    from PIL import Image; ims=[]
    for k,x in enumerate(o['X']): view.sheet(x,par,TMP,title=f'{title} #{k}',marks=marks,views=views); ims.append(Image.open(TMP).convert('RGB'))
    W=max(i.width for i in ims); H=sum(i.height for i in ims); a=Image.new('RGB',(W,H)); y=0
    for i in ims: a.paste(i,(0,y)); y+=i.height
    a.save(file)
def err(o,keys):
    n,_=names77(); ix=[n.index(a) for a in N]
    for k,x in enumerate(o['X']): print(k,[round(float(np.linalg.norm(x[f][ix]-fk(*p)[1],axis=-1).mean())*100,1) for f,p in keys],'cm')
