"""Fit the generator's skeleton to the reference photographs."""
import sys; sys.path.insert(0,'gen')
import kim, numpy as np, torch, cv2
from kimodo.skeleton import SOMASkeleton30
def aa(v):
    a=torch.sqrt((v*v).sum(-1,keepdim=True)+1e-12)[...,None]; x,y,z=v.unbind(-1); o=torch.zeros_like(x)
    K=torch.stack([o,-z,y,z,o,-x,-y,x,o],-1).reshape(*v.shape[:-1],3,3)
    return torch.eye(3)+torch.sin(a)/a*K+(1-torch.cos(a))/(a*a)*(K@K)
S=SOMASkeleton30(); N=[n for n,_ in S.bone_order_names_with_parents]; I={n:i for i,n in enumerate(N)}
PAR=[I[p] if p else -1 for _,p in S.bone_order_names_with_parents]
REST=S.neutral_joints
CAMS={'side':[[0,0,1],[0,1,0],[1,0,0]],   # right=+Z, away=+X
      'front':[[1,0,0],[0,1,0],[0,0,-1]], # right=+X, away=-Z  (camera ahead of him)
      'sideR':[[0,0,-1],[0,1,0],[-1,0,0]]} # right=-Z
P={}
def add(k,cam='side',L='flat',R='flat',**o): P[k]=dict(cam=cam,L=L,R=R,**o)
add('drive1');add('drive2');add('drive3',R='toe');add('drive4',R='toe');add('drive5',R='toe');add('drive6',R='toe')
add('bowl1',L='air',R='air');add('bowl2',L='toe',R='air');add('bowl3');add('bowl4',R='toe',L='heel');add('bowl5',R='toe');add('bowl6',R='toe');add('bowl7',R='air');add('bowl8',R='toe')
add('pull1');add('pull2',R='toe');add('pull3',R='toe');add('pull4');add('pull5',R='toe');add('pull6',R='toe')
add('shots1',R='toe');add('shots2');add('shots3');add('shots4',R='toe',knee='R');add('shots5',R='toe');add('shots6',L='heel',R='toe');add('shots7',R='toe');add('shots8')
add('field1',L='air',R='air');add('field2',L='air',R='air',prone=1);add('field3',R='flat',L='air',cam='front');add('field4');add('field5',cam='sideR',R='toe')
add('field6',L='free',R='free',cam='front');add('field7',cam='front');add('field8',cam='front')
K=list(P)
kp=np.load('ref/kp.npz')
T=lambda a:torch.tensor(np.asarray(a),dtype=torch.float32)
k2=T([kp[k+'_k2'] for k in K]); k3=T([kp[k+'_k3'] for k in K]); sc=T([kp[k+'_s'] for k in K])
C=T([CAMS[P[k]['cam']] for k in K])            # rows: right, up, away
MAP=[(0,'Head',(0,.03,.125),.6),(3,'Head',(.075,.03,.0),.4),(4,'Head',(-.075,.03,.0),.4),
 (5,'LeftArm',(0,0,0),1),(6,'RightArm',(0,0,0),1),(7,'LeftForeArm',(0,0,0),1.3),(8,'RightForeArm',(0,0,0),1.3),(9,'LeftHand',(0,0,0),1.5),(10,'RightHand',(0,0,0),1.5),
 (11,'LeftLeg',(.01,.03,0),.5),(12,'RightLeg',(-.01,.03,0),.5),(13,'LeftShin',(0,0,.03),1.2),(14,'RightShin',(0,0,.03),1.2),(15,'LeftFoot',(0,0,0),1.3),(16,'RightFoot',(0,0,0),1.3),
 (17,'LeftToeBase',(-.03,-.01,.07),.8),(18,'LeftToeBase',(.045,-.01,.04),.6),(19,'LeftFoot',(0,-.05,-.055),.8),
 (20,'RightToeBase',(.03,-.01,.07),.8),(21,'RightToeBase',(-.045,-.01,.04),.6),(22,'RightFoot',(0,-.05,-.055),.8),
 (100,'LeftHand',(.09,0,0),.35),(121,'RightHand',(-.09,0,0),.35)]
