#!/bin/bash
# страница сравнения одним файлом: обе версии сцены внутри, поэтому открывается в любом браузере
cd /home/claude/cmpsite; ./build.sh >/dev/null; ES=$(ls /home/claude/dev/node_modules/.bin/esbuild); mkdir -p dist
for v in old new; do sed -i "s#new URL('../img/' + name + '.webp', import.meta.url).href#(window.IMG[name] || '')#" $v/scene.js; grep -c "window.IMG" $v/scene.js
$ES $v/scene.js --bundle --format=iife --global-name=S_$v --alias:three=./lib/three-$v.js --charset=utf8 --legal-comments=inline --outfile=dist/$v.js --log-level=warning; done
python3 - <<'P'
import re,json,base64,glob,os
s=open('index.html').read(); s=re.sub(r'<script type="importmap">.*?</script>\n','',s,flags=re.S)
img={os.path.basename(f)[:-5]:'data:image/webp;base64,'+base64.b64encode(open(f,'rb').read()).decode() for f in sorted(glob.glob('img/*.webp')) if os.path.basename(f).split('_')[0] in ('bark','barkh','foam','lime','plaster','quartz','walnut')}
st={k:json.load(open(f'data/{k}.json')) for k in ('colony','world')}
esc=lambda t:t.replace('</script','<\\/script')
inj='<script>window.IMG='+json.dumps(img)+';\nwindow.STATE='+json.dumps(st,ensure_ascii=False).replace('</','<\\/')+';</script>\n'+''.join('<script>'+esc(open(f'dist/{v}.js').read())+'</script>\n' for v in ('old','new'))
i=s.index('<script type="module">'); s=s[:i]+inj+s[i:]
s=s.replace("(states[k] ||= await (await fetch(`./data/${k}.json`)).json())","(states[k] ||= window.STATE[k])").replace("const m = await import(`./${v.dir}/scene.js`);","const m = v === A ? S_old : S_new;")
assert 'window.STATE[k]' in s and 'S_old : S_new' in s
open('dist/index.html','w').write(s); print(len(s)/1e6,'МБ')
P
