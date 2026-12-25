import torch as _t
if not hasattr(_t.jit,"script"): _t.jit.script=lambda f=None,**k:(f if f is not None else (lambda g:g))
"""Kimodo on CPU with embeddings from the GGUF encoder, cached by prompt."""
import hashlib, os, subprocess, sys, pathlib
import numpy as np, torch
R=pathlib.Path.home()/'.cache/eden-motion'
C=R/'gen/emb'; C.mkdir(parents=True,exist_ok=True)
torch.set_num_threads(int(os.environ.get('T','6')))
from kimodo.sanitize import sanitize_texts
def path(t): return C/(hashlib.sha1(t.encode()).hexdigest()+'.npy')
def embed(texts):
    texts=sanitize_texts(texts)
    miss=[t for t in dict.fromkeys(texts) if t.strip() and not path(t).exists()]
    if miss:
        (C/'q.txt').write_text('\n'.join(miss)+'\n')
        subprocess.run([str(R/'kimodo.cpp/build/kmd-encode'),str(R/'kimodo.cpp/Llama-3-Kimodo-Q8_0.gguf'),str(C/'q.txt'),str(C/'q.f32')],check=True,env={**os.environ,'KIMODO_TEXT_LAYER_CHUNK':'8','KIMODO_THREADS':'8'},stderr=subprocess.DEVNULL)
        a=np.fromfile(C/'q.f32','f4').reshape(-1,4096); assert len(a)==len(miss)
        for t,v in zip(miss,a): np.save(path(t),v)
    return torch.from_numpy(np.stack([np.load(path(t)) if t.strip() else np.zeros(4096,'f4') for t in texts]))[:,None]
class Enc:
    def __call__(self,texts): return embed(list(texts)),[1]*len(texts)
    def to(self,*a,**k): return self
    def eval(self): return self
_m=None
def model():
    global _m
    if _m is None:
        os.environ['CHECKPOINT_DIR']=str(R/'models')
        from kimodo.model.load_model import load_model
        _m=load_model('Kimodo-SOMA-RP-v1.2',device='cpu',text_encoder=Enc())
    return _m
