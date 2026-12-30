// world.js — большой мир: аквариум с сушей под крышкой. Вода живёт по законам engine.js, здесь — берег и круговорот между ними.
// Азот не появляется и не исчезает: опавший лист → мокрицы, ногохвостки, плесень → почва → корни → новый лист, а лишнее стекает в воду и возвращается через корни.
// Чистые данные и логика: X — функции движка. Всё состояние берега лежит в G.land.
const { min, max, floor, round, exp } = Math, clamp = (x, a = 0, b = 1) => min(b, max(a, x)), D = 24;
const pl = (n, a, b, c) => { const m = n % 100, k = n % 10; return `${n} ${m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c}`; };

export const WORLD = { id: 'world', L: 60, W: 45, H: 70, name: 'Большой мир, 60 × 45 × 70', price: 42000, lampW: 11, glass: 26, land: 1, vol: 34, wA: 1500, water: 20 };
// растения берега: b — г сухой массы одного куста при посадке, cap — предел на весь берег, mu — рост, k — свет, h — нужная влажность, fall — опад в сутки
export const GREEN = {
  moss: { n: 'Подушка мха', s: 'держит влагу', p: 250, b: 1.2, cap: 26, mu: 0.034, k: 0.35, h: 0.78, fall: 0.0035 },
  fern: { n: 'Папоротник', s: 'тень и опавшие листья', p: 450, b: 2.2, cap: 38, mu: 0.036, k: 0.45, h: 0.7, fall: 0.0085 },
  ivy: { n: 'Ползучий фикус', s: 'лезет по стенке', p: 300, b: 1.1, cap: 30, mu: 0.042, k: 0.7, h: 0.6, fall: 0.007 },
  brom: { n: 'Бромелия', s: 'лужица в розетке', p: 900, b: 3.5, cap: 34, mu: 0.02, k: 0.9, h: 0.55, fall: 0.0045, bloom: 1 },
  orch: { n: 'Мини-орхидея', s: 'цветёт раз в год', p: 1200, b: 1.4, cap: 12, mu: 0.017, k: 0.8, h: 0.65, fall: 0.003, bloom: 1 },
  bego: { n: 'Бегония', s: 'цветёт почти всегда', p: 500, b: 1.6, cap: 22, mu: 0.038, k: 0.6, h: 0.65, fall: 0.0095, bloom: 1 },
};
const NP = 18, NL = 10, NI = 0.32, NS = 0.0022;        // мг азота: на г растений, на г опавшего листа, в одной мокрице, в одной ногохвостке
export const crabN = (c) => 0.9 + 26 * Math.pow(c.L / 25, 3);
export const inWorld = (G) => G.land || null;
export const green = (L) => Object.keys(GREEN).reduce((a, k) => a + (L.g[k] || 0), 0);
export const share = (L, k) => clamp((L.g[k] || 0) / GREEN[k].cap);

/* ───────── построить ───────── */
export function newLand(o = {}) {
  return { v: 1, side: o.side || 'left', g: { moss: 0, fern: 0, ivy: 0, brom: 0, orch: 0, bego: 0 }, pl: [], lit: 0, min: 40, org: 2300, mold: 0.004, sp: 0, iso: 0, crab: [], mini: [], hum: 0.8, cond: 0.2, vent: 0.12, id: 1, h0: 0, calm: 0, best: 0, bl: {}, f: {}, asked: {}, lost: 0 };
}
export function plantAt(G, k, p, q0, X) { const L = G.land, q = GREEN[k], f = (v) => +v.toFixed(2); L.pl.push({ k, p: p ? [f(p.x), f(p.y), f(p.z)] : null, q: q0 ? [f(q0.x), f(q0.y), f(q0.z)] : null, n: L.id++, h: G.h }); L.g[k] += q.b; G.N.in += q.b * NP; G.cost.gear += q.p; touch(G); X?.spend(G, 'other', 6); }
export function addLitter(G, g = 25) { G.land.lit += g; G.N.in += g * NL; G.cost.run += 60; touch(G); }
export function addSpring(G, n = 400) { G.land.sp += n; G.N.in += n * NS; G.cost.life += 400; touch(G); }
export function addIso(G, n = 25) { G.land.iso += n; G.N.in += n * NI; G.cost.life += 600; touch(G); }
export function addCrabs(G, n, X, price = 700) { const L = G.land, H = (s) => X.hash(G.seed, L.id, s); for (let i = 0; i < n; i++) { const have = L.crab.filter((c) => c.L > 15), x = i === 0 && !have.some((c) => c.x === 'm') ? 'm' : i < 4 ? 'f' : H(3) < 0.4 ? 'm' : 'f'; L.crab.push({ i: 7e6 + L.id, x, L: +(19 + 4 * H(1)).toFixed(1), e: 0.8, b: G.h - D * (120 + 100 * H(2)), eg: 0, m: H(4), c: floor(H(5) * 3) }); G.N.in += crabN(L.crab.at(-1)); L.id++; } G.cost.life += n * price; touch(G); }
export function addMini(G, n, X) { const L = G.land; for (let i = 0; i < n; i++) { L.mini.push({ i: 8e6 + L.id, L: 9, b: G.h - D * (60 + 60 * X.hash(G.seed, L.id, 11)) }); L.id++; } G.cost.life += n * 180; touch(G); }
export const touch = (G) => { const L = G.land; L.best = max(L.best || 0, L.calm || 0); L.calm = 0; };                 // любое вмешательство начинает счёт заново

/* ───────── воздух под крышкой: вентилятор и лёд остужают, плед держит тепло ───────── */
export function airOver(G, t) { const L = G.land, c = L.cool; if (c && G.h >= c.till) { L.vent = c.vent; L.cool = null; } if (L.wrap > G.h && t < 22.5) return 2.4; if (L.cool && G.h > c.from + 72) c.max = max(c.max || 0, G.w.T); return L.cool && t > 24.5 ? -min(c.k, t - 24.5) : 0; }