ki=[m[0] for m in MAP]; ji=[I[m[1]] for m in MAP]; off=T([m[2] for m in MAP]); w=T([m[3] for m in MAP])
OY=.062 # sole below the lowest joint offset
def marks(G,X): return X[:,ji]+torch.einsum('bjxy,jy->bjx',G[:,ji],off)
sheet=[k.rstrip('0123456789') for k in K]; sh=sorted(set(sheet)); si=torch.tensor([sh.index(s) for s in sheet])
def fit(it=1400,wz=.45,D=5.5):
    B=len(K)
    y=k2[:,ki]; z=k3[:,ki,2]
    cam=torch.stack([y[...,0],-y[...,1]],-1)
    # start: pelvis frame from the detected 3D points
    s0=torch.full((B,),430.)
    p3=torch.cat([cam/s0[:,None,None],z[...,None]],-1); W=torch.einsum('bij,bkj->bki',C.transpose(1,2),p3)
    ix={k:i for i,k in enumerate(ki)}
    left=(W[:,ix[11]]-W[:,ix[12]])+(W[:,ix[5]]-W[:,ix[6]]); up=(W[:,ix[5]]+W[:,ix[6]]-W[:,ix[11]]-W[:,ix[12]])
    up=up/up.norm(dim=-1,keepdim=True); left=left-(left*up).sum(-1,keepdim=True)*up; left=left/left.norm(dim=-1,keepdim=True)
    R0=torch.stack([left,up,torch.linalg.cross(left,up)],-1)
    r=torch.zeros(B,30,3); r[:,I['LeftArm']]=T((0,-.4,-1.1)); r[:,I['RightArm']]=T((0,.4,1.1)); r[:,I['LeftForeArm'],1]=-.4; r[:,I['RightForeArm'],1]=.4; r=r.requires_grad_(); root=((W[:,ix[11]]+W[:,ix[12]])/2).clone(); root[:,1]=.85; root=root.requires_grad_()
    ls=torch.zeros(len(sh),requires_grad=True); ps=torch.zeros(B,requires_grad=True); c0=cam.mean(1).clone().requires_grad_(); z0=torch.zeros(B,requires_grad=True)
    opt=torch.optim.Adam([{'params':[r],'lr':.03},{'params':[root],'lr':.02},{'params':[ls,ps],'lr':.004},{'params':[c0],'lr':2.},{'params':[z0],'lr':.01}])
    sch=torch.optim.lr_scheduler.CosineAnnealingLR(opt,it,.0008)
    reg=torch.full((30,3),.02); 
    for n,v in {'Spine1':(.10,.08,.12),'Spine2':(.10,.08,.12),'Chest':(.10,.08,.12),'Neck1':(.1,.1,.1),'Neck2':(.1,.1,.1),'Head':(.08,.08,.12),'Jaw':(9,9,9),'LeftEye':(9,9,9),'RightEye':(9,9,9),
      'LeftShoulder':(.3,.12,.12),'RightShoulder':(.3,.12,.12),'LeftArm':(.03,.01,.01),'RightArm':(.03,.01,.01),'LeftForeArm':(.03,.004,.6),'RightForeArm':(.03,.004,.6),'LeftHand':(.1,.1,.08),'RightHand':(.1,.1,.08),
      'LeftLeg':(.005,.03,.03),'RightLeg':(.005,.03,.03),'LeftShin':(.004,.6,.8),'RightShin':(.004,.6,.8),'LeftFoot':(.03,.08,.15),'RightFoot':(.03,.08,.15),'LeftToeBase':(.05,2,2),'RightToeBase':(.05,2,2),
      'LeftHandThumbEnd':(9,9,9),'RightHandThumbEnd':(9,9,9),'LeftHandMiddleEnd':(9,9,9),'RightHandMiddleEnd':(9,9,9),'Hips':(0,0,0)}.items(): reg[I[n]]=T(v)
    m2=(sc[:,ki].clamp(0,1)**2)*w
    for t in range(it):
        opt.zero_grad(); L=aa(r); L=torch.cat([(R0@L[:,0])[:,None],L[:,1:]],1)
        G,X,_=S.fk(L,root); M=marks(G,X)
        q=torch.einsum('bij,bkj->bki',C,M); d=q[...,2]-root[:,None]@C[:,2,:,None] .squeeze(-1)[:,:,None] if False else q[...,2]-(C[:,2]*root).sum(-1,keepdim=True)
        s=430*torch.exp(ls[si]+ps)[:,None]
        px=q[...,:2]*(D/(D+d))[...,None]*s[...,None]+c0[:,None]
        e=((px-cam)/430)
        loss=(torch.sqrt((e**2).sum(-1)+1e-4)*m2).sum(-1)*6
        dz=(d+z0[:,None])-(z-z[:,[ix[11],ix[12]]].mean(1,keepdim=True))
        loss=loss+(torch.sqrt(dz**2+.0025)*m2).sum(-1)*wz*6
        loss=loss+((r**2)*reg).sum((1,2))*2+40*ps**2
        # hinges and limits
        for a,sg in (('Left',1),('Right',-1)):
            el=r[:,I[a+'ForeArm'],1]*-sg; loss=loss+30*torch.relu(-el)**2+30*torch.relu(el-2.55)**2
            kn=r[:,I[a+'Shin'],0]; loss=loss+30*torch.relu(-kn+.03)**2+30*torch.relu(kn-2.6)**2
            f=r[:,I[a+'Foot'],0]; loss=loss+20*torch.relu(f.abs()-.75)**2
        # ground
        for a,o,q0 in (('Left','L',(17,18,19)),('Right','R',(20,21,22))):
            h=M[:,[ix[c] for c in q0],1]-.012
            loss=loss+60*(torch.relu(-h)**2).sum(-1)
            for b,k in enumerate(K):
                m=P[k][o]
                if m=='flat': loss[b]=loss[b]+60*(h[b]**2).sum()
                if m=='toe': loss[b]=loss[b]+60*(h[b,:2]**2).sum()
                if m=='heel': loss[b]=loss[b]+60*(h[b,2]**2)
                if P[k].get('knee')==o: loss[b]=loss[b]+60*(X[b,I[a+'Shin'],1]-.06)**2
        loss.sum().backward(); opt.step(); sch.step()
        if t%200==0: print(t,loss.sum().item(),flush=True)
    err=(((px-cam)**2).sum(-1).sqrt()*(m2>.1)).sum(-1)/(m2>.1).sum(-1)
    return L.detach(),root.detach(),X.detach(),G.detach(),px.detach(),err.detach(),s.detach()
