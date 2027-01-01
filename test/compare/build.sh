#!/bin/bash
# собрать страницу сравнения: старая версия из клона, новая из рабочей копии
cd /home/claude/cmpsite; M="scene creatures tray land landlife decor critters bench mind items vine"
rm -rf old new; mkdir old new; for f in $M; do cp /home/claude/bloodrabbid/theirs2/$f.js old/; cp /home/claude/work/$f.js new/; done; for f in near closeup; do [ -f /home/claude/work/$f.js ] && cp /home/claude/work/$f.js new/; done
for d in old new; do sed -i "s#new URL('./img/'#new URL('../img/'#" $d/*.js; grep -l "img/" $d/*.js; done; mkdir -p img; cp /home/claude/work/img/* img/
python3 - <<'P'
s=open('/home/claude/dev/node_modules/three/build/three.module.min.js').read()
n=s.count('4294967295*Math.random()'); assert n==4
s=s.replace('4294967295*Math.random()','4294967295*__ur()')
i=s.index('*/')+2 if s.startswith('/**') else 0
s=s[:i]+'\n/* three.js r170; ids of objects come from their own numbers, so that both versions of the scene see the same Math.random */\nlet __us=7;const __ur=()=>{__us=(__us*16807)%2147483647;return __us/2147483647};\n'+s[i:]
for v in ('old','new'): open(f'lib/three-{v}.js','w').write(s)
P
python3 - <<'P'
for v in ('old','new'):
    f=f'{v}/scene.js';s=open(f).read();a='debug: { ';assert s.count(a)==1,(v,s.count(a));s=s.replace(a,'debug: { mirRate(v) { mirEvery = v; mirMs = 16.7; mirCalm = 0; }, ');open(f,'w').write(s)
P
cp /home/claude/ab/cmp/*.json data/; ls old new | tr '\n' ' '; du -sh .