/* ───────── час на берегу ───────── */
// q: { dt, T, V, tan, no3, lamp (0..1), sun, power }. Возвращает мг азота, которые вода потеряла (t, n) или получила (минус), и сколько воды ушло
export function landHour(G, q, X) {
  const L = G.land, { dt } = q, out = { t: 0, n: 0, dead: 0, ev: 0 }; if (!L) return out; L.o2d = min(L.o2d ?? 99, G.w.o2); if ((10 + G.h) % 24 === 11) { L.o2n = L.o2d; L.o2d = 99; } const F = L.f, k5 = exp(-dt / 5), flow = (n, v) => { F[n] = (F[n] || 0) * k5 + v * (1 - k5) / dt; };
  // влага: под закрытой крышкой вода ходит по кругу, щель выпускает её в комнату
  const to = clamp(0.985 - 0.42 * L.vent - 0.10 * (1 - clamp(green(L) / 60)) - (q.power ? 0 : 0.03), 0.4, 0.99); L.hum += (to - L.hum) * dt * 5; out.ev = (0.003 + 0.6 * L.vent) * dt * (1.1 - L.hum * 0.4); L.lost += out.ev;
  L.cond = clamp(L.cond + ((L.hum - 0.72) * (q.lamp > 0 ? 0.6 : 2.2) - L.cond * (q.lamp > 0 ? 1.6 : 0.5) - L.vent * 3 * L.cond) * dt * 3, 0, 1);
  const wet = clamp((L.hum - 0.5) / 0.4), warm = clamp(Math.pow(2, (q.T - 24) / 10), 0.5, 1.4), I = q.lamp * 1.5 + q.sun * 0.25;
  // растения
  let want = 0; const gr = {}; for (const k in GREEN) { const P = GREEN[k], b = L.g[k]; if (b <= 0) { gr[k] = 0; continue; } const top = k === 'moss' ? 1 : 1 - 0.35 * clamp(L.g.fern / 38 + L.g.brom / 60), hu = clamp(1.15 - max(0, P.h - L.hum) * 4); gr[k] = b * P.mu * 3.4 * (I * top / (I * top + P.k)) * hu * warm * max(0, 1 - b / P.cap) * dt; want += gr[k] * NP; }
  const fromSoil = min(want * 0.75, L.min * 0.18 * dt * 6), left = want - fromSoil, c = (q.tan * 1.4 + q.no3) / max(1, q.V), fromW = min(left, (q.tan + q.no3) * 0.22 * dt * 6 * (c / (c + 1.2))), phi = want > 0 ? (fromSoil + fromW) / want : 1;
  L.min -= fromSoil; const tw = min(q.tan * 0.3, fromW * 0.4); out.t += tw; out.n += fromW - tw; flow('soil', fromSoil); flow('root', fromW); let fall = 0;
  for (const k in GREEN) { const P = GREEN[k], b = L.g[k]; if (b <= 0) continue; const dry = max(0, P.h - 0.12 - L.hum) * 0.12, f = b * (P.fall * warm + dry) * dt; L.g[k] = max(0.05, b + gr[k] * phi - f); fall += f; } L.phi = (L.phi ?? 1) + (phi - (L.phi ?? 1)) * dt;
  L.lit += fall; L.min += fall * (NP - NL); flow('fall', fall * NP);                                                   // перед листопадом куст забирает часть азота обратно
  // плесень и разложение
  const lq = L.lit / (L.lit + 25), kM = L.lit * 0.0055 * warm * wet * dt; L.lit -= kM; L.min += kM * NL * 0.6; L.org += kM * NL * 0.4; { const r = L.org * 0.0052 * warm * dt; L.org -= r; L.min += r; flow('org', r); }
  const mg = L.mold * 0.55 * wet * lq * warm * (1 - L.mold) * dt, sA = L.sp / 1000, mE = min(L.mold * 0.9, L.mold * 1.25 * sA / (sA + 0.35) * dt * 1.5); L.mold = clamp(L.mold + mg - mE - L.mold * 0.05 * dt + 0.0004 * lq * wet * dt, 0, 1);
  // ногохвостки: едят плесень и плёнку на листьях
  { const f = L.mold * 2.2 + 0.42 * lq * wet, K = 900 + 95 * L.lit * wet, b = L.sp * (0.27 * f / (f + 0.3) * warm * clamp((L.hum - 0.55) / 0.25) - 0.035 - (L.hum < 0.6 ? 0.12 : 0)) * dt * (1 - min(1, L.sp / K)) - max(0, L.sp - K) * 0.06 * dt; const dn = b * NS; if (b > 0) { const t = min(L.min, dn); L.min -= t; L.sp += t / NS; } else { L.sp = max(L.sp > 0 ? 4 : 0, L.sp + b); L.min -= dn; } }
  // мокрицы: едят сам лист
  { const eat = min(L.lit * 0.05, L.iso * 0.0011 * warm * dt); L.lit -= eat; const N = eat * NL, K = 40 + 2.6 * L.lit, b = L.iso * (0.044 * lq * wet * warm - 0.011) * dt * (1 - min(1, L.iso / K)) - max(0, L.iso - K) * 0.03 * dt, dn = b * NI; L.iso = max(0, L.iso + b); if (L.iso < 0.6) { L.min += L.iso * NI; L.iso = 0; } L.min += N * 0.6 - dn; L.org += N * 0.4; flow('iso', N); }
  // крабы
  const big = L.crab.filter((c) => c.L >= 15), males = big.filter((c) => c.x === 'm').length; let gone = null, waste = 0;
  for (const c of L.crab) {
    const m = c.L / 25, need = 0.045 * m * dt, eI = min(L.iso * 0.02 * dt, 0.20 * m * dt * L.iso * L.iso / (L.iso * L.iso + 4200) * (1.6 - c.e)), eS = min(L.sp * 0.02 * dt, 30 * m * dt * L.sp / (L.sp + 2600)), eL = min(L.lit * 0.01, 0.009 * m * dt * lq); L.iso -= eI; L.sp -= eS; L.lit -= eL; const N = eI * NI + eS * NS + eL * NL; waste += N; flow('crab', N);
    const got = eI * 0.17 + eS * 0.0009 + eL * 3.0 + 0.013 * m * dt; c.e = clamp(c.e + (got - need) / max(0.2, m) * 1.25, 0, 1); c.hs = (c.hs || 0) * exp(-dt / 6);
    const Z = { hunger: c.e < 0.12 ? 0.05 : 0, dry: L.hum < 0.62 ? 0.06 : 0, heat: 0.011 * max(0, q.T - 29), cold: 0.02 * max(0, 17.5 - q.T), small: c.L < 9 ? 0.028 * (L.sp < 400 ? 3 : 1) * clamp(L.crab.length / 9, 0.3, 4) : 0, age: (G.h - c.b) / D > 900 ? 0.01 : 0, fight: c.L >= 15 && big.length > 7 ? 0.006 * (big.length - 7) : 0, molt: 0.0002 }, z = (c.Z ||= {}); let h = 0; for (const k in Z) { h += Z[k]; if (Z[k]) z[k] = (z[k] || 0) + Z[k] * dt; } c.H = (c.H || 0) + h * dt; if (c.H > 1.2 * -Math.log(max(1e-4, X.hash(G.seed, c.i, 21)))) { gone = c; continue; }
    if (c.L < 25) { const g = 0.055 * (1 - c.L / 26) * clamp(c.e * 1.5) * dt * warm * (c.L < 10 ? 2 : 1), dN = 78 * Math.pow(c.L / 25, 2) / 25 * g; if (L.min > dN) { L.min -= dN; c.L += g; } }
    c.m += dt / (12 + c.L * 1.4); if (c.m >= 1) { c.m = 0; c.hid = G.h + D * 4; }                                         // перед линькой закапывается и несколько дней не выходит
    if (c.x === 'f' && c.L >= 18 && males && L.hum > 0.74 && !c.eg && c.e > 0.55 && (G.h - (c.lay || -1e6)) > D * 45 && X.hash(G.seed, c.i, G.h, 22) < 0.03 * dt * 4) { c.eg = 0.001; c.lay = G.h; }
    if (c.eg > 0) { c.eg += dt / 28; if (c.eg >= 1) { c.eg = 0; L.born = { h: G.h, n: 14 + floor(10 * X.hash(G.seed, c.i, G.h, 23)), i: c.i }; } }
  }
  if (gone) { L.crab.splice(L.crab.indexOf(gone), 1); L.min += crabN(gone); if (gone.L > 12) { L.died = { h: G.h, L: gone.L, x: gone.x, why: Object.entries(gone.Z || {}).filter(([k]) => k !== 'small').sort((a, b) => b[1] - a[1])[0]?.[0] || 'molt' }; } }
  if (L.born && L.born.h === G.h) { for (let i = 0; i < L.born.n; i++) { const c = { i: 7e6 + L.id++, x: X.hash(G.seed, L.id, 24) < 0.5 ? 'm' : 'f', L: 3, e: 0.8, b: G.h, eg: 0, m: X.hash(G.seed, L.id, 25), c: floor(X.hash(G.seed, L.id, 26) * 3), g: 1 }; const n = crabN(c); if (L.min < n) break; L.min -= n; L.crab.push(c); } L.babies = (L.babies || 0) + L.born.n; }
  L.min += waste * 0.7; out.t -= waste * 0.3;                                                                               // часть отходов крабов попадает в воду
  for (let i = L.mini.length - 1; i >= 0; i--) { const c = L.mini[i], a = (G.h - c.b) / D; if (a > 400 + 160 * X.hash(G.seed, c.i, 27) || (G.w.tan > 0.6 || G.w.cu > 0.05) && X.hash(G.seed, c.i, G.h, 28) < 0.03) L.mini.splice(i, 1); }
  // дождь с крышки вымывает из почвы лишнее
  { const w = L.min * 0.012 * clamp(L.cond * 1.3 + 0.15) * dt * clamp((L.min - 12) / 60); L.min -= w; out.n -= w * 0.8; out.t -= w * 0.2; flow('rain', w); }
  { const d = L.lit * 0.0022 * dt; L.lit -= d; out.dead += d * NL; out.leaf = d; flow('drop', d * NL); }                                  // часть листьев падает в воду
  // цветы
  for (const k of ['brom', 'orch', 'bego']) if (L.g[k] > 0) { const s = L.bl[k] ||= { b: 0, on: 0 }, sz = clamp(L.g[k] / (GREEN[k].b * (k === 'orch' ? 1.9 : 1.6))), sp = { brom: 1 / 150, orch: 1 / 190, bego: 1 / 45 }[k] * (0.7 + 0.7 * X.hash(G.seed, k.length * 7 + k.charCodeAt(0), (s.n || 0) + 31)); if (s.on > 0) { s.on = max(0, s.on - dt / { brom: 70, orch: 60, bego: 40 }[k]); } else { s.b += sp * sz * clamp((L.hum - 0.5) * 3) * (I > 0 ? 2.2 : 0.2) * dt; if (s.b >= 1) { s.b = 0; s.on = 1; s.n = (s.n || 0) + 1; L.bloom = { h: G.h, k }; } } }
  return out;
}
export const landN = (G) => { const L = G.land; return L ? green(L) * NP + L.lit * NL + L.min + (L.org || 0) + L.iso * NI + L.sp * NS + L.crab.reduce((a, c) => a + crabN(c), 0) : 0; };