if __name__=='__main__':
    L,root,X,G,px,err,s=fit()
    for k,e,a in zip(K,err,s): print(k,'%.1fpx'%e,'%.0f px/m'%a)
    np.savez('ref/fit.npz',keys=K,L=L.numpy(),root=root.numpy(),X=X.numpy(),G=G.numpy())
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    for name in sh:
        ks=[i for i,k in enumerate(K) if sheet[i]==name]
        f,ax=plt.subplots(3,len(ks),figsize=(2.6*len(ks),7.8))
        for c,b in enumerate(ks):
            ax[0,c].imshow(cv2.imread(f'ref/{K[b]}.png')[...,::-1]); 
            q=torch.einsum('ij,kj->ki',C[b],X[b]); 
            ax[0,c].scatter(px[b,:,0],-px[b,:,1],s=9,c='lime'); ax[0,c].axis('off'); ax[0,c].set_title(K[b],fontsize=8)
            for r_,(u,v,su) in enumerate([(0,1,1),(0,2,-1)],1):  # from bowler, from above
                a=ax[r_,c]; Y=X[b].numpy()
                for j,p in enumerate(PAR):
                    if p<0: continue
                    col='tab:red' if N[j].startswith('Left') else 'tab:blue' if N[j].startswith('Right') else 'k'
                    a.plot([Y[j,u]*(1 if r_==1 else 1),Y[p,u]],[Y[j,v],Y[p,v]],c=col,lw=2)
                a.set_aspect('equal'); o=Y[0]; a.set_xlim(o[u]-1.1,o[u]+1.1); a.tick_params(labelsize=5); 
                if r_==1: a.set_ylim(-.1,2.3); a.axhline(0,c='.7')
        f.tight_layout(pad=.2); f.savefig(f'ref/fit_{name}.png',dpi=70)
