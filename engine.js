// Модель аквариума: тепло, испарение, газы, азот, жёсткость, растения, налёт и каждая креветка отдельно.
// Чистый модуль без DOM: одно и то же ядро работает на странице и в тестах. Состояние G — обычный JSON.
// Шаг — 1 час. Концентрации в мг/л, азотные формы — в мг азота (N) на литр, медь и инсектицид — в мкг/л.
// «Удача» каждой креветки и погода берутся из номера попытки, поэтому одинаковые решения дают одинаковый результат.

import { WORLD, newLand, landHour, landDay, landN, airOver } from './world.js';
import { child, moveOld, score, col, want, fits, buyLine } from './genes.js';
import { ITEMS, itemSum } from './items.js';
import { RULES2, dayFinds, findHarm, decide2, siphonBack, AFTER as AFTER2 } from './finds.js';
import { RULES3, AFTER3, decide3, dayYear, almanac, coldBy, isSeason, feederHour, buyFeeder } from './seasons.js';
import { RULES5, AFTER5, decide5, dayLater, isLater, acTo } from './later.js';
import { RULES6, AFTER6, decide6, isLaunch, booked } from './launch.js';
import { RULES4, AFTER4, decide4, dayVine, isVine, vineHour, vineSurf, vineHide, vineSip, vineWeek, inTank } from './vine.js';
const AFTER = { ...AFTER2, ...AFTER3, ...AFTER4, ...AFTER5, ...AFTER6 };
export const VERSION = 3;
const { exp, log, log10, max, min, abs, round, floor, ceil, sqrt, sin, cos, PI, pow } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;

