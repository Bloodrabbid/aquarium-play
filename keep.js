// Заставка: готовые миры по стадиям и уход за ними без хозяина. Только модель, экран здесь ни при чём.
import * as E from './engine.js';
import * as W from './world.js';
import { SETS } from './items.js';

const X = () => E.helpers(), D = 24, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
export const SIZE = { small: { n: 12, crab: 3 }, mid: { n: 40, crab: 4 }, big: { n: 100, crab: 6 } };
export const KINDS = ['empty', 'first', 'colony', 'fish', 'world'];
const FISH = { small: { cory: 4, oto: 2 }, mid: { cory: 6, oto: 3 }, big: { cory: 8, oto: 4 } };
const target = (keep) => keep.n ?? (keep.kind === 'empty' ? 0 : keep.kind === 'first' ? 10 : SIZE[keep.size].n);

// длина по возрасту: точки сняты с колоний, выросших в этой же модели
const AGE = [[0, 2.3], [10, 4.3], [24, 7.5], [37, 10], [75, 14.4], [110, 16.2], [225, 20.6], [280, 22.4], [420, 24]];
const sizeAt = (d, male) => { let i = 1; while (i < AGE.length - 1 && AGE[i][0] < d) i++; const [a, x] = AGE[i - 1], [b, y] = AGE[i]; return lerp(x, y, clamp((d - a) / (b - a))) * (male && d > 40 ? 0.93 : 1); };
function born(G, days, gen, k) { const sex = X().hash(G.seed, G.id, 71) < 0.56 ? 'f' : 'm', s = E.addShrimp(G, { L: 3, b: G.h - days * D, sex, gen, e: 0.95 }); s.L = +(sizeAt(days, sex === 'm') * (0.95 + 0.1 * X().hash(G.seed, s.i, 72))).toFixed(2); if (s.L > s.Lm && sex === 'f') s.ov = X().hash(G.seed, s.i, 73) * (k ?? 1); return s; }
export function people(G, n, kids = 0.7) { const H = (a, b) => X().hash(G.seed, a, b); for (let i = 0; i < n; i++) born(G, 45 + 270 * Math.pow(H(i, 74), 1.3), 1 + Math.floor(3 * H(i, 75))); for (let i = 0; i < n * kids; i++) born(G, 2 + 32 * H(i, 76), 3); }

export function makeTank(keep, { seed = 11, start = '2026-12-29' } = {}) {
  const G = E.newGame({ seed, start }), c = G.cfg, set = SETS[keep.decor], empty = keep.kind === 'empty';
  Object.assign(c, { tank: 60, heater: 50, moon: true, lid: true, plants: 'many', leaves: 1, wood: !set, items: set ? set.list.map(([id, u, w, r], i) => ({ id, n: i + 1, u, w, r })) : [], stone: 'none' });
  G.demo = 1; G.phase = 'cycle'; G.sched = []; E.setup(G); const g = E.geo(G), C = E.CONDITIONERS[c.cond], r = { src: 'cold', restH: 12, mlPerL: C.mlPerL, gPerL: 0.15 };
  E.pour(G, E.mixWater(G, { ...r, litres: g.full, ml: r.mlPerL * g.full, g: r.gPerL * g.full })); G.V = g.full; G.h = 8; G.fillH = 8; G.recipe = r; G.b.dust = 0; G.set.lightH = 11; G.fin.cyclops = 0.75;
  Object.assign(G.care, { on: true, ghost: true, testEvery: 0, trimEvery: 0 }); for (let i = 0; i < 6; i++) E.addSnail(G, i % 3 === 2 ? 'm' : 'r');
  if (!empty) { E.seedBacteria(G, 'sponge'); E.seedBacteria(G, 'sponge'); } const run = (days) => { for (let i = 0; i < days * D; i++) hourOf(G, keep); };
  run(empty ? 8 : 30); if (empty) return G;
  G.phase = 'life'; G.stat.stocked = G.h; const n = target(keep); people(G, n, keep.kind === 'first' ? 0.2 : 0.7); run(16); return G;
}
export function settleWorld(G, keep) { // готовый большой мир: жителей столько, сколько просят
  G.demo = 1; G.sched = []; G.cfg.moon = true; G.set.lightH = 11; G.care.on = true; const n = target(keep), ad = G.s.filter((s) => s.L >= 9), kids = G.s.filter((s) => s.L < 9);
  if (ad.length > n) G.s = [...ad.slice(0, n), ...kids.slice(0, Math.round(n * 0.7))]; else { people(G, n - ad.length, 0); G.s = [...G.s.filter((s) => s.L >= 9), ...kids.slice(0, Math.round(n * 0.7))]; } keepDay(G, keep, true); return G;
}

