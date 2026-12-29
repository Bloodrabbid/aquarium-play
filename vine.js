// vine.js — лиана (эпипремнум) корнями в воде, листьями снаружи.
// Растёт сама: берёт аммоний и нитраты, корни удлиняются, на них пасутся креветки. Платят за это кусты под водой, фильтр и Вася.
// Чистые данные и логика: X — функции движка, их передаёт engine.js. Всё состояние лежит в G.vine.
const { min, max, floor, round } = Math, clamp = (x, a = 0, b = 1) => min(b, max(a, x)), D = 24;
const num = (x, k = 0) => x.toFixed(k).replace('.', ',').replace(/,0$/, '');
const pl = (n, a, b, c) => { const m = n % 100, k = n % 10; return `${n} ${m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c}`; };

/* ───────── посадить ───────── */
// how: jar — корни в банке, cut — срез сразу в воду, dig — куст из горшка. pos: far — дальний угол, flow — у фильтра
export const VINE = { clip: 250, jarDays: 18, leaf: 13, top: 60 };  // клипса на край; мг азота на один лист; потолок листьев
export const HOW = [
  { v: 'jar', n: 'Укоренить в банке', d: 'Черенок простоит в банке 18 дней: срез затянется, пойдут корни. Потом можно сажать.' },
  { v: 'cut', n: 'Срезать и сразу в воду', d: 'Ждать не нужно. Но корни всё равно пойдут недели через две, а свежий срез в воде может загнить.' },
  { v: 'dig', n: 'Выкопать из горшка', d: 'Большой куст с корнями заработает с первого дня. Землю и удобрение с корней отмыть до конца не выйдет.' }];
export const PLACE = [
  { v: 'far', n: 'В дальний угол', d: 'Справа, подальше от фильтра. Воды мимо корней идёт меньше, лиана растёт спокойнее.' },
  { v: 'flow', n: 'Рядом с фильтром', d: 'Слева, где поток. Корни кормятся быстрее, но рано или поздно дотянутся до губки.' }];
export const inTank = (G) => (G.vine?.st === 'tank' ? G.vine : null), rootDepth = (G, X) => max(8, X.geo(G).H - 4 - X.geo(G).depth);
export const jarLeft = (G) => (G.vine?.st === 'jar' ? max(0, Math.ceil(VINE.jarDays - (G.h - G.vine.h) / D)) : 0);
export function toJar(G, X) { G.vine = { st: 'jar', h: G.h, how: 'jar' }; X.spend(G, 'other', 5); }
export function plantVine(G, how, pos, X) {
  if (!G.flags.clip) { G.flags.clip = 1; G.cost.gear += VINE.clip; }
  const v = G.vine = { st: 'tank', h: G.h, how, pos, lf: how === 'dig' ? 9 : how === 'jar' ? 4 : 4, rt: how === 'dig' ? 15 : how === 'jar' ? 5 : 0, hp: how === 'jar' ? 0.8 : 0.65, up: 0, nd: 0, n: 0, wait: how === 'cut' ? 13 : 0 };
  X.spend(G, 'other', how === 'dig' ? 45 : 10);
  if (how === 'dig') { G.b.dust = min(1, G.b.dust + 0.3); G.w.tan += 6 / G.V; G.w.no3 += 45 / G.V; G.b.mulmN += 16; G.N.in += 67; }
  if (how === 'cut' && X.hash(G.seed, G.h, 1001) < 0.4) v.rot = G.h + D * 6;
  return v;
}
export function pullVine(G, X) { const v = G.vine; if (v?.st === 'tank' && v.soil) { G.b.dust = min(1, G.b.dust + 0.35); G.b.foodN += min(8, G.b.mulmN * 0.12); for (const s of G.s) s.sh += 0.4; } if (v?.how === 'jar' && v.st === 'jar') { G.vine = null; return; } X.spend(G, 'clean', 10); G.vine = null; }

