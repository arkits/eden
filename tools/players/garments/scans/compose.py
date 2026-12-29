import sys
from relief import *; from PIL import Image; import subprocess,re
R=ROOT; P=R+"/public/models/players/"
src=open(R+"/tools/players/garments/bake.py").read(); m=re.search(r"def seam\(.*?\n(?=def norm_rgb)",src,re.S).group(0)
fade=lambda x:(lambda t:t*t*(3-2*t))(np.clip(x,0,1))
exec(m)
def old(name):
    raw=subprocess.run(["git","show",f"{BEFORE}:public/models/players/{name}.webp"],cwd=R,capture_output=True).stdout; import io
    a=np.asarray(Image.open(io.BytesIO(raw)).convert("RGB").resize((W,W),Image.BOX)).astype(np.float32)/127.5-1
    z=np.maximum(.3,a[:,:,2]); return np.stack([a[:,:,0]/z,a[:,:,1]/z],2)      # x, y up
def slopes(reg,base,limit=1.3):
    if not os.path.exists(f"{S}/{reg}_h.npz"): 
        H,K,hit,du,dv=field(reg); np.savez(f"{S}/{reg}_h.npz",H=H,K=K,hit=hit,du=du,dv=dv)
    z=np.load(f"{S}/{reg}_h.npz"); H,K,hit,du,dv=[z[k].astype(np.float32) for k in("H","K","hit","du","dv")]
    b=blur(K,3)+1e-6; F=np.where(K>0,H,blur(H*K,3)/b); F=cv2.GaussianBlur(F,(0,0),1.6)
    px=1/np.median(du[hit>0]); s=42*px; low=blur(F*K,s)/np.maximum(1e-3,blur(K,s)); F=F-low
    gx=cv2.Sobel(F,cv2.CV_32F,1,0,ksize=3)/8/np.maximum(du,.1); gy=cv2.Sobel(F,cv2.CV_32F,0,1,ksize=3)/8/np.maximum(dv,.1)
    mag=np.hypot(gx,gy); valid=cv2.erode(K,np.ones((9,9)))*(mag<3); valid=cv2.GaussianBlur(cv2.erode(valid,np.ones((5,5))),(0,0),4)*valid
    k=limit*np.tanh(mag/limit)/np.maximum(mag,1e-6)
    A=np.stack([-gx*k,gy*k],2)*valid[:,:,None]; fillv=np.stack([blur(A[:,:,i],10) for i in(0,1)],2)/(blur(valid,10)[:,:,None]+.25)
    return A+(fillv*.4+base*.8)*(1-valid[:,:,None])*hit[:,:,None],hit,px
def cavity(G,px):
    # integrate the slopes, then see how far each point lies below its surroundings
    n=W; fx=np.fft.fftfreq(n)[None]*2*np.pi; fy=np.fft.fftfreq(n)[:,None]*2*np.pi; gx,gy=-G[:,:,0]/px,G[:,:,1]/px
    d=fx**2+fy**2; d[0,0]=1; Z=(-1j*fx*np.fft.fft2(gx)-1j*fy*np.fft.fft2(gy))/d; Z[0,0]=0; h=np.fft.ifft2(Z).real.astype(np.float32)
    o=np.zeros_like(h)
    for s,w in((4,.8),(10,.5),(24,.22)): o+=w*np.maximum(0,blur(h,s*px)-h)
    e=np.zeros_like(h)
    for s,w in((4,.5),(10,.25)): e+=w*np.maximum(0,h-blur(h,s*px))
    return .38+.62*np.exp(-o*.42), e
def compose(kind,G,px,size):
    c,e=cavity(G,px); a=cv2.resize(np.load(f'{S}/{kind}_ao.npy'),(W,W),interpolation=cv2.INTER_CUBIC); c=c*np.clip(a,0,1)**.6; G=cv2.resize(G,(size,size),interpolation=cv2.INTER_CUBIC); c=cv2.resize(c,(size,size)); shirt=kind=="shirt"
    out=np.empty((size,size,3),np.uint8); u=np.arange(size,dtype=np.float32)[None]/size
    for j in range(0,size,512):
        v=np.arange(j,j+512,dtype=np.float32)[:,None]/size; X,Y=u*size,v*size; d=seam(u,v,shirt)*size; bump=lambda o,w:np.exp(-((d-o)/w)**2); s=1. if shirt else .65
        groove=bump(0,3*s); threads=(bump(5*s,1.6*s)+bump(12*s,1.6*s))*(.6+.4*np.cos(X*.66+Y*.53)); h=s*(.54*threads-.97*groove+.24*bump(-5*s,3*s))+s*.55*bump(0,19*s)*np.sin(X*.235+Y*.15)
        h=h+.043*np.sin(X*1.18+np.cos(Y*1.33)*1.25)*np.cos(Y*1.52)+.021*np.cos(X*2.22+Y*.76)
        if shirt: h=h+np.where((u>.68)&(u<.74)&(v>.898)&(v<.951),np.cos(X*.94)*.075,0)
        else: h=h+np.cos(X*.31)*fade((.066-v)/.018)*1.23
        dy,dx=np.gradient(h); x=G[j:j+512,:,0]-dx*.8; y=G[j:j+512,:,1]+dy*.8; m=1/np.sqrt(1+x*x+y*y)
        out[j:j+512]=np.uint8(np.clip(np.stack([127.5+127.5*x*m,127.5+127.5*y*m,255*np.clip(c[j:j+512]*(1-.25*groove),0,1)],2)+.5,0,255))
    return out
def write(name,im): Image.fromarray(im).save(P+name+".webp",quality=92,method=4); print(name,os.path.getsize(P+name+".webp")//1000,"KB")
if __name__=="__main__":
    base=old("kit_shirt_normal"); tb=old("kit_trousers_normal"); a,hit,px=slopes("s74",base); b,_,_=slopes("s86",base); t,_,pt=slopes("t42",tb)
    keep=np.arange(W)[:,None]/W; collar=(keep>.893)[:,:,None]
    ra=old("shirt_fold_raise"); tw=tw_=old("shirt_fold_twist")
    U=np.arange(W)[None]/W; strip=(fade((U-.17)/.02)*fade((.262-U)/.012)*fade((.275-keep)/.04))[:,:,None]   # the scanned shirt's own buttons
    a=a*(1-strip)+base*strip; b=b*(1-strip)+tw_*strip; a=np.where(collar,base,a); write("kit_shirt_normal",compose("shirt",a,px,4096))
    write("shirt_fold_raise",compose("shirt",np.where(collar,ra,.45*a+.95*ra),px,4096)); write("shirt_fold_twist",compose("shirt",np.where(collar,tw,.85*b+.45*tw),px,4096))
    be=old("trousers_fold_bend"); f=fade((keep-.225)/.06)[:,:,None]; t=f*t+(1-f)*tb
    U=np.arange(W)[None]/W; pinch=np.exp(-(((U-.33)/.045)**2+((keep-.355)/.05)**2)**2)[:,:,None]; t=t*(1-.75*pinch)+tb*.4*pinch   # the scanned pocket is caught in a hard pinch here
    
    write("kit_trousers_normal",compose("trousers",t,pt,2048)); write("trousers_fold_bend",compose("trousers",.65*t+.8*be,pt,2048))
