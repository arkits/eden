import sys
from shape import *; from PIL import Image
def hem(g,rows,px):   # the edge above throws a little shade on what comes out from under it
    dark=np.zeros(g.shape,np.uint8); dark[rows]=g[rows]<.45; d=cv2.distanceTransform(1-dark,cv2.DIST_L2,5)/px; return .3+.7*fade(d/34)**.7
s=np.load(A+"M_Shirt_5752_idle.npy");t=np.load(A+"M_Trousers_4692_idle.npy");a=np.load(A+"M_Skin_13036_idle.npy")
rim=hem(t,np.s_[:110],1/(.49*4)); top=np.arange(512)[:,None]<118
# a shorter shirt, such as the umpire's, shows more of the top, so nothing hidden there is darker than the rim
t=np.where(top,np.maximum(t,.6),t)*np.where(top&(t<.45),1,rim); t[:118]=np.maximum(t[:118],.45)
s=np.maximum(s,.45); np.save(A+"shirt_ao.npy",s); np.save(A+"trousers_ao.npy",t); np.save(A+"arms_ao.npy",a)
for n,g,z in(("kit_shirt_orm",s,4096),("kit_trousers_orm",t,2048),("arms_orm",a,2048)):
    im=np.asarray(Image.open(A+n+".webp").convert("RGB")).copy(); g=cv2.resize(g,(z,z),interpolation=cv2.INTER_CUBIC)
    r=g if n!="arms_orm" else g*im[:,:,0]/255; im[:,:,0]=np.uint8(np.clip(r,0,1)*255); Image.fromarray(im).save(A+n+".new.webp",quality=90,method=4); print(n,im.mean((0,1)).round())
