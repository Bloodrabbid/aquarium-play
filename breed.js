// breed.js — экраны отбора цвета: что плавает, какую линию вести, белый лоток, где взять другой цвет.
import * as GN from './genes.js';
const ORDER = ['red', 'yellow', 'blue', 'orange', 'green', 'choco', 'black'];

export function createBreed(A) { // A: доступ к игре, как в extras.js
  const { esc, nf, N, dock, choices, setLine, setPrim, X } = A, G = () => A.G, adults = () => G().s.filter((s) => s.k === 'n' && s.L >= 9);
  const dot = (k, r) => `<i class="dt${r ? ' ri' : ''}" style="--c:${GN.COL[k].c}"></i>`;
  function chart() { // поколения: высота — доля нужного цвета, густота — плотность
    const l = GN.gens(G()), box = document.createElement('div'); box.className = 'gen'; const cs = GN.census(G()), w = GN.want(G()), c = GN.COL[w].c;
    box.innerHTML = `<p class="cen">${cs.map(([k, o]) => `<span>${dot(k)}${GN.COL[k].n.toLowerCase()} ${nf(o.n)}${o.r ? `, из них рили ${nf(o.r)}` : ''}</span>`).join('')}</p>` + (l.length > 1 ? `<div class="gb">${l.map((g) => `<div><b>${Math.round(g.ok * 100)} %</b><i><u style="height:${Math.max(3, g.ok * 100)}%;background:color-mix(in srgb, ${c} ${Math.round(18 + 82 * Math.min(1, Math.max(0, (g.d - 0.35) / 0.6)))}%, var(--soft))"></u></i><small>${g.g ? g.g + '-е' : 'первые'}</small><small class="dn">цвет ${Math.round(g.d * 100)}</small></div>`).join('')}</div>` : ''); return box;
  }
  function home(line) {
    const g = G(), w = GN.want(g), n = adults().length; A.cam('tank'); g.line ||= { want: 'red' }; dock({ id: 'breed', title: 'Отбор цвета', aux: (GN.COL[w].n + (g.line?.rili ? ' рили' : '')).toLowerCase(), line: line || (GN.gens(g).length > 1 && !g.line?.seen ? '«Цвет» под столбиком: насколько он плотный, из ста. ' : '') + GN.path(g), back: () => A.sheet('deeds'), body: chart(),
      sec: [['Линия', lineP], ['Купить цвет', shopP]], prim: ['В лоток', tray, n < 6] }); g.line.seen = 1;
  }
  function lineP() {
    const g = G(); let v = g.line?.rili ? 'rili' : GN.want(g); const T = (k) => (k === 'rili' ? 'Красная голова и хвост, прозрачная середина. Ген прячется: его могут нести обычные красные.' : GN.COL[k].from ? `Получается из ${GN.COL[k].from}: сначала бурые дети, потом один внук из ${k === 'black' ? 'шестидесяти четырёх' : 'шестнадцати'}.` : { red: 'То, с чего всё началось. Остаётся растить плотность цвета.', yellow: 'Чистая линия. Жёлтых можно купить.', blue: 'Чистая линия. Синих можно купить.' }[k]);
    dock({ id: 'line', title: 'Какую линию вести', line: T(v), back: () => home(), body: choices([...ORDER.map((k) => ({ v: k, n: GN.COL[k].n })), { v: 'rili', n: 'Рили' }], v, (o) => { v = o.v; setLine(T(v)); }, 'lin'), prim: ['Вести эту', () => { g.line = v === 'rili' ? { want: 'red', rili: 1, seen: 1 } : { want: v, seen: 1 }; A.save(); home(); }] });
    document.querySelectorAll('.lin .ch').forEach((b, i) => b.insertAdjacentHTML('afterbegin', dot(ORDER[i] || 'red', !ORDER[i])));
  }
  function shopP() {
    const g = G(), one = GN.census(g), T = { yellow: 'Жёлтые того же вида, что красные.', blue: 'Синие того же вида, что красные.', rili: 'Красные рили. С обычными красными дети выйдут обычными, но с геном рили внутри.' }; let v = 'yellow'; const warn = (k) => T[k] + (k !== 'rili' && one.length ? ` Аквариум один, цвета перемешаются: дети с ${one[0][0] === 'red' ? 'красными' : 'остальными'} будут бурыми.` : '');
    dock({ id: 'colr', title: 'Другой цвет', line: warn(v), back: () => home(), body: choices(Object.entries(GN.SHOPC).map(([k, o]) => ({ v: k, n: o.n, s: o.s })), v, (o) => { v = o.v; setLine(warn(v)); setPrim(`Шесть за ${nf(GN.SHOPC[v].p * 6)} ₽`); }, 'one'), prim: [`Шесть за ${nf(GN.SHOPC[v].p * 6)} ₽`, () => { GN.buyLine(g, v, 6, X()); A.log(`Куплено: ${GN.SHOPC[v].n.toLowerCase()}, 6`); A.paint(); A.save(); home(`Шесть новых в аквариуме: четыре самки и два самца. Первые дети от них появятся месяца через два.`); }] });
  }
  /* лоток */
  let ids = [], out = new Set(), base = [];
  const draw = (s) => ({ id: s.i, mm: s.L, sex: s.x, saddle: s.ov > 0.7 && s.x === 'f', state: 'ok', red: Math.max(0.12, (GN.col(s) === 'wild' ? 0.34 + 0.3 * s.red : s.red) * Math.min(1, (s.L - 3) / 13)), hue: s.hue, e: 0.9, tint: GN.col(s), rili: GN.rili(s) });
  function tray() {
    const g = G(), T = A.scene()?.tray; if (!T) return; base = adults().slice(); ids = GN.scoop(g, X()); if (ids.length < 2) return home('Сейчас некого смотреть: взрослых без икры почти нет.'); out = new Set(); X().spend(g, 'other', 12); A.cam('tray'); T.open(ids.map((i) => draw(g.s.find((s) => s.i === i))), { look: (id) => show(id), side: (id, s) => { s ? out.add(id) : out.delete(id); A.sfx('tap'); btn(); } });
    dock({ id: 'tray', title: 'Лоток', aux: `нужны ${(GN.COL[GN.want(g)].n + (g.line?.rili ? ' рили' : '')).toLowerCase()}`, line: 'Перенеси за перегородку тех, кого отдаёшь. Касание расскажет о креветке, второе касание перенесёт её.', back: () => { leave(); home(); }, hold: { start: (x, y) => T.start(x, y), move: (x, y) => T.move(x, y), end: () => T.end() }, sec: [['Ещё', () => { done(1); }, 'Отпустить этих и зачерпнуть других']], prim: ['Все остаются', () => done(0)] }); btn();
  }
  const btn = () => setPrim(out.size ? `Отдать ${nf(out.size)} за ${nf([...out].reduce((a, i) => a + GN.price(G().s.find((s) => s.i === i) || { red: 0 }), 0))} ₽` : 'Все остаются');
  const show = (id) => { const s = G().s.find((x) => x.i === id); if (s) { const nm = A.nameOf(id); setLine((nm ? nm + '. ' : '') + GN.tell(s)); } };
  const leave = () => A.scene()?.tray?.close();
  function done(more) {
    const g = G(), was = adults(), r = GN.giveAway(g, [...out], 'sell', X()); if (r.n) A.log(`Отбор: отдано ${N(r.n, 'креветка', 'креветки', 'креветок')}`); const now = adults(), d = r.n ? GN.shift(was, now) : 0, left = now.length; A.paint(); A.save(); if (more) return tray(); leave();
    home(r.n ? `${N(r.n, 'креветка уехала', 'креветки уехали', 'креветок уехало')} к другим людям за ${nf(r.sum)} ₽. ${left < 12 ? `Взрослых осталось ${left}. Меньше десятка разводить рискованно: родня скрещивается с роднёй и слабеет.` : d > 0.004 ? 'Оставшиеся в среднем ярче. Примерно половину этой разницы унаследуют дети.' : 'Дети покажут, что получилось, месяца через два.'}` : 'Все вернулись в аквариум.');
  }
  return { home, leave, draw, active: () => ['breed', 'line', 'colr', 'tray'].includes(A.current?.()) };
}