/* ───────── устойчивость: пять кругов ───────── */
const num = (x, d = 1) => x.toFixed(d).replace('.', ',');
export function balance(G) {
  const L = G.land, no3 = G.w.no3 * 4.43, ad = G.s.filter((s) => s.L >= 9), sh = ad.length ? ad.reduce((a, s) => a + s.e, 0) / ad.length : 1, cr = L.crab.length ? L.crab.reduce((a, c) => a + c.e, 0) / L.crab.length : 1, lvl = G.V / WORLD.vol;
  const r = [
    { id: 'water', n: 'Вода', v: clamp((L.hum - 0.55) / 0.3) * clamp((lvl - 0.6) / 0.3), t: lvl < 0.8 ? 'уровень упал, пора долить' : L.hum < 0.7 ? 'сохнет: крышка открыта слишком широко' : `за месяц уходит ${((0.003 + 0.6 * L.vent) * 30 * (1.1 - L.hum * 0.4)).toFixed(1).replace('.', ',')} л` },
    { id: 'o2', n: 'Кислород', v: clamp(((L.o2n ?? G.w.o2) - 2) / 3.6), t: (L.o2n ?? G.w.o2) < 3.2 ? `ночью ${num(L.o2n ?? G.w.o2)} мг/л, креветки задыхаются` : G.b.clog > 0.6 ? `водопад слабеет, ночью ${num(L.o2n ?? G.w.o2)} мг/л` : `ночью ${num(L.o2n ?? G.w.o2)} мг/л, дышать легко` },
    { id: 'air', n: 'Нитраты', v: clamp(1.25 - no3 / 45) * clamp(1.3 - G.w.tan * 2.2 - G.w.no2 * 2.2), t: G.w.tan + G.w.no2 > 0.25 ? 'фильтр ещё не справляется' : no3 > 30 ? 'растений мало, отходы копятся' : 'корни всё выпивают' },
    { id: 'leaf', n: 'Опад', v: clamp(1.15 - L.mold * 2.4) * clamp(L.lit / 12) * clamp(0.35 + L.sp / 900), t: L.mold > 0.3 ? 'плесень обгоняет ногохвосток' : L.lit < 8 ? 'листьев почти не осталось, мокрицам нечего есть' : L.sp < 300 ? 'ногохвосток мало' : 'листья исчезают без следа' },
    { id: 'food', n: 'Еда', v: clamp(min(sh, cr) * 1.45), t: sh < 0.45 ? 'креветкам тесно, налёта на всех не хватает' : cr < 0.45 ? 'крабы голодают' : !ad.length && !L.crab.length ? 'есть пока некому' : 'все сыты' },
  ]; const w = r.reduce((a, b) => (b.v < a.v ? b : a)); return { r, w, v: r.reduce((a, b) => a * (0.25 + 0.75 * b.v), 1) ** 0.5 };
}
// созрел ли мир для жильцов
export function ripe(G) { const L = G.land; return { water: G.w.tan <= 0.06 && G.w.no2 <= 0.06 && (G.h - L.h0) / D > 14, crew: L.sp >= 700 && L.iso >= 20, green: green(L) >= 14, days: floor((G.h - L.h0) / D) }; }

