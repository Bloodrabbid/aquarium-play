// Замер времени видеокарты. Открыть страницу того же сайта, вставить importmap и позвать make(адрес версии), потом compare().
const nap = (t) => new Promise((r) => setTimeout(r, t)), here = new URL('.', import.meta.url).href, states = {};
const dice = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const real = Math.random, grown = (st) => st.shrimp.filter((s) => s.mm > 19 && s.state === 'ok'), spot = (kind, n, w) => (sc) => { const l = sc.perches().filter((q) => q.kind === kind); sc.debug.look(l[n % l.length].pos, w, 0.15, 0); };
export const SHOTS = {
  tank: ['colony', (sc) => sc.setView('tank', true)], shrimp: ['colony', (sc, st) => { sc.setView('close', true); sc.focus(grown(st)[0].id, 'shrimp'); }], moss: ['colony', spot('moss', 3, 5)], wood: ['colony', spot('wood', 6, 4)],
  stems: ['colony', (sc) => { let m = null; sc.three.scene.traverse((o) => { if (!m && o.userData.id === 'stems' && o.geometry.attributes.aS0) m = o; }); const a = m.geometry.attributes.aS0, i = 21; sc.debug.look(sc.three.camera.position.clone().set(a.getX(i), a.getY(i) + Math.min(9, a.getW(i) * 0.5), a.getZ(i)), 5, 0.15, 0); }],
  world: ['world', (sc) => sc.setView('tank', true)], crab: ['world', (sc) => { sc.setView('tank', true); sc.zoomBy(3, 440 * 0.35, 840 * 0.55); }] };
