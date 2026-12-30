// genes.js — цвет вишен по наследству: линии, отбор и лоток. Чистая логика без экрана.
// Упрощение: четыре гена по две копии. Полная генетика неокаридин не описана, но главное сходится с опытом разводчиков:
// все линии одного вида, цвет линии рецессивен к дикому бурому, а дети разных линий бурые.
const { min, max, floor, round } = Math, clamp = (x, a = 0, b = 1) => min(b, max(a, x));

// красный, жёлтый, синий, рили (прозрачная середина). s.ge — число в троичной записи, без него креветка чистая красная
export const dec = (s) => { const q = s.ge ?? 2; return [q % 3, floor(q / 3) % 3, floor(q / 9) % 3, floor(q / 27) % 3]; };
export const enc = (a) => a[0] + 3 * a[1] + 9 * a[2] + 27 * a[3];
export const PURE = { red: 2, yellow: 6, blue: 18, rili: 56 };
export const COL = {
  red: { n: 'Красные', one: ['красная', 'красный'], p: 60, c: '#c4182c' }, yellow: { n: 'Жёлтые', one: ['жёлтая', 'жёлтый'], p: 70, c: '#e2b21c' }, blue: { n: 'Синие', one: ['синяя', 'синий'], p: 90, c: '#2f63b4' },
  orange: { n: 'Оранжевые', one: ['оранжевая', 'оранжевый'], p: 110, c: '#e0701c', from: 'красных и жёлтых' }, green: { n: 'Зелёные', one: ['зелёная', 'зелёный'], p: 170, c: '#3f8248', from: 'жёлтых и синих' }, choco: { n: 'Шоколадные', one: ['шоколадная', 'шоколадный'], p: 130, c: '#5a2a1c', from: 'красных и синих' },
  black: { n: 'Чёрные', one: ['чёрная', 'чёрный'], p: 220, c: '#1c1a1e', from: 'всех трёх линий' }, wild: { n: 'Бурые', one: ['бурая', 'бурый'], p: 15, c: '#8a7355' },
};
const KEY = ['wild', 'red', 'yellow', 'orange', 'blue', 'choco', 'green', 'black'];
export const col = (s) => { const a = dec(s); return KEY[(a[0] === 2) + 2 * (a[1] === 2) + 4 * (a[2] === 2)]; };
export const rili = (s) => dec(s)[3] === 2;
const GR = [[0.5, 'бледный'], [0.68, 'средний'], [0.84, 'плотный'], [9, 'сплошной']];
export const grade = (s) => GR.find((g) => s.red < g[0])[1];
export const price = (s) => { const c = COL[col(s)]; return round(c.p * (col(s) === 'wild' ? 1 : (0.45 + 1.35 * clamp((s.red - 0.35) / 0.6)) * (rili(s) ? 1.5 : 1)) / 5) * 5; };

// у малька по одной копии каждого гена от матери и от отца
export function child(m, d, H) { const a = dec(m), b = dec(d); return enc(a.map((x, i) => (x === 2 ? 1 : x === 1 ? +(H(i) < 0.5) : 0) + (b[i] === 2 ? 1 : b[i] === 1 ? +(H(i + 4) < 0.5) : 0))); }
export function moveOld(s) { if (s.blue) { s.ge = PURE.blue; s.red = max(s.red, 0.72); delete s.blue; } else if (s.wild) { s.ge = 10; s.red = min(0.95, +(s.red / 0.55).toFixed(2)); delete s.wild; } }

