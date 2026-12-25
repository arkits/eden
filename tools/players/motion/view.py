import numpy as np, matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
def sheet(P,parents,file,n=12,views=((0,1),(2,1)),title='',marks=None):
    """P [T,J,3] joints; front (x,y) and side (z,y) strips"""
    T=len(P); fr=np.linspace(0,T-1,n).round().astype(int) if marks is None else marks
    f,ax=plt.subplots(len(views),1,figsize=(1.5*len(fr),2.3*len(views)),squeeze=False)
    for a,(u,v) in zip(ax[:,0],views):
        for k,i in enumerate(fr):
            off=k*1.5-P[i,0,u]
            for j,p in enumerate(parents):
                if p<0: continue
                c='tab:red' if j in SIDE[0] else 'tab:blue' if j in SIDE[1] else 'k'
                a.plot([P[i,j,u]+off,P[i,p,u]+off],[P[i,j,v],P[i,p,v]],c=c,lw=2.2)
            a.text(k*1.5,-.12,str(i),fontsize=7,ha='center')
        a.set_aspect('equal'); a.axis('off'); a.axhline(0,c='.8',lw=.5); a.set_ylim(-.15,2.5)
    f.suptitle(title,fontsize=9); f.tight_layout(pad=.2); f.savefig(file,dpi=75); plt.close(f)
SIDE=[[],[]]
