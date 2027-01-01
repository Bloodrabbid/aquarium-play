import sys,glob,os
import numpy as np
from PIL import Image
w=sys.argv[1]; A=sys.argv[2] if len(sys.argv)>2 else 'base'
for f in sorted(glob.glob(f'{A}_{w}_*.png')):
    n=f.replace(A+'_','new_',1)
    if not os.path.exists(n): continue
    a=Image.open(f).convert('RGB');b=Image.open(n).convert('RGB')
    if a.size!=b.size: continue
    x=np.asarray(a).astype(int);y=np.asarray(b).astype(int);d=np.abs(x-y).max(2);print(f'{f[len(A)+1:-4]:18s} сред {d.mean():.3f}  >8: {(d>8).mean()*100:.2f} %  >24: {(d>24).mean()*100:.2f} %  макс {d.max()}  яркость {x.mean():.2f} -> {y.mean():.2f}')
