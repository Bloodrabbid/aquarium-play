import sys,glob,os
import numpy as np
from PIL import Image
w=sys.argv[1] if len(sys.argv)>1 else 'colony'
for f in sorted(glob.glob(f'old_{w}_*.png')):
    n=f.replace('old_','new_',1)
    if not os.path.exists(n): continue
    a=np.asarray(Image.open(f).convert('RGB')).astype(int); b=np.asarray(Image.open(n).convert('RGB')).astype(int)
    d=np.abs(a-b).max(2); print(f'{f[4:-4]:18s} сред {d.mean():.3f}  >8: {(d>8).mean()*100:.2f} %  макс {d.max()}')
