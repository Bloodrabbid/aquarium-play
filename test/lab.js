// Лаборатория: несколько версий игры рядом и опыты с записанными кадрами. Числа — миллисекунды видеокарты на кадр
import * as T from './gpu.js';
export { T };
{ const I = window.Image; window.Image = function () { const i = new I(); i.crossOrigin = 'anonymous'; return i; }; }      // версии лежат на другом сайте
export const V = {}, J = 'https://cdn.jsdelivr.net/gh/Bloodrabbid/aquarium-play@';
export async function make(name, hash, { aa = true, src = null } = {}) {
  const P = HTMLCanvasElement.prototype, g = P.getContext; P.getContext = function (t, a) { const c = g.call(this, t, { ...a, antialias: aa && a?.antialias !== false }); if (src && c && !c.__p) { c.__p = 1; const ss = c.shaderSource; c.shaderSource = function (sh, s) { return ss.call(c, sh, src(s, c.getShaderParameter(sh, c.SHADER_TYPE) === c.FRAGMENT_SHADER)); }; } return c; };
  try { return V[name] = await T.make(J + hash + '/', name); } finally { P.getContext = g; }
}
export const drop = (n) => { V[n].cv.remove(); V[n].sc.dispose?.(); delete V[n]; };
// вся краска материалов заменена ровным цветом: остаётся цена вершин и нарезки
export const flat = (s, f) => { if (!f || !/uAq/.test(s)) return s; const i = s.indexOf('{', s.lastIndexOf('void main()')), o = s.match(/out highp vec4 (\w+)/)?.[1] || 'pc_fragColor'; return s.slice(0, i + 1) + ` ${o} = vec4(.5, .4, .3, 1.); if (gl_FragCoord.x > -1.) return; ` + s.slice(i + 1); };
export async function cmp(names = Object.keys(V), ids = Object.keys(T.SHOTS), rounds = 7) { const list = names.map((n) => V[n]), o = {}; for (const id of ids) { const rec = [], M = list.map(() => []); for (const v of list) { await T.show(v, id); rec.push(T.record(v)); v.sc.three.renderer.resetState(); } for (let r = 0; r < rounds; r++) for (let i = 0; i < list.length; i++) { const k = r % 2 ? list.length - 1 - i : i; M[k].push((await T.pure(list[k], rec[k]))[0]); } for (const v of list) v.sc.three.renderer.resetState(); o[id] = names.map((n, i) => n + ' ' + T.mid(M[i]).toFixed(2)).join('  '); } return o; }
const isDraw = (f) => /^draw(E|A)/.test(f.name);
export const mod = (R, f) => { const L = []; for (let i = 0; i < R.L.length; i += 2) f(R.L[i], R.L[i + 1], L); return { L, n: R.n }; };
export function mainFB(R, gl) { const c = new Map(); let fb = null; for (let i = 0; i < R.L.length; i += 2) { const f = R.L[i], a = R.L[i + 1]; if (f.name === 'bindFramebuffer' && a[0] !== gl.READ_FRAMEBUFFER) fb = a[1]; else if (isDraw(f)) c.set(fb, (c.get(fb) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1])[0][0]; }
const inMain = (R, gl, g) => { const M = mainFB(R, gl); let fb; return mod(R, (f, a, L) => { if (f.name === 'bindFramebuffer' && a[0] !== gl.READ_FRAMEBUFFER) fb = a[1]; g(f, a, L, fb === M); }); };
const tiny1 = (f, a) => { a = a.slice(); if (f.name === 'drawElementsInstanced') { a[1] = 3; a[4] = 1; } else if (f.name === 'drawElements') a[1] = 3; else if (f.name === 'drawArrays') a[2] = 3; else { a[2] = 3; a[3] = 1; } return a; };
// главный кадр целиком / без точек (кадр сжат в одну точку) / почти без рисования; прочее без рисования
export async function anatomy(name, id, rounds = 7) { const v = V[name], { gl } = v; await T.show(v, id); const R = T.record(v), W = v.w * 2, H = v.h * 2; const E = { base: R, noPoints: inMain(R, gl, (f, a, L, m) => { if (m && isDraw(f)) L.push(gl.viewport, [0, 0, 1, 1], f, a, gl.viewport, [0, 0, W, H]); else L.push(f, a); }), noMain: inMain(R, gl, (f, a, L, m) => L.push(f, m && isDraw(f) ? tiny1(f, a) : a)), noOther: inMain(R, gl, (f, a, L, m) => L.push(f, !m && isDraw(f) ? tiny1(f, a) : a)), noBlit: mod(R, (f, a, L) => { if (f.name !== 'blitFramebuffer') L.push(f, a); }) }, q = {}; for (const k in E) q[k] = []; for (let r = 0; r < rounds; r++) for (const k in E) q[k].push((await T.pure(v, E[k]))[0]); v.sc.three.renderer.resetState(); return Object.entries(q).map(([k, l]) => k + ' ' + T.mid(l).toFixed(2)).join('  '); }
export async function parts(name, id, by = 'k', rounds = 4) { const v = V[name]; await T.show(v, id); const R = T.record(v), r = await T.parts2(v, R, by, rounds, 2); v.sc.three.renderer.resetState(); return r.split('\n').filter((s, i) => !i || Math.abs(parseFloat(s)) > 0.014); }
export const out = { v: null, e: null }; export function go(f) { out.v = out.e = null; f().then((v) => { out.v = v; }, (e) => { out.e = e.message; }); return 1; }