const adultsN = (G) => G.s.filter((s) => s.k === 'n' && s.L >= 9);
export const want = (G) => G.line?.want || 'red';
export const fits = (G, s) => col(s) === want(G) && (!G.line?.rili || rili(s));
// кого оставить, на глаз: нужный цвет, потом бурые (они несут оба гена), потом чужие чистые
export const score = (G, s) => { const c = col(s), w = want(G); return (c === w ? 2 : c === 'wild' ? (COL[w].from ? 1.1 : 0.4) : COL[w].from && !G.s.some((q) => col(q) === 'wild' && q.L > 13) ? 1 : 0) + (G.line?.rili && rili(s) ? 1 : 0) + s.red; };
export function census(G) { const o = {}; for (const s of adultsN(G)) { const k = col(s); (o[k] ||= { n: 0, r: 0 }).n++; if (rili(s)) o[k].r++; } return Object.entries(o).sort((a, b) => b[1].n - a[1].n); }
// поколения подряд: сколько нужного цвета и насколько он плотный (взрослые и подростки)
export function gens(G) { const o = []; for (const s of G.s) if (s.k === 'n' && s.L >= 7) { const g = (o[s.g || 0] ||= { n: 0, ok: 0, d: 0 }); g.n++; if (fits(G, s)) { g.ok++; g.d += s.red; } } return o.map((g, i) => g && { g: i, n: g.n, ok: g.ok / g.n, d: g.ok ? g.d / g.ok : 0 }).filter((g) => g && g.n >= 3).slice(-6); }
// что нужно, чтобы вывести цель из того, что плавает сейчас
export function path(G) {
  const w = want(G), need = { red: [0], yellow: [1], blue: [2], orange: [0, 1], green: [1, 2], choco: [0, 2], black: [0, 1, 2] }[w], N = ['красных', 'жёлтых', 'синих'], ad = adultsN(G), has = (i) => ad.some((s) => dec(s)[i] > 0), miss = need.filter((i) => !has(i)), n = ad.filter((s) => fits(G, s)).length;
  if (miss.length) return `Не хватает ${miss.map((i) => N[i]).join(' и ')}: в колонии нет ни одной креветки с таким цветом в крови.`; if (G.line?.rili && !ad.some((s) => dec(s)[3])) return 'Рили пока не от кого взять: ни у кого нет этого гена.';
  if (!n) return need.length > 1 ? 'Дети двух линий бурые, это нормально. Нужный цвет выйдет примерно у одного из шестнадцати внуков.' : 'Бурые дети несут оба цвета. Чистый вернётся примерно у каждого четвёртого внука.';
  const p = n / Math.max(1, ad.length); return p > 0.9 ? 'Линия чистая. Дальше остаётся плотность цвета: оставлять самых ярких.' : `Нужных сейчас ${n} из ${ad.length}. Чужой цвет уводи из колонии, иначе он вернётся в детях.`;
}

export const SHOPC = { yellow: { n: 'Жёлтые', s: 'лимонные, 90 ₽', p: 90 }, blue: { n: 'Синие', s: 'голубой бархат, 120 ₽', p: 120 }, rili: { n: 'Рили', s: 'прозрачная середина, 100 ₽', p: 100 } };
export function buyLine(G, k, n, X) { for (let i = 0; i < n; i++) { const s = X.addShrimp(G, { L: 15 + i % 5, sex: i % 5 < 3 ? 'f' : 'm', e: 0.9, sh: 0.5, b: G.h - 24 * 80 }); s.ge = PURE[k]; s.red = +(0.62 + 0.25 * X.hash(G.seed, s.i, 36)).toFixed(2); G.N.in += X.wet(s.L) * 20; } G.stat.bought = (G.stat.bought || 0) + n; G.cost.live = (G.cost.live || 0) + SHOPC[k].p * n; G.mixed = 1; }

/* ───────── лоток: восемь креветок на белом, глазами ───────── */
export function scoop(G, X, n = 8) { // сначала молодые, которых ещё не смотрели
  const l = G.s.filter((s) => s.k === 'n' && s.L >= 12.5 && !s.eg).map((s) => [((G.h - (s.tr ?? -1e5)) > 24 * 20 ? 0 : 5) - (s.g || 0) * 0.3 + X.hash(G.seed, s.i, G.h, 57) * 1.6, s]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]); for (const s of l) { s.tr = G.h; s.sh += 0.06; } return l.map((s) => s.i);
}
export function giveAway(G, ids, how, X) { const set = new Set(ids), l = G.s.filter((s) => set.has(s.i)); let sum = 0; for (const s of l) { G.N.out += X.wet(s.L) * 25; sum += price(s); } G.s = G.s.filter((s) => !set.has(s.i)); G.given += l.length; if (how === 'sell') G.earn += sum; return { n: l.length, sum }; }
export function tell(s) { const m = s.x === 'm', c = col(s), g = s.g || 0, w = COL[c].one[+m]; return `${m ? 'Самец' : 'Самка'}, ${g ? `${g}-е поколение` : 'из первых'}. ${w[0].toUpperCase() + w.slice(1)}${rili(s) ? ', с прозрачной серединой' : ''}${c === 'wild' ? '. Какие цвета несёт, по виду не узнать.' : `, цвет ${grade(s)}.`}`; }
// какую долю цвета сдвинул отбор: наследуется примерно половина разницы
export const shift = (before, after) => { const m = (l) => l.reduce((a, s) => a + s.red, 0) / Math.max(1, l.length); return m(after) - m(before); };
