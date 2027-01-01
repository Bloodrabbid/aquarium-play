import sys
from PIL import Image
import numpy as np
f=lambda p:np.asarray(Image.open(p).convert('RGB')).astype(int)
a,c=f(sys.argv[1]),f(sys.argv[2]);d=np.abs(a-c).max(2);print('сред %.3f >8 %.2f%% >24 %.2f%% макс %d ярк %.2f -> %.2f'%(d.mean(),(d>8).mean()*100,(d>24).mean()*100,d.max(),a.mean(),c.mean()))
if len(sys.argv)>3:
  h,w=d.shape;o=np.zeros((h*2,w*2,3),'uint8');o[:h,:w]=a;o[:h,w:]=c;o[h:,:w]=np.clip(np.abs(a-c)*4,0,255);o[h:,w:]=np.clip((c-a).mean(2)*6+128,0,255)[...,None];Image.fromarray(o).save(sys.argv[3])
