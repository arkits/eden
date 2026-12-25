import cv2,numpy as np,time,sys
from rtmlib import Wholebody3d
R='/home/archit/.t3/projects/eden/tools/.cache/motion_ref/'
m=Wholebody3d(mode='balanced',backend='onnxruntime',device='cpu')
out={}
for n,c,r in [('drive',3,2),('bowl',4,2),('pull',3,2),('shots',4,2),('field',4,2)]:
    im=cv2.imread(R+n+'.png'); H,W=im.shape[:2]
    for i in range(c*r):
        x0=(i%c)*W//c; y0=(i//c)*H//r
        p=im[y0+12:y0+H//r-12, x0+12:x0+W//c-12]
        cv2.imwrite(f'ref/{n}{i+1}.png',p)
        t=time.time(); k,s,ks,k2=m(p)
        b=int(np.argmax(s[:,:17].mean(1)))
        print(n,i+1,k.shape,round(time.time()-t,1), s[b,:17].mean().round(2), k[b,:,2].min().round(2),k[b,:,2].max().round(2))
        out[f'{n}{i+1}_k3']=k[b];out[f'{n}{i+1}_k2']=k2[b];out[f'{n}{i+1}_s']=s[b]; out[f'{n}{i+1}_wh']=np.array(p.shape[:2])
np.savez('ref/kp.npz',**out)
