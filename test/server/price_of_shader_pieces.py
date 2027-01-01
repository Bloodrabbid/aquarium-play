# цена кусков шейдера: vary.py файл
import re,sys,os,subprocess,shutil
f=sys.argv[1]; s=open(f).read(); i=s.index('[fragment shader]'); V,F=s[:i],s[i:]
def fn(t,sig,body):
    k=t.rindex(sig); t=fn1(t,k,body)
    while (k:=t.rfind(sig,0,k))>=0: t=fn1(t,k,body)
    return t
def fn1(t,a,body):
    b=t.index('{',a); d=0
    for k in range(b,len(t)):
        if t[k]=='{': d+=1
        if t[k]=='}':
            d-=1
            if not d: return t[:b]+'{ '+body+' }'+t[k+1:]
T={'base':lambda t:t}
def add(n,sig,body): T[n]=lambda t,sig=sig,body=body:fn(t,sig,body)
add('shade=1','float aqShade(vec3 p)','return 1.;'); add('caustic=1','vec3 aqCaustic(vec3 p)','return vec3(1.);')
add('grade=c','vec3 aqGrade(vec3 c, vec2 fc)','return c;')
add('full=const','void aqFull(','D=S=L=G=A=vec3(.3);')
add('ggx=.1','F_ aqGgx(','return F_(.1);')
T['nonormalmap']=lambda t:re.sub(r'#define USE_NORMALMAP_TANGENTSPACE[^\n]*|#define USE_NORMALMAP\b[^\n]*','',t)
T['flat']=lambda t:fn(t[:t.rindex('void main')]+t[t.rindex('void main'):],'void main() {','pc_fragColor=vec4(.5);') if 'void main() {' in t else t
d='/home/claude/agx/cv'; shutil.rmtree(d,ignore_errors=True); os.mkdir(d)
for n,g in T.items():
    try: open(f'{d}/{n.replace("=","_").replace(".","")}.shader_test','w').write(V+g(F))
    except ValueError as e: print(n,'нет')
o=subprocess.run(['/home/claude/agx/sdb.sh',d],capture_output=True,text=True); 
for m in re.finditer(r'(\S+)\.shader_test - FS shader: (\d+) instrs',o.stdout+o.stderr): print(m[1].split('/')[-1],m[2])
