// Заставка для телевизора: мир живёт сам, камера сама решает, на что смотреть.
import * as K from './keep.js';
import { SETS } from './items.js';

const HOME = 'https://bloodrabbid.github.io/aquarium-play/', D = 24, R = Math.random, lerp = (a, b, t) => a + (b - a) * t, soft = (t) => t * t * (3 - 2 * t), any = (l) => l[Math.floor(R() * l.length)], span = (a, b) => a + R() * (b - a);
const RATE = { h60: 24 / 3600, h10: 24 / 600, h1: 24 / 60 };                    // часов модели за секунду на экране
const STORY = [['empty', 30], ['first', 45], ['colony', 150], ['world', 240]], STORY_D = STORY.reduce((a, s) => a + s[1], 0);

export function createSaver(A) {
  const E = A.E, nf = A.nf, N = A.N, sc = () => A.scene(), G = () => A.G, def = { kind: 'world', size: 'mid', decor: '', time: 'h60', cam: 'auto', cap: 1 };
  let o = { ...def, ...(A.getOpt('tv') || {}) }, kept = null, on = false, keep = null, tv = null, wake = null, built = '';
  const mine = () => { const m = kept?.G || G(); return [m, m?.alt].filter((g) => g && !g.demo && g.V > 1 && ['cycle', 'life', 'land'].includes(g.phase) && g.land?.step == null); };
  const ROW = {
    kind: { n: 'Мир', l: () => [['empty', 'Вода с бактериями'], ['first', 'Первые креветки'], ['colony', 'Взрослая колония'], ['fish', 'Креветки и сомики'], ['world', 'Большой мир'], ['story', 'Вся история'], ...mine().map((g) => (g.land ? ['mineW', 'Твой большой мир'] : ['mine', 'Твой аквариум']))] },
    size: { n: 'Колония', l: () => [['small', 'Маленькая'], ['mid', 'Средняя'], ['big', 'Большая']], off: () => ['empty', 'first', 'mine', 'mineW'].includes(o.kind) },
    decor: { n: 'Обстановка', l: () => [['', 'Коряга и листья'], ...Object.entries(SETS).map(([k, s]) => [k, s.n])], off: () => ['world', 'mine', 'mineW'].includes(o.kind) },
    time: { n: 'Время', l: () => [['clock', 'По твоим часам'], ['h60', 'Сутки за час'], ['h10', 'Сутки за 10 минут'], ['h1', 'Сутки за минуту']] },
    cam: { n: 'Камера', l: () => [['auto', 'Ищет интересное'], ['near', 'Ближе к жителям'], ['far', 'Общий план']] },
    cap: { n: 'Подписи', l: () => [[1, 'Показывать'], [0, 'Без подписей']] },
  };
  const val = (k) => ROW[k].l().find((x) => x[0] === o[k]) || ROW[k].l()[0];
  const nOf = () => K.SIZE[o.size].n, about = () => ({
    empty: 'Креветок ещё нет. Бактерии мутят воду, по стеклу скачут рачки, улитки ползут за налётом.', first: 'Десять креветок обживают новый аквариум.', colony: `Около ${nf(nOf())} взрослых и мальки. Подмены, корм и стрижка идут сами.`, fish: `Около ${nf(nOf())} креветок, стайка коридорасов и отоцинклюсы.`,
    world: `Берег с цветами и водопадом, ${N(K.SIZE[o.size].crab, 'краб', 'краба', 'крабов')} и около ${nf(nOf())} креветок в бухте.`, mine: 'Копия твоего аквариума. С настоящим ничего не случится.', mineW: 'Копия твоего большого мира. С настоящим ничего не случится.',
    story: `От пустой воды до большого мира, потом сначала с другой обстановкой. ${{ clock: 'По часам это больше года, выбери время быстрее.', h60: `Полный круг за ${Math.round(STORY_D / 24)} дней.`, h10: `Полный круг за ${nf(STORY_D / 144, 1)} суток.`, h1: `Полный круг за ${Math.round(STORY_D / 60)} часов.` }[o.time]}`,
  }[o.kind]);

  /* ───────── выбор ───────── */
  function setup() {
    if (A.busy()) return; if (!kept) { kept = { G: G(), cur: A.current() }; if (!ROW.kind.l().some((x) => x[0] === o.kind)) o.kind = 'world'; } document.body.classList.add('tvs'); document.querySelector('#logo').hidden = true; const box = document.createElement('div'); box.className = 'cyc';
    const draw = () => { box.innerHTML = Object.keys(ROW).map((k) => { const off = ROW[k].off?.(); return `<button data-k="${k}"${off ? ' disabled' : ''}><small>${ROW[k].n}</small><b>${off ? 'как в мире' : A.esc(val(k)[1])}</b></button>`; }).join(''); };
    box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; e.stopPropagation(); const k = b.dataset.k, l = ROW[k].l(), i = l.findIndex((x) => x[0] === o[k]); o[k] = l[(i + 1) % l.length][0]; A.setOpt('tv', o); draw(); box.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true }); A.setLine(about()); if (['kind', 'size', 'decor'].includes(k)) later(); };
    draw(); A.dock({ id: 'tv', title: 'Заставка', aux: 'для телевизора', line: about(), body: box, back: leave, sec: [['Ссылка', link]], prim: ['Запустить', start] }); build();
  }
  let lateT = 0; const later = () => { clearTimeout(lateT); lateT = setTimeout(() => { if (!on && A.current() === 'tv') build(); }, 350); };
  const link = () => { const u = HOME + '#tv=' + [o.kind.replace(/mineW?/, 'world'), o.size, o.decor, o.time, o.cam, o.cap].join('-'); navigator.clipboard?.writeText(u).then(() => 0, () => 0); A.setLine(`${/^mine/.test(o.kind) ? 'Свой аквариум по ссылке не передать, там откроется большой мир. ' : ''}Ссылка с этими настройками скопирована. Набирать пультом короче: bloodrabbid.github.io/aquarium-play/#tv`); };
  async function load(kind, decor) {
    if (kind === 'mine' || kind === 'mineW') { const g = mine().find((q) => !!q.land === (kind === 'mineW')); if (g) return K.copyMine(g); kind = 'world'; }
    const kp = { kind, size: o.size, decor }; if (kind === 'world') { const m = await import('./demo.js'); return { G: K.settleWorld(E.migrate(JSON.parse(m.DEMO)), kp), keep: kp }; } return { G: K.makeTank(kp, { seed: 1 + Math.floor(R() * 9000), start: A.today() }), keep: kp };
  }
  const hourTo = (g, h) => { g.h += (h - E.hod(g.h) + 24) % 24; };
  async function build() { // показать выбранный мир за панелью
    const key = [o.kind, o.size, o.decor].join(); if (key === built && G().demo) return; built = key; try { const r = await load(o.kind === 'story' ? 'empty' : o.kind, o.decor); if (built !== key) return; keep = r.keep; hourTo(r.G, 15); A.set(r.G); A.tvHour(0, null); A.angle('tank'); A.paint(); A.cam('tank', true); } catch (e) { console.error(e); built = ''; A.setLine('Этот мир не открылся. Попробуй выбрать другой.'); }
  }
  function leave() { clearTimeout(lateT); document.body.classList.remove('tvs'); const k = kept; kept = null; built = ''; keep = null; A.tvHour(null); if (!k) return A.title(); A.set(k.G); A.angle('tank'); A.paint(); A.cam('room', true); if (k.cur === 'title' || k.G.phase === 'shop' || k.G.phase === 'build') return A.title(); A.tank(); setTimeout(() => A.cam('tank'), 80); }

  /* ───────── экран ───────── */
  const el = document.createElement('div'); el.className = 'tvo'; el.innerHTML = '<div class="tvf"></div><div class="tvc"><b></b><span></span></div><div class="tvb"><button data-a="exit">Выйти</button><button data-a="hold">Держать кадр</button><button data-a="next">Дальше</button><button data-a="cap">Подписи</button><button data-a="full">Весь экран</button></div>'; document.body.append(el);
  const fade = el.children[0], cap = el.children[1], bar = el.children[2], canFull = () => document.fullscreenEnabled !== false && !!document.documentElement.requestFullscreen;
  let barT = 0; const showBar = () => { bar.classList.add('on'); el.classList.add('cur'); bar.querySelector('[data-a=hold]').textContent = tv?.hold ? 'Отпустить' : 'Держать кадр'; bar.querySelector('[data-a=full]').hidden = !canFull() || !!document.fullscreenElement; clearTimeout(barT); barT = setTimeout(() => { bar.classList.remove('on'); el.classList.remove('cur'); if (bar.contains(document.activeElement)) document.activeElement.blur(); }, 4200); };
  const act = { exit: () => stop(), hold: () => { tv.hold = !tv.hold; say(tv.hold ? 'Кадр закреплён' : 'Камера снова свободна', '', 3, 1); showBar(); }, next: () => { tv.hold = false; cut(); showBar(); }, cap: () => { o.cap = o.cap ? 0 : 1; A.setOpt('tv', o); say(o.cap ? 'Подписи включены' : 'Подписи выключены', '', 3, 1); }, full: () => full() };
  el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showBar(); }); el.addEventListener('click', (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) return act[a](); bar.classList.contains('on') ? (bar.classList.remove('on'), el.classList.remove('cur')) : showBar(); });
  const full = () => { try { const p = canFull() && !document.fullscreenElement && navigator.userActivation?.isActive !== false && document.documentElement.requestFullscreen({ navigationUI: 'hide' }); p?.catch?.(() => 0); } catch { /* браузер не дал */ } };
  async function awake() { try { if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch { wake = null; } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(); });
  function key(e) { // пульт и клавиатура
    if (!on) { const st = A.current() === 'tv' && { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (st) { e.preventDefault(); walk(st); return true; } return A.current() === 'tv' && (e.key === 'Enter' || e.key === ' ') && document.activeElement?.closest?.('#dock'); }
    const k = e.key, c = e.keyCode; if (k === 'Escape' || k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack' || c === 461 || c === 10009) { e.preventDefault(); stop(); } else if (k === 'ArrowRight' || k === 'MediaTrackNext') act.next(); else if (k === 'Enter' || k === ' ' || k === 'MediaPlayPause') { if (!bar.contains(document.activeElement)) { e.preventDefault(); act.hold(); } } else if (k === 'ArrowUp') tv.uz = Math.min(2, tv.uz * 1.15); else if (k === 'ArrowDown') tv.uz = Math.max(0.6, tv.uz / 1.15); else if (k === 'ArrowLeft') act.cap(); return true;
  }
  function walk([dx, dy]) { const l = [...document.querySelectorAll('#dock button:not(:disabled)')].filter((b) => b.offsetParent), c = document.activeElement, r = l.includes(c) ? c.getBoundingClientRect() : null; if (!r) return document.querySelector('#prim')?.focus(); const x = r.left + r.width / 2, y = r.top + r.height / 2; let b = null, bv = 1e9; for (const q of l) { if (q === c) continue; const s = q.getBoundingClientRect(); if (dx && (s.bottom < r.top + 6 || s.top > r.bottom - 6)) continue; const a = s.left + s.width / 2 - x, d = s.top + s.height / 2 - y, f = a * dx + d * dy, g = Math.abs(dx ? d : a); if (f < 6) continue; const v = f + g * 2.2; if (v < bv) { bv = v; b = q; } } b?.focus(); }

  /* ───────── подписи ───────── */
  let capT = 0, side = 0; function say(t, x = '', sec = 9, force) { if (!force && !o.cap) return; clearTimeout(capT); side ^= 1; cap.className = 'tvc on' + (side ? ' r' : ''); cap.children[0].textContent = t; cap.children[1].textContent = x; capT = setTimeout(() => cap.classList.remove('on'), sec * 1000); }
  const age = (d) => (d > 60 ? N(Math.round(d / 30), 'месяц', 'месяца', 'месяцев') : N(Math.max(1, Math.round(d)), 'день', 'дня', 'дней'));
  function who(id, type) {
    const g = G(); if (type === 'crab') { const c = g.land?.crab.find((q) => q.i === id); return c ? `${c.L < 15 ? 'Крабик' : c.x === 'f' ? 'Крабиха' : 'Краб'}, ${nf(c.L * 0.84)} мм` : 'Микрокраб'; }
    if (type === 'fish') { const f = g.f.find((q) => q.i === id); return f ? E.FISH[f.k].ru.replace(/^./, (c) => c.toUpperCase()) : ''; } if (type === 'snail') { const s = g.sn.find((q) => q.i === id); return s ? { r: 'Катушка', m: 'Мелания', n: 'Неритина', h: 'Хелена' }[s.k] : ''; }
    const s = g.s.find((q) => q.i === id); return s ? `${g.nm?.[id] || (s.k === 'a' ? 'Амано' : s.L < 9 ? 'Малёк' : s.x === 'f' ? 'Самка' : 'Самец')}, ${nf(s.L)} мм, ${age((g.h - s.b) / D)}` : '';
  }
  function crowd() { const g = G(), n = g.s.filter((s) => s.L >= 9).length, j = g.s.length - n, c = g.land ? g.land.crab.filter((q) => q.L >= 15).length : 0; return [n ? N(n, 'креветка', 'креветки', 'креветок') : '', j > 2 ? N(j, 'малёк', 'малька', 'мальков') : '', g.f.length ? N(g.f.length, 'рыба', 'рыбы', 'рыб') : '', c ? N(c, 'краб', 'краба', 'крабов') : ''].filter(Boolean).join(', '); }
  const part = () => { const h = clockH(); return h < 5 ? 'ночь' : h < 11 ? 'утро' : h < 17 ? 'день' : h < 23 ? 'вечер' : 'ночь'; }, clockH = () => (E.hod(G().h) + (tv?.f || 0)) % 24;

  /* ───────── оператор ───────── */
  // кадр: вид, медленное движение от и до, чья подпись. Меняется через короткое затемнение
  const move = (yaw = 0.1, z0 = 1, z1 = 1.1, ex = {}) => { const s = R() < 0.5 ? 1 : -1; return { a: { yaw: -yaw * s, z: z0, x: 0, y: 0, pitch: 0, ...(ex.a || {}) }, b: { yaw: yaw * s, z: z1, x: 0, y: 0, pitch: 0, ...(ex.b || {}) } }; };
  const SHOT = {
    // общий план целиком показывает комнату, поэтому он редкий; чаще камера проходит вдоль стекла, и живое заполняет экран от края до края
    wide: () => { const g = E.geo(G()), land = !!G().land, whole = tv.nWide++ % 3 === 0, up = R() < 0.5 ? 1 : -1, m = whole ? move(0.13, 1.04, land ? 1.34 : 1.24, { b: { y: land ? any([-0.12, 0.06]) * g.H : -0.04 * g.H } }) : land ? move(0.10, span(1.50, 1.56), span(1.58, 1.72), { a: { y: -0.17 * g.H * up }, b: { y: 0.13 * g.H * up } }) : move(0.12, span(1.24, 1.30), span(1.38, 1.48), { a: { y: -0.02 * g.H }, b: { y: -0.08 * g.H } });
      return { dur: land ? (whole ? span(20, 28) : span(38, 50)) : span(34, 48), ...m, go: () => A.cam('tank', true), t: whole ? [`${land ? 'Большой мир' : keep.kind === 'empty' ? 'Вода с бактериями' : 'Аквариум'}, ${part()}`, crowd()] : null }; },
    part: () => { const g = E.geo(G()), s = R() < 0.5 ? 1 : -1, z = span(1.7, 2.3), land = !!G().land, y = land ? any([-0.24, 0.02, 0.18]) * g.H : -0.12 * g.H, w = g.L * (land ? 0.13 : 0.24) * s; return { dur: span(36, 50), a: { yaw: -0.10 * s, z, x: -w, y, pitch: -0.03 }, b: { yaw: 0.10 * s, z: z * 1.06, x: w, y: y + g.H * 0.03, pitch: 0 }, go: () => A.cam('tank', true) }; },
    room: () => ({ dur: span(24, 34), ...move(0.09, 1, 1.2), go: () => A.cam('room', true) }),
    top: () => ({ dur: span(26, 36), ...move(0.22, 1.05, 1.25, G().land ? { a: { pitch: -0.12 }, b: { pitch: 0.06 } } : { a: { pitch: -0.05, y: 2 }, b: { pitch: 0.14, y: 3 } }), go: () => A.cam('surface', true) }),
    sight: (k) => { const l = sc().sights(), f = k ? l.filter((q) => q.k === k) : l.filter((q) => q.k !== tv.sk), s = any(f.length ? f : l); if (!s || (k && !f.length)) return null; return { dur: span(24, 34), ...move(0.14, 0.86, 1.08), go: () => { tv.sk = s.k; sc().gaze(s); } }; },
    pet: (id, type) => { let p = id != null ? { id, type } : star(); if (!p) return null; const big = p.type === 'crab' ? 0.62 : p.type === 'fish' ? 0.6 : 0.68; return { dur: span(28, 44), pet: p, ...move(0.05, big * 0.8, big * 1.12), go: () => { A.focus(p.id, p.type, true); }, t: [who(p.id, p.type), sc().mindOf(p.id, p.type)?.say || ''] }; },
  };
  // кто сейчас занят чем-то заметным
  const LIKE = { groom: 3, crumb: 3.5, table: 3, swim: 1.6, join: 2, bait: 2.4, move: 1.4, hunt: 6, eat: 4, drink: 3, climb: 3.5, brood: 4, guard: 3, forage: 2.6, molt: 4 };
  function star() {
    const g = G(), c = [], add = (id, type, v) => { if (!tv.last.includes(id)) c.push([v * (0.4 + R()), { id, type }]); }, mind = (id, t) => sc().mindOf(id, t);
    const big = g.s.filter((s) => s.L > 11); for (let i = 0; i < 14 && big.length; i++) { const s = any(big), m = mind(s.i, 'shrimp'); if (m) add(s.i, 'shrimp', (LIKE[m.act] || 1) + (s.eg ? 1.6 : 0) + (g.nm?.[s.i] ? 1.5 : 0)); } const kid = g.s.filter((s) => s.L < 9 && s.L > 3); if (kid.length) add(any(kid).i, 'shrimp', 1.3);
    if (g.sn.length) add(any(g.sn).i, 'snail', big.length ? 0.9 : 2.5); for (const f of g.f) add(f.i, 'fish', 1.5);
    for (const q of g.land?.crab || []) if (!(q.hid > g.h)) add(q.i, 'crab', q.L < 15 ? 2.4 : 3.6 + (q.eg ? 1 : 0)); if (g.land?.mini.length) add(any(g.land.mini).i, 'crab', 1.1);
    return c.sort((p, q) => q[0] - p[0])[0]?.[1] || null;
  }
  const W = { auto: { wide: 20, part: 14, room: 6, top: 8, sight: 17, pet: 35 }, near: { wide: 12, part: 6, room: 3, top: 3, sight: 14, pet: 62 }, far: { wide: 46, part: 20, room: 16, top: 18, sight: 0, pet: 0 } };
  function next() { const w = G().land && o.cam === 'auto' ? { ...W.auto, wide: 11, part: 22, top: 11 } : W[o.cam], l = Object.entries(w).filter(([k, v]) => v && (k !== tv.kind || (k === 'pet' && tv.row < 3))); for (let i = 0; i < 6; i++) { let s = R() * l.reduce((a, q) => a + q[1], 0), k = l[0][0]; for (const [q, v] of l) { s -= v; if (s <= 0) { k = q; break; } } const r = SHOT[k](); if (r) return { ...r, k }; } return { ...SHOT.wide(), k: 'wide' }; }
  let cutting = false; function cut(shot, quick) {
    if (!on || cutting) return; cutting = true; const T = tv; T.live = false; clearTimeout(capT); cap.classList.remove('on'); fade.classList.add('on');   // подпись про прежнего жителя уходит вместе с ним
    setTimeout(() => {
      if (tv !== T) { cutting = false; return; } try { let s = shot?.make ? shot.make() : shot; if (s) s.k ||= 'ev'; s ||= next(); T.row = s.k === T.kind ? T.row + 1 : 0; T.kind = s.k; T.shot = s; T.t = 0; T.lost = 0; if (s.pet) { T.last.push(s.pet.id); if (T.last.length > 5) T.last.shift(); } s.go(); apply(0); const c = shot?.say || s.t; T.live = !!s.pet && !shot?.say; if (c && c[0]) setTimeout(() => { if (tv === T && T.shot === s) say(c[0], T.live && s.pet ? sc().mindOf(s.pet.id, s.pet.type)?.say || c[1] : c[1], s.pet ? 14 : 9); }, 1300); } catch (e) { console.error('кадр', e); T.shot = { ...SHOT.wide(), k: 'wide' }; T.t = 0; A.cam('tank', true); }
      cutting = false; setTimeout(() => fade.classList.remove('on'), 160);
    }, quick ? 60 : 850);
  }
  function apply(t) { const c = sc().cine, s = tv.shot, k = soft(Math.min(1, t)) * 0.55 + Math.min(1, t) * 0.45; for (const q of ['yaw', 'z', 'x', 'y', 'pitch']) c[q] = lerp(s.a[q], s.b[q], k); c.z *= tv.uz; if (s.pet) c.y += 0.24 * sc().lens().len; }

  /* ───────── события, на которые стоит посмотреть ───────── */
  function hot(k, wait, say_, make) { const now = performance.now() / 1000; if (o.cam === 'far' && !['light', 'chapter'].includes(k)) return; if (now - (tv.said[k] ?? -1e9) < wait || (tv.ev && tv.ev.k === 'chapter')) return; tv.said[k] = now; tv.ev = { k, at: now, say: say_, make }; }
  function events(list) {
    const g = G(), slow = o.time !== 'h1';
    for (const e of list) {
      if (e.k === 'berried') hot('berried', 240, ['У самки появилась икра', N(e.n || 20, 'икринка', 'икринки', 'икринок') + ' под брюшком'], () => SHOT.pet(e.id, 'shrimp'));
      if (e.k === 'born') { const kid = g.s.filter((s) => s.L < 2.7).at(-1); if (kid) hot('born', 200, [`Вылупились мальки: ${nf(e.n)}`, 'Каждый по два миллиметра и уже умеет щипать налёт.'], () => SHOT.pet(kid.i, 'shrimp')); }
      if (e.k === 'land') { const n = A.worldNote(e, g), kid = g.land.crab.filter((c) => c.L < 15).at(-1); if (n?.t && !n.ask) { if (e.id === 'bloom') hot('bloom', 60, [n.t, n.x], () => SHOT.sight('flower')); if (e.id === 'born' && kid) hot('crablet', 60, [n.t, n.x], () => SHOT.pet(kid.i, 'crab')); if (e.id === 'jump') hot('jump', 60, [n.t, n.x], () => SHOT.sight('green')); } }
    }
    const m = g.s.find((s) => s.mt && g.h - s.mt < 1 && s.L > 12); if (m && slow) hot('moult', 420, ['Линька', `${m.x === 'f' ? 'Самка' : 'Самец'} сбрасывает старый панцирь. Новый ещё мягкий.`], () => SHOT.pet(m.i, 'shrimp'));
    const h = E.hod(g.h), lamp = E.env(g).lampOn; if (slow && tv.lamp != null && lamp !== tv.lamp) hot('light', 60, [lamp ? 'Включилась лампа' : 'Лампа погасла', lamp ? 'Начинается день.' : g.land ? 'Светит луна, крабы выходят из укрытий.' : 'Светит луна, улитки ползут смелее.'], SHOT.wide); tv.lamp = lamp;
    if (h === 19 && !g.land && keep.kind !== 'empty' && (slow || E.dayNo(g) % 6 === 0) && g.s.length) hot('feed', 150, ['Ужин', 'Щепотка корма на вечер. Первыми её находят по запаху.'], () => { setTimeout(() => A.fx('feed', { grams: 0.12 }), 1500); const s = SHOT.part(); s.a.y = -0.1 * E.geo(g).H; s.b.y = -0.26 * E.geo(g).H; s.b.z = 2.4; s.dur = 34; return s; });
  }
  function watchLife() { // раз в пару секунд: не затеял ли кто-нибудь охоту или погоню за крошкой
    const g = G(); if (g.land) for (const c of g.land.crab) { const m = sc().mindOf(c.i, 'crab'); if (m && /мокриц|Крадётся|Поймал/.test(m.say)) { hot('hunt', 170, [who(c.i, 'crab'), m.say], () => SHOT.pet(c.i, 'crab')); return; } }
    const l = g.s.filter((s) => s.L > 12); for (let i = 0; i < 6 && l.length; i++) { const s = any(l), m = sc().mindOf(s.i, 'shrimp'); if (m && /Стащил|Держит крошку/.test(m.say)) { hot('crumb', 200, [who(s.i, 'shrimp'), m.say], () => SHOT.pet(s.i, 'shrimp')); return; } }
  }

  /* ───────── время и главы ───────── */
  function pass(dt) {
    const g = G(); if (o.time === 'clock') { const n = new Date(), h = n.getHours(); tv.f = n.getMinutes() / 60; if (E.hod(g.h) !== h) hours(Math.min(3, (h - E.hod(g.h) + 24) % 24)); return; }
    const dark = o.time !== 'h1' && !E.env(g).lampOn && E.env(g).sunUp < 0.05; tv.f += dt * RATE[o.time] * (dark ? 2.4 : 1); if (tv.f >= 1) { const n = Math.min(4, Math.floor(tv.f)); tv.f %= 1; hours(n); } // ночь идёт быстрее, чтобы экран не стоял тёмным треть времени
  }
  function hours(n) { const g = G(), seen = new Set(tv.shot?.pet ? [tv.shot.pet.id] : []), ev = []; for (let i = 0; i < n; i++) { ev.push(...K.hourOf(g, keep, seen)); if (E.hod(g.h) === 4 && tv.story) chapter(); } A.tvHour(o.time === 'h1' ? 0 : tv.f, o.time === 'h1' ? 16 : null); A.paint(); tv.pt = 0; events(ev); }
  function chapter() {
    const s = tv.story; if (++s.d < STORY[s.i][1]) return; s.d = 0; s.i = (s.i + 1) % STORY.length; const [kind] = STORY[s.i], to = (t, x, f) => { tv.ev = { k: 'chapter', at: performance.now() / 1000, say: [t, x], make: f }; };
    if (kind === 'first') to('Вода созрела', 'Бактерии справляются с аммиаком. Приехали первые десять креветок.', () => { const g = G(); keep.kind = 'first'; g.phase = 'life'; g.stat.stocked = g.h; K.people(g, 10, 0); K.keepDay(g, keep); A.paint(); return SHOT.wide(); });
    else if (kind === 'colony') to('Колония растёт', 'Первые мальки уже взрослые и носят свою икру.', () => { keep.kind = 'colony'; return SHOT.part(); });
    else { const set = kind === 'empty' ? any(['', ...Object.keys(SETS)].filter((k) => k !== s.decor)) : ''; s.decor = set; load(kind, set).then((r) => { hourTo(r.G, E.hod(G().h)); to(kind === 'world' ? 'Переезд в большой мир' : 'Всё сначала', kind === 'world' ? 'Креветки в бухте, над ними берег с цветами и крабами.' : 'Новый аквариум, новая вода. Бактерий пока мало.', () => { keep = r.keep; A.set(r.G); tv.lamp = null; tv.last = []; A.paint(); return SHOT.wide(); }); }).catch((e) => console.error(e)); }
  }

  /* ───────── ход заставки ───────── */
  async function start() {
    if (on || A.busy()) return; clearTimeout(lateT); full(); await build(); if (!G().demo) return; on = true; document.activeElement?.blur?.(); document.body.classList.add('tv'); el.classList.add('on'); fade.classList.add('on'); awake(); tv = { f: 0, t: 0, uz: 1, last: [], said: {}, ev: null, row: 0, nWide: 0, kind: '', shot: null, hold: false, lamp: null, pt: 0, wt: 0, story: o.kind === 'story' ? { i: 0, d: 0, decor: o.decor } : null };
    if (o.time === 'clock') hourTo(G(), new Date().getHours()); else hourTo(G(), 13); A.tvHour(o.time === 'h1' ? 0 : tv.f, o.time === 'h1' ? 16 : null); A.paint(); A.reframe(); const c = sc().cine; c.on = true; c.glide = 2.5; cut({ ...SHOT.wide(), k: 'wide', t: ['', ''] }, true); setTimeout(() => { if (on && !bar.classList.contains('on')) showBar(); }, 1200);
    let last = performance.now(); const T = tv; const loop = (now) => { if (tv !== T) return; requestAnimationFrame(loop); const dt = Math.min(2, (now - last) / 1000); last = now; if (document.hidden) return; frame(dt); }; requestAnimationFrame(loop);
  }
  function frame(dt) {
    pass(dt); tv.pt += dt; if (tv.pt > (o.time === 'clock' ? 60 : 2) && o.time !== 'h1') { tv.pt = 0; A.tvHour(tv.f, null); A.paint(); } if (!tv.shot || cutting) return; tv.t += dt; apply(tv.t / tv.shot.dur); if ((tv.wt += dt) > 2) { tv.wt = 0; watchLife(); if (tv.live && tv.shot.pet && cap.classList.contains('on')) { const m = sc().mindOf(tv.shot.pet.id, tv.shot.pet.type)?.say; if (m && m !== cap.children[1].textContent) cap.children[1].textContent = m; } }
    if (tv.shot.pet) { const l = sc().lens(); tv.lost = !l.ok ? tv.lost + dt * 3 : l.hidden ? tv.lost + dt : 0; if (tv.lost > 5) return tv.hold ? (tv.hold = false, cut()) : cut(); } // житель ушёл за корягу или его больше нет
    if (tv.hold) return; const now = performance.now() / 1000; if (tv.ev && now - tv.ev.at > 75 && tv.ev.k !== 'chapter') tv.ev = null; if (tv.ev && tv.t > (tv.shot.k === 'ev' ? 15 : 7)) { const e = tv.ev; tv.ev = null; return cut({ say: e.say, make: () => e.make() || next() }); } if (tv.t > tv.shot.dur) cut();
  }
  function stop(silent) { if (!on) return; on = false; tv = null; cutting = false; clearTimeout(barT); clearTimeout(capT); document.body.classList.remove('tv'); el.className = 'tvo'; fade.classList.remove('on'); bar.classList.remove('on'); cap.classList.remove('on'); Object.assign(sc().cine, { on: false, glide: 0.7, yaw: 0, pitch: 0, z: 1, x: 0, y: 0 }); try { wake?.release(); if (document.fullscreenElement) document.exitFullscreen()?.catch?.(() => 0); } catch { /* уже вышли */ } wake = null; if (silent) return; A.tvHour(0, null); built = ''; setup(); A.cam('tank', true); A.reframe(); }
  function fromHash() { const m = /^#tv(?:=(.*))?$/.exec(location.hash || ''); if (!m) return false; if (m[1]) { const [kind, size, decor, time, cam, c] = decodeURIComponent(m[1]).split('-'), ok = (k, v) => ROW[k].l().some((x) => String(x[0]) === v); o = { ...def }; for (const [k, v] of [['kind', kind], ['size', size], ['decor', decor], ['time', time], ['cam', cam]]) if (v != null && ok(k, v)) o[k] = v; o.cap = c === '0' ? 0 : 1; } setup(); if (m[1]) start(); else setTimeout(() => document.querySelector('#prim')?.focus(), 60); return true; }

  return { setup, start, stop, key, fromHash, get on() { return on; }, get open() { return !!kept; }, _: { get tv() { return tv; }, get keep() { return keep; }, get o() { return o; }, set o(v) { o = { ...o, ...v }; }, frame, cut, SHOT, events, hours, star, say } };
}