const as = (v, f) => { Math.random = v.rnd; try { return f(v.sc); } finally { Math.random = real; } };
export async function make(base, name, w = 440, h = 840, d = 2) {
  const cv = document.createElement('canvas'); cv.style.cssText = `position:fixed;top:0;left:0;width:${w}px;height:${h}px`; document.body.append(cv); const v = { name, cv, w, h, d, rnd: dice(1), world: '' }; const m = await import(base + 'scene.js'); await m.preload?.('quartz');
  Math.random = v.rnd; try { v.sc = await m.createScene(cv, { quality: 'high', reducedMotion: false, seed: 7 }); } finally { Math.random = real; } v.gl = cv.getContext('webgl2'); v.tq = v.gl.getExtension('EXT_disjoint_timer_query_webgl2'); as(v, (sc) => { sc.setFrame({ top: 0, left: 0, right: 0, bottom: 0 }); sc.resize(w, h, d); }); return v;
}
export async function show(v, id) {
  const [k, go] = SHOTS[id], st = states[k] ||= await (await fetch(here + k + '.json')).json(); if (v.world !== k) { v.rnd = dice(7); as(v, (sc) => { sc.focus(null); sc.update(st); for (let i = 0; i < 12; i++) sc.tick(1 / 60); }); v.world = k; }
  v.rnd = dice(99); as(v, (sc) => { sc.focus(null); sc.zoomReset?.(); sc.setView('tank', true); go(sc, st); for (let i = 0; i < 110; i++) sc.tick(1 / 60); }); await nap(30);
}
// миллисекунды видеокарты на кадр: n кадров под одним счётчиком
export async function gpu(v, n = 12, dt = 1 / 60) {
  const { gl, tq } = v; for (let i = 0; i < 3; i++) as(v, (sc) => sc.tick(dt)); const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); for (let i = 0; i < n; i++) as(v, (sc) => sc.tick(dt)); gl.endQuery(tq.TIME_ELAPSED_EXT); gl.flush();
  for (let i = 0; i < 400; i++) { await nap(4); if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) { const bad = gl.getParameter(tq.GPU_DISJOINT_EXT), t = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / n; gl.deleteQuery(q); return bad ? NaN : t; } } return NaN;
}
const px = new Uint8Array(4);
export async function wall(v, n = 12, dt = 1 / 60) { const { gl } = v; for (let i = 0; i < 3; i++) as(v, (sc) => sc.tick(dt)); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t = performance.now(); for (let i = 0; i < n; i++) as(v, (sc) => sc.tick(dt)); const c = performance.now() - t; gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); await nap(1); return [(performance.now() - t) / n, c / n]; }
export const mid = (a) => a.filter((x) => x === x).sort((x, y) => x - y)[a.length >> 1];
export async function compare(list, ids = Object.keys(SHOTS), rounds = 5) { const out = []; for (const id of ids) { for (const v of list) await show(v, id); const T = list.map(() => []), W = list.map(() => []); for (let r = 0; r < rounds; r++) for (let i = 0; i < list.length; i++) { const k = r % 2 ? list.length - 1 - i : i; T[k].push(await gpu(list[k])); W[k].push((await wall(list[k]))[0]); } out.push(id.padEnd(7) + list.map((v, i) => `${v.name} ${mid(T[i])?.toFixed(2)} (${mid(W[i]).toFixed(2)})`).join('   ')); } return out.join('\n'); }
export { as, dice, states };
// Запись команд n кадров и повтор без расчётов игры: так видеокарта работает без простоев и на полной частоте
export function record(v, n = 24, dt = 1 / 60) {
  const { gl } = v, P = Object.getPrototypeOf(gl), own = [], L = []; let deep = 0; const skip = /^(get|is|check|finish|flush|readPixels|create|delete|fenceSync|clientWaitSync)/;
  const cp = (a) => (ArrayBuffer.isView(a) && !(a instanceof DataView) ? a.slice() : Array.isArray(a) ? a.slice() : a);
  for (const k of Object.getOwnPropertyNames(P)) { let f; try { f = gl[k]; } catch { continue; } if (typeof f !== 'function' || skip.test(k)) continue; const own_ = Object.prototype.hasOwnProperty.call(gl, k); if (own_) Object.defineProperty(f, 'name', { value: k }); own.push([k, own_ ? f : null]); gl[k] = function (...a) { if (!deep) L.push(f, a.map(cp)); deep++; try { return f.apply(gl, a); } finally { deep--; } }; }
  v.sc.three.renderer.resetState(); for (let i = 0; i < n; i++) as(v, (sc) => sc.tick(dt)); for (const [k, f] of own) { delete gl[k]; if (f) gl[k] = f; } return { L, n };
}
export function replay(v, R, times = 1) { const { gl } = v, { L } = R; for (let t = 0; t < times; t++) for (let i = 0; i < L.length; i += 2) L[i].apply(gl, L[i + 1]); }
export async function pure(v, R, times = 4) { const { gl } = v; replay(v, R, 1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t = performance.now(); replay(v, R, times); const c = performance.now() - t; gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const e = performance.now() - t; await nap(1); return [e / R.n / times, c / R.n / times]; }
export async function compare2(list, ids = Object.keys(SHOTS), rounds = 5, say = () => {}) { const out = []; for (const id of ids) { const rec = [], T = list.map(() => []), C = list.map(() => []); for (const v of list) { await show(v, id); rec.push(record(v)); v.sc.three.renderer.resetState(); } for (let r = 0; r < rounds; r++) for (let i = 0; i < list.length; i++) { const k = r % 2 ? list.length - 1 - i : i, [a, c] = await pure(list[k], rec[k]); T[k].push(a); C[k].push(c); } for (const v of list) v.sc.three.renderer.resetState(); const s = id.padEnd(7) + list.map((v, i) => `${v.name} ${mid(T[i]).toFixed(2)} (${mid(C[i]).toFixed(2)})`).join('   '); out.push(s); say(s); } return out.join('\n'); }
// из чего складывается кадр: какие группы команд (куда рисуем + чем) сколько стоят. Убираем группу рисований и смотрим разницу
export function groups(v, R) {
  const { gl } = v, { L } = R, G = new Map(), fb = new Map([[null, 'экран']]), pn = new Map(); let F = 'экран', Q = '?';
  // подпись группы: имя материала из игры или порядковый номер программы, без текста шейдеров
  const list = v.sc.three.renderer.info.programs, nameOf = (p) => { if (!pn.has(p)) { const n = list.findIndex((x) => x.program === p), w = list[n]?.cacheKey.match(/(stem|moss|soil|wood|kit|grain|mulm|anub|float|dry|foam|shrimp|snail|fur|cat)[a-zA-Z]*/)?.[0]; pn.set(p, w ? w : 'prog ' + n); } return pn.get(p); };
  let size = ''; for (let i = 0; i < L.length; i += 2) { const f = L[i].name, a = L[i + 1]; if (f === 'bindFramebuffer' && a[0] !== gl.READ_FRAMEBUFFER) { if (!fb.has(a[1])) fb.set(a[1], 'б' + fb.size); F = fb.get(a[1]); } else if (f === 'viewport') size = a[2] + '×' + a[3]; else if (f === 'useProgram') Q = a[0] ? nameOf(a[0]) : '-'; else if (/^draw/.test(f) && f !== 'drawBuffers') { const k = F + ' ' + size + ' | ' + Q; let g = G.get(k); if (!g) G.set(k, g = { k, F, at: [], tri: 0 }); g.at.push(i); g.tri += (f === 'drawElementsInstanced' ? a[1] * a[4] : f === 'drawArraysInstanced' ? a[2] * a[3] : f === 'drawElements' ? a[1] : a[2]) / 3; } }
  return [...G.values()];
}
const nop = () => {};
export async function parts2(v, R, by = 'k', rounds = 5, times = 3) { const g0 = groups(v, R), M = new Map(); for (const g of g0) { const k = by === 'F' ? g.k.split(' |')[0] : g.k, q = M.get(k) || M.set(k, { k, at: [], tri: 0 }).get(k); q.at.push(...g.at); q.tri += g.tri; } const Gs = [...M.values()], base = [], T = Gs.map(() => []); for (let r = 0; r < rounds; r++) { for (let i = 0; i < Gs.length; i++) { if (i % 6 === 0) base.push((await pure(v, R, times))[0]); const keep = Gs[i].at.map((q) => R.L[q]); Gs[i].at.forEach((q) => { R.L[q] = nop; }); T[i].push((await pure(v, R, times))[0]); Gs[i].at.forEach((q, j) => { R.L[q] = keep[j]; }); } } const b = mid(base); return `всего ${b.toFixed(3)}\n` + Gs.map((g, i) => [b - mid(T[i]), g]).sort((x, y) => y[0] - x[0]).map(([d, g]) => `${d.toFixed(3)} ${Math.round(g.tri / R.n / 1000)}k ×${(g.at.length / R.n).toFixed(2)} ${g.k}`).join('\n'); }
// одна и та же запись при разном размере кадра: видно, во что упирается кадр - в точки или в число команд
export async function sizes(v, id, ds = [0.5, 1, 2, 3, 4]) { const out = []; for (const d of ds) { as(v, (sc) => sc.resize(v.w, v.h, d)); await show(v, id); const R = record(v), a = []; for (let i = 0; i < 5; i++) a.push((await pure(v, R))[0]); v.sc.three.renderer.resetState(); out.push([d, +mid(a).toFixed(2)]); } as(v, (sc) => sc.resize(v.w, v.h, v.d)); return out; }