/* ───────── каждый час: корни пьют ───────── */
// q: { dt, T, V, tan, no3 — сколько мг осталось после растений, sun, lamp, window, still }. Возвращает мг азота: t — аммоний, n — нитраты, dead — гниль
export function vineHour(G, q, X) {
  const v = inTank(G), out = { t: 0, n: 0, dead: 0 }; if (!v) return out; const { dt } = q;
  if (v.rot && G.h >= v.rot) { v.rot = 0; v.lf *= 0.5; v.hp = 0.3; v.wait += 12; out.dead += 14; G.N.in += 14; v.sick = G.h; }  // срез загнил
  if (v.wait > 0) { v.wait -= dt; return out; }
  const li = 0.55 * q.sun * (q.window ? 1.7 : 1) + (v.up ? 0.1 : 0.5) * (q.lamp ? 1 : 0), act = 0.25 + 0.75 * li / (li + 0.25), fT = clamp(Math.pow(1.9, (q.T - 24) / 10), 0.4, 1.3);
  const c = (q.tan * 1.5 + q.no3) / q.V, mm = c / (c + 0.07), rr = v.rt / (v.rt + 6), flow = v.pos === 'flow' ? 1.15 : 0.95;
  const cap = 1.05 * v.lf * act * fT * rr * flow * (0.35 + 0.65 * v.hp) * (1 - 0.55 * v.lf / VINE.top) * dt, want = cap * mm, uT = min(want * 0.6, q.tan * 0.25), uN = min(want - uT, q.no3 * 0.35), got = uT + uN;
  out.t = uT; out.n = uN; v.n += got; v.nd += (got / dt - v.nd) * dt / 5; G.N.out += got;                                   // листья снаружи: азот из воды ушёл
  v.lf += (got / VINE.leaf) * (1 - v.lf / VINE.top) - v.lf * 0.0016 * dt + (v.lf < 14 ? 0.05 * act * dt : 0); // запаса в стебле хватает на лист в месяц даже в пустой воде
  v.rt = min(60, v.rt + (0.12 + 0.2 * v.hp) * act * dt);
  v.hp = clamp(v.hp + (clamp(0.12 + 1.25 * mm * (0.5 + 0.5 * act)) - v.hp) * 0.05 * dt); if (v.hp < 0.3) v.lf = max(2, v.lf - v.lf * 0.012 * dt);
  if (q.o2 < 2.4) { v.low = (v.low || 0) + 1; if (v.low > 12) { const k = v.rt * 0.02; v.rt -= k; out.dead += k * 0.25; G.N.in += k * 0.25; v.hp = max(0.2, v.hp - 0.01); } } else v.low = 0;   // без кислорода корни гниют
  if (v.inF) G.b.clog = min(0.98, G.b.clog + 0.03 * dt * (1 - G.b.clog));                                                 // корни в губке
  if (v.soil) { const k = min(0.12 * min(1, v.lf / 20) * dt * 6, G.b.mulmN * 0.01); G.b.mulmN -= k; G.N.out += k; }            // корни в грунте доедают ил
  return out;
}
// насколько корни густые: 0 — нитка, 1 — борода на пол-аквариума. Для мальков укрытие, для плёнки место
export const mass = (G) => { const v = inTank(G); return v ? clamp((v.rt / 22) * Math.sqrt(v.lf / 16), 0, 1.4) : 0; };
export const vineSurf = (G) => 0.13 * mass(G), vineHide = (G) => 0.9 * mass(G), vineSip = (G) => (inTank(G) ? inTank(G).lf * 0.0014 / 24 : 0); // м², укрытие, литров в час
export const vineWeek = (G) => (inTank(G)?.nd || 0) * 7;
export function vineShare(G) { const w = G.flow?.waste || 0, n = inTank(G)?.nd || 0; return w > 0.2 ? clamp(n / w, 0, 0.99) : null; } // какую часть отходов забирает

/* ───────── ножницы ───────── */
export function cutRoots(G, left, X) { const v = inTank(G); if (!v) return 0; const was = v.rt; v.rt = clamp(left, 2, was); v.hp = max(0.15, v.hp - 0.45 * (1 - v.rt / was)); if (v.rt < was * 0.8) v.inF = v.soil = 0; X.spend(G, 'clean', 10); return was - v.rt; }
export function cutLeaves(G, k, X) { const v = inTank(G); if (!v) return 0; const n = round(v.lf * k); v.lf = max(2, v.lf - n); X.spend(G, 'clean', 8); return n; }