/* ───────── раз в день ───────── */
export function landDay(G, X) {
  const L = G.land, out = [], h = G.h, once = (k, d = 9999) => { if (L.asked[k] != null && h - L.asked[k] < d * D) return false; L.asked[k] = h; return true; }, days = (h - L.h0) / D;
  if (L.closed && (G.s.length || L.crab.length)) { L.calm = (L.calm || 0) + 1; L.best = max(L.best || 0, L.calm); for (const m of [30, 100, 200, 365]) if (L.calm === m) out.push({ k: 'land', id: 'calm', n: m }); }
  if (L.dim && h >= L.dim.till) { G.set.lightH = L.dim.h; L.dim = null; }
  for (const f of L.fu || []) if (!f.done && h - f.h >= f.d * D) { f.done = 1; const x = LATER[f.id]?.[f.v]?.(G, f); if (x) out.push({ k: 'land', id: 'after', t: LASK[f.id].t, x }); } if (L.fu) L.fu = L.fu.filter((f) => !f.done);
  { // вопросы: не чаще одного в десять дней, срочные раньше остальных
    const ad = L.crab.filter((c) => c.L >= 15), male = ad.filter((c) => c.x === 'm').length, live = G.s.length + ad.length, T = G.w.T, o2 = L.o2n ?? 9, H = (k) => X.hash(G.seed, X.dayNo(G), k), ask = (id, gap, ok, chance = 1) => { if (out.some((e) => e.ask) || !ok || h - (L.qh ?? -1e6) < (gap < 50 ? 5 : 10) * D || H(id.length * 13 + id.charCodeAt(0)) > chance || !once('q_' + id, gap)) return; L.qh = h; out.push({ k: 'land', id, ask: 1 }); };
    if (days > 20 && live) { ask('breath', 40, G.s.length > 4 && o2 < 3.2); ask('hot', 150, T > 28.6 && !L.cool); ask('chill', 200, T < 19.6 && ad.length && !(G.cfg.heater > 0)); ask('weak', 130, G.b.clog > 0.56 && !(L.lazy > h)); ask('shed', 260, ad.some((c) => c.hid > h) && ad.length > 1, 0.5); ask('fight', 200, male > 1, 0.12); ask('seep', 240, L.g.moss > 13 && days > 60, 0.05); ask('fungi', 280, L.hum > 0.86 && L.org > 1500 && days > 45, 0.05); ask('slug', 420, L.g.bego > 2 && days > 35, 0.05); }
  }
  if (L.mold > 0.28 && once('mold', 30)) out.push({ k: 'land', id: 'mold', ask: 1 });
  if (L.bloom && h - L.bloom.h < D && once('bloom_' + L.bloom.k, 80)) out.push({ k: 'land', id: 'bloom', p: L.bloom.k });
  if (L.born && h - L.born.h < D && once('born', 60)) out.push({ k: 'land', id: 'born', n: L.born.n });
  if (L.died && h - L.died.h < D && once('died', 8)) out.push({ k: 'land', id: 'died', ...L.died });
  { const c = L.crab.find((q) => q.L > 15 && q.hid > h); if (c && days > 20 && once('hid', 200)) out.push({ k: 'land', id: 'hid', i: c.i }); }
  if (L.crab.filter((c) => c.L >= 15).length > 9 && once('crowd', 60)) out.push({ k: 'land', id: 'crowd', ask: 1, n: L.crab.filter((c) => c.L >= 15).length });
  if (green(L) > 105 && once('jungle', 90)) out.push({ k: 'land', id: 'jungle', ask: 1 });
  if (G.V / WORLD.vol < 0.78 && once('level', 40)) out.push({ k: 'land', id: 'level', ask: 1 });
  if (L.lit < 6 && L.iso > 8 && days > 40 && once('bare', 45)) out.push({ k: 'land', id: 'bare', ask: 1 });
  if (L.sp < 150 && L.crab.length && days > 30 && once('spring', 60)) out.push({ k: 'land', id: 'spring' });
  if (days > 12 && days < 60 && L.sp > 1500 && once('jump')) out.push({ k: 'land', id: 'jump' });
  if (L.closed && days > 60 && L.cond > 0.75 && once('fog', 120)) out.push({ k: 'land', id: 'fog' });
  return out;
}
export const LASK = {
  mold: { t: 'Белый пух на листьях', line: 'Опавшие листья за два дня поросли белой плесенью. Ногохвостки её едят, но не успевают.', opts: [
    { v: 'wait', n: 'Подождать', d: 'Еды у ногохвосток теперь много. Обычно они размножаются и съедают плесень за пару недель.', r: 'Пух пока растёт. Под ним уже шевелятся белые точки.' },
    { v: 'add', n: 'Подсадить ногохвосток', d: '400 ₽ за коробочку. Сработает быстрее, но счёт дней без вмешательства начнётся заново.', r: 'Горсть белых точек рассыпалась по листьям и сразу спряталась.' },
    { v: 'air', n: 'Приоткрыть крышку', d: 'Плесень любит сырость. Но мох и крабы тоже.', r: 'Воздух стал суше. Плесень остановилась, края мха посветлели.' }] },
  crowd: { t: 'Крабам тесно', line: (G) => `Взрослых крабов уже ${G.land.crab.filter((c) => c.L >= 15).length}. Самцы делят берег: у одного не хватает клешни.`, opts: [
    { v: 'give', n: 'Отдать четверых', d: 'Крабов, рождённых дома, берут охотно. По 500 ₽ за каждого.', r: 'Четверо уехали в коробке с мокрым мхом. На берегу стало тихо.' },
    { v: 'leave', n: 'Пусть разберутся', d: 'Слабых вытеснят. Потерянная клешня отрастёт за две линьки, но не каждый до них доживёт.', r: 'Каждый самец занял свой угол. Драться стали реже, прятаться чаще.' }] },
  jungle: { t: 'Всё заросло', line: 'Листья упёрлись в стекло. Вниз света доходит мало, вода потемнела.', opts: [
    { v: 'trim', n: 'Подстричь и оставить внутри', d: 'Срезанное станет листовым опадом и вернётся в почву. Мокрицы будут рады.', r: 'Обрезки лежат на берегу. Из круговорота ничего не ушло.' },
    { v: 'out', n: 'Подстричь и вынести', d: 'Светлее сразу. Но вместе с листьями из мира уйдёт азот, и расти станет медленнее.', r: 'Полный пакет зелени. Внутри снова видно заднюю стенку.' },
    { v: 'leave', n: 'Не трогать', d: 'Лес сам найдёт равновесие. Нижние листья опадут, водным растениям станет темно.', r: 'Внизу зелёные сумерки.' }] },
  level: { t: 'Воды стало меньше', line: 'По стеклу видно старую границу: вода опустилась на четыре сантиметра. Она ушла через щель в крышке.', opts: [
    { v: 'top', n: 'Долить обратного осмоса', d: 'Соли остались внутри, поэтому доливают чистую воду. Счёт дней начнётся заново.', r: 'Уровень вернулся, водопад зашумел ровнее.' },
    { v: 'shut', n: 'Закрыть щель', d: 'Больше уходить не будет. Стекло запотеет, а ушедшее не вернётся.', r: 'Крышка легла плотно. Через час по стеклу побежали первые капли.' },
    { v: 'leave', n: 'Оставить', d: 'Креветкам пока хватает. Но соли копятся, а насос скоро начнёт хватать воздух.', r: 'Мелководье стало шире. Насос иногда хлюпает.' }] },
  weak: { t: 'Водопад ослаб', line: 'Струя стала вдвое тоньше. Губка насоса забилась илом, и вода в бухте перемешивается хуже.', opts: [
    { v: 'rinse', n: 'Промыть губку в воде из бухты', d: 'Десять минут с открытой крышкой, счёт дней начнётся заново. Бактерии останутся живы.', r: 'Из губки вышло облако ила. Водопад снова шумит.' },
    { v: 'tap', n: 'Промыть под краном', d: 'Выйдет чище. Но хлорамин из крана убьёт бактерии, которые живут в губке.', r: 'Губка как новая. Бактериям теперь расти заново.' },
    { v: 'leave', n: 'Оставить как есть', d: 'Креветки сами объедают губку. Пока их немного, хватит и такой струи.', r: 'Струйка журчит по камням. Крышка осталась закрытой.' }] },
  breath: { t: 'Креветки у водопада', line: (G) => `Утром вся бухта собралась под струёй. Ночью кислорода было ${num(G.land.o2n ?? G.w.o2)} мг/л, а нужно хотя бы 4.`, opts: [
    { v: 'rinse', n: 'Промыть насос', d: 'Струя станет сильнее, и воды с воздухом будет больше. Крышку придётся открыть.', r: 'Водопад зашумел, креветки разошлись по камням.' },
    { v: 'give', n: 'Отселить половину креветок', d: 'Дышать будет вдвое меньше ртов. Самое надёжное, если колония переросла бухту.', r: 'Половина уехала в ведре с водой из бухты.' },
    { v: 'light', n: 'Не гасить лампу на ночь', d: 'На свету водные растения дают кислород. Ночи у них теперь не будет.', r: 'Лампа горит шестнадцать часов. Крабы сидят под корягой и ждут темноты.' },
    { v: 'wait', n: 'Подождать', d: 'Может быть, это одна душная ночь.', r: 'Креветки висят у самой струи.' }] },
  hot: { t: 'Под крышкой жарко', line: (G) => `Внутри ${num(G.w.T)} °C, и воздух стоит. Крабы сидят в воде, креветки дышат чаще.`, opts: [
    { v: 'fan', n: 'Приоткрыть и включить вентилятор', d: 'Испарение снимет градуса четыре. За полтора месяца уйдёт литров пять воды, счёт дней начнётся заново.', r: 'Вентилятор гудит над щелью, стекло высохло.' },
    { v: 'dark', n: 'Убавить свет до шести часов', d: 'Лампа греет на градус-другой. Крышку открывать не нужно, но цветы подождут.', r: 'Внутри теперь долгие сумерки. Крабы гуляют уже с обеда.' },
    { v: 'ice', n: 'Класть в бухту бутылку со льдом', d: 'Каждый день минус два градуса, а к утру снова жара. От скачков креветки линяют не вовремя.', r: 'Бутылка плавает у камней, вокруг неё собрались креветки.' },
    { v: 'wait', n: 'Переждать', d: 'В тропиках тоже жарко. Но там ручей и ветер, а здесь закрытая коробка.', r: 'Стекло мокрое, крабы не вылезают из воды.' }] },
  chill: { t: 'На берегу прохладно', line: (G) => `В комнате зябко, внутри ${num(G.w.T)} °C. Крабы почти не выходят и не едят.`, opts: [
    { v: 'heat', n: 'Поставить нагреватель в бухту', d: '1 100 ₽. Тёплая вода согреет и воздух над берегом. Крышку придётся открыть один раз.', r: 'От воды пошёл пар. К вечеру первый краб вышел на мох.' },
    { v: 'wrap', n: 'Обернуть три стенки пледом', d: 'Держит градуса два. Крышка остаётся закрытой, света с боков меньше.', r: 'Аквариум похож на гнездо. Вася уже лёг рядом с пледом.' },
    { v: 'wait', n: 'Ничего не делать', d: 'При восемнадцати крабы вялые, но живы. Ниже семнадцати начнут гибнуть.', r: 'Крабы закопались и ждут тепла.' }] },
  fight: { t: 'Двое самцов', line: 'Два самца сцепились клешнями у водопада, и ни один не уступает.', opts: [
    { v: 'bark', n: 'Положить между ними кусок коры', d: '250 ₽. Когда соперника не видно, драться не с кем.', r: 'Каждый забрал себе половину берега.' },
    { v: 'take', n: 'Отдать одного', d: 'За взрослого самца дадут 500 ₽. Самкам хватит и одного.', r: 'Он уехал в коробке с мокрым мхом.' },
    { v: 'leave', n: 'Пусть решат сами', d: 'Слабый отступит. Может быть, без клешни.', r: 'К утру один ушёл в дальний угол.' }] },
  shed: { t: 'Краб лежит и не шевелится', line: 'На мху лежит краб, лёгкий и совсем неподвижный. Одного из живых сегодня не видно.', opts: [
    { v: 'leave', n: 'Не трогать', d: 'Похоже на пустой панцирь после линьки. Хозяин вернётся и съест его: там кальций.', r: 'Через два дня панцирь исчез, а из норы вышел краб, заметно крупнее прежнего.' },
    { v: 'out', n: 'Убрать, пока не испортил воду', d: 'Мёртвый краб в закрытом мире портит воздух.', r: 'Внутри оказалось пусто: это был панцирь. Хозяин просидит в норе лишнюю неделю, кальция ему не хватило.' },
    { v: 'dig', n: 'Искать второго под корягой', d: 'Вдруг он ранен и нужна помощь.', r: 'Он сидел в норе мягкий, как резина. Нора разрушена, прятаться ему теперь негде.' }] },
  fungi: { t: 'На берегу выросли грибы', line: 'За ночь из земли поднялись пять жёлтых шляпок на тонких ножках.', opts: [
    { v: 'leave', n: 'Пусть растут', d: 'Они разбирают мёртвую древесину. Шляпки живут неделю.', r: 'Через пять дней шляпки опали, и ногохвостки доели их.' },
    { v: 'pick', n: 'Выдернуть', d: 'Станет аккуратнее. Но сам гриб живёт в земле, шляпки вырастут снова.', r: 'Шляпки в ведре. Грибница осталась в почве.' },
    { v: 'spray', n: 'Опрыскать средством от грибка', d: 'Из магазина для сада. На этикетке мелко: опасно для рыб и рачков.', r: 'Шляпки сморщились. Под листьями стало подозрительно тихо.' }] },
  slug: { t: 'След на листе', line: 'Утром на бегонии дырка, рядом блестящая дорожка. Слизень с ноготь приехал ещё с мхом.', opts: [
    { v: 'pick', n: 'Выманить огурцом и вынести', d: 'Кружок огурца на ночь. Крышку придётся открыть дважды.', r: 'К утру он сидел на огурце. Теперь он живёт в цветочном горшке.' },
    { v: 'leave', n: 'Пусть живёт', d: 'Он ест листья и сам станет едой, если его найдут крабы.', r: 'Дырок пока немного.' },
    { v: 'bait', n: 'Насыпать гранул от слизней', d: 'Действуют за ночь, есть в любом хозяйственном.', r: 'Слизня больше нет. Гранулы нашли и мокрицы.' }] },
  seep: { t: 'Вода уходит в землю', line: 'Мох у водопада разросся и отводит струю на берег. Земля там чавкает, а бухта мелеет.', opts: [
    { v: 'trim', n: 'Подрезать мох у струи', d: 'Пять минут ножницами. Вода снова пойдёт по камням.', r: 'Струя вернулась в своё русло.' },
    { v: 'stone', n: 'Подложить плоский камень', d: 'Камень перекроет мху дорогу надолго.', r: 'Вода бежит по камню, мох остался на своём берегу.' },
    { v: 'leave', n: 'Оставить', d: 'Вода никуда не делась, она в почве. Но бромелии мокрых корней не любят.', r: 'Уголок берега превратился в болотце.' }] },
  bare: { t: 'Листья кончились', line: 'Голая земля: мокрицы доели последний лист и взялись за мох.', opts: [
    { v: 'add', n: 'Подсыпать сухих листьев', d: 'Дуб или миндаль, горсть. Хватит на несколько месяцев.', r: 'Листья шуршат, под ними уже кто-то ходит.' },
    { v: 'leave', n: 'Пусть голодают', d: 'Мокриц станет меньше, а крабам придётся искать другую еду.', r: 'Мокрицы объели край мха и ушли под корягу.' }] },
};
// чем кончилось: приходит через недели запиской
const crabs = (G) => G.land.crab.filter((c) => c.L >= 15).length, lostS = (G, f) => (G.s.length < f.s * 0.8 ? ` Креветок было ${f.s}, осталось ${G.s.length}.` : ''), lostC = (G, f) => (crabs(G) < f.c ? ` Крабов было ${f.c}, осталось ${crabs(G)}.` : '');
const LATER = {
  weak: { d: 50, leave: (G, f) => (G.b.clog < 0.6 ? 'Струя тонкая, но не слабеет: креветки и улитки каждый день объедают губку.' : `Струя всё тоньше. Кислорода ночью ${num(G.land.o2n ?? G.w.o2)} мг/л.`) + lostS(G, f), tap: (G, f) => (G.w.tan + G.w.no2 > 0.12 ? 'Бактерии после крана ещё не восстановились, в воде снова аммоний.' : 'Бактерии вернулись: они жили ещё и на камнях, и в грунте.') + lostS(G, f) },
  breath: { d: 25, wait: (G, f) => (G.s.length < f.s * 0.8 ? 'Душных ночей оказалось много.' : 'Обошлось: ночи стали прохладнее, дышать легче.') + lostS(G, f), light: (G, f) => `Ночью кислорода ${num(G.land.o2n ?? G.w.o2)} мг/л. Лампа помогает мало: растений в бухте немного.${lostS(G, f)}` },
  hot: { d: 38, fan: (G, f) => `С вентилятором выше ${num(G.land.cool?.max || G.w.T)} °C не поднималось. Воды в бухте осталось ${num(G.V)} л, её пора долить.${lostC(G, f)}`, dark: (G, f) => `В сумерках было прохладнее на градус-другой. Цветов за лето не прибавилось.${lostC(G, f)}`, ice: (G, f) => `Бутылка со льдом сглаживала жару днём, ночью всё возвращалось.${lostS(G, f)}${lostC(G, f)}`, wait: (G, f) => (crabs(G) < f.c ? 'Жара оказалась долгой.' : 'Жару пересидели в воде.') + lostC(G, f) },
  chill: { d: 30, wrap: (G, f) => `Под пледом было теплее градуса на два. Крабы выходили, хоть и ненадолго.${lostC(G, f)}`, wait: (G, f) => (crabs(G) < f.c ? 'Холод затянулся.' : 'Крабы пересидели холод в норах и снова вышли.') + lostC(G, f) },
  fight: { d: 18, leave: (G, f) => (crabs(G) < f.c ? 'Раненый самец не выжил.' : 'Клешня отрастает: она пока вдвое меньше и светлее.') },
  shed: { d: 14, dig: (G, f) => (crabs(G) < f.c ? 'Мягкого краба нашли соседи. Свежая линька и есть то время, когда его нельзя тревожить.' : 'Панцирь у него затвердел, но прячется он теперь дальше прежнего.') },
  fungi: { d: 20, spray: (G, f) => `Мокриц было ${Math.round(f.i)}, стало ${Math.round(G.land.iso)}. Грибы вернутся, а уборщикам нужны месяцы.${lostS(G, f)}${lostC(G, f)}` },
  slug: { d: 30, leave: () => 'Слизня больше не видно. На земле лежит пустая корочка, крабы разобрались сами.', bait: (G, f) => `Гранулы достались не только слизню.${lostC(G, f)} Мокриц осталось ${Math.round(G.land.iso)}.` },
  seep: { d: 30, leave: () => 'В болотце поселились ногохвостки, а нижние листья бромелии сгнили.' },
};
export function landDecide(G, id, v, X) {
  const L = G.land; if (id === 'mold') { if (v === 'add') addSpring(G, 800); if (v === 'air') { L.vent = max(L.vent, 0.35); touch(G); } }
  if (id === 'crowd' && v === 'give') { const l = L.crab.filter((c) => c.L >= 15 && !c.eg).sort((a, b) => (a.x === 'm' ? 0 : 1) - (b.x === 'm' ? 0 : 1)).slice(0, 4); let m = L.crab.filter((c) => c.L >= 15 && c.x === 'm').length; for (const c of l) { if (c.x === 'm' && m-- <= 1) continue; L.crab.splice(L.crab.indexOf(c), 1); G.N.out += crabN(c); G.earn += 500; } touch(G); }
  if (id === 'jungle' && v !== 'leave') { for (const k in GREEN) { const c = L.g[k] * (k === 'moss' ? 0.15 : 0.38); L.g[k] -= c; if (v === 'trim') { L.lit += c * NP / NL * 0.8; L.min += c * NP * 0.2; } else G.N.out += c * NP; } touch(G); X.spend(G, 'clean', 30); }
  if (id === 'level' && v === 'leave') L.asked.level = G.h + 120 * D;
  if (id === 'level') { if (v === 'top') topWorld(G, X); if (v === 'shut') L.vent = 0; }
  if (id === 'bare' && v === 'add') addLitter(G, 40);
  const ad = L.crab.filter((c) => c.L >= 15), hurt = (c, k) => { if (c) { c.H = (c.H || 0) + k; (c.Z ||= {}).wound = (c.Z.wound || 0) + k; } }, b = G.b, n0 = G.s.length; let move = null;
  if ((id === 'weak' || id === 'breath') && (v === 'rinse' || v === 'tap')) { b.clog = 0.06; b.mulmN *= 0.75; if (v === 'tap') { b.af *= 0.25; b.nf *= 0.2; } touch(G); X.spend(G, 'clean', 10); } if (id === 'weak' && v === 'leave') L.lazy = G.h + 60 * D;
  if (id === 'breath') { if (v === 'give') { move = [...G.s].sort((p, q) => X.hash(G.seed, p.i, 81) - X.hash(G.seed, q.i, 81)).slice(0, floor(n0 / 2)).map((s) => s.i); touch(G); } if (v === 'light') { L.dim = { till: G.h + 30 * D, h: G.set.lightH }; G.set.lightH = 16; } }
  if (id === 'hot') { if (v === 'fan') { L.cool = { till: G.h + 45 * D, k: 4.5, vent: L.vent, from: G.h }; L.vent = max(L.vent, 0.22); G.cost.gear += G.flags.fan ? 0 : 900; G.flags.fan = 1; touch(G); } if (v === 'dark') { L.dim = { till: G.h + 40 * D, h: G.set.lightH }; G.set.lightH = 6; L.cool = { till: G.h + 40 * D, k: 1.3, vent: L.vent, from: G.h }; } if (v === 'ice') { L.cool = { till: G.h + 28 * D, k: 2.2, vent: L.vent, from: G.h }; for (const s of G.s) s.sh += 0.35 * X.hash(G.seed, s.i, 82); touch(G); X.spend(G, 'other', 60); } }
  if (id === 'chill') { if (v === 'heat') { G.cfg.heater = 50; G.set.heatT = 23; G.cost.gear += 1100; touch(G); } if (v === 'wrap') L.wrap = G.h + 60 * D; }
  if (id === 'fight') { const m = ad.filter((c) => c.x === 'm').sort((p, q) => p.L - q.L); if (v === 'bark') { G.cost.gear += 250; L.lit += 6; touch(G); } if (v === 'take' && m[0]) { L.crab.splice(L.crab.indexOf(m[0]), 1); G.N.out += crabN(m[0]); G.earn += 500; touch(G); } if (v === 'leave') hurt(m[0], 0.5); }
  if (id === 'shed') { const c = ad.find((q) => q.hid > G.h) || ad[0]; if (c) { if (v === 'leave') c.L = min(25, c.L + 0.6); if (v === 'out') { c.hid = G.h + 9 * D; c.e = max(0.2, c.e - 0.25); hurt(c, 0.15); touch(G); } if (v === 'dig') { hurt(c, 0.7); c.hid = 0; touch(G); } } }
  if (id === 'fungi') { if (v === 'pick') touch(G); if (v === 'spray') { const q = L.sp * 0.75; L.sp -= q; L.min += q * NS; const i = L.iso * 0.6; L.iso -= i; L.min += i * NI; for (const s of G.s) if (X.hash(G.seed, s.i, 83) < 0.35) s.sh += 2.2; for (const c of L.crab) hurt(c, 0.3); G.w.cu += 30; touch(G); } }
  if (id === 'slug') { if (v === 'pick') touch(G); if (v === 'leave') { const q = L.g.bego * 0.3; L.g.bego -= q; L.lit += q * NP / NL * 0.5; L.min += q * NP * 0.5; } if (v === 'bait') { const i = L.iso * 0.7; L.iso -= i; L.min += i * NI; for (const c of ad) hurt(c, 0.45); touch(G); } }
  if (id === 'seep') { if (v !== 'leave') touch(G); if (v === 'trim') { L.lit += L.g.moss * 0.1 * NP / NL; L.g.moss *= 0.9; } if (v === 'leave') { G.V -= min(2.4, G.V * 0.08); const q = L.g.brom * 0.35; L.g.brom -= q; L.lit += q * NP / NL; } }
  if (LATER[id]?.[v]) (L.fu ||= []).push({ id, v, h: G.h, d: LATER[id].d, s: n0, c: ad.length, i: L.iso, p: L.sp }); if (move) return { move };
  return 0;
}
export function topWorld(G, X) { const add = max(0, WORLD.vol - G.V), V1 = G.V + add; for (const k of ['tan', 'no2', 'no3', 'clm', 'gh', 'kh', 'cu', 'ins', 'tann']) G.w[k] *= G.V / V1; G.V = V1; touch(G); X.spend(G, 'water', 12); return add; }

/* ───────── кто живёт на берегу: справка ───────── */
export const WHO = {
  crab: 'Вампировый краб, Geosesarma. Живёт на суше и ходит к воде пить. Ест опавшие листья, мокриц и всё, что не убежало. Малыши выходят из икры готовыми крабиками, личинок в море у этого рода нет.',
  iso: 'Мокрица, такой же рачок, как креветка, только сухопутный. Жуёт опавшие листья и делает из них почву.',
  spring: 'Ногохвостка, около миллиметра. Ест плесень. Если всех съедят, листья зарастут пухом.',
  mini: 'Тайский микрокраб, Limnopilos naiyanetri: сантиметр в панцире. Из воды не выходит, сидит в корнях и ловит частички щетинками на лапах.',
};
