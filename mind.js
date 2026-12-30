// mind.js — «мозг» жителя: потребности, характер, память и выбор дела. Без three.js, чистая логика.
// Креветка не человек: здесь простые побуждения, которые спорят друг с другом. Сильнейшее решает, что делать дальше.
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const h01 = (id, k) => { let x = (id * 374761393 + k * 668265263) | 0; x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };

/* ───────── характер: дан при рождении и не меняется ───────── */
export function nature(id) { return { bold: h01(id, 41), lively: h01(id, 42), social: h01(id, 43), greedy: h01(id, 44), tidy: h01(id, 45) }; }
const WORDS = [['bold', 'робкая', 'смелая', 'робкий', 'смелый'], ['lively', 'домоседка', 'непоседа', 'домосед', 'непоседа'], ['social', 'одиночка', 'любит компанию', 'одиночка', 'любит компанию'], ['greedy', 'малоежка', 'обжора', 'малоежка', 'обжора'], ['tidy', '', 'чистюля', '', 'чистюля']];
export function natureText(id, male) { const n = nature(id); return WORDS.map((w) => ({ d: Math.abs(n[w[0]] - 0.5), t: n[w[0]] > 0.5 ? w[male ? 4 : 2] : w[male ? 3 : 1] })).filter((x) => x.t && x.d > 0.16).sort((a, b) => b.d - a.d).slice(0, 2).map((x) => x.t).join(', '); }

/* ───────── потребности ───────── */
export function newMind(id, r) { return { n: nature(id), hun: 0.3 + 0.3 * r, fear: 0, tire: r * 0.5, itch: r, cur: 0.4, act: 'graze', why: '', meal: null, scare: null, at: 0 }; }
// dt — секунды сцены; e — сытость из модели (0..1); film — сколько налёта под ногами
export function feel(m, dt, { e = 1, busy = 'graze', film = 0.5, night = 0, threat = 0, brood = 0, tiny = 0, calm = false }) {
  const need = clamp(1.15 - e); m.hun = clamp(m.hun + dt * (0.0035 + 0.004 * m.n.greedy) - (busy === 'graze' ? dt * 0.016 * film : busy === 'feast' ? dt * 0.05 : 0), need * 0.8, 1);
  m.fear = clamp(Math.max(m.fear - dt * (0.05 + 0.07 * m.n.bold), threat * (1.15 - 0.6 * m.n.bold), brood * 0.16 + tiny * 0.22));
  m.tire = clamp(m.tire + dt * (busy === 'swim' ? 0.03 : busy === 'rest' ? -0.05 : 0.0022) * (night > 0.5 ? 0.6 : 1)); m.itch = clamp(m.itch + dt * (0.006 + 0.012 * m.n.tidy) - (busy === 'groom' ? dt * 0.16 : 0));
  m.cur = clamp(m.cur + dt * (0.004 + 0.01 * m.n.lively) * (night > 0.5 ? 1.5 : 1) * (calm ? 0.4 : 1) - (busy === 'swim' ? dt * 0.12 : 0)); if (m.meal) { m.meal.k -= dt * 0.0006; if (m.meal.k <= 0) m.meal = null; } if (m.scare) { m.scare.k -= dt * 0.02; if (m.scare.k <= 0) m.scare = null; }
}
// see: что вокруг — { film, onSoil, crumb, feast, bait, shade, mealSoon, wild }
export function choose(m, see, r) {
  const n = m.n, w = see.wild ?? 1, U = {
    graze: 0.42 + 0.55 * m.hun * see.film - 0.5 * clamp(0.3 - see.film) * 3, move: 0.34 + 0.42 * (1 - see.film) + 0.16 * m.cur,
    groom: m.itch > 0.45 ? 0.15 + 0.95 * m.itch * m.itch : 0, rest: 0.75 * m.tire * m.tire + (see.shade ? 0.06 : 0),
    hide: m.fear > 0.25 ? 0.2 + 1.2 * m.fear : 0, swim: w * (0.10 + 0.62 * m.cur * m.cur * (0.6 + 0.6 * n.lively) - 0.4 * m.fear),
    crumb: see.crumb ? 0.55 + 0.6 * m.hun + 0.2 * n.greedy - 0.5 * m.fear : 0, join: see.feast ? 0.18 + 0.5 * m.hun * (0.4 + n.social) - 0.3 * m.fear : 0,
    bait: see.bait ? 0.30 + 0.45 * m.hun : 0, wait: see.mealSoon && m.meal ? 0.35 + 0.5 * m.hun * m.meal.k : 0 };
  let best = 'graze', bv = -1; for (const k in U) { const v = U[k] + r() * 0.36; if (U[k] > 0 && v > bv) { bv = v; best = k; } } m.act = best; return best;
}