export function copyMine(src) { // копия своего аквариума: сколько жителей было, столько и держим
  const G = E.clone(src), keep = { kind: 'mine', size: 'mid', decor: '' }; delete G.alt; delete G.nt; G.demo = 1; G.sched = []; G.away = null; G.broken = 0; G.asked = {}; keep.n = G.s.filter((s) => s.L >= 9 && s.k !== 'a').length; keep.fish = {}; for (const f of G.f) keep.fish[f.k] = (keep.fish[f.k] || 0) + 1; if (G.land) { keep.crab = G.land.crab.filter((c) => c.L >= 15).length; } G.care = { ...G.care, on: true, testEvery: 0 }; if (G.set.lightH < 9) G.set.lightH = 9; return { G, keep };
}

// один час жизни заставки: модель, распорядок, раз в сутки присмотр. Возвращает то, на что стоит навести камеру
export function hourOf(G, keep, seen) {
  const ev = E.step(G), t = E.hod(G.h), out = []; if (G.dead.length) G.dead.length = 0; /* умерших уносят сразу: заставка не про это */ for (const e of ev) if (e.k === 'berried' || e.k === 'born') out.push(e);
  if (t === 20) E.routine(G); if (t === 15 && G.land) out.push(...E.worldDay(G)); if (t === 4) keepDay(G, keep, false, seen); return out;
}
const cut = (a, n) => { if (a && a.length > n) a.splice(0, a.length - n); };
export function keepDay(G, keep, now, seen) {
  const b = G.b, w = G.w, L = G.land, n = target(keep), H = (k) => X().hash(G.seed, E.dayNo(G), k), g = E.geo(G);
  /* вода */
  w.clm = w.cu = w.ins = 0; w.T = clamp(w.T, 21.5, 25.5); w.gh = clamp(w.gh, 6, 8.5); w.kh = clamp(w.kh, 1.6, 4); w.tann = Math.min(w.tann, 0.25); G.broken = 0; G.offH = 0; b.pl = 0; b.gw = Math.min(b.gw, 0.02); b.clog = Math.min(b.clog, 0.25); b.film = Math.min(b.film, 0.2); b.dust = 0; G.V = Math.max(G.V, g.full * 0.985);
  if (keep.kind === 'empty') { b.het = 0.42 + 0.2 * Math.sin(E.dayNo(G) * 0.9); w.no2 = Math.min(w.no2, 1.5); w.tan = Math.min(w.tan, 1.5); b.alg = Math.min(b.alg, g.side * 1.2); G.fin.cyclops = 0.8; G.fin.hydra = clamp((G.fin.hydra || 0) + 0.02, 0, 0.4); G.fin.worms = 0.32; }
  else { w.tan = Math.min(w.tan, 0.04); w.no2 = Math.min(w.no2, 0.02); w.no3 = clamp(w.no3, 0.6, 4); b.het = Math.min(b.het, 0.16); b.alg = Math.min(b.alg, g.side * 0.9); b.foodN = Math.min(b.foodN, 24); b.mulmN = Math.min(b.mulmN, 60); b.bio = Math.max(b.bio, 0.25); for (const k in G.fin) G.fin[k] = k === 'cyclops' ? Math.min(G.fin[k], 0.35) : (G.fin[k] || 0) * 0.8; }
  /* зелень: разрослась — подстригли, поредела — подсадили */
  const P = E.plantFrac(G), cap = keep.kind === 'empty' ? { moss: 0.5, stems: 0.6, floats: 0.2, anub: 0.5 } : { moss: 0.85, stems: 0.85, floats: 0.28, anub: 0.8 }, low = keep.kind === 'empty' ? 0.16 : 0.42;
  if (L) for (const k in P) if (P[k] > 1.05) G.p[k] *= 1 / P[k];
  if (!L) { for (const k in cap) { const f = P[k]; if (!(f > 0)) continue; const lo = k === 'floats' ? 0.1 : low, to = f > cap[k] ? cap[k] * 0.86 : f < lo ? (now ? lo : f + (lo - f) * 0.2) : f; G.p[k] *= to / f; } if (G.cfg.leaves < 0.25) G.cfg.leaves = 1; }
  G.p.health = Math.max(G.p.health, 0.86); G.p.melt = 0;
  /* улитки и рыбы */
  if (!L) { const sn = G.sn.filter((s) => s.L > 2); if (sn.length < 5) E.addSnail(G, H(1) < 0.7 ? 'r' : 'm', 5); if (G.sn.length > 14) G.sn = [...G.sn].sort((p, q) => q.L - p.L).slice(0, 12); }
  const want = keep.fish || (keep.kind === 'fish' ? FISH[keep.size] : {}); for (const k in want) { const have = G.f.filter((f) => f.k === k).length; if (have < want[k]) for (let i = have; i < (now || !have ? want[k] : have + 1); i++) E.addFish(G, k, { e: 0.8 }); } for (const f of G.f) { f.e = Math.max(f.e, 0.55); f.H = 0; f.sh = 0; }
  /* креветки: лишних отдают, недостающих подсаживают по одной */
  for (const s of G.s) { s.sh = Math.min(s.sh, 0.4); s.e = Math.max(s.e, 0.45); }
  const ad = G.s.filter((s) => s.L >= 9 && s.k !== 'a'), kids = G.s.filter((s) => s.L < 9), hold = (s) => seen?.has(s.i), gone = new Set();
  if (ad.length > n * 1.3 + 2) { const k = Math.max(1, Math.round((ad.length - n * 1.2) * 0.4)), old = ad.filter((s) => !hold(s) && !s.eg).sort((p, q) => p.b - q.b); for (let i = 0; i < k && old.length; i++) gone.add(old.splice(Math.floor(H(20 + i) * old.length), 1)[0].i); }
  const room = Math.round(Math.max(6, n * 1.1)); if (kids.length > room) { const l = kids.filter((s) => !hold(s)); for (let i = 0; i < (now ? 1 : 0.3) * (kids.length - room) && l.length; i++) gone.add(l.splice(Math.floor(H(60 + i) * l.length), 1)[0].i); } if (gone.size) G.s = G.s.filter((s) => !gone.has(s.i));
  if (n && (ad.length < n * 0.8 || !ad.some((s) => s.x === 'f') || !ad.some((s) => s.x === 'm')) && kids.filter((s) => s.L > 6).length < n * 0.3) { const k = ad.length < n * 0.4 ? 3 : 1; for (let i = 0; i < k; i++) born(G, 48 + 60 * H(40 + i), 2); }
  /* берег */
  if (L) {
    const calm = L.calm, best = L.best, C = keep.crab ?? SIZE[keep.size].crab; L.closed = 1; L.vent = 0.03; L.hum = Math.max(L.hum, 0.85); L.mold = Math.min(L.mold, 0.1); if (L.lit < 14) L.lit += 20; L.lit = Math.min(L.lit, 80); L.sp = clamp(L.sp, 500, 2600); L.iso = clamp(L.iso, 28, 95); L.min = clamp(L.min, 8, 120);
    const sum = W.green(L); if (sum > 104) for (const k in L.g) L.g[k] *= 98 / sum; for (const k in L.g) if (L.g[k] > 0) L.g[k] = Math.max(L.g[k], W.GREEN[k].cap * 0.35);
    const big = L.crab.filter((c) => c.L >= 15), small = L.crab.filter((c) => c.L < 15); if (big.length > C + 2) { const o = big.filter((c) => !seen?.has(c.i) && !c.eg).sort((p, q) => p.b - q.b)[0]; if (o) L.crab = L.crab.filter((c) => c !== o); } if (big.length < C && (now || !small.some((c) => c.L > 11))) W.addCrabs(G, now ? C - big.length : 1, X()); if (small.length > 8) { const o = small.filter((c) => !seen?.has(c.i))[0]; if (o) L.crab = L.crab.filter((c) => c !== o); } for (const c of L.crab) c.e = Math.max(c.e, 0.5);
    if (L.mini.length < 5) W.addMini(G, now ? 5 : 1, X()); if (L.mini.length > 14) L.mini.splice(0, 1); L.calm = calm; L.best = best; L.died = null;
  }
  /* чтобы память не росла неделями */
  for (const [k, m] of [['log', 40], ['tests', 4], ['hist', 60], ['ex', 12], ['eaten', 6], ['tl', 10]]) cut(G[k], m); { const k = Object.keys(G.minDay); if (k.length > 40) G.minDay = {}; } G.asked = {}; if (G.fu) G.fu = []; if (G.nm && Object.keys(G.nm).length > 80) G.nm = {};
}