/* ───────── случайность, привязанная к номеру попытки ───────── */
export function hash(seed, a = 0, b = 0, c = 0) {
  let h = (seed | 0) ^ 0x9e3779b9;
  for (const v of [a, b, c]) { h = Math.imul(h ^ (v | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; }
  h = Math.imul(h ^ (h >>> 15), 0x2545f491); h ^= h >>> 14;
  return (h >>> 0) / 4294967296;
}
const gauss = (seed, a, b, c) => { // Бокс — Мюллер
  const u = max(1e-9, hash(seed, a, b, c)), v = hash(seed, a, b, (c || 0) + 7919);
  return sqrt(-2 * log(u)) * cos(2 * PI * v);
};

/* ───────── каталог: что продаётся ───────── */
export const TANKS = {
  12: { L: 30, W: 20, H: 20, name: 'Нано, 12 л', price: 4500, lampW: 5, glass: 2.6 },
  20: { L: 35, W: 22, H: 26, name: 'Куб, 20 л', price: 6500, lampW: 6, glass: 3.6 },
  30: { L: 41, W: 25, H: 30, name: 'Комплект для креветок, 30 л', price: 10500, lampW: 6, glass: 4.3 },
  60: { L: 60, W: 30, H: 34, name: 'Классика, 60 л', price: 14500, lampW: 10, glass: 8.5 },
  world: WORLD,
};
export const CONDITIONERS = {
  prime: { name: 'Seachem Prime', mlPerL: 1 / 40, clPerDose: 3, price: 1000, ml: 100, label: '1 мл на 40 л' },
  aquasafe: { name: 'Tetra AquaSafe', mlPerL: 1 / 2, clPerDose: 2, price: 900, ml: 250, label: '5 мл на 10 л' },
  none: { name: 'Без кондиционера', mlPerL: 0, clPerDose: 0, price: 0, ml: 0, label: '—' },
};
export const MINERALS = { // прибавка на 1 г/л, °d
  ghkh: { name: 'Минерализатор GH/KH+', gh: 30, kh: 15, price: 1500, g: 100, label: '2 г на 10 л: +6 GH, +3 KH' },
  gh: { name: 'Минерализатор «только GH»', gh: 30, kh: 0.6, price: 1400, g: 100, label: '2 г на 10 л: +6 GH' },
  none: { name: 'Без минералов', gh: 0, kh: 0, price: 0, g: 0, label: '—' },
};

/* ───────── климат: Хабаровск по месяцам ───────── */
const OUT_T = [-20, -16, -6, 4.5, 12.5, 18, 21.5, 20, 14, 5, -8, -18];              // средняя уличная, °C
const TAP_GH = [2.6, 2.7, 2.75, 2.3, 1.5, 1.96, 2.33, 2.27, 2.27, 2.33, 2.38, 2.5]; // °dGH: водоканал, 1 °Ж = 2,804 °dH
const TAP_CL = [1.05, 1.03, 1.02, 1.0, 1.0, 0.97, 1.0, 1.0, 1.0, 1.05, 1.08, 1.06]; // мг/л остаточного хлора
const TAP_T = [4, 4, 4, 6, 10, 15, 19, 19, 15, 10, 6, 5];
const byMonth = (arr, date) => { const m = date.getMonth(), d = (date.getDate() - 15) / 30.4; const n = (m + (d < 0 ? 11 : 1)) % 12; return lerp(arr[m], arr[n], abs(d)); };

export function dateAt(G, h = G.h) { const d = new Date(G.start + 'T10:00:00'); d.setTime(d.getTime() + h * 3600e3); return d; }
export const hod = (h) => (10 + h) % 24;
export const dayNo = (G, h = G.h) => floor((h + 10) / 24);

function dayNoise(G, h, salt) { const x = h / 24 + 1000, i = floor(x), t = x - i, s = t * t * (3 - 2 * t); return lerp(hash(G.seed, i, salt), hash(G.seed, i + 1, salt), s) * 2 - 1; }
export function env(G, h = G.h) {
  const d = dateAt(G, h), md = (d.getMonth() + 1) * 100 + d.getDate();
  const heating = md >= 1005 || md < 505, t = hod(h), daySin = sin(((t - 9) / 24) * 2 * PI);
  const out = byMonth(OUT_T, d) + 4 * dayNoise(G, h, 11) + 4 * daySin;
  const outMean = byMonth(OUT_T, d) + 4 * dayNoise(G, h, 11), slow = byMonth(OUT_T, d) + 5.4 * (0.22 * dayNoise(G, h, 11) + 0.3 * dayNoise(G, h - 24, 11) + 0.28 * dayNoise(G, h - 48, 11) + 0.2 * dayNoise(G, h - 72, 11)); // стены прогреваются и остывают дня три
  let room = heating ? 23 + 0.9 * dayNoise(G, h, 12) + 0.5 * daySin : clamp(slow + 6, 17.5, 31.5) + 0.8 * daySin;
  room = acTo(G, room - coldBy(G, h), h);
  const rh = heating ? clamp(0.29 + 0.05 * dayNoise(G, h, 13), 0.2, 0.45) : 0.62 + 0.1 * dayNoise(G, h, 13);
  const decl = 23.4 * sin((2 * PI * ((d.getMonth() * 30.4 + d.getDate()) - 80)) / 365), half = 6 + 1.7 * (decl / 23.4) * 1.0;
  const sunUp = clamp(cos(((t - 13) / (2 * half)) * PI), 0, 1), clear = clamp(0.62 + 0.55 * dayNoise(G, h, 14), 0.08, 1);
  let sun = 0, local = room;
  const p = G.cfg.place;
  if (p === 'window') { local = room - (room - out) * 0.1; sun = sunUp * clear; }
  if (G.sea?.sun > h && t >= 11 && t < 14) sun = max(sun, sunUp * clear * 0.55);
  if (p === 'radiator' && heating) local = room + 4 + 1.5 * dayNoise(G, h * 3, 15);
  const printing = p === 'printer' && hash(G.seed, floor((h + 10) / 24), 16) < 0.4;
  if (printing) local += 0.6;
  const power = !G.sched.some((e) => e.t === 'power' && h >= e.h && h < e.h + e.d) && !(G.trip && h < G.trip);
  const on0 = G.set.lightH < 6 ? 19 - G.set.lightH : 13, lampOn = power && G.cfg.lamp && (t >= on0 && t < on0 + G.set.lightH || t + 24 < on0 + G.set.lightH);
  return { date: d, t, out, room, local, rh, sun, sunUp, clear, heating, printing, power, lampOn, winter: outMean < 0 };
}

export function tap(G, h = G.h) { // вода из крана сегодня
  const d = dateAt(G, h); if (G.flags?.ro) return { gh: 0.15, kh: 0.08, clm: 0, T: byMonth(TAP_T, d), tan: 0, no2: 0, no3: 0.05, co2: 2.4, cu: 0, ins: 0, o2: 9, tann: 0 }; // осмос: пустая вода круглый год
  return { gh: byMonth(TAP_GH, d) * (1 + 0.08 * dayNoise(G, h, 21)), kh: G.tapKH * (byMonth(TAP_GH, d) / 2.4), clm: byMonth(TAP_CL, d) * (G.clTill && h < G.clTill && !(G.sea?.stock > h) ? 3 + 6 * hash(G.seed, dayNo(G, h), 191) : 1), T: byMonth(TAP_T, d), tan: 0.08, no2: 0.002, no3: 0.35, co2: 2.4, cu: 4, ins: 0, o2: 9, tann: 0.03 };
}

/* ───────── физика воды ───────── */
export const o2sat = (T) => { const K = T + 273.15; return exp(-139.34411 + 1.575701e5 / K - 6.642308e7 / (K * K) + 1.2438e10 / pow(K, 3) - 8.621949e11 / pow(K, 4)); }; // мг/л, Benson — Krause (APHA)
export const nh3frac = (pH, T) => 1 / (1 + pow(10, 0.09018 + 2729.92 / (273.15 + T) - pH));             // Emerson, 1975
const psat = (T) => 0.61078 * exp((17.27 * T) / (T + 237.3));                                            // кПа, Тетенс
const co2atm = (T, ppm) => (ppm * 1e-6) * 44010 * 0.0339 * exp(2400 * (1 / (273.15 + T) - 1 / 298.15)); // мг/л, закон Генри
export const phOf = (kh, co2, acid = 0) => clamp(7 + log10((3 * max(0.04, kh)) / max(0.05, co2)) - acid, 4.6, 9.4);
const Q = (q10, T, ref) => pow(q10, (T - ref) / 10);

/* ───────── яды: модель GUTS (порог + накопление), сверена с ЛК50 за 96 часов ───────── */
export const TOX = { // LC50 — смертельная для половины за 96 ч; z — порог, ниже которого смертей нет
  nh3: { lc: 0.9, z: 0.09, kd: 1.0, ru: 'аммиак' },
  no2: { lc: 2.4, z: 0.24, kd: 0.8, ru: 'нитриты' },
  clm: { lc: 0.35, z: 0.035, kd: 4.0, ru: 'хлорамин' },
  cu: { lc: 90, z: 15, kd: 0.5, ru: 'медь' },
  ins: { lc: 1.0, z: 0.02, kd: 0.8, ru: 'средство от блох' },
};
const TK = Object.keys(TOX);
for (const k of TK) { // подбираем скорость гибели так, чтобы за 96 ч при ЛК50 погибла ровно половина
  const p = TOX[k]; let I = 0; const dt = 1 / 24;
  for (let i = 0; i < 96; i++) { const D = p.lc * (1 - exp(-p.kd * (i + 0.5) * dt)); I += max(0, D - p.z) * dt; }
  p.b = log(2) / I;
}
export const CAUSES = ['nh3', 'no2', 'clm', 'cu', 'ins', 'o2', 'temp', 'molt', 'shock', 'starve', 'age', 'pred', 'filter', 'juv', 'base', 'no3', 'acid'];
export const CAUSE_RU = { nh3: 'аммиак', no2: 'нитриты', clm: 'хлорамин из крана', cu: 'медь', ins: 'инсектицид', o2: 'нехватка кислорода', temp: 'температура', molt: 'неудачная линька', shock: 'резкая смена воды или температуры', starve: 'голод', age: 'старость', pred: 'соседи по аквариуму', filter: 'засосал фильтр', juv: 'обычный отход мальков', base: 'перевозка и слабое здоровье', no3: 'нитраты, старая вода', acid: 'вода закисла' };
const CI = Object.fromEntries(CAUSES.map((c, i) => [c, i]));

function outages(seed, till) { const l = []; let t = 24 * (12 + 40 * hash(seed, 2)), i = 0; while (t < till) { l.push({ t: 'power', h: floor(t), d: hash(seed, 5, i) < 0.3 ? 12 + floor(16 * hash(seed, 6, i)) : 1 + floor(8 * pow(hash(seed, 3, i), 1.6)) }); t += 24 * (45 + 70 * hash(seed, 4, i++)); } return l; } // каждое третье отключение — ураган или авария на полсуток и дольше
/* ───────── новая попытка ───────── */
export function newGame({ seed = 1, start = '2026-12-29' } = {}) {
  const G = {
    v: VERSION, seed, start, h: 0, id: 1, phase: 'shop',
    tapKH: 0.9 + 0.6 * hash(seed, 1),
    cfg: { tank: 30, place: 'chest', lid: true, lamp: true, filter: 'sponge', soil: 'quartz', soilDepth: 3, wood: true, stone: 'none', cave: false, leaves: 1, items: [], slope: 'back', bush: 'sides', bg: 'none', tone: 'day', moon: false, cond: 'prime', mineral: 'ghkh', heater: 0, tests: { nh4: 1, no2: 1, no3: 1, gh: 1, kh: 1, ph: 1, cl: 0, cu: 0, tds: 0 }, plants: 'many', plantSrc: 'vitro', rinsed: true, soaked: true, level: true, loop: true, sponge: true, siphon: true, gentle: true, glass: true },
    fin: { cyclops: 0, worms: 0, hydra: 0, fuzz: 0, cyano: 0, scuta: 0, vorti: 0, ellob: 0, row: 0, strain: 0 }, book: {}, nm: {}, fav: [], gd: 0, flow: {},
    set: { lightH: 7, heatT: 23 },
    V: 0, w: { tan: 0, no2: 0, no3: 0, clm: 0, gh: 0, kh: 0, co2: 1.3, o2: 8.5, T: 21, cu: 0, ins: 0, tann: 0 },
    b: { af: 0.02, as: 0.05, nf: 0.03, ns: 0.07, het: 0.08, doc: 0, bio: 0.01, alg: 0.004, gw: 0.001, pl: 0, dust: 0, film: 0, clog: 0.02, foodN: 0, mulmN: 0, resN: 0, soilN: 0, eggs: 0 },
    p: { moss: 0, stems: 0, floats: 0, anub: 0, health: 1, melt: 0 },
    s: [], sn: [], f: [], ex: [], dead: [], offH: 0, last: {},
    tests: [], log: [], hist: [], care: { on: false, feedEvery: 2, feedG: 0.03, auto: true, trimEvery: 28, wcEvery: 7, wcPct: 15, ml: 0, g: 1.5, topoff: 'soft', rinseEvery: 28, testEvery: 14, ghost: true },
    cost: { gear: 0, life: 0, run: 0 }, min: { setup: 0, water: 0, feed: 0, test: 0, clean: 0, other: 0 }, minDay: {},
    stat: { born: 0, bought: 0, died: 0, causes: {}, lost: 0, moults: 0, wc: 0, maxNo2: 0, maxTan: 0, stocked: null, firstBorn: null, firstBerried: null },
    N: { in: 0, out: 0 }, sched: [], asked: {}, away: null, flags: {}, fd: 0, eaten: [], earn: 0, given: 0,
  };
  // отключения света и вопросы от жизни: расписание задано номером попытки
  G.sched.push(...outages(seed, 24 * 365 * 6));
  { const y = new Date(start + 'T00:00:00'), d0 = new Date(y.getFullYear(), 7, 5 + floor(45 * hash(seed, 7))); if ((d0 - y) / 864e5 < 60) d0.setFullYear(y.getFullYear() + 1); const h = round((d0 - y) / 36e5) + 15; G.sched = G.sched.filter((e) => abs(e.h - h) > 24 * 20); G.sched.push({ t: 'power', h, d: 22 + floor(12 * hash(seed, 8)), storm: 1 }); } // тайфун в конце лета: в Хабаровске без света остаются на сутки
  almanac(G, hash); G.alm = 1; return G;
}

/* ───────── геометрия ───────── */
export function geo(G) {
  const t = TANKS[G.cfg.tank]; if (t.land) return { ...t, A: t.wA, depth: 3, full: t.vol, side: 0.26, top: t.wA / 1e4, weight: 90 }; // вода занимает только нижний угол
  const A = t.L * t.W, depth = G.cfg.soil === 'none' ? 0 : G.cfg.soilDepth;
  const hard = (G.cfg.wood ? 0.35 : 0) + (G.cfg.stone !== 'none' ? 0.5 : 0) + (G.cfg.cave ? 0.1 : 0) + itemSum(G.cfg.items, t).vol;
  const full = (A * (t.H - 2 - depth) + A * depth * 0.4) / 1000 - hard;
  const side = (2 * (t.L + t.W) * (t.H - 2)) / 1e4, top = A / 1e4;
  return { ...t, A, depth, full, side, top, weight: full + (A * depth * 1.5) / 1000 + t.glass + hard * 1.2 };
}
const DK = 3.2, JK = 0.5; // тесная колония: самки носят реже, мальков выживает меньше. Половина силы при трёх креветках на литр
const LFILM = 0.045; // г налёта в сутки на мокрых камнях под водопадом: сюда вода всё время приносит крошки листьев
function surfaces(G, g) { // где растёт налёт, м²
  return g.side * 0.9 + g.top * (G.cfg.soil === 'none' ? 1 : 2.4) + (G.cfg.wood ? 0.14 : 0) + (G.cfg.stone !== 'none' ? 0.08 : 0) + (G.cfg.cave ? 0.03 : 0) + itemSum(G.cfg.items, g).surf + 0.06 * G.cfg.leaves + 0.11 * G.p.moss + 0.05 * G.p.stems + 0.03 * G.p.floats + 0.04 * G.p.anub + vineSurf(G) + (G.land ? 0.34 * (G.demo ? 1 : clamp((1.05 - G.b.clog) * 1.8, 0.1, 1)) : 0); // у большого мира ещё каменная кладка и ступени водопада
}
const PL = { // растения: рост в сутки, предел г сухой массы на 30 л, свет/тень
  moss: { mu: 0.066, cap: 6, k: 0.42, r: 0.0042 }, stems: { mu: 0.075, cap: 9, k: 1.0 }, floats: { mu: 0.1, cap: 3, k: 0.7 }, anub: { mu: 0.021, cap: 5, k: 0.35, r: 0.0042 },
};
export const plantFrac = (G) => { const k = geo(G).A / 1025; return Object.fromEntries(Object.keys(PL).map((n) => [n, G.p[n] / (PL[n].cap * k)])); };

/* ───────── вода в ведре ───────── */
export function mixWater(G, { litres, src = 'cold', cond = G.cfg.cond, ml = 0, g = 0, mineral = G.cfg.mineral, restH = 0, warm = false }) {
  const t = tap(G), e = env(G), w = { ...t, V: litres };
  if (src === 'hot') { w.T = 52; w.cu = 55; w.gh *= 1.02; w.o2 = 5; }
  if (warm) w.T = G.V > 0 ? G.w.T : 23;
  const tau = 3.2 * sqrt(max(1, min(litres, 10)) / 10); // ведро 10 л доходит до комнатной примерно за полдня
  w.T = e.room + (w.T - e.room) * exp(-restH / (tau * 1.6));
  w.clm *= exp(-0.12 * restH / 24);                              // хлорамин почти не выветривается: период полураспада около 6 суток
  w.co2 = lerp(w.co2, co2atm(w.T, 900), 1 - exp(-restH / 14));
  const c = CONDITIONERS[cond];
  if (c && c.mlPerL && ml > 0) { const cap = (ml / (c.mlPerL * litres)) * c.clPerDose, hit = min(w.clm, cap); w.clm -= hit; w.tan += hit * (14 / 71); } // из хлорамина освобождается аммиак
  const m = MINERALS[mineral]; if (m && g > 0) { w.gh += (g / litres) * m.gh; w.kh += (g / litres) * m.kh; }
  w.ph = phOf(w.kh, w.co2);
  return w;
}
export function dosing(G, litres, targetGH = 7) { // сколько положить по этикетке
  const c = CONDITIONERS[G.cfg.cond], m = MINERALS[G.cfg.mineral], t = tap(G);
  return { ml: c.mlPerL * litres, g: m.gh ? max(0, ((targetGH - t.gh) / m.gh) * litres) : 0 };
}
const MIX = ['tan', 'no2', 'no3', 'clm', 'gh', 'kh', 'co2', 'o2', 'T', 'cu', 'ins', 'tann'];
export function pour(G, w) { // долить порцию в аквариум
  const V0 = G.V, V1 = V0 + w.V, prev = snap(G);
  for (const k of MIX) G.w[k] = (G.w[k] * V0 + (w[k] || 0) * w.V) / V1;
  G.V = V1; G.N.in += (w.tan + w.no2 + w.no3) * w.V;
  if (V0 > 0) shockAll(G, prev);
}
export function drain(G, litres, siphon = true) {
  const v = min(litres, G.V - 0.5), f = v / G.V;
  G.N.out += (G.w.tan + G.w.no2 + G.w.no3) * v; G.V -= v;
  for (const k of ['het', 'doc', 'gw', 'dust']) G.b[k] *= 1 - f;
  if (siphon) { const m = min(0.5, 0.18 + f * 1.1); G.N.out += G.b.mulmN * m + G.b.foodN * 0.6; G.b.mulmN *= 1 - m; G.b.foodN *= 0.4; G.b.pl *= 1 - 0.3 * m; }
  G.b.film *= 0.6;
}
const snap = (G) => ({ gh: G.w.gh, T: G.w.T, ph: phOf(G.w.kh, G.w.co2, acid(G)) });
const acid = (G) => 0.05 * min(4, G.w.tann * 3) + (G.cfg.soil === 'active' ? 0.35 : 0);
export const pH = (G) => phOf(G.w.kh, G.w.co2, acid(G));
export function shockOf(a, b) { return max(0, abs(a.gh - b.gh) - 1) + 0.6 * max(0, abs(a.T - b.T) - 1.5) + 1.5 * max(0, abs(a.ph - b.ph) - 0.4); }
const still = (G) => ({ gh: G.w.gh, T: G.w.T, ph: phOf(G.w.kh, 1.5, acid(G)) }); // pH без суточного хода CO₂: днём растения его съедают, ночью он копится, к этому креветки привычны
function shockAll(G, prev, now = snap(G)) { const sh = shockOf(prev, now); if (sh <= 0) return; for (const s of G.s) { s.sh += sh; s.m += min(0.35, 0.06 * sh); } for (const f of G.f) f.sh = (f.sh || 0) + sh; }

/* ───────── живность ───────── */
export const wet = (L) => 1.6e-5 * L * L * L;       // масса креветки, г
const NS = 20;                                       // мг азота на г живой массы
export function addShrimp(G, o) {
  const id = G.id++, sex = o.sex ?? (hash(G.seed, id, 31) < 0.52 ? 'f' : 'm'), k = o.kind || 'n';
  const s = { i: id, x: sex, k, b: o.b ?? G.h, L: o.L ?? 2.3, m: hash(G.seed, id, 32), ov: 0, eg: 0, n: 0, e: o.e ?? 1, H: 0, th: -log(max(1e-6, hash(G.seed, id, 33))), D: [0, 0, 0, 0, 0], z: new Array(CAUSES.length).fill(0), sh: o.sh ?? 0, Lm: 15.3 + 1.2 * clamp(gauss(G.seed, id, 34), -2, 2), hue: +(hash(G.seed, id, 35) * 2 - 1).toFixed(2), red: +(0.55 + 0.4 * hash(G.seed, id, 36)).toFixed(2), g: o.gen ?? 0 };
  if (k === 'a') { s.x = 'm'; s.Lm = 999; }
  if (s.L > s.Lm && sex === 'f') s.ov = hash(G.seed, id, 37);
  if (o.weak) s.weak = o.weak;
  if (k === 'n' && !(o.gen > 0) && hash(G.seed, id, 39) < 0.10) s.ge = 29; // изредка купленная красная несёт скрытый ген рили
  G.s.push(s); return s;
}
export const FISH = {
  oto: { ru: 'отоцинклюс', L: 32, Lmax: 42, need: 0.022, diet: 'algae', pred: 0.0, group: 4, cap: 10 },
  cory: { ru: 'коридорас-пигмей', L: 20, Lmax: 28, need: 0.02, diet: 'food', pred: 0.018, group: 6 },
  neon: { ru: 'неон', L: 25, Lmax: 33, need: 0.02, diet: 'food', pred: 0.13, group: 6 },
  ancistrus: { ru: 'анциструс', L: 40, Lmax: 125, need: 0.018, diet: 'algae', pred: 0.02, group: 1 },
  betta: { ru: 'петушок', L: 48, Lmax: 60, need: 0.018, diet: 'food', pred: 0.45, group: 1, big: 0.012 }, // big — опасность для подростков и мелких взрослых
};
const fwet = (L) => 1.15e-5 * L * L * L;
export function addFish(G, k, o = {}) { const id = G.id++; G.f.push({ i: id, k, L: FISH[k].L * (0.9 + 0.2 * hash(G.seed, id, 41)), e: o.e ?? 0.45 + 0.4 * hash(G.seed, id, 42), H: 0, th: -log(max(1e-6, hash(G.seed, id, 43))), t0: G.h, D: [0, 0, 0, 0, 0], z: new Array(CAUSES.length).fill(0) }); }
export function addSnail(G, k, mm) { const id = G.id++; G.sn.push({ i: id, k, L: mm ?? { r: 9, m: 12, n: 18, h: 19 }[k] * (0.8 + 0.4 * hash(G.seed, id, 51)), e: 1, H: 0, th: -log(max(1e-6, hash(G.seed, id, 52))), D: 0 }); }
const need = (s) => 0.011 * pow(wet(s.L), 0.8);     // г сухого корма в сутки при 24 °C

/* ───────── один час жизни ───────── */
export function step(G) {
  const out = [], h = G.h, E = env(G), g = geo(G), dt = 1 / 24, w = G.w, b = G.b, T = w.T, V = G.V; if (G.land) E.local += airOver(G, E.local);
  if (V < 1) { G.h++; return out; }
  const prev = still(G), cfg = G.cfg; G.fd *= exp(-dt / 7);
  const S = surfaces(G, g), scale = g.A / 1025;
  const sea = G.sea || {}, lidCat = sea.cat > h && cfg.lid, lamp = E.lampOn ? (cfg.lamp ? 1 : 0) * (g.lampW / 6) / scale * (G.lampK || 1) * (lidCat ? 0.72 : 1) : 0;
  const pump = cfg.filter !== 'none' && !G.broken && !(sea.still > h && E.t >= 9 && E.t < 20) && (E.power || (G.batt && h < G.batt)), flow = pump ? clamp(1.05 - b.clog - (G.land && !G.demo ? 0.8 * clamp((0.72 - V / 34) / 0.26) : 0), 0, 1) : 0; // в мелкой бухте насос хватает воздух
 
  if (cfg.filter !== 'none' && !pump) G.offH++; else G.offH = 0;

  /* тепло и испарение */
  const lid = cfg.lid, UA = (g.side * 8.5 + g.top * 2 + (lid ? g.top * 3 : g.top * 8.5)) * (G.wrap && h < G.wrap ? 0.4 : 1);
  const dp = max(0, psat(T) - E.rh * psat(E.local));
  const fan = G.set.fan && T > 25.5 && E.power; // вентилятор над открытой крышкой: испарение охлаждает воду
  let ev = g.top * dp * 0.1335 * (fan ? 0.9 : lid ? 0.12 : 0.5) + (flow > 0 && cfg.filter === 'sponge' ? 0.0011 * dp : 0); // кг/ч
  ev = min(ev + vineSip(G) * (E.sunUp > 0.1 || lamp > 0 ? 1.5 : 0.4), V * 0.02); if (G.land) ev = min(G.land.ev || 0, V * 0.02);
  let P = lamp > 0 ? g.lampW * (lid ? 0.55 : 0.3) : 0;
  if (cfg.filter === 'internal' && pump) P += 2.5;
  if (E.sun) P += 330 * E.sun * ((g.L * g.H) / 1e4) * 0.42;
  P -= (ev * 2450e3) / 3600;
  const heatW = cfg.heater, stuck = G.stuck && h < G.stuck;
  let Tn; { const C = V * 4186 + g.weight * 200, k = 1 - exp((-UA * 3600) / C); Tn = T + (E.local + P / UA - T) * k;
    G.heatOn = false;
    if (heatW && E.power) { const full = T + (E.local + (P + heatW) / UA - T) * k; if (stuck) { Tn = full; G.heatOn = true; } else if (Tn < G.set.heatT) { Tn = min(G.set.heatT, full); G.heatOn = true; } } }
  if (sea.ice > h && E.t === 16 && Tn > 24.5) Tn -= hash(G.seed, floor(h / 24), 975) < 0.14 ? 3.2 : 1.5; if (sea.bottle > h && Tn < 21.4 && E.t % 2 === 0) Tn = min(22, Tn + 1.5); // бутылка со льдом, бутылки с горячей водой
  w.T = clamp(Tn, 1, 60);
  const V1 = V - ev; for (const k of ['tan', 'no2', 'no3', 'clm', 'gh', 'kh', 'cu', 'ins', 'tann']) w[k] *= V / V1; G.V = V1; // соли остаются, вода уходит
  const ph = pH(G);

  /* органика */
  const fK = 0.5 * Q(2, T, 24) * (1 + 1.6 * clamp((b.foodN - 25) / 90, 0, 1)), kf = b.foodN * (1 - exp(-fK * dt)); b.foodN -= kf; b.mulmN += kf * 0.3;
  const km = b.mulmN * (1 - exp(-0.035 * Q(2, T, 24) * dt)); b.mulmN -= km;
  let soilR = 0; if (b.soilN > 0) { soilR = b.soilN * (1 - exp(-0.11 * dt)); b.soilN -= soilR; G.N.in += soilR; }
  let tanIn = kf * 0.7 + km + soilR;
  if (G.p.melt > 0) { const m = G.p.melt * (1 - exp(-0.10 * dt)); G.p.melt -= m; for (const n of ['moss', 'stems', 'floats', 'anub']) { const c = G.p[n] * m; G.p[n] -= c; b.foodN += c * 30 * 0.5; b.mulmN += c * 30 * 0.5; } }
  let o2use = (kf * 0.7 + km) * 11; // мг кислорода

  /* бактериальная муть */
  b.doc += ((kf * 0.7 * 9) / V1) * 0.6; const free = clamp(1 - b.bio / (1.2 * S) + 0.8 * clamp((b.doc - 1.6) / 6), 0.12, 1); // плёнка на камнях держит бактерии в узде, пока растворённой еды мало
  const hg = b.het * 3.4 * Q(2, T, 24) * (b.doc / (b.doc + 2)) * dt * free * max(0, 1 - b.het / 3.2); b.het = max(0.006, b.het + hg - b.het * 0.55 * dt); b.doc = max(0, b.doc - hg * 1.8 - b.doc * 0.12 * dt); o2use += hg * V1 * 1.1;

  /* нитрификация: аммиак → нитрит → нитрат */
  const fT = T < 34 ? min(1, exp(0.077 * (T - 27))) : max(0, 1 - (T - 34) / 6), fp = clamp((ph - 5) / 1.6, 0.03, 1), fk = w.kh / (w.kh + 0.08);
  const cl = 1 / (1 + pow(w.clm / 0.25, 2)), fo = w.o2 / (w.o2 + 0.6), fo2 = w.o2 / (w.o2 + 1.1);
  const wa = flow > 0 ? 0.35 + 0.65 * flow : 0.12, SA = w.tan / (w.tan + 0.16), SN = w.no2 / (w.no2 + 0.13);
  const capF = cfg.filter === 'none' ? 0.02 : 90, capS = 55 * S;
  let ra = (b.af * wa + b.as * (flow > 0 ? 1 : 0.6)) * SA * fT * fp * fk * fo * cl * dt; ra = min(ra, w.tan * V1 * 0.5);
  let rn = (b.nf * wa + b.ns * (flow > 0 ? 1 : 0.6)) * SN * fT * min(1, fp * 1.3) * fo2 * cl * dt; rn = min(rn, w.no2 * V1 * 0.5);
  const vary = 0.80 + 0.42 * hash(G.seed, 1103); // бактерии у всех приживаются с разной скоростью
  const grow = (x, mu, sat, cap) => max(0.002, x * exp((mu * vary * sat * (1 - x / cap) - 0.014 * Q(2, T, 24) - 1.2 * (1 - cl)) * dt));
  const sa = SA * fT * fp * fk * fo * cl, sn = SN * fT * min(1, fp * 1.3) * fo2 * cl;
  b.af = grow(b.af, 0.66 * wa, sa, capF); b.as = grow(b.as, 0.6, sa, capS); b.nf = grow(b.nf, 0.58 * wa, sn, capF); b.ns = grow(b.ns, 0.54, sn, capS);
  if (G.offH > 8) { const k = G.offH > 24 ? 1 : 0.4; b.af *= 1 - 0.035 * k; b.nf *= 1 - 0.045 * k; } // без тока воды бактерии в губке голодают и задыхаются, но не сразу
  o2use += ra * 3.43 + rn * 1.14;

  /* растения, водоросли, налёт */
  const shade = clamp(1 - 0.55 * (G.p.floats / (PL.floats.cap * scale)), 0.35, 1), clear = clamp(1 - 0.6 * min(1, b.gw + b.het / 8 + b.dust), 0.3, 1);
  const I = lamp * 1.0 + E.sun * 2.6 + (cfg.place === 'window' ? E.sunUp * 0.25 : E.sunUp * 0.03);
  const cF = w.co2 / (w.co2 + 0.35) * 0.75 + 0.25 * (w.kh / (w.kh + 1)), nF = (w.tan + w.no3) / (w.tan + w.no3 + 0.05);
  const gp = {}, aI = lamp + E.sun * 3, aCap = 4.2 * S * 0.8, bCap = 1.2 * S; let dPl = 0, resp = 0;
  for (const n in PL) { const q = PL[n]; if (G.p[n] <= 0) { gp[n] = 0; continue; } const Iu = I * (n === 'floats' ? 1.25 : shade * clear), cap = q.cap * scale * 1.5;
    gp[n] = G.p[n] * q.mu * (n === 'moss' ? clamp(0.4 + 0.6 * (h - (G.fillH || 0)) / 1300, 0.4, 1) : 1) * 4.2 * (Iu / (Iu + q.k)) * cF * nF * clamp(Q(2, T, 25), 0.3, 1.25) * max(0, 1 - G.p[n] / cap) * dt; dPl += gp[n];
    const r = G.p[n] * (q.r || 0.0055) * Q(2, T, 24) * dt; G.p[n] -= r; resp += r; b.mulmN += r * 30; }
  if (E.lampOn || E.sun > 0.05) G.p.health = clamp(G.p.health + ((nF * cF * 1.35 > 0.62 || (G.fert > h && nF > 0.2) ? 1 : 0.25) - G.p.health) * 0.135 * dt, 0, 1);
  let ag = b.alg * 1.7 * (aI / (aI + 1.1)) * ((w.tan * 1.6 + w.no3) / (w.tan * 1.6 + w.no3 + 0.5)) * Q(1.8, T, 24) * max(0, 1 - b.alg / aCap) * dt * (G.set.lightH > 8 ? 1 + 0.12 * (G.set.lightH - 8) : 1);
  let bg = b.bio * 0.3 * (1 + 0.35 * min(2, max(0, cfg.leaves - 0.22))) * Q(2, T, 24) * max(0, 1 - b.bio / bCap) * dt; if (G.land) bg += LFILM * max(0, 1 - b.bio / bCap) * min(1, 0.4 + cfg.leaves) * dt; ag *= 0.8 + 0.2 * shade; // листья кормят плёнку, тень тормозит водоросли
  // азот на рост: налёт берёт половину из органики, остальное — из воды; не хватает — рост пропорционально меньше
  let nb = bg * 45, fromM = min(nb * 0.5, b.mulmN * 0.2), want = dPl * 30 + ag * 50 + nb - fromM, upT = min(want * 0.75, w.tan * V1 * 0.25), upN = min(want - upT, w.no3 * V1 * 0.4);
  if (upT + upN < want) upT = min(want - upN, w.tan * V1 * 0.25);
  const phi = want > 0 ? (upT + upN) / want : 1; if (phi < 1) { dPl *= phi; ag *= phi; bg *= phi; fromM *= phi; }
  for (const n in PL) G.p[n] += gp[n] * min(1, phi);
  b.mulmN -= fromM; b.bio = max(0, b.bio + bg); const ad = b.alg * 0.05 * dt; b.alg = max(0, b.alg + ag - ad); b.mulmN += ad * 50; const co2dem = (dPl + ag) * 950;   // часть углерода растения берут из грунта и из своего же ночного дыхания
  if (b.bio < 0.004) { G.N.in += (0.004 - b.bio) * 45; b.bio = 0.004; } if (b.alg < 0.002) { G.N.in += (0.002 - b.alg) * 50; b.alg = 0.002; } // споры и пыль из воздуха
  const gg = b.gw * 1.9 * clamp((aI - 0.9) / 1.6, 0, 1) * ((w.tan * 2 + w.no3) / (w.tan * 2 + w.no3 + 2)) * dt; b.gw = clamp(b.gw + gg * (1 - b.gw) - b.gw * (0.22 + 0.02 * (G.p.floats + G.p.stems)) * dt, 0.0005, 1);
  const den = w.no3 * V1 * (1 - exp(-(0.004 + 0.004 * max(0, g.depth - 2)) * dt)); // денитрификация в грунте

  /* лиана пьёт из той же воды, что и кусты */
  const vn = vineHour(G, { dt, T, V: V1, tan: w.tan * V1, no3: w.no3 * V1, sun: E.sunUp, lamp: lamp > 0, window: cfg.place === 'window', o2: w.o2 }, X()); b.mulmN += vn.dead;
  if (G.land) { const lh = landHour(G, { dt, T, V: V1, tan: w.tan * V1, no3: w.no3 * V1, lamp: E.lampOn ? 1 : 0, sun: E.sunUp, power: E.power }, X()); vn.t += lh.t; vn.n += lh.n; b.mulmN += lh.dead; G.land.ev = lh.ev; w.gh += max(0, 5.6 - w.gh) * 0.02 * dt; w.kh += max(0, 2.6 - w.kh) * 0.02 * dt; cfg.leaves = min(2.4, cfg.leaves + (lh.leaf || 0) * 0.55); if (cfg.leaves > 0.22) { const e = (cfg.leaves - 0.2) * 0.012 * dt; cfg.leaves -= e; } }

  /* корм: кто и сколько съел */
  const ea = eat(G, S, T, dt, out); tanIn += ea.exc; o2use += ea.o2;

  /* итог по азоту и щёлочности (1 °dKH = 17,85 мг/л CaCO₃) */
  w.tan = max(0, w.tan + (tanIn - ra - upT - vn.t) / V1); w.no2 = max(0, w.no2 + (ra - rn) / V1); w.no3 = max(0, w.no3 + (rn - upN - den - vn.n) / V1); G.N.out += den;
  w.kh = max(0, w.kh + ((tanIn - ra * 2 - upT + upN + den - vn.t + vn.n) * 0.2) / V1 - ea.ca * 0.9 / V1); w.gh = max(0.1, w.gh - ea.ca / V1);
  if (cfg.soil === 'active') { const k = 0.22 * dt; const d = (w.kh - 0.2) * k; w.kh -= d; if (d > 0) w.gh = max(0.1, w.gh - d * 0.6); }
  { const it = itemSum(cfg.items, g); if (it.gh) { const r = it.gh * max(0, 8.4 - ph) * dt * (26 / V1); w.gh += r; w.kh += r; } if (it.cu) w.cu += it.cu * dt * (26 / V1) * (ph < 7 ? 1.5 : 1); if (it.tan) w.tann += 0.012 * it.tan * exp(-(h - (G.woodH || 0)) / 1400) * dt * (26 / V1); } // ракушки растворяются, краска и монеты отдают медь, дерево — танины
  if (G.coal && h < G.coal) { w.tann *= exp(-0.75 * dt); w.ins *= exp(-0.35 * dt); w.cu *= exp(-0.03 * dt); }
  if (cfg.leaves > 0) { const q = (0.006 + 0.00016 * G.s.length) * Q(1.8, T, 24) * dt, e = cfg.leaves > 0.22 ? cfg.leaves * q : 0; cfg.leaves -= e; b.mulmN += e * 9; G.N.in += e * 9; } // листья съедают до жилок
  if (cfg.stone === 'lime') { const r = 0.035 * max(0, 8.3 - ph) * dt * (26 / V1); w.gh += r; w.kh += r; }

  /* газы */
  const kl = (0.9 + (cfg.filter === 'sponge' ? 6.5 : 3.6) * flow + (G.land ? 0.9 + 6.4 * flow : 0) + (G.cup && h < G.cup ? 2.2 : 0)) * (1 - 0.5 * b.film) * (lid ? 0.92 : 1) * (lidCat ? 0.86 : 1), kd = (kl * g.A) / (V1 * 1000);
  const re = (o2use + resp * 1200) / V1, pr = ((dPl + ag) * 1200) / V1;
  { const s = o2sat(w.T), c = co2atm(w.T, E.heating ? 950 : 650), n = 4; for (let i = 0; i < n; i++) { w.o2 = clamp((w.o2 + (pr - re) / n + (kd / n) * s) / (1 + kd / n), 0.05, 22); w.co2 = clamp((w.co2 + (re * 1.15) / n + ((kd * 1.35) / n) * c) / (1 + (kd * 1.35) / n + co2dem / V1 / n / (w.co2 + 0.4)), 0.12, 60); } } // по 15 минут

  /* прочее в воде */
  w.clm *= exp(-(0.5 + 0.6 * b.bio) * dt); w.cu = max(0, w.cu * exp(-0.035 * dt)); w.ins *= exp(-0.06 * dt); w.tann += (cfg.wood ? (cfg.soaked ? 0.012 : 0.06) * exp(-h / 900) : 0) * dt * (26 / V1) + 0.004 * cfg.leaves * dt; w.tann *= exp(-0.012 * dt);
  b.dust *= exp(-(0.25 + 0.75 * flow) * dt); b.film = clamp(b.film + ((E.printing ? 0.22 : 0.012) + 0.02 * min(1, b.foodN / 60) - b.film * (0.08 + 0.5 * flow * (cfg.filter === 'sponge' ? 1 : 0.7))) * dt, 0, 1);
  if (pump) b.clog = clamp(b.clog + ((G.land && !G.demo ? 0.0085 : 0.004) + 0.00006 * b.mulmN) * dt * (1 - b.clog) - (G.land ? (G.demo ? 0.0065 : 0.0022) * b.clog * dt : 0), 0, 0.98); // в большом мире губка маленькая и забивается за пару месяцев, креветки объедают её лишь понемногу
  if (b.pl > 0) b.pl = clamp(b.pl + b.pl * (0.16 * clamp(b.foodN / 14, 0, 1.4) - 0.05) * dt, 0.001, 1);
  G.stat.maxNo2 = max(G.stat.maxNo2, w.no2); G.stat.maxTan = max(G.stat.maxTan, w.tan);

  { const F = (G.flow ||= {}), k = exp(-dt / 5), q = (n, v) => { F[n] = (F[n] || 0) * k + v * (1 - k) / dt; }; q('nit', ra); q('plant', upT + upN); q('waste', tanIn); q('sun', aI); q('den', den); q('algae', ag * 50); q('film', bg * 45); q('vine', vn.t + vn.n); if (h % 24 === 0) herdDays(G); if (h % 24 === 0) G.gd = G.stat.stocked != null && G.nf != null && h - G.nf > 24 * 3 && adults(G).length >= 20 ? (G.gd || 0) + 1 : 0; }
  /* живые */
  shockAll(G, prev, still(G));
  live(G, dt, ph, flow, out, S);
  G.h++;
  if (G.h % 12 === 0) G.hist.push([G.h, w.tan, w.no2, w.no3, w.gh, w.kh, pH(G), w.T, G.s.length, w.o2, b.alg / aCap, b.bio / bCap, G.V, G.s.filter((x) => x.L < 9).length].map((x) => +x.toFixed(3)));
  return out;
}

/* кто ест: корм, налёт, водоросли, грязь */
function eat(G, S, T, dt, out) {
  const b = G.b, q = Q(2.1, T, 24); let exc = 0, o2 = 0, ca = 0;
  let A = 0, J = 0, R = 0, M = 0, NE = 0, FA = 0, FF = 0;
  for (const s of G.s) { s.q = need(s) * q; if (s.L > 7) A += s.q * clamp(1 + (1 - s.e) * 6, 0.15, 3); else J += s.q * clamp(1 + (1 - s.e) * 5, 0.15, 2.5); }
  for (const s of G.sn) { s.q = 0.0011 * pow(s.L / 10, 2.3) * q; if (s.k === 'r') R += s.q; else if (s.k === 'm') M += s.q; else if (s.k === 'h') s.q = 0; else NE += s.q * 1.5; }
  for (const f of G.f) { f.q = FISH[f.k].need * fwet(f.L) * q * 1.2; if (FISH[f.k].diet === 'algae') FA += f.q * clamp(1 + (1 - f.e) * 5, 0.2, 3); else FF += f.q * clamp(1 + (1 - f.e) * 5, 0.2, 3); }
  const tot = A + J + R + M + NE + FA + FF; if (tot <= 0) return { exc: 0, o2: 0, ca: 0 };
  // сначала корм
  const anc = G.f.some((f) => f.k === 'ancistrus'), fg = b.foodN / 56, wF = { A: A * 4, J: J * 3, R: R * 1.4, M: M * 0.8, FF: FF * 30, FA: FA * (anc ? 9 : 2) }, wt = Object.values(wF).reduce((x, y) => x + y, 0) * dt;
  const kF = wt > 0 ? min(1, (fg * 0.35) / wt) : 0, got = {}; let ef = 0; for (const k in wF) { got[k] = wF[k] * kF * dt; ef += got[k]; }
  b.foodN -= ef * 56; let eN = ef * 56;
  // затем налёт и водоросли
  const dens = b.bio / S, sb = max(0, dens - 0.09) / (max(0, dens - 0.09) + 0.12), aT = b.alg / (b.alg + 0.35 * S * 0.5);
  const lack = (d, k) => max(0, d * dt - (got[k] || 0));
  const bA = lack(A, 'A') * sb * 0.95, bJ = lack(J, 'J') * sb * 1.1, bR = lack(R, 'R') * sb * 0.3, bFA = lack(FA, 'FA') * sb * 0.8, bFF = lack(FF, 'FF') * sb * 0.6; let eb = bA + bJ + bR + bFA + bFF; { const k = min(1, (b.bio * 0.08) / max(1e-9, eb)); eb *= k; got.A = (got.A || 0) + bA * k; got.J = (got.J || 0) + bJ * k; got.R = (got.R || 0) + bR * k; got.FA = (got.FA || 0) + bFA * k; got.FF = (got.FF || 0) + bFF * k; }
  b.bio -= eb; eN += eb * 45;
  const aA = lack(A, 'A') * aT * 0.35, aR = lack(R, 'R') * aT * 0.8, aN = NE * dt * aT, aFA = lack(FA, 'FA') * aT * 0.95; let el = aA + aR + aN + aFA; { const k = min(1, (b.alg * 0.1) / max(1e-9, el)); el *= k; got.A += aA * k; got.R += aR * k; got.NE = aN * k; got.FA += aFA * k; }
  b.alg -= el; eN += el * 50;
  const mg = b.mulmN / 20, mm = mg / (mg + 1), mA = lack(A, 'A') * mm * 0.3, mR = lack(R, 'R') * mm * 0.3, mM = lack(M, 'M') * mm; let em = mA + mR + mM; { const k = min(1, (mg * 0.05) / max(1e-9, em)); em *= k; got.A += mA * k; got.R += mR * k; got.M = (got.M || 0) + mM * k; }
  b.mulmN -= em * 20; eN += em * 20; if (anc && G.cfg.wood) got.FA = (got.FA || 0) + lack(FA, 'FA') * 0.4; // корягу анциструс грызёт сам, креветкам она не нужна
  const r = { A: A ? got.A / (A * dt) : 1, J: J ? got.J / (J * dt) : 1, R: R ? got.R / (R * dt) : 1, M: M ? got.M / (M * dt) : 1, NE: NE ? got.NE / (NE * dt) : 1, FA: FA ? got.FA / (FA * dt) : 1, FF: FF ? got.FF / (FF * dt) : 1 };
  G.fed = { A: r.A, J: r.J, FA: r.FA }; { const F = (G.flow ||= {}), k = exp(-dt / 5), q = (n, v) => { F[n] = (F[n] || 0) * k + v * (1 - k) / dt; }; q('eFood', ef * 56); q('eFilm', eb * 45); q('eAlgae', el * 50); q('eMulm', em * 20); }
  let dN = 0;
  for (const s of G.s) { const act = clamp(1 + (1 - s.e) * (s.L > 7 ? 6 : 5), 0.15, 3), ratio = (s.L > 7 ? r.A : r.J) * act, tau = 5 + 0.55 * s.L; s.e = clamp(s.e + ((min(5, ratio) - 1) * dt * q) / tau, 0, 1.15);
    const Li = s.k === 'a' ? 48 : s.x === 'f' ? 29 : 23.5; if (s.e > 0.35 && !s.eg) { const L0 = s.L, kg = 0.0094 * (T < 28 ? Q(1.75, T, 24) : 1.25 * max(0.3, 1 - (T - 28) * 0.12)) * clamp(s.e, 0, 1); s.L += (Li - s.L) * kg * dt * (s.k === 'a' ? 0.4 : 1); dN += (wet(s.L) - wet(L0)) * NS; } o2 += wet(s.L) * 0.42 * q; }
  const full = { r: r.R, m: r.M, n: r.NE }; const born = [];
  for (const s of G.sn) { const y = full[s.k] ?? 0.45; s.e = clamp(s.e + ((y - 0.45) * dt) / 14, 0, 1); const Lm = { r: 17, m: 24, n: 22, h: 24 }[s.k]; const L0 = s.L; if (s.e > 0.4) s.L += (Lm - s.L) * 0.011 * dt * y * clamp((G.w.gh - 1.5) / 3, 0.05, 1); const sh = (l) => 0.055 * pow(l / 10, 3); ca += (sh(s.L) - sh(L0)) * 1000 / 17.85 * 0.25; dN += (pow(s.L, 3) - pow(L0, 3)) * 2.2e-4 * 10; o2 += pow(s.L / 10, 3) * 0.05 * q;
    if (s.k !== 'n' && s.k !== 'h' && s.L > (s.k === 'r' ? 8 : 12) && s.e > 0.75 && G.sn.length + born.length < 160) { const p = (s.k === 'r' ? 0.16 : 0.07) * (s.e - 0.7) * 3.3 * y * dt; if (hash(G.seed, s.i, G.h, 61) < p) born.push(s.k); } }
  for (const k of born) { addSnail(G, k, 1.5); G.flags.snailBorn = 1; }
  for (const f of G.f) { const y = FISH[f.k].diet === 'algae' ? r.FA : r.FF, act = clamp(1 + (1 - f.e) * 5, 0.2, 3); f.e = clamp(f.e + ((min(16, y * act) - 1) * dt) / (12 + f.L * 0.12), 0, 1.1); if (f.e > 0.5) { const L0 = f.L; f.L += (FISH[f.k].Lmax - f.L) * 0.0055 * dt; dN += (fwet(f.L) - fwet(L0)) * 25; } o2 += fwet(f.L) * 0.3 * q; }
  b.resN += eN * 0.75 - dN; b.mulmN += eN * 0.25; if (b.resN > 0) { exc = b.resN * 0.3; b.resN -= exc; }
  return { exc, o2, ca };
}

/* рост, линька, икра, смерть */
export const incubation = (T) => (T <= 30 ? 20.84 * exp(-0.0886 * (T - 24)) : 12.4); // суток: 20,8 при 24 °C и 14,6 при 28 °C (Tropea и др., 2015)
export const moltEvery = (L, T) => (1.5 + 0.55 * L) / Q(2, T, 24);
export const moltRisk = (gh) => 0.0008 + 0.42 * exp(-0.9 * gh) + (gh > 12 ? 0.008 * (gh - 12) : 0);
function live(G, dt, ph, flow, out, S) {
  const w = G.w, T = w.T, cfg = G.cfg, C = [w.tan * nh3frac(ph, T), w.no2, w.clm, w.cu, w.ins];
  const fr = plantFrac(G), hide = 1 + 3 * fr.moss + 0.8 * fr.stems + (cfg.cave ? 0.3 : 0) + 0.3 * min(1.5, cfg.leaves) + itemSum(cfg.items, geo(G)).hide + vineHide(G), open = clamp(1 + 0.5 * (2 - hide), 0.8, 1.5), harm = findHarm(G), litter = (1 - 0.24 * clamp(cfg.leaves - 0.3, 0, 1)) * (G.sea?.pond > G.h ? 0.80 : 1); // litter: под листьями и рядом с прудовыми рачками мальки сытее. open: на голом дне мальков гибнет больше
  let pred = 0, bigP = 0; for (const f of G.f) bigP += FISH[f.k].big || 0; for (const f of G.f) pred += FISH[f.k].pred * (f.L / 30) * clamp(1.6 - f.e, 0.6, 1.6);
  const suck = cfg.filter === 'internal' && !cfg.sponge ? 0.075 * flow : 0;
  const ac = ph < 6 ? 0.03 * pow(6 - ph, 1.5) : 0;
  const o2h = w.o2 < 2.6 ? min(1.5, 3.2 * pow(2.6 - w.o2, 2)) : 0;
  const th = T > 29 ? 0.0008 * exp(0.9 * (T - 31)) : T < 12 ? 0.015 * pow(12 - T, 1.7) : 0;
  const male = G.s.some((s) => s.x === 'm' && s.k === 'n' && s.L > 13), no3h = max(0, w.no3 - 40) * 0.0006;
  const room = clamp(G.V / 32, 0.12, 1), bm = G.s.reduce((a, s) => a + wet(s.L), 0) / G.V, big7 = G.s.reduce((a, s) => a + (s.L >= 7 ? 1 : 0.55), 0), dens = big7 / G.V, crowd = G.land ? clamp(0.3 + G.b.bio / (0.006 * (G.s.length + 6))) / (1 + pow(big7 / (55 * room), 2)) : 1 / (1 + pow(dens / DK, 2)); // в закрытом мире самки носят икру реже, когда налёта мало
  const mineral = w.gh - (G.care.shells === 'out' ? 1 : 0); // съеденный панцирь возвращает кальций
  const babies = [], dead = [], ageF = Q(1.8, T, 23), inc = incubation(T);
  for (const s of G.s) {
    const small = s.L < 9, age = (G.h - s.b) / 24, z = s.z;
    const hz = (i, v) => { if (v > 0) { s.H += v; z[i] += v; } };
    for (let i = 0; i < 5; i++) { const p = TOX[TK[i]]; s.D[i] += p.kd * (C[i] - s.D[i]) * (1 - 0) * dt; if (s.D[i] > p.z) hz(i, p.b * (s.D[i] - p.z) * dt * (small ? 1.6 : 1)); }
    hz(CI.o2, o2h * dt); hz(CI.temp, th * dt * (small ? 1.5 : 1)); hz(CI.shock, 0.02 * s.sh * dt * (small ? 1.5 : 1)); s.sh *= exp(-dt / 2.2);
    if (s.e < 0.12) hz(CI.starve, (0.12 - s.e) * 2.6 * dt);
    s.a = (s.a ?? max(0, age)) + ageF * dt; hz(CI.age, 7e-6 * exp(0.0165 * (s.k === 'a' ? s.a * 0.45 : s.a)) * dt);
    if (small && s.k === 'n') { hz(CI.juv, (s.L < 5 ? 0.034 : 0.011) * (1 + 3 * min(1, bm)) * (G.land ? 1 + 5 * pow(big7 / (65 * room), 3) : (1 + JK * pow(dens / DK, 3)) * (1 + 0.45 * (G.inb || 0))) * open * litter * dt); if (harm.fry && s.L < 5) hz(CI.pred, harm.fry * dt); if (s.L < 6.5) { if (suck) hz(CI.filter, suck * dt); hz(CI.pred, ((pred * (30 / G.V) * (s.L < 5 ? 1 : 0.4)) / hide + 0.16 * max(0, G.b.pl - 0.12)) * dt); } }
    if (bigP && s.L >= 6.5 && s.L < 20) hz(CI.pred, (bigP * (20 - s.L)) / 8 / (0.6 + 0.4 * hide) * dt);
    hz(CI.base, (0.00035 + (s.weak || 0) + (small ? 0 : harm.all)) * dt); hz(CI.no3, no3h * dt); hz(CI.acid, ac * (small ? 1.5 : 1) * dt); if (s.weak) s.weak *= exp(-dt / 6);
    // линька
    if (!s.eg || s.sh > 1.5) s.m += dt / moltEvery(s.L, T) * (0.5 + 0.5 * min(1, s.e));
    if (s.m >= 1) {
      s.m = 0; G.stat.moults++; if (s.L > 9) G.ex.push(G.h);
      hz(CI.molt, -log(1 - clamp(moltRisk(mineral) * (small ? 0.35 : 1), 0, 0.95))); if (ph < 6) hz(CI.acid, 0.02 * (6 - ph)); hz(CI.shock, -log(1 - clamp(0.03 * s.sh * (small ? 0.5 : 1), 0, 0.95))); s.mt = G.h;
      if (s.eg) { s.eg = 0; s.n = 0; out.push({ k: 'dropEggs', id: s.i }); }
      else if (s.x === 'f' && s.ov >= 1 && male && s.k === 'n') { s.n = max(6, round((s.L - 9) * 1.75 * (0.85 + 0.3 * hash(G.seed, s.i, G.h, 71)))); s.eg = 0.001; s.ov = 0; if (!G.stat.firstBerried) G.stat.firstBerried = G.h; out.push({ k: 'berried', id: s.i, n: s.n }); G.mate = { id: s.i, h: G.h }; }
    }
    // яичники и икра
    if (s.x === 'f' && s.k === 'n' && s.L > s.Lm && s.H < s.th) {
      const ok = (cfg.moon ? 0.94 : 1) * clamp((w.gh - 2.5) / 2, 0, 1) * clamp((21 - w.gh) / 7, 0, 1) * clamp((T - 17) / 3, 0, 1) * clamp((32 - T) / 3, 0, 1) * clamp(1.5 - w.no3 / 35, 0, 1) * clamp((s.e - 0.4) * 2.5, 0, 1) * clamp((ph - 5.4) / 0.9, 0, 1) * crowd;
      if (s.ov < 1) s.ov = min(1, s.ov + (ok * dt * Q(2.2, T, 24)) / 23);
      if (s.eg > 0) { s.eg += dt / inc; if (s.eg >= 1) { const n = round(s.n * (0.88 + 0.1 * hash(G.seed, s.i, G.h, 72)) * (G.land ? 0.45 : 1)); babies.push([n, s]); s.eg = 0; s.n = 0; s.m = 0.72; } }
    }
    if (s.H >= s.th) { s.die = s.z.map((v, i) => [v, i]).sort((a, c) => c[0] - a[0])[0][1]; let best = 0, bi = s.die; for (let i = 0; i < z.length; i++) { const r = z[i] - (s.zp ? s.zp[i] : 0); if (r > best) { best = r; bi = i; } } s.die = bi; dead.push(s); }
    else if (G.h % 72 === 0) s.zp = z.map((v) => +v.toFixed(4)); // причина смерти — то, что вредило в последние трое суток
  }
  for (const [n, m] of babies) { const N0 = min(n, 420 - G.s.length); const dads = G.s.filter((s) => s.x === 'm' && s.k === 'n' && s.L > 13); for (let i = 0; i < N0; i++) { const c = addShrimp(G, { L: 2.2 + 0.3 * hash(G.seed, m.i, G.h, 80 + i), gen: m.g + 1 }), dad = dads.length ? dads[floor(hash(G.seed, m.i, G.h, 300) * dads.length)] : m; c.mo = m.i; if (dad !== m) c.fa = dad.i; c.red = +clamp((m.red + dad.red) / 2 - 0.012 + 0.09 * gauss(G.seed, c.i, 38), 0.12, 1).toFixed(2); { const q = child(m, dad, (z) => hash(G.seed, c.i, 390 + z)); if (q !== 2) c.ge = q; } } G.stat.gen = max(G.stat.gen || 0, m.g + 1); G.b.resN -= N0 * wet(2.35) * NS; G.stat.born += n; if (!G.stat.firstBorn) G.stat.firstBorn = G.h; out.push({ k: 'born', n, id: m.i }); }
  if (dead.length) {
    for (const s of dead) { const c = CAUSES[s.die]; G.stat.died++; (G.stat.causes[c] ||= [0, 0])[s.L < 9 ? 1 : 0]++; G.b.foodN += wet(s.L) * NS; if (c === 'pred' && G.f.length) { const hunters = G.f.filter((f) => FISH[f.k].pred > 0), tot = hunters.reduce((a, f) => a + FISH[f.k].pred * f.L, 0); let u = hash(G.seed, s.i, 181) * tot, by = null; for (const f of hunters) { u -= FISH[f.k].pred * f.L; if (u <= 0) { by = f.k; break; } } if (by && s.L < 14) { G.eaten.push({ i: s.i, L: +s.L.toFixed(1), by, h: G.h }); continue; } }
      if (s.L > 6) G.dead.push({ i: s.i, h: G.h, L: +s.L.toFixed(1), x: s.x, c, k: s.k }); }
    G.s = G.s.filter((s) => !dead.includes(s)); const big = dead.filter((s) => s.L >= 9); out.push({ k: 'dead', n: big.length, small: dead.length - big.length, list: big.map((s) => ({ id: s.i, c: CAUSES[s.die], L: s.L })) });
  }
  // рыбы
  if (G.f.length) { const nK = {}; for (const f of G.f) nK[f.k] = (nK[f.k] || 0) + 1; const gone = [];
    for (const f of G.f) { const z = f.z, hz = (i, v) => { if (v > 0) { f.H += v; z[i] += v; } }, d = (G.h - f.t0) / 24; for (let i = 0; i < 5; i++) { const p = TOX[TK[i]], m = [2.2, 3, 2.5, 1.2, 0.12][i]; f.D[i] += p.kd * (C[i] - f.D[i]) * dt; if (f.D[i] * m > p.z) hz(i, p.b * (f.D[i] * m - p.z) * dt); }
      hz(CI.o2, o2h * 1.6 * dt); hz(CI.temp, (T > 29 ? 0.004 * pow(T - 29, 2) : T < 18 ? 0.004 * pow(18 - T, 1.5) : 0) * dt); hz(CI.base, (0.0004 + (f.k === 'oto' ? 0.014 * exp(-d / 9) : 0.003 * exp(-d / 9)) + max(0, w.no3 - 9) * 0.0006 + (nK[f.k] < FISH[f.k].group ? 0.0025 : 0)) * dt); if (f.e < 0.2) hz(CI.starve, (0.2 - f.e) * 1.3 * dt); hz(CI.shock, 0.01 * (f.sh || 0) * dt); f.sh = (f.sh || 0) * exp(-dt / 2);
      if (f.H >= f.th) { f.die = CAUSES[z.indexOf(max(...z))]; gone.push(f); ((G.stat.fish ||= {})[f.k] ||= {})[f.die] = (G.stat.fish[f.k][f.die] || 0) + 1; } }
    for (const f of gone) { const q = fwet(f.L) * 25, k = isAway(G) ? 1 : 0.15; G.b.foodN += q * k; G.N.out += q * (1 - k); /* тело рыбы вынимают в тот же день, если дома кто-то есть */ G.dead.push({ i: f.i, h: G.h, L: +f.L.toFixed(0), k: f.k, c: f.die }); out.push({ k: 'fishDead', kind: f.k, c: f.die }); } if (gone.length) G.f = G.f.filter((f) => !gone.includes(f)); }
  // улитки
  if (G.sn.length) { const lost = []; for (const s of G.sn) { s.D += 0.5 * (w.cu - s.D) * dt; let hz = 0.0008 + (s.D > 12 ? 0.02 * (s.D - 12) : 0) + (w.gh < 3 ? 0.006 * (3 - w.gh) : 0) + (s.k === 'n' && w.gh < 6 ? 0.004 * (6 - w.gh) : 0) + (s.e < 0.08 ? 0.05 : 0) + (C[2] > 0.06 ? 0.6 * C[2] : 0) + (w.no2 > 4 ? 0.02 : 0) + th; s.H += hz * dt; if (s.H >= s.th) lost.push(s); }
    if (lost.length) { for (const s of lost) G.b.foodN += pow(s.L, 3) * 2.2e-4 * 10; G.sn = G.sn.filter((s) => !lost.includes(s)); out.push({ k: 'snailDead', n: lost.length }); } }
  G.eaten = G.eaten.filter((x) => G.h - x.h < 24);
  if (G.care.shells === 'out' && G.ex.length && hod(G.h) === 19 && !isAway(G)) { G.ex = []; spend(G, 'clean', 3); for (const s of G.s) s.sh += 0.02; } // сачок в воде каждый день
  G.ex = G.ex.filter((h) => G.h - h < 40); G.dead = G.dead.filter((d) => G.h - d.h < 24 * 60);
}

/* ───────── сколько азота в системе: для проверки баланса ───────── */
export function totalN(G) { const p = G.p, b = G.b; return landN(G) + (G.w.tan + G.w.no2 + G.w.no3) * G.V + b.foodN + b.mulmN + b.resN + (p.moss + p.stems + p.floats + p.anub) * 30 + b.alg * 50 + b.bio * 45 + G.s.reduce((a, s) => a + wet(s.L) * NS, 0) + G.f.reduce((a, f) => a + fwet(f.L) * 25, 0) + G.sn.reduce((a, s) => a + pow(s.L, 3) * 2.2e-4 * 10, 0); }

/* ───────── действия человека ───────── */
export function spend(G, cat, minutes) { G.min[cat] += minutes; const d = dayNo(G); G.minDay[d] = (G.minDay[d] || 0) + minutes; }
export function setup(G) { // собрали аквариум: грунт, растения, стартовые условия
  const c = G.cfg, g = geo(G), k = g.A / 1025, many = c.plants === 'many' ? 1 : c.plants === 'few' ? 0.35 : 0, bed = c.plants === 'many' && c.soil !== 'none'; // стебли сажают только в грунт; пучок мха — это мох
  G.p = { moss: (bed ? 1.3 : 2.2) * many * k, stems: bed ? 1.8 * k : 0, floats: (c.plants === 'many' ? 0.35 : 0) * k, anub: 1.1 * many * k, health: 0.85, melt: many ? (c.plantSrc === 'vitro' ? 0.18 : 0.3) : 0 };
  G.b.dust = c.soil === 'none' ? 0.02 : (1 - 0.88 * (typeof c.rinsed === 'number' ? c.rinsed : c.rinsed ? 1 : 0)) + (c.gentle ? 0 : 0.35); if (!c.gentle) G.p.stems *= 0.7;
  G.b.soilN = c.soil === 'active' ? 95 * k : 0;
  if (c.plantSrc === 'store' && many) { G.b.pl = hash(G.seed, 91) < 0.55 ? 0.01 : 0; G.b.ns += 0.05; G.b.as += 0.05; for (let i = 0; i < 2 + floor(4 * hash(G.seed, 92)); i++) addSnail(G, 'r', 3); if (hash(G.seed, 93) < 0.3) G.w.ins = 0.9; }
  G.woodH = c.wood || c.items.some((i) => ITEMS[i.id]?.wood) ? 0 : null; G.w.T = env(G).room; G.N.in = totalN(G); // растения и плёнка приносят свой азот
}
export function seedBacteria(G, kind) { if (kind === 'sponge') { G.flags.seeded = 1; G.b.af += 7; G.b.nf += 6; G.b.bio += 0.04; } else { const q = 0.1 + 0.9 * hash(G.seed, 95, G.h); G.b.af += 0.5 * q; G.b.nf += 0.25 * q; } }
export const needAll = (G) => { let d = 0; for (const s of G.s) d += need(s); for (const f of G.f) d += FISH[f.k].need * fwet(f.L) * 1.2; return d * Q(2.1, G.w.T, 24); }; // г в сутки
export const overfed = (G) => G.fd / (7 * needAll(G) + 0.12); // во сколько раз за неделю насыпано больше, чем съедают
export function feed(G, grams) { if (G.phase === 'cycle') { const a = G.stat.cf || 0; G.stat.cf = a + grams; if (a < 0.5 && a + grams >= 0.5) G.stat.cfH = G.h; } G.nf = G.h; G.fd += grams; G.b.foodN += grams * 56; G.N.in += grams * 56; spend(G, 'feed', 1); }
export function arranged(G, n, wood) { // переставили предметы: грунт поднялся, часть ила попала в воду
  G.b.dust = max(G.b.dust, min(0.17, 0.05 + 0.02 * n)); const q = min(6, G.b.mulmN * min(0.12, 0.02 * n)); G.b.mulmN -= q; G.b.foodN += q; for (const s of G.s) s.sh += min(0.6, 0.12 + 0.04 * n); if (wood) { G.woodH = G.h; G.scrub = 0; delete G.asked.fuzz; } G.V = min(G.V, geo(G).full); spend(G, 'clean', 5 + 4 * n); }
export function rinseFilter(G, how) { G.b.clog = 0.06; if (how === 'tap') { G.b.af *= 0.22; G.b.nf *= 0.18; } else { G.b.af *= 0.93; G.b.nf *= 0.93; } spend(G, 'clean', 10); }
export function scrape(G, share = 1) { const a = G.b.alg * 0.65 * share; G.b.alg -= a; G.b.mulmN += a * 50 * 0.6; G.N.out += a * 50 * 0.4; spend(G, 'clean', 8); }
export function trim(G, share = 1) { /* редкое не стригут */ let m = 0; const fr = plantFrac(G); for (const n of ['moss', 'stems', 'floats', 'anub']) { const f = { moss: 0.35, stems: 0.5, floats: 0.6, anub: 0.1 }[n] * clamp((fr[n] - { moss: 0.45, stems: 0.3, floats: 0.2, anub: 0.5 }[n]) / 0.35, 0, 1); m += G.p[n] * f * share; G.p[n] *= 1 - f * share; } G.N.out += m * 30; spend(G, 'clean', 15 * share); }
export function catchSnails(G) { let k = 0; G.sn = G.sn.filter((s, i) => { const go = s.k !== 'n' && s.k !== 'h' && hash(G.seed, s.i, G.h, 161) < 0.6; if (go) { k++; G.N.out += pow(s.L, 3) * 2.2e-4 * 10; } return !go; }); spend(G, 'clean', 10); return k; }
export function skim(G) { G.N.out += G.b.foodN * 0.8; G.b.foodN *= 0.2; spend(G, 'feed', 2); }

/* подмена воды целиком: слить, приготовить, залить */
export function refill(G, recipe) { const g = geo(G), add = g.full - G.V, w = mixWater(G, { warm: true, ...recipe, litres: add, ml: (recipe.mlPerL || 0) * add, g: (recipe.gPerL || 0) * add }); pour(G, w); G.stat.wc++; G.wcH = G.h; spend(G, 'water', 14 + 4 * ceil(add / 10)); G.cost.run += (recipe.mlPerL || 0) * add * 10 + (recipe.gPerL || 0) * add * 15; return w; }
export function waterChange(G, pct, recipe) { drain(G, (G.V * pct) / 100, recipe.siphon ?? G.cfg.siphon); return refill(G, recipe); }
export function suck(G, mulm, food) { const m = min(G.b.mulmN, mulm), f = min(G.b.foodN, food); G.b.mulmN -= m; G.b.foodN -= f; G.N.out += m + f; if (mulm > 0) G.b.pl *= 0.997; } // сифон в руках: грязь уходит там, где провели трубкой
export function takeOut(G, id) { const s = G.s.find((x) => x.i === id); if (s) { G.s = G.s.filter((x) => x !== s); G.N.out += wet(s.L) * NS; } return s; }
export function giveFish(G, id) { const f = G.f.find((x) => x.i === id); if (f) { G.f = G.f.filter((x) => x !== f); G.N.out += fwet(f.L) * 25; spend(G, 'other', 25); } return f; } // отдать рыбу в магазин или знакомым
export function putBack(G, s) { G.s.push(s); G.N.in += wet(s.L) * NS; }
export function topOff(G, kind) { const g = geo(G), v = g.full - G.V; if (v < 0.05) return 0; const c = CONDITIONERS[G.cfg.cond], m = MINERALS[G.cfg.mineral], till = G.clTill; if (G.wcSkip && G.h < G.wcSkip) G.clTill = 0; pour(G, mixWater(G, { litres: v, warm: true, ml: c.mlPerL * v, g: kind === 'mineral' && m.gh ? 0.15 * v : 0 })); G.clTill = till; spend(G, 'water', 4); return v; } // при пропуске подмен доливают запасённую заранее воду

/* капельные тесты: шкала, ошибка глаза, минуты */
const SC = { nh4: [0, 0.25, 0.5, 1, 2, 4, 8], no2: [0, 0.05, 0.1, 0.25, 0.5, 1, 2, 5], no3: [0, 5, 10, 20, 40, 80, 160], cl: [0, 0.1, 0.25, 0.5, 1, 2], cu: [0, 0.05, 0.1, 0.3, 0.6, 1] };
export const TEST_RU = { nh4: ['Аммоний NH₄', 'мг/л'], no2: ['Нитриты NO₂', 'мг/л'], no3: ['Нитраты NO₃', 'мг/л'], gh: ['Жёсткость GH', '°dGH'], kh: ['Карбонатная KH', '°dKH'], ph: ['pH', ''], cl: ['Хлор и хлорамин', 'мг/л'], cu: ['Медь', 'мг/л'], tds: ['TDS-метр', 'мкСм/см'] };
export const conductivity = (w) => 33 * w.gh + 34 * w.kh + 9 * w.no3 + 12 * w.tan + 8;
export function readTest(G, kind, w = G.w, noiseKey = G.h) {
  const n = 1 + 0.12 * gauss(G.seed, noiseKey, 100 + kind.length, kind.charCodeAt(0) * 31 + kind.charCodeAt(1)), nearest = (x, s) => { let b = s[0], d = 1e9; for (const v of s) { const q = abs(sqrt(v) - sqrt(max(0, x))); if (q < d) { d = q; b = v; } } return b; };
  const ph = w === G.w ? pH(G) : w.ph ?? phOf(w.kh, w.co2);
  switch (kind) { case 'nh4': return nearest(w.tan * 1.288 * n, SC.nh4); case 'no2': return nearest(w.no2 * 3.285 * n, SC.no2); case 'no3': return nearest(w.no3 * 4.43 * n, SC.no3); case 'gh': return max(1, ceil(w.gh + 0.15 * (n - 1) * 8)); case 'kh': return max(1, ceil(w.kh + 0.15 * (n - 1) * 8)); case 'ph': return round((ph + (n - 1) * 0.6) * 4) / 4; case 'cl': return nearest(w.clm * n, SC.cl); case 'cu': return nearest((w.cu / 1000) * n, SC.cu); case 'tds': return round(conductivity(w) * (1 + (n - 1) * 0.1)); }
}
export function doTest(G, kinds) { const r = {}; for (const k of kinds) { r[k] = readTest(G, k); spend(G, 'test', { no3: 7, tds: 0.5 }[k] || 4); G.last[k] = { v: r[k], h: G.h }; } G.tests.push({ h: G.h, r }); return r; }
export function recordTest(G, r) { for (const k in r) { spend(G, 'test', { no3: 7 }[k] || 4); G.last[k] = { v: r[k], h: G.h }; } G.tests.push({ h: G.h, r }); return r; } // цифру назвал сам игрок
export const exact = (G) => ({ nh4: G.w.tan * 1.288, no2: G.w.no2 * 3.285, no3: G.w.no3 * 4.43, gh: G.w.gh, kh: G.w.kh, ph: pH(G), cl: G.w.clm, cu: G.w.cu / 1000, T: G.w.T, o2: G.w.o2, nh3: G.w.tan * nh3frac(pH(G), G.w.T) * 1.216, tds: conductivity(G.w) });

/* ───────── покупка, дорога, капельная пересадка ───────── */
export const SELLERS = {
  hobby: { ru: 'Любитель с Авито', price: 100, gh: [2.8, 3.8], kh: 1.4, ph: 7.1, e: 1, weak: 0.0015, L: [14, 21], note: 'держит на воде из-под крана' },
  breeder: { ru: 'Разводчик', price: 160, gh: [6, 7.5], kh: 3.2, ph: 7.5, e: 1, weak: 0.001, L: [15, 21], note: 'вода с минерализатором' },
  shop: { ru: 'Зоомагазин', price: 150, gh: [4, 5.5], kh: 2, ph: 7.2, e: 0.65, weak: 0.009, L: [12, 18], note: 'сами недавно с дороги' },
  mail: { ru: 'Посылка из Москвы', price: 90, gh: [7, 9], kh: 4, ph: 7.6, e: 0.55, weak: 0.012, L: [13, 20], note: '4–6 дней в пути', days: 5 },
};
export const PACKS = { bag: { ru: 'Пакет в руках', tau: 1.3, min: 30 }, thermo: { ru: 'Термосумка', tau: 9, min: 45 }, warm: { ru: 'Термосумка и грелка', tau: 9, min: 45, heat: 4 } };
export function travel(G, seller, pack) { const e = env(G), S = SELLERS[seller], P = PACKS[pack], hrs = S.days ? S.days * 24 * 0.12 : P.min / 60, T0 = 23, base = P.heat && e.out < 12 ? P.heat * (1 - exp(-hrs / 2)) : 0; let T = e.out + (T0 - e.out) * exp(-hrs / P.tau) + base; if (S.days) T = max(T, e.out < 0 ? 6 : 15); return { T, out: e.out, hrs }; }
export function buyShrimp(G, { seller, n, pack, choose }) { // пакет с креветками: своя вода, своя температура
  const S = SELLERS[seller], tr = travel(G, seller, pack), sd = G.h, gh = lerp(S.gh[0], S.gh[1], hash(G.seed, 111, sd)); const bk = seller === 'breeder' && booked(G); if (bk) bk.used = 1; G.cost.life += round(S.price * (bk ? 0.75 : 1)) * n + (seller === 'mail' ? 700 : 0);
  const bag = { n, seller, choose, fine: bk ? 1 : 0, w: { gh, kh: S.kh, T: tr.T, ph: S.ph, tan: 0.3 * n / 12 + (S.days || 0) * 0.35 }, V: 0.5, T0: tr.T, sh: 0.6 * max(0, 23 - tr.T - 2) * (tr.T < 12 ? 1.3 : 0.6), cold: tr.T }; spend(G, 'other', 60 + PACKS[pack].min); G.stat.bought += n; return bag; }
export function acclimate(G, bag, { floatMin = 0, rate = 0, minutes = 0 }) { // rate — капель в секунду, 1 капля = 0,05 мл
  const w = { ...bag.w }; let V = bag.V, sh = 0; const tk = { gh: G.w.gh, T: G.w.T, ph: pH(G) }; const track = [{ t: 0, gh: w.gh, T: w.T, V }];
  const hourly = (a, b2) => shockOf(a, b2);
  let ref = { ...w }; for (let t = 1; t <= floatMin; t++) { w.T += (tk.T - w.T) * (1 - exp(-1 / 11)); if (t % 60 === 0 || t === floatMin) { sh += 0.35 * hourly(ref, w); ref = { ...w }; } }
  ref = { ...w }; for (let t = 1; t <= minutes; t++) { const q = (rate * 0.05 * 60) / 1000; w.gh = (w.gh * V + tk.gh * q) / (V + q); w.ph = (w.ph * V + tk.ph * q) / (V + q); w.T = (w.T * V + tk.T * q) / (V + q) + (env(G).room - w.T) * 0.004; V += q; if (t % 60 === 0 || t === minutes) { sh += hourly(ref, w); ref = { ...w }; } if (t % 5 === 0) track.push({ t, gh: w.gh, T: w.T, V }); }
  sh += shockOf(w, tk); return { sh, end: w, V, track, tank: tk };
}
export function release(G, bag, acc) { const S = SELLERS[bag.seller], k0 = G.id; for (let i = 0; i < bag.n; i++) { const L = lerp(S.L[0], S.L[1], hash(G.seed, k0, i, 121)), sex = bag.choose ? (i % 5 < 3 ? 'f' : 'm') : undefined; const s = addShrimp(G, { L: sex === 'm' ? L * 0.86 : L, sex, e: S.e * (0.85 + 0.2 * hash(G.seed, k0, i, 122)), weak: S.weak, sh: bag.sh + acc.sh, b: G.h - 24 * (70 + 60 * hash(G.seed, k0, i, 123)) }); if (s.x === 'm' && s.L > 20) s.L = 20; if (bag.fine) s.red = +min(0.99, s.red + 0.16).toFixed(2); if (bag.cold < 12) { const p = clamp((12 - bag.cold) * 0.07, 0, 0.9); s.H += -log(1 - p); s.z[CI.temp] += -log(1 - p); } G.N.in += wet(s.L) * NS; } if (G.stat.stocked == null) G.stat.stocked = G.h; spend(G, 'other', 20); const F = (G.fin ||= {}), p = (bag.seller === 'shop' ? 0.6 : bag.seller === 'mail' ? 0.45 : 0.12) * (G.flags.jar ? 0.08 : 1); if (hash(G.seed, k0, 731) < p) F.scuta = max(F.scuta || 0, 0.12); if (hash(G.seed, k0, 732) < p * 0.5) F.ellob = max(F.ellob || 0, 0.10); }
export function buySnails(G, k, n) { for (let i = 0; i < n; i++) { addSnail(G, k); G.N.in += pow(G.sn.at(-1).L, 3) * 2.2e-4 * 10; } G.cost.life += { r: 40, m: 30, n: 250 }[k] * n; spend(G, 'other', 30); }
export function buyFish(G, k, n, o) { for (let i = 0; i < n; i++) { addFish(G, k, o); G.N.in += fwet(G.f.at(-1).L) * 25; } G.cost.life += { oto: 350, cory: 400, neon: 120, ancistrus: 300 }[k] * n; spend(G, 'other', 60); }
export function buyAmano(G, n) { for (let i = 0; i < n; i++) { const s = addShrimp(G, { kind: 'a', L: 30, b: G.h - 24 * 200, sh: 1 }); s.a = 90; G.N.in += wet(30) * NS; } G.cost.life += 300 * n; spend(G, 'other', 60); }

/* ───────── распорядок: уход сам по расписанию ───────── */
export function ration(G) { let d = 0; for (const s of G.s) d += need(s); for (const f of G.f) d += FISH[f.k].need * fwet(f.L) * 1.2 * (f.k === 'oto' ? 1 : 2.6); const e = G.s.length ? G.s.reduce((a, s) => a + s.e, 0) / G.s.length : 1; return min(0.022 * max(1, G.V), max(0.01, (e > 0.85 ? 0.5 : 1.1) * d * Q(2.1, G.w.T, 24) * min(2.1, G.care.feedEvery || 1))); } // примерно то, что съедят за 2–3 часа, но не больше, чем вытерпит вода
export function routine(G) { // вызывается раз в сутки, вечером
  const c = G.care, d = dayNo(G), did = []; if (!c.on) return did; if (G.away && G.h < G.away.till) { if (G.away.mode === 'over') { feed(G, 0.8); G.min.feed -= 1; did.push('feed'); } else if (G.away.mode === 'portion' && d % 4 === 0) { feed(G, c.auto ? min(0.026 * G.V, ration(G) * 2) : c.feedG); G.min.feed -= 1; did.push('feed'); } return did; }
  if (G.phase === 'cycle') { // запуск: корм пустому аквариуму, доливка и тесты
    if (c.ghost && d % 3 === 0) { feed(G, G.V < 18 && G.last.no2 && G.last.no2.v <= 0.25 && G.h - (G.fillH || 0) > 24 * 26 ? 0.12 : 0.25); G.lastFeed = G.h; did.push('feed'); } if (c.topoff !== 'none' && d % 7 === 0 && topOff(G, 'soft') > 0) did.push('top'); if (c.testEvery && d % c.testEvery === 0) { const k = Object.keys(G.cfg.tests).filter((x) => G.cfg.tests[x]); if (k.length) { doTest(G, k); did.push('test'); } } return did; }
  if (G.nf == null) G.nf = G.h; if ((G.s.length || G.f.length) && c.feedEvery && !G.af?.on && !(G.sea?.nofeed > G.h) && d % c.feedEvery === 0) { feed(G, c.auto ? ration(G) : c.feedG); did.push('feed'); }
  if (c.wcEvery && d % c.wcEvery === 0 && G.V > 1 && !(G.wcSkip && G.h < G.wcSkip)) { const C = CONDITIONERS[G.cfg.cond], R = G.recipe || { mlPerL: C.mlPerL, gPerL: G.cfg.mineral === 'none' ? 0 : c.g / 10 }; waterChange(G, c.wcPct, G.dbl && G.h < G.dbl ? { ...R, mlPerL: R.mlPerL * 2 } : R); did.push('wc'); }
  else if (c.topoff !== 'none' && d % 3 === 0 && topOff(G, c.topoff) > 0) did.push('top');
  if (G.flags.dish && G.b.foodN > 5) { const q = G.b.foodN * 0.45; G.b.foodN -= q; G.N.out += q; } // с блюдца остатки видно, и вечером их убирают
  if (c.rinseEvery && d % c.rinseEvery === 0 && G.cfg.filter !== 'none') { rinseFilter(G, 'tank'); did.push('rinse'); }
  if (c.trimEvery && d % c.trimEvery === 7 && plantFrac(G).floats + plantFrac(G).stems > 1.1) { trim(G); did.push('trim'); }
  if (c.testEvery && d % c.testEvery === 0) { doTest(G, Object.keys(G.cfg.tests).filter((k) => G.cfg.tests[k] && k !== 'cl' && k !== 'cu')); did.push('test'); }
  if (G.sel && d % 35 === 3 && adults(G).length >= 24) { cull(G); did.push('cull'); }
  return did;
}

/* ───────── события жизни: когда спросить ───────── */
export function lifeEvents(G) { // после каждого часа: что случилось вокруг
  if (G.sea?.Tm) for (const k in G.sea.Tm) { const m = G.sea.Tm[k]; m[0] = min(m[0], G.w.T); m[1] = max(m[1], G.w.T); }
  const out = [], h = G.h, d = dayNo(G), t = hod(h), e = G.sched.find((x) => x.t === 'power' && x.h === h);
  if (e && G.V > 1) { const life = G.stat.stocked != null; if (life && G.flags.batt && cfgPump(G)) { G.batt = h + e.d; out.push({ k: 'power', d: e.d, batt: 1 }); } else { const r = life ? airLeft(G, max(36, e.d)) : null, risky = r != null && r < e.d && !isAway(G) && (G.asked.dark || 0) < 4; if (risky) G.asked.dark = (G.asked.dark || 0) + 1; out.push(risky ? { k: 'ask', id: 'dark', d: e.d, r } : { k: 'power', d: e.d, r, storm: e.storm }); } }
  const e2 = G.sched.find((x) => x.t === 'power' && x.h + x.d === h); if (e2 && G.V > 1) { out.push({ k: 'powerBack', d: e2.d }); const part = siphonBack(G, X()); if (part) { G.V *= 1 - part; if (!isAway(G) && G.s.length) { G.asked.hose = (G.asked.hose || 0) + 1; out.push({ k: 'ask', id: 'hose' }); } else out.push({ k: 'puddle', l: G.V * part }); } }
  if (t === 9 && G.af?.on) out.push(...feederHour(G, X()));
  if (t === 15 && G.V > 1) { const u = (s) => hash(G.seed, d, s); dayFinds(G, X()); dayLater(G, X()); out.push(...dayYear(G, X()), ...dayVine(G, X())); { const e = G.sched.find((x) => x.t === 'cold' && h >= x.h && h < x.h + 24); if (e && G.cfg.heater) out.push({ k: 'cold' }); }
    if (!G.cfg.lid && u(131) < 0.12) { const l = 0.2 + 0.5 * u(132); G.V = max(1, G.V - l); G.b.film = min(1, G.b.film + 0.1); out.push({ k: 'cat', l }); if (u(133) < 0.2 && G.s.length) { const s = G.s[floor(u(134) * G.s.length)]; if (s.L > 9) { s.H = s.th; s.z[CI.pred] += 5; } } }
    if (!G.cfg.loop && !G.flags.trip && G.h > 24 * 10 && u(135) < 0.012) { G.flags.trip = 1; G.trip = h + 7; out.push({ k: 'trip' }); }
    if (!G.cfg.level && !G.flags.leak && G.h > 24 * 20 && u(136) < 0.0012) { G.flags.leak = 1; out.push({ k: 'leak' }); }
    if (G.cfg.heater && !G.flags.stuck && u(137) < 0.0011) { G.flags.stuck = 1; G.stuck = h + 20; out.push({ k: 'stuck' }); }
    if (cfgPump(G) && !G.flags.brk && G.stat.stocked != null && h - G.stat.stocked > 24 * (48 + 70 * hash(G.seed, 145))) { G.flags.brk = 1; G.broken = h; out.push({ k: 'broken' }); } // порвалась мембрана: игра об этом молчит, видно по пузырям
    if (G.wet && h >= G.wet && cfgPump(G) && !G.flags.valve) { G.wet = 0; const l = 0.34; G.V *= 1 - l; G.cost.run += 4500; for (const s of G.s) s.sh += 1.2; out.push({ k: 'flood', l: G.V * l / (1 - l) }); }
    for (const a of aftermath(G)) out.push(a);
    if (!isAway(G)) { const q = nextAsk(G, G.stat.stocked == null ? -1 : (h - G.stat.stocked) / 24); if (q) { G.asked[q] = (G.asked[q] || 0) + 1; G.askH = h; out.push({ k: 'ask', id: q }); } } }
  return out;
}
export function airLeft(G, max = 36) { // на сколько часов без электричества хватит кислорода: прогон вперёд на копии
  const c = JSON.parse(JSON.stringify({ ...G, hist: [], tests: [], log: [], dead: [] })); c.sched = [{ t: 'power', h: c.h, d: max }]; c.batt = c.cup = 0; for (let i = 1; i <= max; i++) { step(c); if (c.w.o2 < 2.6) return i; } return max; }
export const isAway = (G) => !!(G.away && G.h < G.away.till);
const cfgPump = (G) => G.cfg.filter !== 'none';
const adults = (G) => G.s.filter((s) => s.k === 'n' && s.L >= 12);
export const brightness = (G) => { const a = adults(G); return a.length ? a.reduce((x, s) => x + s.red, 0) / a.length : 0; };
const ASKS = [ // [имя, с какого дня после заселения, разброс, условие, раз в сколько дней повторять]
  ['shell', 3, 4, (G) => G.ex.length > 0 && G.s.length > 2],
  ['plan', 0, 0, (G) => G.b.pl > 0.2, 60],
  ['fleas', 16, 10], ['newplants', 14, 40, (G) => G.cfg.plants !== 'none'], ['ferti', 24, 46, (G) => G.cfg.plants !== 'none'], ['betta', 20, 66, (G) => G.s.length > 4],
  ['flush', 20, 60, (G) => { const m = dateAt(G).getMonth(); return m >= 2 && m <= 4 && !G.flags.ro; }, 300], ['trip', 64, 18, null, 240], ['pale', 50, 30, (G) => adults(G).length >= 18],
  ['fumi', 20, 60, (G) => { const m = dateAt(G).getMonth(); return !G.flags.net && m >= 5 && m <= 7; }, 300], ['surplus', 40, 10, (G) => adults(G).length >= 60 * (1 + 0.5 * (G.asked.surplus || 0)), 45], ['fleas2', 108, 12, (G) => G.asked.fleas, 190],
];
function nextAsk(G, a) { // не чаще раза в пять–двенадцать дней, порядок и дни заданы номером попытки
  const gap = a < 0 ? 4 + floor(3 * hash(G.seed, floor((G.askH || 0) / 24), 148)) : 5 + floor(8 * hash(G.seed, floor((G.askH || 0) / 24), 148)), soon = G.askH != null && G.h - G.askH < 24 * gap; if (soon && G.h - G.askH < 24) return null;
  for (const i of a > 320 ? ORDER2 : ORDER) { const [id, day, spread, ok, rep, urgent] = ASKS[i]; if (soon && !urgent) continue; if (a < 0 && day > -99) continue; if (a >= 0 && !G.s.length) continue; if (G.asked[id] && !(rep && G.h - (G.askAt?.[id] || 0) > rep * 24)) continue; if (a < day + spread * hash(G.seed, 146, i)) continue; if (ok && !ok(G, X())) continue; (G.askAt ||= {})[id] = G.h; onAsk(G, id); return id; }
  return null;
}
function onAsk(G, id) { // беда уже в аквариуме, когда о ней спрашивают
  if (id === 'lamp') G.lampK = 0.6; if (id === 'hop') { const F = (G.fin ||= {}); F.cyclops = max(F.cyclops || 0, 0.55); } if (id === 'brown') G.b.alg += 0.25 * geo(G).A / 1025; if (id === 'hitch') { if (!G.sn.length) addSnail(G, 'r', 4); G.sn.reduce((a, q) => (q.L < a.L ? q : a)).gl = 1; } if (id === 'blood') G.inb = max(G.inb || 0, 0.7); if (id === 'beard') (G.sea ||= {}).beard = G.h + 24 * 400; if (id === 'toy') G.b.film = min(1, G.b.film + 0.5); if (id === 'guests') { G.b.foodN += 2.6 * 56; G.N.in += 2.6 * 56; G.fd += 2.6; G.w.tan += 0.12; G.nf = G.h; } if (id === 'ich') G.fin.ich = 0.55; }
const nOld = ASKS.push(...RULES2, ...RULES3, ...RULES4); ASKS.push(...RULES5, ...RULES6); const ORDER = ASKS.map((_, i) => i), ORDER2 = [...ORDER.filter((i) => ASKS[i][5]), ...ORDER.slice(nOld), ...ORDER.filter((i) => i < nOld && !ASKS[i][5])];   // на второй год сначала то, чего ещё не было
// // находки идут после прежних вопросов: порядок старых не меняется
// пока подмены отложены из-за плохой воды в кране, срочную делают из запаса
const stored = (G, p, r) => { const t = G.clTill; if (G.wcSkip > G.h) G.clTill = 0; waterChange(G, p, r); G.clTill = t; };
const X_ = {}; function X() { return (X_.hash ? X_ : Object.assign(X_, { hash, dayNo, overfed, FISH, ITEMS, exact, adults, spend, waterChange: stored, rinseFilter, doTest, feed, addShrimp, addSnail, geo, env, date: dateAt, wet, brightness, buyLine, hit: (s, c) => { s.z[CI[c]] += 5; } })); }
export const helpers = X;
export function decide(G, id, opt) { const at = G.h, was = tally(G), r = decide_(G, id, opt), f = AFTER[id]?.[opt]; if (f) (G.fu ||= []).push({ id, v: opt, h: at, d: f.d, k: r || 0, k2: G.stat.causes.molt?.[0] || 0, ...was }); return r; }
const tally = (G) => ({ n: G.s.length, a: adults(G).length, dead: Object.entries(G.stat.causes || {}).reduce((x, [k, y]) => x + (k === 'age' ? 0 : y[0]), 0), fry: Object.entries(G.stat.causes || {}).reduce((x, [k, y]) => x + (k === 'age' || k === 'juv' ? 0 : y[1]), 0), br: +brightness(G).toFixed(3), sn: G.sn.length, f: G.f.length, born: G.stat.born || 0 });
export function aftermath(G) { // у каких решений пришёл срок рассказать, чем кончилось
  const out = []; if (!G.fu?.length || isAway(G)) return out; const i = G.fu.findIndex((q) => G.h - q.h >= q.d * 24 || (q.n > 0 && !G.s.length)); if (i < 0) return out; const q = G.fu.splice(i, 1)[0], f = AFTER[q.id][q.v], t = tally(G), x = exact(G); if (q.n > 0 && !G.s.length) return out;
  const s = f.x({ G, F: G.fin || {}, over: overfed(G), x, t, was: q, days: Math.round((G.h - q.h) / 24), lost: Math.max(0, t.dead - q.dead), fry: Math.max(0, t.fry - q.fry), snails: Math.max(0, q.sn - t.sn), fish: Math.max(0, q.f - t.f) }); if (s) out.push({ k: 'after', id: q.id, v: q.v, x: s, bad: f.bad ? 1 : 0 }); return out; }
function decide_(G, id, opt) {
  if (isLaunch(id)) return decide6(G, id, opt, X()); if (isLater(id)) return decide5(G, id, opt, X()); if (isSeason(id)) return decide3(G, id, opt, X()); if (isVine(id)) return decide4(G, id, opt, X());
  if (RULES2.some((r) => r[0] === id) || id === 'hose') return decide2(G, id, opt, X());
  if (id === 'fleas' || id === 'fleas2') { if (opt === 'careful') { spend(G, 'other', 15); return 0; } const p = G.cfg.lid ? 0.35 : 0.8; if (hash(G.seed, G.h, 151) < p) { const mg = 0.03 + 0.09 * hash(G.seed, G.h, 152); G.w.ins += (mg * 1000) / G.V; return mg; } return 0; }
  if (id === 'ferti') { if (opt === 'hydro') { const ml = round(G.V); G.w.cu += (100 * ml) / G.V; G.w.no3 += (48 * ml) / G.V; G.w.tan += (3 * ml) / G.V; G.N.in += 51 * ml; return ml; } if (opt === 'safe') { G.cost.run += 450; G.w.no3 += 25 / G.V; G.N.in += 25; G.fert = G.h + 24 * 45; } return 0; } // концентрат микроэлементов: около 100 мкг меди в 1 мл
  if (id === 'shell') { G.care.shells = opt === 'leave' ? 'leave' : 'out'; if (opt !== 'leave') G.ex = []; return 0; } // привычка на всё время, её можно сменить в распорядке
  if (id === 'newplants') { if (opt === 'no') return 0; G.cost.run += 350; const k = geo(G).A / 1025; G.p.stems += 0.8 * k; G.N.in += 24 * k; if (opt === 'straight') { spend(G, 'other', 60); for (let i = 0; i < 3; i++) addSnail(G, 'r', 3); if (!G.b.pl && hash(G.seed, 171) < 0.6) G.b.pl = 0.03; if (hash(G.seed, 172) < 0.4) G.w.ins += 0.8; } else spend(G, 'other', 90); return 0; }
  if (id === 'betta') { if (opt === 'take') { addFish(G, 'betta', { e: 0.9 }); G.N.in += fwet(G.f.at(-1).L) * 25; } return 0; }
  if (id === 'flush') { G.clTill = G.h + 24 * 8; if (opt === 'wait') G.wcSkip = G.h + 24 * 9; if (opt === 'double') G.dbl = G.h + 24 * 9; return 0; }
  if (id === 'fumi') { if (opt === 'near') G.w.ins += (cfgPump(G) && !G.broken ? 14 : 4) / G.V; if (opt === 'net') { G.flags.net = 1; G.cost.run += 600; spend(G, 'other', 30); } return 0; } // компрессор качает воздух комнаты прямо в воду
  if (id === 'pale') { if (opt === 'cull') { G.sel = 1; return cull(G); } return 0; }
  if (id === 'surplus') { if (opt === 'keep') return 0; const list = adults(G).sort((x, y) => hash(G.seed, x.i, 173) - hash(G.seed, y.i, 173)).slice(0, 25), ids = new Set(list.map((s) => s.i)); for (const s of list) G.N.out += wet(s.L) * NS; G.s = G.s.filter((s) => !ids.has(s.i)); G.given += list.length; if (opt === 'sell') { const p = round(40 + 70 * clamp(brightness(G), 0, 1)); G.earn += p * list.length; spend(G, 'other', 90); return p * list.length; } spend(G, 'other', 25); return 0; }
  if (id === 'plan') { if (opt === 'less') { G.care.feedEvery = 3; G.b.foodN *= 0.3; G.b.pl *= 0.6; } if (opt === 'trap') { G.cost.run += 300; G.b.pl *= 0.25; spend(G, 'clean', 20); } if (opt === 'med') { G.cost.run += 500; G.b.pl = 0; let k = 0; for (const s of G.sn) if (hash(G.seed, s.i, 174) < 0.8) { s.H = s.th; k++; } return k; } return 0; }
  if (id === 'dark') { const e = G.sched.find((x) => x.t === 'power' && G.h >= x.h && G.h < x.h + x.d), till = e ? e.h + e.d : G.h; if (opt === 'cup') { G.cup = till; spend(G, 'other', 6 * (till - G.h)); } if (opt === 'pump') { G.cost.gear += 1100; G.flags.batt = 1; G.batt = till; } return till - G.h; }
  if (id === 'trip') { if (opt === 'home') return 0; if (opt === 'feeder') { if (!G.af) buyFeeder(G); G.af.on = true; } G.awayN = G.s.length; G.away = { till: G.h + 24 * 14, mode: opt, ad: adults(G).length }; return 14; }
}
/* старые сохранения: добавить поля, которых раньше не было */
// у старого или попорченного сохранения может не хватать целых разделов: берём их из новой игры
function patch(G) { const T = newGame({ seed: G.seed || 1, start: G.start }); for (const k of ['flags', 'stat', 'care', 'set', 'cost', 'min', 'minDay', 'cfg', 'asked', 'last', 'w', 'b', 'p', 'N']) if (T[k] && typeof T[k] === 'object') { if (G[k] == null || typeof G[k] !== 'object') G[k] = T[k]; else for (const q in T[k]) if (G[k][q] === undefined && ['w', 'b', 'stat', 'cost', 'min'].includes(k)) G[k][q] = T[k][q]; } for (const k of ['tests', 'log', 'hist', 'dead', 'ex', 'sn', 'f', 'sched', 's']) if (T[k] && !Array.isArray(G[k])) G[k] = T[k]; }
// читается ли сохранение: чиним то, что можно, и проживаем час на копии. Возвращает { G, cut } или null
const PHASES = ['shop', 'build', 'fill', 'cycle', 'life', 'land'];
export function readSave(raw) {
  try {
    const G = typeof raw === 'string' ? JSON.parse(raw) : raw, num = (x) => typeof x === 'number' && isFinite(x), n = CAUSES.length; if (!G || !G.cfg || !G.w || !G.b || !G.p || !Array.isArray(G.s) || !PHASES.includes(G.phase) || !num(G.h) || !num(G.seed) || !num(G.V)) return null;
    let cut = 0; const keep = (l, f) => { const a = (Array.isArray(l) ? l : []).filter((x) => x && f(x)); cut += (l?.length || 0) - a.length; return a; }, okS = (s) => num(s.i) && num(s.L) && s.L > 0 && s.L < 90 && num(s.e) && num(s.b) && (s.x === 'f' || s.x === 'm') && Array.isArray(s.z) && s.z.every(num) && s.z.length <= n;
    for (const g of [G, G.alt]) if (g) { g.s = keep(g.s, (s) => okS(s) && num(s.m) && num(s.th) && num(s.H) && Array.isArray(s.D) && s.D.length === 5 && s.D.every(num)); g.f = keep(g.f, (f) => FISH[f.k] && num(f.i) && num(f.L)); g.sn = keep(g.sn, (q) => 'rmnh'.includes(q.k) && num(q.i) && num(q.L)); }
    migrate(G); const c = JSON.parse(JSON.stringify(G)); for (const g of [c, c.alt]) if (g) { geo(g); if (g.V > 1 && g.phase !== 'shop' && g.phase !== 'build') step(g); if (![g.V, g.w.T, g.w.tan, g.w.no2, g.w.gh, g.b.alg].every(num) || g.s.some((s) => !num(s.L) || !num(s.e))) return null; }
    return { G, cut };
  } catch { return null; }
}
export function migrate(G) { patch(G); if (G.alt) { migrate(G.alt); G.alt.cost = G.cost; G.alt.sched = G.sched; for (const k of ['book', 'tl']) if (G[k]) G.alt[k] = G[k]; } const n = CAUSES.length; for (const x of [...(G.s || []), ...(G.f || [])]) { while (x.z && x.z.length < n) x.z.push(0); while (x.zp && x.zp.length < n) x.zp.push(0); moveOld(x); } if (G.phase === 'cycle' && G.stat && G.stat.cf == null) { G.stat.cf = G.lastFeed != null || G.care?.on ? 1 : 0; G.stat.cfH = G.fillH || 0; } if (!G.alm && G.sched) { G.alm = 1; const last = max(G.h + 72, ...G.sched.map((e) => e.h + 24 * 30)); G.sched.push(...outages(G.seed, 24 * 365 * 6).filter((e) => e.h > last)); almanac(G, hash, G.h + 72); } G.fd ??= 0; G.eaten ??= []; G.earn ??= 0; G.given ??= 0; G.fin ??= { cyclops: 0, worms: 0, hydra: 0, fuzz: 0, cyano: 0, scuta: 0, vorti: 0, ellob: 0, row: 0, strain: 0 }; G.book ??= {}; G.nm ??= {}; G.fav ??= []; G.gd ??= 0; G.flow ??= {}; G.nf ??= G.h; if (G.cfg) { G.cfg.items ??= []; G.cfg.slope ??= 'back'; G.cfg.bush ??= 'sides'; G.cfg.bg ??= 'none'; G.cfg.tone ??= 'day'; } for (const id of Object.keys(G.asked || {})) if (['shell', 'plan'].includes(id)) G.book[id] ??= G.h; G.v = VERSION; return G; }
export function cull(G) { const a = adults(G).sort((x, y) => score(G, x) - score(G, y)).slice(0, floor(adults(G).length * 0.25)), ids = new Set(a.map((s) => s.i)); for (const s of a) G.N.out += wet(s.L) * NS; G.s = G.s.filter((s) => !ids.has(s.i)); G.given += a.length; spend(G, 'other', 40); return a.length; } // отдать четверть самых бледных
export function fixPump(G, how) { G.broken = 0; G.offH = 0; G.b.clog = min(G.b.clog, 0.2); if (how === 'new') G.cost.gear += 900; else { G.cost.run += 250; spend(G, 'other', 40); } }

/* ───────── цели: к чему стремиться дальше ───────── */
// сколько дней подряд в аквариуме есть живые креветки; рекорд остаётся, даже если колония потом погибла
export function herdDays(G) { const st = G.stat; if (st.stocked == null) return 0; if (G.s.length) { st.from ??= st.wd == null ? st.stocked : G.h; st.wd = max(st.wd || 0, (G.h - st.from) / 24); } else { st.wd ??= 0; st.from = null; } return st.wd; }
export function goals(G) { if (G.land) { const L = G.land, g = (id, n, v, m, u = '') => ({ id, n, v: min(v, m), m, u, done: v >= m }), q = max(L.best || 0, L.calm || 0), fl = Object.values(L.bl).filter((x) => x.n > 0).length;
  return [g('w1', 'Построить берег и бухту', L.step == null ? 1 : 0, 1), g('w2', 'Мир созрел', L.step == null && G.h - L.h0 > 24 * 14 && G.w.tan + G.w.no2 < 0.12 && L.sp > 700 ? 1 : G.stat.stocked != null ? 1 : 0, 1), g('w3', 'Креветки в бухте', G.s.filter((s) => s.L >= 9).length, 10), g('w4', 'Крабы на берегу', L.crab.filter((c) => c.L >= 15).length, 4), g('w5', 'Крабята выросли здесь', L.crab.filter((c) => c.g && c.L >= 15).length, 1), g('w6', 'Цвели все трое: бромелия, орхидея и бегония', fl, 3), g('w7', 'Месяц в равновесии', q, 30, 'дн.'), g('w8', 'Сто дней в равновесии', q, 100, 'дн.'), g('w9', 'Год в равновесии', q, 365, 'дн.')]; } const st = G.stat, a = adults(G).length, days = herdDays(G), b = brightness(G), g = (id, n, v, m, u = '') => ({ id, n, v: min(v, m), m, u, done: v >= m });
  return [g('ready', 'Вода созрела', G.ready || st.stocked != null && !G.flags.early ? 1 : 0, 1), g('month', 'Месяц с креветками', floor(days), 30, 'дн.'), g('eggs', 'Первая икра', st.firstBerried ? 1 : 0, 1), g('fry', 'Первые мальки', st.firstBorn ? 1 : 0, 1), g('gen2', 'Внуки: икра у самок, выросших здесь', st.gen || 0, 2), g('fifty', 'Пятьдесят взрослых', a, 50), g('half', 'Полгода с креветками', floor(days), 180, 'дн.'), g('red', 'Яркая колония', round(b * 100), 80, '%'), g('line', G.line && want(G) !== 'red' ? `Своя линия: ${({ yellow: 'жёлтая', blue: 'синяя', orange: 'оранжевая', green: 'зелёная', choco: 'шоколадная', black: 'чёрная' })[want(G)]}${G.line.rili ? ' рили' : ''}` : G.line?.rili ? 'Своя линия: красная рили' : 'Своя цветная линия', G.line && (want(G) !== 'red' || G.line.rili) ? adults(G).filter((s) => fits(G, s) && (s.g || 0) > 0).length : 0, 10), g('earn', 'Колония окупила корм и минералы', round(G.earn), max(500, round(G.cost.run)), '₽'), g('year', 'Год', floor(days), 365, 'дн.'), g('garden', 'Сад без корма: полгода сам по себе', G.gd || 0, 180, 'дн.'), g('calm', 'Отпуск без потерь', G.flags.calm ? 1 : 0, 1), g('seasons', 'Все времена года: разных событий', new Set((G.tl || []).map((x) => x.id)).size, 12), g('vine', 'Лиана вместо подмен', vineDays(G), 60, 'дн.')]; }
// дней без подмены, пока лиана держит нитраты ниже 25 мг/л и колония живёт
function vineDays(G) { const v = inTank(G); return G.dryBest = max(G.dryBest || 0, v && adults(G).length >= 30 && G.w.no3 * 4.43 < 25 && vineWeek(G) > 4 ? floor((G.h - max(v.h, G.wcH || 0)) / 24) : 0); }
/* ───────── большой мир: второй аквариум со своей водой, живёт рядом с первым по тем же часам ───────── */
export function newWorld(G, side) { // G — старый аквариум: время, семя и календарь общие
  const B = newGame({ seed: G.seed + 7919, start: G.start }); B.h = G.h; B.id = 5e6; B.phase = 'land'; B.tapKH = G.tapKH; B.sched = G.sched; for (const k of ['book', 'tl']) if (G[k]) B[k] = G[k]; Object.assign(B.cfg, { tank: 'world', filter: 'internal', soil: 'quartz', leaves: 0, plants: 'none', slope: 'back', heater: G.cfg.heater ? 50 : 0, place: 'chest', wood: false, lid: true, stone: 'none', bg: 'none', moon: true });
  B.land = newLand({ side }); B.land.h0 = G.h; B.set.lightH = 11; B.set.heatT = 23; Object.assign(B.care, { on: true, feedEvery: 0, wcEvery: 0, topoff: 'none', trimEvery: 0, rinseEvery: 0, testEvery: 14 }); B.p = { moss: 0.8, stems: 1.6, floats: 0, anub: 0.6, health: 0.85, melt: 0.1 };
  B.w.T = env(B).room; B.w.gh = 6.5; B.w.kh = 2.2; B.V = geo(B).full * 0.04; B.b.dust = 0.25; B.fillH = G.h; B.N.in = totalN(B); return B;
}
export function moveShrimp(A, B, ids, how) { // how: slow — капельно, fast — сразу
  const set = new Set(ids), go = A.s.filter((s) => set.has(s.i)), dG = abs(A.w.gh - B.w.gh), dT = abs(A.w.T - B.w.T); for (const s of go) { A.N.out += wet(s.L) * NS; B.N.in += wet(s.L) * NS; s.sh += how === 'fast' ? 0.5 + dG * 0.18 + dT * 0.12 : 0.2; if (A.nm[s.i]) B.nm[s.i] = A.nm[s.i]; }
  A.s = A.s.filter((s) => !set.has(s.i)); B.s.push(...go); if (B.stat.stocked == null) B.stat.stocked = B.h; spend(A, 'other', how === 'fast' ? 25 : 110); return go.length;
}
export const worldDay = (G) => landDay(G, X());
export const clone = (G) => JSON.parse(JSON.stringify(G));
