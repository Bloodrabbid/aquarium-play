// assemble.js — первая сборка руками: каждый шаг делает палец, а не кнопка. Движения и вес живут в bench.js, здесь шаги, тексты и числа.
const { abs, min, max, round } = Math, clamp = (x, a = 0, b = 1) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const el = (h) => { const d = document.createElement('div'); d.innerHTML = h; return d.firstElementChild; };
const pair = (a, b) => el(`<div class="cnt two2"><div><b>${a[0]}</b><span>${a[1]}</span></div><div><b>${b[0]}</b><span>${b[1]}</span></div></div>`);

export function createAssembly(X) {
  const { C, E, nf, plural, setLine, setPrim, setEnter, sfx, flow, buzz } = X, G = () => X.G, c = () => X.G.cfg, A = () => (X.G.asm ||= {}), B = () => X.scene()?.bench;
  const dock = (o) => X.dock({ ...o, sec: [], chips: (o.sec || []).filter(Boolean) }); // побочные действия лежат плашками на самой сцене, внизу одна главная кнопка
  let run = null, tid = 0; // run — то, что крутится каждый кадр у текущего шага
  const loop = (f) => { const id = ++tid; let last = performance.now(); run = f; const t = (n) => { if (id !== tid) return; const dt = min(0.05, (n - last) / 1000); last = n; f(dt); if (id === tid) requestAnimationFrame(t); }; requestAnimationFrame(t); };
  const halt = () => { tid++; run = null; B()?.stop(); flow(null); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const use = (k, a, h) => { const t = B().use(k, a, h); X.hud(); return t; }; // с инструментом в руке появляется кнопка камеры
  const HOLD = { start: (x, y) => B().start(x, y), move: (x, y) => B().move(x, y), end: () => B().end() };
  const out = (box, i, t, s) => { const d = box.children[i]; if (d.children[0].textContent !== t) d.children[0].textContent = t; if (s != null && d.children[1].textContent !== s) d.children[1].textContent = s; };
  const secOn = (i, on) => { const b = document.querySelector(`#chips [data-c="${i}"]`); if (b) b.style.display = on ? '' : 'none'; };
  const next = (label, fn) => { setPrim(label, !fn); setEnter(fn || null); if (fn) primFn = fn; }; let primFn = () => {};

  /* ───────── шаги ───────── */
  const hard = () => c().wood || c().stone !== 'none' || c().cave || c().items.length;
  const ALL = [['level', () => 1], ['rinse', () => c().soil !== 'none' && c().soil !== 'active'], ['soil', () => c().soil !== 'none'], ['wood', () => c().wood], ['stone', () => c().stone !== 'none'], ['cave', () => c().cave], ['items', () => c().items.length], ['filter', () => c().filter !== 'none'], ['heater', () => c().heater], ['plants', () => c().plants === 'many' && c().soil !== 'none'], ['ties', () => c().plants !== 'none' && hard()], ['cable', () => 1]];
  const list = () => ALL.filter((s) => s[1]()).map((s) => s[0]);
  function step(i = 0) {
    halt(); const L = list(), k = L[i]; if (!B()) { fast(); return done(); } if (!k) return done(); X.mark({ s: 'build', i }); X.bucket(null);
    const go = () => step(i + 1), back = i ? () => step(i - 1) : null; S[k]({ aux: `${i + 1} из ${L.length}`, back, go, first: !i });
  }
  function done() { halt(); B()?.unstone?.(); E.spend(G(), 'setup', 40); E.setup(G()); G().phase = 'fill'; X.mark({ s: 'fill' }); X.toFill(); }
  function fast() { // всё за хозяина и по плану, без анимации
    const g = c(); g.level = true; g.rinsed = 1; g.soaked = true; g.loop = true; if (g.soil !== 'none') { g.soilDepth = 3; g.hmap = null; g.hv = (g.hv || 0) + 1; } g.beds = g.ties = g.woodT = g.stoneT = g.caveT = null; G().asm = { soil: 1, wood: 1, stone: 1, cave: 1, items: 1, filter: 1, heater: 1, plants: 1, ties: 1, lamp: 1 }; E.spend(G(), 'setup', 75); X.paint(); }
  const me = (f) => ['За меня', f, 'Сделать этот шаг за меня'];

  const S = {
    /* ── ровно ли стоит ── */
    level(o) {
      X.cam('tank'); X.paint(); const g = G(), a0 = A().tilt ?? (E.hash(g.seed, 77) < 0.5 ? -1 : 1) * (1.4 + 1.2 * E.hash(g.seed, 78)); let ok = 0, a = a0, said = false; const box = el('<div class="lvl" aria-hidden="true"><i></i><s></s><s></s></div>'), fin = () => { c().level = abs(a) < 0.35; A().tilt = a; E.spend(G(), 'setup', c().level ? 10 : 2); o.go(); };
      dock({ id: 'build', title: 'Поставить ровно', aux: o.aux, line: 'Комод с перекосом. Потяни край аквариума вверх или вниз: пузырёк должен встать между рисками.', short: 1, back: null, hint: 'План: поверхность ровная, под дно тонкая пенка. На перекошенном стекле шов через месяц-другой может потечь.', body: box, hold: HOLD, sec: [me(() => { t.auto = true; }), ...(o.first ? [['Всё сразу', () => { fast(); done(); }, 'Собрать весь аквариум за меня']] : [])], prim: ['Оставить так', fin] });
      const t = use('level', a0, { level(x, v) { a = x; box.firstElementChild.style.transform = `translateX(${clamp(x / 2.4, -1, 1) * 118}px)`; const good = abs(x) < 0.16 && abs(v) < 0.6; ok = good ? ok + 1 : 0; if (ok === 14 && !said) { said = true; sfx('click'); buzz(12); setLine('Ровно. Под дно ложится тонкая пенка, она сгладит мелкие неровности.'); setPrim('Дальше'); box.classList.add('ok'); } if (said && abs(x) > 0.35) { said = false; box.classList.remove('ok'); setPrim('Оставить так'); } }, grab() { sfx('scrape'); } });
    },
    /* ── промыть грунт ── */
    rinse(o) {
      let D = A().dirt ?? 1, w = 0, N = A().washes || 0, busy = false, tp = 0, lit = 6, om = 0; X.bucket({ litres: lit, cloudy: 0.06, steam: false }); X.cam('stir'); X.paint(); B().bucketSoil(1);
      const box = pair(['0', 'смен воды'], ['пыльно', 'грунт']), paint = () => { X.bucket({ litres: lit, cloudy: clamp(0.05 + w * 1.5), steam: false }); X.paint(); out(box, 0, String(N)); out(box, 1, D > 0.7 ? 'пыльный' : D > 0.35 ? 'почище' : D > 0.12 ? 'почти чистый' : 'чистый'); };
      const fin = () => { const left = clamp(D + w * 0.5); c().rinsed = +(1 - clamp((left - 0.07) / 0.9)).toFixed(2); A().dirt = D; A().washes = N; E.spend(G(), 'setup', 2 + 3 * N); X.log(N ? `Грунт промыт, воду сменили ${nf(N)} ${plural(N, 'раз', 'раза', 'раз')}` : 'Грунт насыпан из пакета, без промывки'); o.go(); };
      const change = async () => { if (busy) return; busy = true; next('Меняем воду', null); sfx('siphon'); const w0 = w; for (let k = 0; k <= 1.001; k += 0.08) { lit = lerp(6, 1.4, k); w = w0 * (1 - 0.6 * k); paint(); sfx('siphon'); await wait(55); if (!t || B().tool() !== t) return; } w = w0 * 0.12; for (let k = 0; k <= 1.001; k += 0.08) { lit = lerp(1.4, 6, k); paint(); flow('pour', 0.7, k); await wait(60); if (B().tool() !== t) return; } N++; busy = false; ask(); };
      let ready = false; const ask = () => { if (busy) return; if (w > 0.15) { if (ready) { ready = false; setLine('Со дна поднялась последняя пыль. Эту воду тоже лучше сменить.'); } next('Сменить воду', change); } else if (D < 0.10) { ready = true; setLine('Вода остаётся прозрачной. Грунт готов.'); next('В аквариум', fin); } else { next('Помешай грунт', null); } secOn(1, D >= 0.10 || w > 0.15); };
      dock({ id: 'build', title: 'Промыть грунт', aux: o.aux, line: 'В пакете всегда есть пыль. Води пальцем по кругу: ложка поднимет её со дна. Двумя пальцами можно повернуть ведро.', short: 1, back: o.back, hint: 'План: промыть без мыла, пока вода не станет прозрачной. Обычно хватает четырёх-пяти раз.', body: box, hold: HOLD, sec: [me(async () => { t.auto = true; while (B()?.tool() === t && D >= 0.10) { await wait(900); if (w > 0.15 && B()?.tool() === t) await change(); } t.auto = false; ask(); }), ['Хватит', fin, 'Насыпать как есть']], prim: ['Помешай грунт', () => primFn(), true] });
      const t = use('bucket', { mode: 'rinse' }, { stir(v, dt) { om = v; const m = D * 0.8 * smooth(0.6, 4.2, v) * clamp(1.15 - w / 0.42) * dt * (busy ? 0 : 1); D -= m; w += m; tp += dt; flow('grains', 0.5 * smooth(0.6, 6, v), 0.25); if (tp > 0.09) { tp = 0; if (!busy) { paint(); ask(); } } } }); t.soil = 1; paint(); ask(); void om;
    },
    /* ── насыпать и разровнять ── */
    soil(o) {
      const g = c(); if (!g.hmap) { g.hmap = new Array(375).fill(0); g.hv = (g.hv || 0) + 1; g.soilDepth = 3; } A().soil = 1; X.cam('bench'); X.paint(); B().stop();
      let tp = 0, mode = 'pour', full = false, auto = 0, done_ = false; const kg = (v) => v * 1.5 / 1000, box = pair(['0 кг', 'насыпано'], ['0 см', 'слой в среднем']), wrap = document.createElement('div'); wrap.className = 'asm'; const tools = X.choices([{ v: 'pour', n: 'Сыпать' }, { v: 'rake', n: 'Разровнять' }], mode, (q) => set(q.v)); wrap.append(box, tools);
      const set = (m) => { mode = t.mode = m; [...tools.children].forEach((b, i) => b.setAttribute('aria-checked', (i ? 'rake' : 'pour') === m)); setLine(m === 'pour' ? 'Держи палец над дном: грунт сыплется там, где палец. Двумя пальцами можно повернуть аквариум.' : 'Веди пальцем по грунту: край карточки сдвигает горки в ямки.'); };
      const upd = () => { const s = B().soil(); out(box, 0, nf(kg(s.vol), 1) + ' кг'); out(box, 1, nf(s.depth, 1) + ' см'); full = s.depth > 7.5; if (!auto) { if (s.depth > 0.8) next('Дальше', fin); else next('Сначала насыпать', null); } secOn(1, s.depth > 0.2); return s; };
      const fin = () => { if (done_) return; done_ = true; const s = B().soil(); g.hmap = s.map; g.hv = (g.hv || 0) + 1; g.soilDepth = +clamp(s.depth, 0.8, 8).toFixed(2); E.spend(G(), 'setup', 5 + s.depth); X.log(`Грунт: ${nf(kg(s.vol), 1)} кг, слой ${nf(s.depth, 1)} см`); halt(); X.paint(); o.go(); };
      dock({ id: 'build', title: 'Насыпать грунт', aux: o.aux, line: '', short: 1, back: o.back, hint: 'План: слой 3 см, на 30 литров это около 4,5 кг, сзади чуть выше, чем спереди. Чем толще слой, тем меньше воды.', body: wrap, hold: HOLD, sec: [me(() => { auto = 0.001; set('pour'); next('Сыплется', null); }), ['Заново', () => { halt(); g.hmap = null; S.soil(o); }, 'Высыпать обратно и начать заново']], prim: ['Сначала насыпать', () => primFn(), true] });
      const t = use('soil', null, { soil(v) { flow('grains', v, 0.7); if (full) { t.down = false; setLine('Выше некуда: грунт займёт место воды. Можно разровнять.'); } }, rake(v) { flow('rake', v, 0.4); } }); set('pour'); upd();
      loop((dt) => { tp += dt; if (auto) { const s = B().soil(), z = B().at(); if (mode === 'pour') { auto += dt; const rows = 5, u = (auto * 1.1) % (rows * 2), r = Math.floor(u) % rows, f = u % 1, x = (r % 2 ? 1 - 2 * f : 2 * f - 1) * 0.86; t.world = { x: x * z.hL, z: (-0.8 + 1.5 * r / (rows - 1)) * z.hW }; t.down = true; t.boost = 6 * (r < 2 ? 1.35 : r === 4 ? 0.6 : 1); if (s.depth >= 3) { set('rake'); auto = 0.001; t.boost = 1; } } else { auto += dt; const f = (auto * 0.8) % 1, r = Math.floor(auto * 0.8); t.world = { x: (r % 2 ? 1 - 2 * f : 2 * f - 1) * z.hL * 0.85, z: (-0.6 + 0.45 * (r % 4)) * z.hW }; t.down = true; if (auto > 4) { auto = 0; t.down = false; t.world = null; upd(); setLine('Лежит ровно. Можно поправить руками или идти дальше.'); } } } if (tp > 0.12) { tp = 0; upd(); } });
    },
    /* ── коряга ── */
    wood(o) {
      const g = c(); if (A().soaked === undefined) { let v = null; const s = C.BUILD.find((q) => q.key === 'soaked'); X.cam('tank'); X.paint(); return dock({ id: 'build', title: 'Коряга', aux: o.aux, line: s.q, hint: s.hint, back: o.back, body: X.choices(s.opts.map((q) => ({ v: q.v, n: q.n, s: q.m + ' мин' })), v, (q) => { v = q.v; setLine(s.opts.find((x) => x.v === v).d); setPrim(v ? 'Вымочить' : 'Взять корягу'); setEnter(ok); }), prim: ['Выбрать', ok, true] });
        function ok() { if (v === null) return; g.soaked = v; A().soaked = v; E.spend(G(), 'setup', s.opts.find((x) => x.v === v).m); S.wood(o); } }
      A().wood = 1; X.cam('bench'); X.paint(); g.woodT ||= { x: 0, f: 0 }; hang('wood', { title: 'Коряга', o: { ...o, back: () => { A().soaked = undefined; A().wood = 0; S.wood(o); } }, line: 'Держи корягу пальцем и опускай. Отпустишь — ляжет на дно.', opts: { heavy: 0.7, slackX: B().at().hL * 0.22 }, set: (d) => { g.woodT = { x: +((g.woodT.x || 0) + B().unitX(d.x)).toFixed(3), f: g.woodT.f }; }, turn: () => { g.woodT = { x: 0, f: g.woodT.f ? 0 : 1 }; } });
    },
    cave(o) { A().cave = 1; c().caveT = null; X.cam('bench'); X.paint(); hang('cave', { title: 'Глиняный грот', o, line: 'Веди грот над дном и отпусти там, где ему стоять.', opts: { heavy: 0.8, ground: true }, set: (d) => { c().caveT = [+d.x.toFixed(2), +d.z.toFixed(2)]; } }); },
    /* ── камни по одному ── */
    stone(o) {
      A().stone = 1; c().stoneT = { d: [] }; X.cam('bench'); X.paint(); const n = B().count(), P = [[0], [1], [2], Array.from({ length: max(0, n - 3) }, (_, i) => i + 3)].filter((p) => p.length && p[0] < n), d = Array.from({ length: n }, () => [0, 0]); let i = 0;
      const one = () => { const last = i === P.length - 1; hang(null, { title: 'Камни', aux2: `${i + 1} из ${P.length}`, o, line: i ? ['', 'Второй поменьше. Два камня рядом уже держат друг друга.', 'Третий с другой стороны, чтобы не получилась ровная куча.', 'Остались мелкие, их можно высыпать к большим.'][i] : 'Самый тяжёлый первым. Опусти ближе ко дну и отпусти: он сядет в грунт.', opts: { heavy: [1.6, 1.3, 1, 0.5][i], ground: true }, nodes: () => B().stones(P[i], P.slice(0, i).flat()), at: B().stoneAt(P[i][0]), keep: true, set: (q) => { for (const j of P[i]) d[j] = [+q.x.toFixed(2), +q.z.toFixed(2)]; }, after: () => { if (last) { c().stoneT = { d }; halt(); B().unstone(); X.paint(); return o.go(); } i++; B().stop(); one(); }, all: () => { c().stoneT = null; halt(); B().unstone(); X.paint(); o.go(); } }); };
      one();
    },
    /* ── предметы набора ── */
    items(o) {
      A().items = 1; X.cam('bench'); X.paint(); const L = [...c().items].sort((a, b) => X.item(b.id).r * X.item(b.id).s - X.item(a.id).r * X.item(a.id).s), put = []; let i = 0; B().hide(L.map((q) => q.n));
      const commit = () => { halt(); B().hide(null); X.paint(); o.go(); };
      const one = () => { const it = L[i], D = X.item(it.id); B().hide(L.slice(i + 1).map((q) => q.n)); const nodes = B().item(it.n, put); if (!nodes) { i++; return i < L.length ? one() : commit(); } hang(null, { title: D.n, aux2: `${i + 1} из ${L.length}`, o, line: i ? D.m[0].toUpperCase() + D.m.slice(1) + '. Отпусти там, где место.' : 'Самое большое первым. Веди пальцем над дном и отпусти.', opts: { ...nodes, heavy: clamp(nodes.free.r / 5, 0.4, 1.5) }, keep: true, set: (q) => { const w = B().at(), p = { x: nodes.x + q.x, z: nodes.z + q.z, r: nodes.free.r, free: D.free }; put.push(p); it.u = +(p.x / w.hL).toFixed(3); it.w = +(p.z / w.hW).toFixed(3); }, after: () => { i++; if (i >= L.length) return commit(); one(); }, all: commit, auto: true }); };
      one();
    },
    filter(o) { A().filter = 1; X.cam('tank'); X.paint(); const sp = c().filter === 'sponge'; hang('filter', { title: sp ? 'Губка фильтра' : 'Внутренний фильтр', o, lower: 1, line: sp ? 'Возьми губку и опусти в угол. Трубка пойдёт вверх к компрессору.' : 'Опусти фильтр вдоль стекла. Присоски сами схватятся.', opts: { heavy: 0.4 }, say: sp ? 'Губка стоит. Пока воды нет, компрессор не включаем.' : 'Чпок. Держится на присосках, включим вместе с водой.', auto: true }); },
    heater(o) { A().heater = 1; X.cam('tank'); X.paint(); hang('heater', { title: 'Нагреватель', o, lower: 1, line: 'Опусти его ко дну и прижми к стеклу. Сухим включать нельзя, стекло колбы лопнет.', opts: { heavy: 0.3 }, say: 'Держится. Включится сам, когда вокруг будет вода.', auto: true }); },
    /* ── посадить ── */
    plants(o) {
      const need = c().plants === 'few' ? 3 : 7; A().plants = 1; if (!Array.isArray(c().beds)) c().beds = []; X.cam('bench'); X.paint(); let auto = false; const beds = () => c().beds, box = el('<div class="cnt"><b>0</b><span></span></div>');
      const upd = () => { const n = beds().length; box.children[0].textContent = `${n} из ${need}`; box.children[1].textContent = plural(need, 'пучок', 'пучка', 'пучков'); if (n >= need) { next('Дальше', fin); setLine('Все пучки на месте. Воды нет, поэтому стебли лежат: поднимутся вместе с ней.'); } else next(n ? 'Хватит' : 'Посади первый пучок', n ? fin : null); secOn(1, n > 0); }, fin = () => { E.spend(G(), 'setup', 3 * beds().length); X.log(`Посажено пучков: ${beds().length}`); o.go(); };
      dock({ id: 'build', title: 'Посадить растения', aux: o.aux, line: 'Нажми на грунт там, где расти кусту: пинцет воткнёт пучок. Высокие лучше назад и по краям.', short: 1, back: o.back, hint: 'План: роталу сажать пучками назад, перед оставить открытым, там видно креветок.', body: box, hold: HOLD, sec: [me(() => { auto = true; }), ['Вынуть', () => { c().beds = beds().slice(0, -1); X.paint(); sfx('tap'); upd(); }, 'Вынуть последний пучок']], prim: ['', () => primFn(), true] });
      const t = use('plant', null, { plant(q) { if (beds().length >= need) return; c().beds = [...beds(), [q.u, q.w]]; sfx('plant'); buzz(10); B().puffAt(q.x, q.z, 0.8); X.paint(); X.save(); upd(); }, no() { setLine('Тут камень или коряга, корням не за что держаться. Рядом есть место.'); sfx('no'); } }); upd();
      const cand = [[-0.72, -0.55], [0.70, -0.6], [-0.42, -0.72], [0.40, -0.72], [-0.86, 0.0], [0.86, -0.1], [0.02, -0.78], [-0.6, -0.2], [0.6, -0.25], [0.2, -0.6], [-0.2, -0.55], [-0.9, 0.35], [0.9, 0.3], [-0.5, -0.4], [0.5, -0.45], [0.78, 0.05], [-0.75, 0.2], [0, -0.5], [0.3, 0.2]]; let ci = 0, w = 0; loop((dt) => { if (!auto) return; if (beds().length >= need || ci >= cand.length) { auto = false; return; } w -= dt; if (w > 0 || t.go) return; const [u, z] = cand[ci++], q = B().at(); if (beds().some((b) => Math.hypot((b[0] - u) * q.hL, (b[1] - z) * q.hW) < 2.6)) return; if (t.put(u * q.hL, z * q.hW)) w = 0.62; });
    },
    /* ── привязать мох ── */
    ties(o) {
      const need = 3; A().ties = 1; c().ties = []; X.cam('bench'); X.paint(); const box = el('<div class="cnt"><b>0 из 3</b><span>мест</span></div>'), fin = () => { if (!c().ties?.length) c().ties = null; A().ties = 2; E.spend(G(), 'setup', 8); X.paint(); o.go(); }, upd = () => { const n = c().ties.length; box.children[0].textContent = `${n} из ${need}`; if (n >= need) { A().ties = 2; X.paint(); next('Дальше', fin); setLine('Мох держится, рядом привязан анубиас. Нитка сгниёт, когда они прирастут.'); } else next(n ? 'Хватит' : 'Привяжи первый клочок', n ? fin : null); };
      dock({ id: 'build', title: 'Привязать мох', aux: o.aux, line: 'Нажми на корягу или камень: туда примотаем клочок мха ниткой. В нём будут прятаться мальки.', short: 1, back: o.back, hint: 'План: мох привязать к коряге в двух-трёх местах, анубиас рядом, корневище в грунт не закапывать.', body: box, hold: HOLD, sec: [me(() => { c().ties = null; A().ties = 2; X.paint(); sfx('plant'); o.go(); })], prim: ['', () => primFn(), true] });
      use('tie', null, { tie(q) { if (c().ties.length >= need) return; c().ties = [...c().ties, [q.u, q.y, q.w]]; sfx('plant'); buzz(8); X.paint(); upd(); }, no() { setLine('Мох держится на твёрдом: нужна коряга, камень или домик.'); sfx('no'); } }); upd();
    },
    /* ── провод ── */
    cable(o) {
      A().lamp = 0; X.cam('socket'); X.paint(); let was = false, st = 0, loop_ = false; const fin = () => { c().loop = loop_; E.spend(G(), 'setup', loop_ ? 5 : 1); o.go(); };
      dock({ id: 'build', title: 'Включить лампу', aux: o.aux, line: 'Вилка висит под розеткой. Возьми её пальцем и веди вверх.', short: 1, back: o.back, hint: 'План: провод должен провисать ниже розетки. Вода стечёт по нему до нижней точки и упадёт на пол.', hold: HOLD, sec: [me(() => { t.auto(); })], prim: ['Вилка в руке', () => primFn(), true] });
      const t = use('cable', null, { grab() { sfx('tap'); }, plug() { sfx('plug'); buzz(25); A().lamp = 1; X.paint(); setLine('Горит. Теперь смотри, куда побежит капля с крышки.'); }, pull(v) { if ((st += v) > 6) { st = 0; sfx('tick'); } }, drip(ok) { sfx(ok ? 'drop' : 'zap'); if (ok) setLine('Капля сорвалась с петли на пол. Розетка сухая.'); else { buzz([30, 40, 30]); setLine('Капля добежала до розетки. Потяни провод вниз, чтобы он провисал ниже неё.'); } }, cable(isIn, lp) { loop_ = lp; if (isIn !== was || st === -1 || t_ !== lp) { was = isIn; t_ = lp; if (isIn) next(lp ? 'Дальше' : 'Оставить так', fin); } } }); let t_ = null;
    },
  };

  /* ───────── взять и опустить: одна механика на корягу, камни, предметы и фильтр ───────── */
  function hang(what, q) {
    B().stop(); let set = false; const make = () => (q.nodes ? { nodes: q.nodes(), ...q.opts, ...(q.opts.ground ? { free: B().freeAt(q.at) } : {}) } : q.opts.nodes ? q.opts : { ...B().hang(what), ...q.opts, ...(q.opts.ground ? { free: B().freeAt(B().spot(what)) } : {}) });
    const after = q.after || (() => { halt(); X.paint(); q.o.go(); }), down = q.lower ? 'Опусти до дна' : 'Держи и отпусти', again = () => { halt(); if (what) X.paint(); hang(what, q); };
    dock({ id: 'build', title: q.title, aux: q.aux2 || q.o.aux, line: q.line, short: 1, back: q.o.back, hold: HOLD, sec: [q.all ? ['Остальное за меня', () => q.all()] : me(() => t.auto()), q.turn ? ['Развернуть', () => { if (set) return; q.turn(); again(); }, 'Развернуть другой стороной'] : null], prim: [down, () => primFn(), true] });
    const t = use('hang', { mode: q.lower ? 'lower' : 'drop', ...make() }, { grab() { sfx('tap'); }, no() { sfx('no'); setLine('Здесь не встанет: мешает стекло или сосед. Белый круг подскажет место.'); },
      land(p) { if (q.lower) { sfx(what === 'filter' && c().filter === 'sponge' ? 'soft' : 'pop'); buzz(12); return; } sfx('thud', p.heavy * (0.4 + 0.6 * p.hit)); buzz(round(12 + 22 * p.heavy)); B().shake(0.25 * p.heavy * p.hit); for (let i = -1; i <= 1; i++) for (const s of [-0.5, 0.6]) B().puffAt(clampX(p.x + i * p.w * 0.8), clampZ(p.z + s * p.d), 0.7 * p.heavy); },
      set(d) { set = true; q.set?.(d); secOn(0, false); secOn(1, false); if (q.after && !q.manual) return setTimeout(() => { if (B().tool() === t) after(); }, 260); setLine(q.say || 'Стоит крепко.'); next('Дальше', after); X.save(); } });
    t.keep = true;
  }
  const clampX = (x) => clamp(x, -B().at().hL + 0.6, B().at().hL - 0.6), clampZ = (z) => clamp(z, -B().at().hW + 0.6, B().at().hW - 0.6);

  /* ───────── ведро: набрать, накапать, всыпать, размешать ───────── */
  function fillBucket(o, hot, ok) {
    let L = 0, tp = 0; X.bucket({ litres: 0, cloudy: 0, steam: hot }); X.cam('bucket'); X.paint(); B().bucketSoil(0); const box = el('<div class="cnt"><b>0</b><span>литров из 10</span></div>'), end = () => { halt(); ok(); };
    dock({ id: 'bucket', title: 'Набрать ведро', aux: o.aux, line: 'Держи палец на экране: кран открыт, пока держишь.', short: 1, back: o.back, body: box, hold: HOLD, sec: [me(() => { t.auto = true; })], prim: ['Открой кран', () => primFn(), true] });
    const t = use('bucket', { mode: 'fill' }, { fill(f, dt) { if (L >= 10) return; L = min(10, L + f * dt * 1.9); flow('pour', f, L / 10); tp += dt; if (tp > 0.05) { tp = 0; box.children[0].textContent = nf(L, 1); X.bucket({ litres: L * 0.95, cloudy: 0, steam: hot }); X.paint(); } if (L >= 10) { t.auto = t.down = false; box.children[0].textContent = '10'; sfx('drop'); next('Дальше', end); setLine('Ведро полное. Теперь нужно сделать из этой воды такую, в которой можно жить.'); } } });
  }
  function dropper(o, st, cond, prime, ok, byNumber) {
    X.bucket({ litres: 9.5, cloudy: 0, steam: false }); X.cam('stir'); X.paint(); const box = pair(['0', ''], ['0 мл', 'на ведро 10 л']), upd = () => { const n = st.dose; out(box, 0, String(n), prime ? plural(n, 'капля', 'капли', 'капель') : plural(n, 'колпачок', 'колпачка', 'колпачков')); out(box, 1, nf(prime ? n * 0.05 : n, prime ? 2 : 0) + ' мл'); next(n ? 'Дальше' : 'Без кондиционера', () => { halt(); ok(); }); };
    dock({ id: 'bucket', title: cond.name, aux: o.aux, line: `На этикетке: ${cond.label}.${prime ? ' В капле 0,05 мл.' : ' В колпачке 1 мл.'} Каждое нажатие на ведро — ${prime ? 'капля' : 'колпачок'}.`, short: 1, hint: prime ? 'План: дозу брать с этикетки. 10 литров — это четверть миллилитра, то есть 5 капель.' : 'План: дозу брать с этикетки. На 10 литров — 5 мл.', back: () => { halt(); o.back(); }, body: box, hold: HOLD, sec: [['Числом', () => { halt(); byNumber(); }, 'Ввести дозу числом'], ['Заново', () => { st.dose = 0; upd(); }, 'Вылить и набрать заново']], prim: ['Дальше', () => primFn()] });
    use('bucket', { mode: 'drop' }, { drop() { st.dose = min(40, st.dose + 1); sfx('drip'); buzz(6); upd(); } }); upd();
  }
  function powder(o, st, mineral, seen, tap, ok, byNumber) {
    let und = 0, mode = 'powder', tp = 0; X.bucket({ litres: 9.5, cloudy: 0, steam: false }); X.cam('stir'); X.paint(); const box = pair(['0 г', 'на ведро 10 л'], ['+0 GH', '']), wrap = document.createElement('div'); wrap.className = 'asm'; const tools = X.choices([{ v: 'powder', n: 'Сыпать' }, { v: 'stir', n: 'Размешать' }], mode, (q) => pick(q.v)); wrap.append(box, tools); let om = 0;
    const upd = () => { const g = st.g; out(box, 0, nf(g, 2) + ' г'); out(box, 1, `+${nf(g * 0.1 * mineral.gh, 1)} GH`, mineral.kh > 2 ? `и +${nf(g * 0.1 * mineral.kh, 1)} KH` : 'KH почти не меняется'); X.bucket({ litres: 9.5, cloudy: clamp(und * 0.55), steam: false }); X.paint(); if (und > 0.12) next('Сначала размешать', null); else next(g ? 'Дальше' : 'Без минералов', () => { st.g = round(g * 20) / 20; halt(); ok(); }); };
    dock({ id: 'bucket', title: 'Минералы', aux: o.aux, line: `${mineral.label}. Вишням нужно GH 6–8.${seen ? ` В кране намерено GH ${seen}.` : ''} Держи палец над ведром, порошок сыплется.`, short: 1, hint: `План: поднять GH до 6–8. В кране сейчас около ${nf(tap, 1)}, значит нужно добавить примерно ${nf(7 - tap, 1)}.`, back: () => { halt(); o.back(); }, body: wrap, hold: HOLD, sec: [['Числом', () => { halt(); byNumber(); }, 'Ввести вес числом'], ['Заново', () => { st.g = 0; und = 0; pick('powder'); upd(); }, 'Вылить и набрать заново']], prim: ['Дальше', () => primFn()] });
    const pick = (m) => { om = B().tool()?.om || 0; mode = m; [...tools.children].forEach((b, i) => b.setAttribute('aria-checked', (i ? 'stir' : 'powder') === m)); if (m === 'stir') setLine('Води пальцем по кругу, пока муть не разойдётся.'); use('bucket', { mode: m, om }, { powder(f, dt) { if (st.g >= 8) return; st.g = min(8, st.g + f * dt * 0.62); und = min(1.6, und + f * dt * 0.34); flow('grains', f * 0.6, 0.95); tick(dt); }, stir(v, dt) { und = max(0, und - dt * 0.55 * smooth(0.6, 4.2, v) - dt * 0.01); flow('swirl', smooth(0.5, 6, v), 0.4); tick(dt); if (und < 0.05 && said === 0 && st.g) { said = 1; sfx('soft'); setLine('Растворилось, вода снова прозрачная.'); } if (und > 0.3) said = 0; } }); }; let said = 0; const tick = (dt) => { if ((tp += dt) > 0.08) { tp = 0; upd(); } };
    pick('powder'); upd();
  }

  /* ───────── залить: держишь — льётся, выше палец — тоньше струя ───────── */
  // from, to — литры; full — полный объём; first — первая заливка: грунт ещё сухой, струя его размывает
  function pour({ title, from, to, full, first, line, back, end }) {
    let V = from, rough = 0, tp = 0, warn = 0, plate = false, over = false, f0 = 0; const total = to - from, rate = Math.min(full / 24, total / 6), box = pair([nf(V, 1), `л из ${nf(to, 1)}`], ['не льётся', 'струя']), d0 = G().b.dust; X.works(true); X.show(V); X.cam(first ? 'bench' : 'tank'); X.paint();
    const fin = () => { if (!over) return; halt(); X.works(false); end({ rough: clamp(rough), plate }); }, upd = () => { out(box, 0, nf(V, 1)); out(box, 1, f0 < 0.04 ? 'не льётся' : f0 < 0.5 ? 'тонкая' : f0 < 0.78 ? 'сильная' : 'напор'); X.show(V); if (first) G().b.dust = clamp(d0 + 0.45 * rough, 0, 1.2); X.paint(); secOn(first ? 1 : 0, first ? V - from > total * 0.12 && !over : !over); if (first) secOn(0, !over); };
    dock({ id: 'pour', title: title || 'Залить воду', aux: '', line: line || 'Держи палец над аквариумом. Чем ниже палец, тем сильнее струя.', short: 1, hint: first ? 'План: лить медленно на блюдце. Сильная струя размывает грунт и вырывает растения.' : null, back, body: box, hold: { start(x, y) { if (!over) HOLD.start(x, y); }, move: HOLD.move, end: HOLD.end }, sec: [first ? ['Блюдце', () => { plate = !plate; t.setPlate(plate); sfx(plate ? 'plate' : 'tap'); setLine(plate ? 'Блюдце на дне: струя разбивается об него и не роет грунт.' : 'Блюдце убрано.'); }, 'Положить блюдце на дно'] : null, ['Само', () => { t.auto = !t.auto; setLine(t.auto ? 'Льётся тонко и ровно. Можно просто смотреть.' : 'Дальше сам.'); }, 'Долить без меня']].filter(Boolean), prim: ['Держи палец', () => primFn(), true] });
    const t = use('pour', null, { pour(f, dt, onP, lv) { f0 = f; if (over) return; V = min(to, V + f * dt * rate); flow('pour', f, 0.15 + 0.85 * V / full); if (first && !onP && lv < 8 && f > 0.5) { rough += dt * 0.16 * (f - 0.4) * (1 - lv / 9); if (rough > 0.12 && warn < 1) { warn = 1; setLine('Струя роет ямку, вода мутнеет. Палец выше, и потечёт тоньше.'); } } tp += dt; if (tp > 0.08) { tp = 0; upd(); } if (V >= to - 0.001) { over = true; f0 = 0; t.full = true; t.auto = false; t.down = false; upd(); sfx('soft'); setLine(first ? rough > 0.3 ? 'Полно. Вода мутная от грунта, фильтр соберёт пыль за несколько дней.' : 'Полно, и вода прозрачная. Осталось включить фильтр.' : 'Уровень под самой крышкой.'); next(first ? (c().filter === 'none' ? 'Готово' : 'Включить фильтр') : 'Готово', fin); } } });
    upd();
  }
  /* ───────── уход руками ───────── */
  function wipe(back, end) { // магнитная щётка: чисто там, где провёл
    let cv = 0, tp = 0; const box = el('<div class="cnt"><b>0 %</b><span>стекла пройдено</span></div>'), fin = () => { halt(); X.works(false); end(cv); }; X.works(true); X.cam('tank'); X.paint();
    dock({ id: 'wipe', title: 'Почистить стекло', aux: '', line: 'Води щёткой по стеклу пальцем. Заднее стекло лучше не трогать: там пасутся креветки.', short: 1, back: () => { halt(); X.works(false); if (cv > 0.08) end(cv); else back(); }, body: box, hold: HOLD, sec: [['Быстро', () => { halt(); end(-1); }, 'Почистить за меня']], prim: ['Проведи по стеклу', () => primFn(), true] });
    use('wipe', null, { wipe(s, v) { cv = s; flow('rake', 0.25 + v * 0.75, 0.75); if ((tp += 1) % 5 === 0) { box.children[0].textContent = nf(s * 100) + ' %'; next(s > 0.8 ? 'Чисто' : s > 0.1 ? 'Хватит' : 'Проведи по стеклу', s > 0.1 ? fin : null); } } });
  }
  function roots(back, cut, end, len) { // корни лианы: режутся на той высоте, где нажали
    let n = 0; const box = el('<div class="cnt"><b></b><span>длина корней</span></div>'), show = () => { box.children[0].textContent = nf(len()) + ' см'; }, fin = () => { halt(); X.works(false); end(); }; show(); X.cam('tank'); X.paint();
    dock({ id: 'roots', title: 'Подстричь корни', aux: '', line: 'Нажми на корни там, где резать. Всё, что ниже, уйдёт в сачок.', short: 1, back: () => { halt(); X.works(false); n ? end() : back(); }, body: box, hold: HOLD, prim: ['Где резать?', () => primFn(), true] });
    use('trim', { roots: 1 }, { cut(p) { const d = cut(p.y); if (d < 0.5) return; sfx('snip'); buzz(10); n++; show(); next('Готово', fin); setLine(len() < 5 ? 'Корней почти не осталось.' : 'Можно срезать ещё выше.'); }, no() { setLine('Здесь корней нет. Они висят в заднем углу.'); sfx('no'); } });
  }
  function trim(back, end) { // ножницы: каждое нажатие на куст срезает часть
    let n = 0; const need = 4, box = el('<div class="cnt"><b>0</b><span>срезов</span></div>'), fin = () => { halt(); X.works(false); end(n); }; X.works(true); X.cam('tank'); X.paint();
    dock({ id: 'trim', title: 'Подстричь', aux: '', line: 'Нажимай на кусты: срезанное всплывёт, его соберут сачком.', short: 1, back: () => { halt(); X.works(false); if (n) end(n); else back(); }, body: box, hold: HOLD, sec: [['Быстро', () => { halt(); while (n < need) { E.trim(G(), 1 / need); n++; } X.works(false); end(n); }, 'Подстричь за меня']], prim: ['Срежь лишнее', () => primFn(), true] });
    const t = use('trim', null, { cut() { sfx('snip'); buzz(8); if (n < need) E.trim(G(), 1 / need); n++; box.children[0].textContent = String(n); box.children[1].textContent = plural(n, 'срез', 'среза', 'срезов'); X.paint(); next(n >= need ? 'Готово' : 'Хватит', fin); if (n === need) setLine('Достаточно: больше половины куста за раз срезать не стоит.'); }, no() { setLine('Здесь стричь нечего. Нажми на куст или мох.'); sfx('no'); } }); void t;
  }
  /* ───────── переставить тяжёлое в живом аквариуме: те же корягу, камни и грот снова берут рукой ───────── */
  let lifted = false;
  function redo(k, end) {
    const g = c(), was = { woodT: g.woodT, stoneT: g.stoneT, caveT: g.caveT }, fin = (ok) => { halt(); B()?.unstone?.(); lifted = false; if (!ok) Object.assign(g, was); X.cam('tank'); X.paint(); end(ok); }, o = { aux: '', back: () => fin(false), go: () => fin(true) };
    lifted = true; X.cam('bench'); X.paint(); if (k !== 'wood') return S[k](o);
    g.woodT = { ...(was.woodT || { x: 0, f: 0 }) }; hang('wood', { title: 'Коряга', o, line: 'Держи корягу пальцем и опускай. Мох и анубиас переедут вместе с ней.', opts: { heavy: 0.5, slackX: B().at().hL * 0.22 }, set: (d) => { g.woodT = { x: +((g.woodT.x || 0) + B().unitX(d.x)).toFixed(3), f: g.woodT.f }; }, turn: () => { g.woodT = { x: 0, f: g.woodT.f ? 0 : 1 }; } });
  }
  return { step, fast, done, wipe, trim, roots, redo, get lifted() { return lifted; }, fillBucket, dropper, powder, pour, leave() { lifted = false; if (run || B()?.tool()) { halt(); B()?.unstone?.(); B()?.hide?.(null); } X.show(null); }, on: () => !!B()?.tool() };
}
