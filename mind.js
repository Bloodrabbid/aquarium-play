// mind.js — «мозг» жителя: потребности, характер, память и выбор дела. Без three.js, чистая логика.
// Креветка не человек: здесь простые побуждения, которые спорят друг с другом. Сильнейшее решает, что делать дальше.
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const h01 = (id, k) => { let x = (id * 374761393 + k * 668265263) | 0; x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };

/* ───────── характер: дан при рождении и не меняется ───────── */
export function nature(id) { return { bold: h01(id, 41), lively: h01(id, 42), social: h01(id, 43), greedy: h01(id, 44), tidy: h01(id, 45) }; }
const WORDS = [['bold', 'робкая', 'смелая', 'робкий', 'смелый'], ['lively', 'домоседка', 'непоседа', 'домосед', 'непоседа'], ['social', 'одиночка', 'любит компанию', 'одиночка', 'любит компанию'], ['greedy', 'малоежка', 'обжора', 'малоежка', 'обжора'], ['tidy', '', 'чистюля', '', 'чистюля']];
export function natureText(id, male, only) { const n = typeof id === 'object' ? id : nature(id); return WORDS.filter((w) => !only || only.includes(w[0])).map((w) => ({ d: Math.abs(n[w[0]] - 0.5), t: n[w[0]] > 0.5 ? w[male ? 4 : 2] : w[male ? 3 : 1] })).filter((x) => x.t && x.d > 0.16).sort((a, b) => b.d - a.d).slice(0, 2).map((x) => x.t).join(', '); }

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
// рыбы и улитки: фраза выбирается по тому, что тело делает на самом деле. slot меняется раз в четверть минуты, чтобы при долгом взгляде подпись не застывала
const pick = (l, a, t) => l[Math.floor((a.seed || 0) * 97 + t / 14) % l.length];
export function sayFish(a, c = {}) { // c: { n — своих всего, near — до ближайшего своего в длинах тела, dark, high — высота над дном в длинах, t }
  if (!a) return ''; if (a.state === 'dead') return 'Уже не шевелится.'; if (a.state === 'dying' || a.mode === 'sink') return 'Держится у дна и тяжело дышит.'; const say = (...l) => pick(l, a, c.t || 0), k = a.kind, go = a.mode === 'swim' || a.mode === 'hop' || a.mode === 'travel', on = a.spot?.kind;
  if (a.hunt && k === 'cory') return 'Рылся в грунте и наткнулся на малька. Нарочно пигмеи не охотятся.'; if (a.hunt) return a.hunt.phase === 'stalk' ? 'Крадётся к мальку.' : a.hunt.phase === 'stare' ? 'Замер и целится.' : a.hunt.phase === 'after' ? 'Возвращается ни с чем или облизывается: разглядеть не удалось.' : 'Бросок за мальком.'; if (a.crumb || a.want || a.job === 'food') return 'Гонится за крошкой, пока не досталась соседу.';
  if (a.fear > 0.35 && k !== 'ancistrus') return k === 'neon' ? 'Метнулся и жмётся к своим: в куче не так страшно.' : k === 'betta' ? 'Отплыл подальше и смотрит оттуда.' : go ? 'Сорвался с места: что-то напугало.' : 'Замер и не шевелит даже усиками.'.replace(' даже усиками', k === 'cory' ? ' даже усиками' : ' плавниками');
  if (c.soon && !c.dark) { if (k === 'neon') return 'Ждёт у поверхности: помнит, где и когда падает корм.'; if (k === 'betta' && a.job === 'wait') return 'Дежурит у кормушки: время обеда он знает.'; if (k === 'cory' && !go) return 'Пришёл пораньше на место, куда падает корм.'; }
  if (a.air === 'up' || a.job === 'air') return k === 'betta' ? 'Поднимается за воздухом: петушки дышат и им тоже.' : 'Рванул к поверхности глотнуть воздуха и сейчас вернётся.'; if (a.air === 'turn' || a.air === 'lost') return 'Глотнул воздуха и падает обратно.';
  if (k === 'neon') { if (c.dark) return say('Висит над дном и побледнел: ночью неоны выцветают.', 'Спит с открытыми глазами: век у рыб нет.'); if (c.n < 4) return say('Держится у растений: без стайки ему страшно.', 'Ищет своих и не находит.'); if (c.near > 6) return 'Отстал и догоняет стайку.'; return say('Плывёт со стайкой, до соседа одно тело.', 'Повернул вместе со всеми: соседа он чувствует боком.', 'Высматривает, что проплывает мимо.', 'Завис в тени и отдыхает на ходу.'); }
  if (k === 'cory') { if (go) return c.high > 3 ? say('Поднялся в толщу воды: пигмеи плавают чаще других коридорасов.', 'Плывёт вдоль стекла, усики прижаты.') : 'Перепархивает на новое место.'; if (c.dark) return 'Дремлет, опираясь на плавники.'; if (on && on !== 'soil') return say(`Сел ${on === 'leaf' || on === 'moss' ? 'на лист' : on === 'wood' ? 'на корягу' : 'повыше'} и смотрит по сторонам.`, 'Отдыхает. Глаза поворачиваются, а сам не двигается.'); return c.n < 4 ? say('Сидит один. Коридорасам нужна компания хотя бы из шести.', 'Роется в грунте, но всё время оглядывается.') : say('Роется усиками в грунте и пропускает его через жабры.', 'Проверяет дно, камешек за камешком.', 'Нашёл что-то вкусное и зарылся по глаза.'); }
  if (k === 'oto') { if (go) return 'Перелетает на другое место: здесь налёт уже съеден.'; if (c.dark) return 'Ночью отоцинклюс бодрее и обходит стёкла.'; return say(`Присосался ${on === 'glass' ? 'к стеклу' : on === 'leaf' ? 'к листу' : on === 'wood' ? 'к коряге' : 'ртом'} и скоблит налёт.`, a.hungry > 0.5 ? 'Живот впалый: налёта ему не хватает.' : 'Живот круглый, значит, сыт.', 'Прилип и отдыхает, жабры еле ходят.'); }
  if (k === 'ancistrus') { if (go) return 'Сорвался с места и ищет новое укрытие.'; return c.dark ? say('Вышел на ночную смену и скоблит всё подряд.', 'Прогоняет соседа от своей коряги.') : say('Сидит в укрытии до темноты.', 'Скоблит корягу: ему нужна древесина.', 'Растопырил шипы на щеках: место занято.'); }
  if (k === 'betta') { if (a.job === 'visit') return 'Подплыл рассмотреть креветку поближе.'; if (a.job === 'show') return 'Увидел своё отражение и распушил плавники.'; return c.dark ? 'Прилёг на лист: петушки спят лёжа.' : say('Обходит свой участок.', 'Рассматривает, что изменилось с утра.', 'Завис и ждёт, не упадёт ли корм.'); } return '';
}
export const fishNeeds = (a, c = {}) => [['Голод', clamp(a.hungry || 0)], ['Страх', clamp((['neon', 'cory', 'oto'].includes(a.kind) ? (6 - Math.min(6, c.n || 1)) * 0.13 : 0.05) * (1.3 - 0.6 * (a.n?.bold ?? 0.5)) + (a.fear || 0) + (c.big ? 0.25 : 0))], ['Сон', clamp(c.dark ? (a.kind === 'oto' || a.kind === 'ancistrus' ? 0.15 : 0.85) : a.kind === 'ancistrus' ? 0.7 : 0.15)]];
export function saySnail(a, night, t = 0) {
  if (!a) return ''; const say = (...l) => pick(l, a, t), k = a.kind; if (a.hide > 0.3) return 'Спряталась в раковину: кто-то задел за усики.'; if (a.eats) return 'Скоблит крошку тёркой: у улиток на языке тысячи зубчиков.'; if (a.eye) return 'Учуяла корм и ползёт к нему.';
  if (k === 'helena') return a.dig > 0.4 ? say('Зарылась в грунт, наружу торчит только хоботок: им она нюхает воду.', 'Сидит в засаде. Проползёт катушка, и хелена её догонит.') : a.go > 0 ? say('Идёт по следу другой улитки.', 'Водит хоботком: ищет, кем пообедать.') : say('Сыта. На одну улитку ей хватает дня.', 'Отдыхает после охоты.');
  if (k === 'melania' && a.dig > 0.4) return say('Сидит в грунте до темноты. Пока роет, грунт дышит.', 'Наружу торчит только кончик раковины.'); const on = a.surface === 'soil' ? 'по дну' : a.surface === 'spot' ? 'по листу' : 'по стеклу', dark = night > 0.6;
  if (a.go > 0) return say(a.hungry > 0.65 ? `Голодная: ползёт ${on} почти без остановок.` : `Ползёт ${on} и соскребает налёт.${dark ? ' Ночью она бодрее.' : ''}`, a.surface === 'soil' ? 'Обходит камешек за камешком.' : a.surface === 'spot' ? 'Чистит лист, а сам лист не трогает.' : 'За ней на стекле остаётся чистая дорожка.', k === 'nerite' ? 'Ищет, где оставить белую точку-яйцо. В пресной воде из него никто не выйдет.' : k === 'melania' ? 'Вышла из грунта, пока темно.' : 'Усики ощупывают дорогу: видит она плохо.');
  return say(a.hungry < 0.25 ? 'Сыта и никуда не торопится.' : 'Остановилась и отдыхает, усики на виду.', k === 'nerite' ? 'Присосалась так крепко, что её не сдвинет и креветка.' : 'Приподняла раковину: пускает к жабрам свежую воду.', 'Дремлет. Улитки спят урывками по двадцать минут.');
}
export const snailNeeds = (a, night) => [['Голод', clamp(a.hungry ?? 0.4)], ['Страх', clamp(a.hide || 0)], ['Сон', clamp(a.go > 0 ? 0.15 : 0.8 - 0.4 * night)]];
export const needs = (m) => [['Голод', m.hun], ['Страх', m.fear], ['Любопытство', m.cur]];