/* ───────── что она сейчас делает и почему, словами ───────── */
const at = { moss: 'на мху', wood: 'на коряге', leaf: 'на листе', stone: 'на камне', glass: 'на стекле', soil: 'на дне' };
export function sayShrimp(a, male) {
  const m = a.mind, x = male ? 1 : 0, o = (f, g) => (x ? g : f); if (!m) return ''; const where = at[a.spot?.kind] || 'на дне', rich = (a.film ?? 0.5) > 0.45;
  if (a.state === 'dead') return 'Уже не шевелится.'; if (a.state === 'dying') return 'Лежит на боку и дёргает ножками.'; if (a.state === 'moulting') return `Линяет ${where}: панцирь уже треснул за головой.`;
  if (a.mode === 'flick') return `Щёлкнул${o('а', '')} хвостом и отскочил${o('а', '')}: что-то напугало.`; if (a.mode === 'race') return 'Носится кругами: где-то полиняла самка.'; if (a.mode === 'surf') return 'Мечется вдоль стекла: в воде что-то не так.';
  if (a.hold) return a.mode === 'swim' || a.mode === 'home' ? `Стащил${o('а', '')} крошку и уносит подальше от остальных.` : `Держит крошку всеми клешнями и ест ${o('одна', 'один')}.`; if (a.still > 0) return 'Замерла: рядом кто-то большой.'.replace('Замерла', o('Замерла', 'Замер'));
  switch (m.act === 'move' && !WETTY(a.mode) && a.mode !== 'walk' && a.mode !== 'climb' ? 'graze' : m.act) {
    case 'groom': return a.groomAt === 1 ? `Чистит брюшко${a.berried ? ' и перебирает икру' : ''}.` : a.groomAt === 2 ? 'Чистит жабры под панцирем.' : 'Протягивает ус через клешни: чистит, чтобы лучше чуять.';
    case 'rest': return `Отдыхает ${where}. Ножки почти не двигаются.`; case 'hide': return `Прячется ${where}${a.berried ? ': бережёт икру' : m.scare ? ': помнит, как напугали' : ''}.`;
    case 'swim': return WETTY(a.mode) ? 'Плывёт посмотреть, что на другом конце.' : `Осматривается ${where} после заплыва.`; case 'crumb': return 'Заметила крошку и спешит к ней.'.replace('Заметила', o('Заметила', 'Заметил')); case 'join': return 'Увидела, что другие едят, и идёт к ним.'.replace('Увидела', o('Увидела', 'Увидел'));
    case 'bait': return 'Подъедает то, что нашла на дне.'.replace('нашла', o('нашла', 'нашёл')); case 'wait': return 'Ждёт у места, где обычно падает корм.'; case 'table': return 'Ест корм вместе со всеми.';
    case 'move': return WETTY(a.mode) ? 'Перелетает туда, где налёта больше.' : `Ищет место посытнее: ${where} почти всё съедено.`.replace('на дне почти', 'здесь почти');
    default: return rich ? `Щиплет налёт ${where}. Место хорошее, уходить не спешит.` : `Соскребает остатки налёта ${where}.`;
  }
}
const WETTY = (m) => m === 'swim' || m === 'home';
const FISH_SAY = { neon: ['Плывёт со стайкой.', 'Держится у своих: одному неону страшно.'], cory: ['Роется усиками в грунте.', 'Проверяет дно, метр за метром.'], oto: ['Скоблит налёт ротиком-присоской.', 'Прилип и скоблит.'], ancistrus: ['Скоблит стекло.', 'Сидит в своём углу.'], betta: ['Обходит свой аквариум.', 'Рассматривает, что изменилось.'] };
export function sayFish(a) {
  if (!a) return ''; if (a.state === 'dead') return 'Уже не шевелится.'; if (a.hunt) return a.hunt.phase === 'stalk' ? 'Крадётся к мальку.' : a.hunt.phase === 'hold' ? 'Замер и целится.' : 'Бросок за мальком.'; if (a.crumb || a.want) return 'Гонится за крошкой.'; if (a.air === 'up' || a.mode === 'gulp') return 'Всплывает глотнуть воздуха.';
  return (FISH_SAY[a.kind] || FISH_SAY.neon)[a.mode === 'sit' || a.mode === 'rest' || a.spot ? 1 : 0];
}
export function saySnail(a, night) {
  if (!a) return ''; if (a.hide > 0.3) return 'Спряталась в раковину: кто-то задел за усики.'; if (a.eats) return 'Скоблит крошку тёркой: у улиток на языке тысячи зубчиков.'; if (a.eye) return 'Учуяла корм и ползёт к нему.';
  if (a.kind === 'melania' && a.dig > 0.4) return 'Сидит в грунте до темноты. Пока роет, грунт дышит.'; const on = a.surface === 'soil' ? 'по дну' : a.surface === 'spot' ? 'на месте' : 'по стеклу';
  return a.go > 0 ? `Ползёт ${on.replace('на месте', 'по листу')} и соскребает налёт.${night > 0.6 ? ' Ночью она бодрее.' : ''}` : 'Остановилась и отдыхает, усики на виду.';
}
export const needs = (m) => [['Голод', m.hun], ['Страх', m.fear], ['Любопытство', m.cur]];
