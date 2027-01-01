// Обычный сценарий для чужой страницы: подключает несколько версий игры рядом, у каждой своя копия three.js (заготовки шейдеров у неё общие на страницу)
window.J0 = 'https://cdn.jsdelivr.net/gh/Bloodrabbid/aquarium-play@'; window.R = { v: null, e: null, s: '', p: {} };
window.LB = document.currentScript.src.match(/@([^/]+)\//)[1];
window.fk = (s, sig, ret) => s.split(sig).join(sig + ' ' + ret + '\n}\n' + sig.replace(/(aq[A-Z]\w+)/, '$1X'));      // подменить тело функции шейдера
window.vs = (f) => (s, isF) => (isF || !/gl_Position/.test(s) || !/uAq/.test(s) ? s : f(s)); window.fs = (f) => (s, isF) => (!isF || !/uAq/.test(s) ? s : f(s));
// defs: { имя: { hash, src } }; одинаковый hash у двух версий даёт разные адреса за счёт длины
window.vary = (defs, ids, rounds = 7, extra) => {
  const names = Object.keys(defs), T = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js', sc = {}, hs = {}; names.forEach((n, i) => { const d = defs[n]; hs[n] = d.hash.length > 12 ? d.hash.slice(0, 10 + i) : d.hash; sc[J0 + hs[n] + '/'] = { three: T + '?' + n }; });
  const m = document.createElement('script'); m.type = 'importmap'; m.textContent = JSON.stringify({ imports: { three: T }, scopes: sc }); document.head.append(m); R.v = R.e = null; R.p = {};
  (async () => {
    window.L = await import(J0 + LB + '/test/lab.js'); for (const n of names) { R.s = 'make ' + n; await L.make(n, hs[n], { src: defs[n].src || null }); L.V[n].set = defs[n].set; } R.p.bad = names.map((n) => { const v = L.V[n]; return n + ':' + v.sc.three.renderer.info.programs.filter((p) => !v.gl.getProgramParameter(p.program, v.gl.LINK_STATUS)).length; }).join(' ');
    for (const id of ids || []) { R.s = 'run ' + id; Object.assign(R.p, await L.cmp(names, [id], rounds, window.REPS || 1)); const s = L.V[names[names.length - 1]].sc.debug.still; if (s) R.p[id] += ` (покой ${s.full} ${s.last || ''})`; } if (extra) { R.s = 'extra'; R.p.x = await extra(L); } R.v = R.p; R.s = 'done';
  })().catch((e) => { R.e = String(e.message).slice(0, 200); }); return 1;
};
window.pg = (hash) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = J0 + hash + '/test/page.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