/* ───────── вопросы ───────── */
const depthWord = (G) => (G.vine?.pos === 'flow' ? 1 : 0);
export const ASK4 = {
  vroot: { t: 'Корни лианы', line: (G) => (depthWord(G) ? 'Корни дотянулись до фильтра и врастают в губку.' : 'Корни дошли до дна и уходят в грунт.'),
    again: { trim: 'В прошлый раз их стригли.', comb: 'В прошлый раз их распутывали руками.' }, opts: (G) => [
      { v: 'trim', n: 'Подстричь на две трети', d: 'Пять минут ножницами. Недели на три лиана почти перестанет брать нитраты, а мальки потеряют укрытие.', r: 'Срезанные корни собраны сачком. Лиана обижена, но жива. Дальше распорядок будет стричь их сам.' },
      depthWord(G) ? { v: 'comb', n: 'Вынуть губку и распутать', d: 'Час работы. Корни останутся целыми, но часть бактерий с губки уйдёт вместе с ними.', r: 'Губка снова тянет, корни отведены в сторону.' }
        : { v: 'comb', n: 'Вытянуть из грунта', d: 'Корни останутся целыми, но со дна поднимется всё, что там лежало.', r: 'Корни на свободе, вода мутная до завтра.' },
      depthWord(G) ? { v: 'leave', n: 'Пусть растут', d: 'Лиане там сытно. Губка будет забиваться быстрее, и мыть её придётся чаще.', r: 'Корни уходят в губку, как в землю.' }
        : { v: 'leave', n: 'Пусть укореняется', d: 'В грунте корни доедают ил. Зато лиана здесь навсегда: вынуть её потом тихо не выйдет.', r: 'Белые нитки ушли между камешками.' }] },
  vcat: { t: 'Вася и лиана', line: 'Вася жуёт свисающий лист. Сок у этой лианы едкий: кошке жжёт рот, и её может стошнить.',
    again: { cut: 'После прошлой стрижки плети отросли.', let: 'В прошлый раз дело кончилось ветеринаром.' }, opts: [
      { v: 'up', n: 'Подвязать плети повыше', d: 'Полчаса с крючками и леской. Вася не достанет, но наверху дальше до лампы, и расти лиана будет медленнее.', r: 'Плети висят на леске и тянутся вверх. Вася смотрит снизу и обдумывает.' },
      { v: 'cut', n: 'Срезать всё, что свисает', d: 'Васе станет нечего жевать. Листьев останется меньше половины, и нитраты поползут вверх.', r: 'Черенки стоят в вазе высоко на кухне. У аквариума остался аккуратный куст.' },
      { v: 'let', n: 'Отогнать и забыть', d: 'Ничего не менять. Лист горький, вдруг хватит одного раза.', r: 'Вася ушёл с обиженным видом. Лист надкушен в трёх местах.' }] },
  vpale: { t: 'Кусты бледнеют', line: (G) => `Над водой ${pl(round(G.vine?.lf || 0), 'лист', 'листа', 'листьев')}, один зеленее другого, а кусты под водой желтеют. Еды в воде на всех не хватает.`,
    again: { cut: 'В прошлый раз укоротили лиану.', fert: 'Прошлое удобрение кончилось.' }, opts: [
      { v: 'cut', n: 'Укоротить лиану', d: 'Срезать половину листьев. Кустам достанется больше, а запас на случай перекорма станет меньше.', r: 'Половина плетей срезана. Через неделю будет видно, помогло ли.' },
      { v: 'fert', n: 'Подкормить воду', d: '450 ₽, удобрение без меди на полтора месяца. Наедятся все, и водоросли на стекле тоже.', r: 'По крышечке раз в неделю. Едят и те, и другие.' },
      { v: 'let', n: 'Пусть победит лиана', d: 'Кусты поредеют, зато корни загустеют, и мальки будут прятаться там.', r: 'Кусты понемногу сдаются. Корни уже гуще, чем они.' }] },
};
const greens = (G) => G.cfg.plants !== 'none' && G.p.stems + G.p.moss + G.p.floats > 0.6 * ((G.cfg.tank || 30) / 30);
export const RULES4 = [ // [имя, с какого дня после заселения, разброс, условие, повтор через дней, «срочно»]
  ['vroot', 0, 0, (G, X) => !inTank(G)?.habit && rootsLong(G, X), 60],
  ['vcat', 6, 0, (G) => { const v = inTank(G); return !!v && !v.up && v.lf >= 11; }, 110],
  ['vpale', 20, 0, (G) => { const v = inTank(G); return !!v && v.lf >= 9 && G.h - v.h > D * 30 && G.p.health < 0.4 && !(G.fert > G.h) && greens(G); }, 80],
];
export function rootsLong(G, X) { const v = inTank(G); if (!v || v.inF || v.soil) return false; return v.pos === 'flow' ? G.cfg.filter !== 'none' && v.rt > rootDepth(G, X) * 0.62 : G.cfg.soil !== 'none' && v.rt > rootDepth(G, X) * 0.97; } // дотянулись до фильтра или до дна
export const isVine = (id) => id in ASK4;
export function decide4(G, id, opt, X) {
  const v = inTank(G); if (!v) return 0; const t = (m, c = 'clean') => X.spend(G, c, m), u = (n) => X.hash(G.seed, G.h, n);
  if (id === 'vroot') {
    if (opt === 'trim') { cutRoots(G, v.rt * 0.33, X); v.habit = 1; }
    if (opt === 'comb') { t(v.pos === 'flow' ? 60 : 15); if (v.pos === 'flow') { G.b.af *= 0.72; G.b.nf *= 0.7; G.b.clog = min(G.b.clog, 0.1); v.rt *= 0.85; } else { G.b.dust = min(1, G.b.dust + 0.4); G.b.foodN += min(10, G.b.mulmN * 0.15); G.b.mulmN = max(0, G.b.mulmN - min(10, G.b.mulmN * 0.15)); v.rt *= 0.9; for (const s of G.s) s.sh += 0.3; } }
    if (opt === 'leave') v[v.pos === 'flow' ? 'inF' : 'soil'] = 1;
  }
  if (id === 'vcat') { if (opt === 'up') { v.up = 1; t(30, 'other'); } if (opt === 'cut') return cutLeaves(G, 0.58, X); if (opt === 'let') { v.lf -= 1; v.vet = u(1002) < 0.65 ? 1 : 0; if (v.vet) { G.cost.run += 2800; t(90, 'other'); } } }
  if (id === 'vpale') { if (opt === 'cut') return cutLeaves(G, 0.5, X); if (opt === 'fert') { G.cost.run += 450; G.w.no3 += 25 / G.V; G.N.in += 25; G.fert = G.h + D * 45; } if (opt === 'let') v.win = G.h + D * 120; }
  return 0;
}
/* раз в сутки, в полдень */
export function dayVine(G, X) {
  const out = [], j = G.vine; if (j?.st === 'jar' && !j.said && !jarLeft(G)) { j.said = 1; out.push({ k: 'vjar' }); } const v = inTank(G); if (!v) return out;
  if (v.sick && G.h - v.sick < D * 1.1 && !v.told) { v.told = 1; out.push({ k: 'vrot' }); }
  if (v.habit && G.care.on && rootsLong(G, X)) { cutRoots(G, v.rt * 0.5, X); out.push({ k: 'vtrim' }); }
  if (!v.first && v.rt > 9 && v.hp > 0.3) { v.first = 1; out.push({ k: 'vgrow' }); }
  if (G.fert > G.h && X.dayNo(G) % 7 === 0 && G.dec?.vpale === 'fert') { G.w.no3 += 14 / G.V; G.N.in += 14; }
  return out;
}
const lost = (q, ok = '') => (q.lost > 1 ? ` За это время погибло креветок: ${q.lost}.` : ok);
export const AFTER4 = {
  vroot: { trim: { d: 20, x: (q) => (inTank(q.G) ? `Корни отросли до ${num(q.G.vine.rt)} см, лиана снова ест.` : '') }, comb: { d: 9, x: (q) => (depthWord(q.G) ? `${q.x.nh4 > 0.2 ? 'После возни с губкой в воде появился аммоний.' : 'Бактерий хватило, тесты не дрогнули.'} Но корни опять тянутся к губке.` : `Муть осела, корни висят свободно.${lost(q)}`) },
    leave: { d: 40, x: (q) => (depthWord(q.G) ? (q.G.b.clog > 0.5 ? 'Губка забита корнями, пузырей почти нет.' : 'Губку приходится мыть чаще обычного, зато лиана пустила три новых листа.') : 'Корни держатся в грунте крепко, ила рядом с ними стало меньше.') } },
  vcat: { up: { d: 20, x: () => 'Лиана уползла по леске почти к потолку. Вася нашёл другое занятие.' }, cut: { d: 25, x: (q) => `Лиана снова пускает листья. Нитраты ${num(q.x.no3)} мг/л.` }, let: { d: 1, x: (q) => (q.G.vine?.vet ? 'Вечером Вася пускал слюни и не притронулся к ужину. Ветеринар взял 2 800 ₽, промыл пасть и велел убрать лиану повыше. Утром всё прошло.' : 'Обошлось: лист оказался невкусным, к лиане Вася больше не подходит.') } },
  vpale: { cut: { d: 25, x: (q) => (q.G.p.health > 0.45 ? 'Кусты позеленели, новые листья ярче старых.' : 'Кусты всё ещё бледные: дело не только в лиане.') }, fert: { d: 30, x: (q) => (q.G.b.alg > 0.25 ? 'Кусты зелёные, но стекло теперь тоже.' : 'Кусты зелёные, лиана тоже довольна.') }, let: { d: 60, x: (q) => (inTank(q.G) ? `Кустов стало заметно меньше. Корни лианы ${num(q.G.vine.rt)} см длиной, в них кишат мальки.` : '') } },
};
