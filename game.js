// Игра: состояния экрана, действия, сохранения. Физика — в engine.js, картинка — в scene.js.
import * as E from './engine.js';
import * as C from './content.js';
import { sheetHTML, bindSheet } from './sheets.js';
import { createHands, COL } from './hands.js';
import { createSound } from './sound.js';
import { createExtras, setItems } from './extras.js';
import { ITEMS } from './items.js';

const $ = (s, r = document) => r.querySelector(s), snd = createSound();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const nf = (x, d = 0) => Number(x).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−');
export const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
const N = (n, a, b, c) => `${nf(n)}\u00a0${plural(n, a, b, c)}`;
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const dstr = (G, h) => { const d = E.dateAt(G, h); return d.getDate() + ' ' + MON[d.getMonth()]; };
const I = {
  food: '<path d="M7 4h7l2 4v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8zM5 8h11M19 5v.01M20 9v.01M18.500 13v.01"/>', water: '<path d="M12 3.500c3.500 4.200 6 7.300 6 10.500a6 6 0 0 1-12 0c0-3.200 2.500-6.300 6-10.500zM9.500 15a2.600 2.600 0 0 0 2.500 2.500"/>',
  test: '<path d="M8.500 3v13.500a3.500 3.500 0 0 0 7 0V3M7 3h10M8.500 11h7"/>', care: '<path d="M4 20l7-7M10 9l5 5 4.500-4.500a3.500 3.500 0 0 0-5-5zM4 16.500V20h3.500"/>', life: '<path d="M3 12c3-5.500 9.500-6.500 13.500-2L21 6.500v11L16.500 14c-4 4.500-10.500 3.500-13.500-2zM7.500 11v.01M11 9.500c1 1.500 1 3.500 0 5"/>',
  eye: '<path d="M2.500 12c2.600-4.300 5.800-6.500 9.500-6.500s6.900 2.200 9.500 6.500c-2.600 4.300-5.800 6.500-9.500 6.500S5.100 16.300 2.500 12zM12 9.200a2.800 2.800 0 1 0 0 5.600 2.800 2.800 0 0 0 0-5.600"/>', son: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11"/>', soff: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  decor: '<path d="M4 20h16M6 20V11l4-3.500 4 3.500v9M14 20v-6h4.500v6M10 20v-4"/>', back: '<path d="M15 5l-7 7 7 7"/>', help: '<path d="M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 17.500v.01"/>',
};
const ico = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;

/* ───────── состояние ───────── */
export let G = null; let scene = null, busy = false, stride = 1, notes = [], sheetOn = null, cloud = null, opts = { exact: false, sound: true }, viewName = 'room', bagUI = null, worksOn = false, showV = null, pend = null, hourLock = null, resumeFn = null;
const LS = 'akvarepet:'; const store = { get(k) { try { return JSON.parse(localStorage.getItem(LS + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } }, del(k) { try { localStorage.removeItem(LS + k); } catch { /* нет */ } } };
Object.assign(opts, store.get('opts') || {});
export const setOpt = (k, v) => { opts[k] = v; store.set('opts', opts); hud(); }; export const getOpt = (k) => opts[k];
let cps = store.get('cps') || [];
export const checkpoints = () => cps;
function checkpoint(label) { if (!G) return; cps = cps.filter((c) => c.label !== label); cps.push({ label, h: G.h, seed: G.seed, G: JSON.stringify(G) }); if (cps.length > 9) cps.splice(1, 1); store.set('cps', cps); cloud?.put('cps', { json: JSON.stringify(cps.map((c) => ({ ...c, G: c === cps.at(-1) || cps.length < 5 ? c.G : c.G }))).slice(0, 900000) }); }
export function loadCheckpoint(i) { const c = cps[i]; if (!c) return; extras.leave(); G = E.migrate(JSON.parse(c.G)); goalsSeen(); notes = []; pend = null; closeSheet(); save(); go(G.ui || { s: 'tank' }); say(`Вернулись: ${c.label.toLowerCase()}, ${dstr(G)}. Всё, что было потом, можно прожить иначе.`); }
let saveT = 0;
export function save(force) { if (!G) return; const nt = pend ? [pend, ...notes] : notes; if (nt.length) G.nt = nt; else delete G.nt; G.savedAt = Date.now(); store.set('save', G); const now = Date.now(); if (cloud && (force || now - saveT > 25000)) { saveT = now; cloud.put('save', { at: G.savedAt, json: JSON.stringify(G) }); } }
async function initCloud() { // тот же аккаунт на телефоне и компьютере видит одну попытку
  try { const u = window.claude?.use; if (!u) return; const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]); if (!db || !user) return; const id = await user.id(); if (!id) return; const col = 'data/users/' + id, q = {};
    cloud = { put(k, v) { q[k] = v; if (q['_' + k]) return; q['_' + k] = 1; (async () => { while (q[k]) { const x = q[k]; q[k] = null; try { await db.doc(col + '/' + k).set(x); } catch { break; } } q['_' + k] = 0; })(); } };
    const s = await db.doc(col + '/save').get(); if (s.exists) { const d = s.data(), mine = store.get('save'); if (d.json && d.at > (mine?.savedAt || 0) + 2000) { store.set('save', JSON.parse(d.json)); if (current === 'title') title(); } }
    if (!cps.length) { const c = await db.doc(col + '/cps').get(); if (c.exists && c.data().json) { try { cps = JSON.parse(c.data().json); store.set('cps', cps); } catch { /* обрезано */ } } }
  } catch { cloud = null; } }

/* ───────── что видно в сцене ───────── */
function view() {
  const e = E.env(G), g = E.geo(G), c = G.cfg, b = G.b, w = G.w, p = E.plantFrac(G), V = showV ?? G.V, wetNow = V > 0.5, alive = G.s.slice(0, 220), planned = G.phase === 'shop' || G.phase === 'build';
  const hour = hourLock ?? E.hod(G.h), prev = c.plants === 'none' ? 0 : c.plants === 'few' ? 0.2 : 0.38;
  const st = { tank: { L: g.L, H: g.H, W: g.W, water: wetNow ? Math.min(1, V / g.full) : 0, lid: c.lid, soil: c.soil, soilDepth: g.depth },
    hard: { wood: c.wood, stone: c.stone, cave: c.cave, leaves: c.leaves > 0.02 ? 1 : 0, leafEat: Math.max(0, Math.min(1, 1 - (c.leaves - 0.22) / 0.78)), items: c.items || [], slope: c.slope || 'back', bush: c.bush || 'sides', bg: c.bg || 'none' }, gear: { filter: c.filter, filterOn: wetNow && (e.power || G.batt > G.h) && !G.broken && c.filter !== 'none', clog: b.clog, heater: !!c.heater, heaterOn: !!G.heatOn, lamp: c.lamp, tone: c.tone, moon: c.moon, lampOn: planned ? true : hourLock === 1 ? false : (hourLock != null ? e.power : e.lampOn), thermometer: true },
    plants: planned ? { moss: prev, stems: prev, floats: prev * 0.5, anubias: prev, health: 0.9 } : { moss: vis(p.moss, 0.6), stems: vis(p.stems, 0.72), floats: vis(p.floats, 0.9), anubias: vis(p.anub, 0.6), health: G.p.health },
    water: { milky: Math.max(0, Math.min(1, (b.het - 0.2) / 1.2)), green: Math.min(1, b.gw * 1.2), tannin: Math.min(1, w.tann * 1.5), dust: Math.min(1, b.dust) * (extras.clear() ? 0.1 : 1), film: b.film, temp: w.T },
    growth: { algae: Math.min(1, Math.pow(b.alg / (g.side * 9 + 1.5), 0.7)), biofilm: Math.min(1, b.bio / 2), mulm: Math.min(1, b.mulmN / 140), snailEggs: G.sn.length > 20 ? 0.4 : 0 },
    place: c.place, time: { hour: planned ? 16 : hour, daylight: planned ? 0.75 : hourLock === 1 ? 0 : hourLock != null ? 0.3 : e.sunUp, winter: e.winter },
    shrimp: [], snails: G.sn.slice(0, 60).map((s) => ({ id: s.i, kind: { r: 'ramshorn', m: 'melania', n: 'nerite' }[s.k], mm: s.L })), fish: G.f.map((f) => ({ id: f.i, kind: f.k, mm: f.L, hungry: Math.max(0, Math.min(1, 1 - f.e)), state: 'ok' })),
    exuvia: Math.min(6, G.ex.length), food: Math.min(1, b.foodN / 25), stress: 0, cat: 'none', bucket: { visible: viewName === 'bucket', litres: bucketUI?.litres ?? 9, cloudy: bucketUI?.cloudy ?? 0, steam: bucketUI?.steam ?? false }, bag: { visible: !!bagUI, stage: bagUI?.stage || 'home', level: bagUI?.level ?? 0.3, shrimp: bagUI?.shrimp ?? 0, rate: bagUI?.rate ?? 0, floating: bagUI?.stage === 'float', dripping: bagUI?.stage === 'drip' },
    mating: { on: !!(G.mate && G.h - G.mate.h < 20), female: G.mate && G.h - G.mate.h < 20 ? G.mate.id : null }, hunted: (G.eaten || []).filter((x) => x.by && G.h - x.h < 12).slice(-3).map((x) => ({ id: x.i, mm: x.L, by: x.by })),
    finds: G.fin && wetNow && !planned ? { cyclops: G.fin.cyclops, worms: G.fin.worms > 0.25 ? G.fin.worms : 0, plan: b.pl > 0.12 || (b.pl > 0.02 && hourLock === 1) ? Math.min(1, 0.3 + b.pl * 1.5) : 0, hydra: G.fin.hydra, fuzz: G.fin.fuzz, cyano: G.fin.cyano > 0.12 ? G.fin.cyano : 0, scuta: G.fin.scuta > 0.1 ? G.fin.scuta : 0, vorti: G.fin.vorti > 0.15 ? G.fin.vorti : 0, ellob: G.fin.ellob > 0.08 ? G.fin.ellob : 0, veg: G.veg && G.h - G.veg < 24 ? 1 : 0 } : {},
    siphon: { on: !!hands?.tool() }, vial: hands?.vial() || { on: false, fill: 0.5, colour: '#eef3f1', drops: 0, shake: false } };
  let strain = 0; const tox = E.exact(G); if (wetNow) strain = Math.min(1, Math.max(0, (w.no2 - 0.5) / 2) + Math.max(0, w.clm - 0.05) * 3 + Math.max(0, w.ins - 0.03) * 2 + (w.o2 < 3 ? 0.8 : 0) + Math.max(0, tox.nh3 - 0.12) * 2 + Math.max(0, (w.cu - 25) / 80)); st.stress = strain;
  for (const s of alive) { const near = s.th - s.H < 0.02 && s.L > 8 && strain > 0.2; st.shrimp.push({ id: s.i, mm: s.L, sex: s.x, berried: s.eg || 0, saddle: s.ov > 0.7 && !s.eg && s.x === 'f', state: near ? 'dying' : s.mt && G.h - s.mt < 4 && s.L > 9 ? 'moulting' : strain > 0.55 || s.sh > 2.4 ? 'stressed' : 'ok', red: s.blue ? 0.88 * Math.min(1, (s.L - 3) / 13) + 0.1 : s.wild ? 0.6 * Math.min(1, (s.L - 3) / 13) + 0.1 : Math.max(0.12, Math.min(1, s.red * (c.bg === 'black' ? 1.1 : 1)) * Math.min(1, (s.L - 3) / 13) * (0.65 + 0.35 * s.e)), hue: s.hue, tint: s.blue ? 'blue' : s.wild ? 'wild' : null, kind: s.k === 'a' ? 'amano' : undefined }); }
  for (const d of G.dead) if (G.h - d.h < 26) { if (E.FISH[d.k]) st.fish.push({ id: d.i, kind: d.k, mm: d.L, hungry: 0.5, state: 'dead' }); else st.shrimp.push({ id: d.i, mm: d.L, sex: d.x, berried: 0, saddle: false, state: 'dead', red: 0.5, hue: 0, kind: d.k === 'a' ? 'amano' : undefined }); }
  const dn = E.dayNo(G), r = E.hash(G.seed, dn, 501); if (!planned && wetNow) st.cat = catNow ?? (r < 0.22 ? 'near' : r < 0.3 && c.lid ? 'lid' : r < 0.42 ? 'sleep' : 'none');
  st.scale = G.phase === 'shop' && G.ui?.i === 0 && $('#logo').hidden; if (st.scale) st.cat = 'near'; // выбор объёма: кот и телефон рядом для масштаба
  if (st.cat === 'lid' && (worksOn || viewName === 'surface')) st.cat = 'near'; if (bagUI) st.cat = 'none'; catShown = st.cat; // пока с водой работают, на крышке лежать нельзя
  return st;
}
const vis = (x, k) => Math.min(1.5, Math.pow(Math.max(0, x), k)); // доля от «заросло» → густота в сцене
let catNow = null, catShown = 'none', bucketUI = null, focusId = null, focusType = 'shrimp', hands = null, angle = 'tank';
const works = (v) => { worksOn = v; paint(); };
const paint = () => { try { scene?.update(view()); } catch (e) { console.error('scene.update', e); } };
const cam = (n, inst) => { if (viewName === 'close' && n !== 'close') { focusId = null; scene?.focus?.(null); } if (n !== viewName || inst) { viewName = n; scene?.setView(n, inst); } if (n === 'close' && focusId != null) scene?.focus?.(focusId, focusType); };
const sfx = (n, x) => snd.play(n, x);
const fx = (n, p) => { try { return scene?.effect(n, p) || Promise.resolve(); } catch { return Promise.resolve(); } };

/* ───────── шапка ───────── */
function hud() {
  const vb = $('#viewBtn'), sb = $('#sndBtn'); vb.hidden = current !== 'tank' || !scene; sb.innerHTML = ico(opts.sound ? 'son' : 'soff'); sb.setAttribute('aria-pressed', !!opts.sound);
  const el = $('#hud'), xr = $('#xray'); if (!G || current === 'title') { el.innerHTML = ''; xr.innerHTML = ''; return; }
  if (G.phase === 'shop' || G.phase === 'build') { el.innerHTML = `<b>${G.phase === 'shop' ? 'Покупка' : 'Сборка'}</b><span>${dstr(G)}</span>`; xr.innerHTML = ''; return; }
  const n = G.s.filter((s) => s.L >= 9).length, j = G.s.length - n, d = E.dayNo(G) - (G.fillDay || 0);
  el.innerHTML = `<b>${G.V > 0.5 ? 'День ' + d : 'Вода'}</b><span>${dstr(G)}${G.V > 0.5 ? `, вода ${nf(G.w.T, 1)} °C` : ', аквариум ещё сухой'}</span>${G.stat.stocked != null ? `<span>${N(n, 'креветка', 'креветки', 'креветок')}${j ? `, ${N(j, 'малёк', 'малька', 'мальков')}` : ''}</span>` : ''}`;
  if (opts.exact) { const x = E.exact(G); xr.innerHTML = [['NH₄', x.nh4, 2], ['NO₂', x.no2, 2], ['NO₃', x.no3, 0], ['GH', x.gh, 1], ['KH', x.kh, 1], ['pH', x.ph, 1], ['O₂', x.o2, 1], ['Хлорамин', x.cl, 2, x.cl > 0.01], ['Медь, мкг', x.cu * 1000, 0, x.cu > 0.008], ['Яд, мкг', G.w.ins, 2, G.w.ins > 0.01]].filter((r) => r[3] !== false).map((r) => `<span>${r[0]} ${nf(r[1], r[2])}</span>`).join(''); xr.style.top = `calc(var(--sat) + ${G.stat.stocked != null ? 84 : 62}px)`; } else xr.innerHTML = '';
}

/* ───────── док ───────── */
let current = 'title', enter = null, esc_ = null, dk = {};
function dock(o) { // {id, title, aux, line, body, prim:[text, fn, disabled], sec:[[html, fn, aria]], back, hint}
  current = o.id; dk = o; const d = $('#dock'); const sec = (o.sec || []).filter(Boolean);
  d.innerHTML = `<div class="in">${o.title ? `<div class="ttl"><h2>${esc(o.title)}</h2>${o.aux ? `<span class="aux">${esc(o.aux)}</span>` : ''}</div>` : ''}${o.line != null ? `<p class="line${o.short ? ' s' : ''}" id="line" data-ui="line">${esc(o.line)}</p>` : ''}<div id="bd"></div>
  <div class="acts">${o.back ? `<button class="sec" data-a="back" aria-label="Назад">${ico('back')}</button>` : ''}${o.hint ? `<button class="sec" data-a="hint" aria-label="Что говорит план">${ico('help')}</button>` : ''}${sec.map((s, i) => `<button class="sec${s[3] || ''}" data-a="s${i}"${s[2] ? ` aria-label="${esc(s[2])}"` : ''}>${s[0]}</button>`).join('')}${o.prim ? `<button class="prim" id="prim" data-ui="primary" data-a="prim"${o.prim[2] ? ' disabled' : ''}>${esc(o.prim[0])}</button>` : ''}</div></div>`;
  if (o.body) $('#bd', d).append(...[].concat(o.body)); else $('#bd', d).remove();
  d.onclick = (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (!a || busy) return; if (a === 'prim') { if (!$('#prim').disabled) o.prim[1](); } else if (a === 'back') o.back(); else if (a === 'hint') { const l = $('#line'); if (l) { l.textContent = l.dataset.h ? l.dataset.h : o.hint; l.dataset.h = l.dataset.h ? '' : l.dataset.h0 || o.line; } } else sec[+a.slice(1)][1](); };
  const l = $('#line'); if (l) l.dataset.h0 = o.line; enter = o.prim && !o.prim[2] ? o.prim[1] : null; esc_ = o.back || null; hud(); frame();
}
const setLine = (t) => { const l = $('#line'); if (l) { l.textContent = t; l.dataset.h = ''; l.dataset.h0 = t; } };
const setPrim = (t, off) => { const p = $('#prim'); if (p) { p.textContent = t; p.disabled = !!off; } };
function choices(list, sel, on, cls = '') { // [{v, n, s}] — одна группа вариантов
  const box = document.createElement('div'); box.className = 'chs ' + (cls || (list.length === 1 ? 'one' : list.length === 3 && list.every((o) => o.n.length < 13) ? 'three' : '')); box.dataset.ui = 'choices'; box.setAttribute('role', 'radiogroup');
  box.innerHTML = list.map((o, i) => `<button class="ch" role="radio" data-i="${i}" aria-checked="${o.v === sel}">${esc(o.n)}${o.s ? `<small>${esc(o.s)}</small>` : ''}</button>`).join('');
  box.onclick = (e) => { const b = e.target.closest('.ch'); if (!b || busy) return; e.stopPropagation(); for (const x of box.children) x.setAttribute('aria-checked', x === b); on(list[+b.dataset.i]); }; return box;
}
function stepper(val, { min, max, step, fmt, sub }, on, small) { const box = document.createElement('div'); box.className = 'stp' + (small ? ' sm' : ''); const draw = () => { box.children[1].innerHTML = esc(fmt(val)) + (sub ? `<small>${esc(sub(val))}</small>` : ''); }; box.innerHTML = `<button aria-label="Меньше">−</button><output></output><button aria-label="Больше">+</button>`; draw(); const mv = (d) => { val = Math.min(max, Math.max(min, Math.round((val + d * step) / step) * step)); draw(); on(val); }; hold(box.children[0], () => mv(-1)); hold(box.children[2], () => mv(1)); return box; }
function hold(b, fn) { let t; const stop = () => clearTimeout(t); b.addEventListener('pointerdown', (e) => { e.stopPropagation(); fn(); let dt = 380; const rep = () => { fn(); dt = Math.max(60, dt * 0.8); t = setTimeout(rep, dt); }; t = setTimeout(rep, dt); }); for (const x of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(x, stop); b.addEventListener('click', (e) => { e.stopPropagation(); if (e.detail === 0) fn(); }); }
function frame() { requestAnimationFrame(() => { const s = $('#stage').getBoundingClientRect(), land = innerWidth > innerHeight; scene?.setFrame({ top: current === 'title' ? Math.round(s.height * (land ? 0.3 : 0.27)) : land ? 40 : 58, left: 0, right: land ? $('#dock').offsetWidth + 24 : 0, bottom: land ? 0 : 20 }); }); }

/* ───────── экраны ───────── */
const mark = (o) => { G.ui = o; save(); };
export function go(u) { const m = { shop: () => shop(u.i || 0), build: () => build(u.i || 0), fill: () => bucket('fill'), tank: () => tank(), stock: () => tank() }; paint(); (m[u.s] || tank)(); }

function title() {
  hands?.cancel(); extras.leave(); let s = store.get('save'); try { if (s) { E.migrate(s); } } catch { s = null; } $('#logo').hidden = false; G = s || preview(); notes = s?.nt ? [...s.nt] : []; pend = null; if (s) goalsSeen(); worksOn = false; angle = 'tank'; hourLock = 18; cam('room', true); paint();
  const has = !!s; dock({ id: 'title', line: has ? `Попытка № ${s.seed}: ${s.phase === 'shop' || s.phase === 'build' ? 'идёт сборка' : 'день ' + (E.dayNo(s) - (s.fillDay || 0)) + ', ' + dstr(s)}. Можно продолжить или начать заново.` : 'Купить, собрать, приготовить воду, дождаться бактерий и заселить вишен. Всё по дням и с настоящей химией.',
    prim: [has ? 'Продолжить' : 'Начать с покупки', () => { $('#logo').hidden = true; hourLock = null; if (has) go(G.ui || { s: 'tank' }); else fresh(); }], sec: [has ? ['Заново', () => (s.phase === 'shop' ? startNew() : sureNew(s)), '', ' w'] : ['Набор из плана', () => { $('#logo').hidden = true; hourLock = null; fresh(true); }, '', ' w']] });
}
const startNew = () => { $('#logo').hidden = true; hourLock = null; fresh(); };
function sureNew(s) { dock({ id: 'title', title: 'Начать заново?', line: `Попытка № ${s.seed} сотрётся вместе с точками возврата: ${s.phase === 'build' ? 'сборка' : N(E.dayNo(s) - (s.fillDay || 0), 'день', 'дня', 'дней')}${s.s.length ? ', ' + N(s.s.length, 'креветка', 'креветки', 'креветок') : ''}. Вернуть её будет нельзя.`, prim: ['Оставить', title], sec: [['Стереть', startNew, '', ' w']] }); }
function preview() { // живой аквариум за меню: полгода жизни по плану, посчитанные моделью упрощённо
  const g = E.newGame({ seed: 7, start: today() }); g.phase = 'life'; E.setup(g); E.pour(g, E.mixWater(g, { litres: E.geo(g).full, ml: 0.66, g: 4, warm: true })); g.b.dust = 0; Object.assign(g.p, { moss: 5, stems: 6, floats: 1.6, anub: 3.6, health: 1, melt: 0 }); g.b.alg = 0.25; g.b.bio = 1.2; g.cfg.stone = 'dragon'; g.h = 8;
  for (let i = 0; i < 26; i++) { const s = E.addShrimp(g, { L: i < 14 ? 17 + (i * 37 % 10) : 4 + (i * 13 % 8) }); if (i % 5 === 0 && s.x === 'f') s.eg = 0.4; s.e = 1; s.red = 0.9; } for (let i = 0; i < 5; i++) E.addSnail(g, i < 4 ? 'r' : 'n'); for (let i = 0; i < 4; i++) E.addFish(g, 'oto', { e: 1 }); g.stat.stocked = null; return g; }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function fresh(plan, seed) {
  extras.leave();
  closeSheet(); G = E.newGame({ seed: seed || 1000 + Math.floor(Math.random() * 9000), start: today() }); G.buy = {}; notes = []; pend = null; cps = []; store.del('cps'); bagUI = null; stride = 1; angle = 'tank'; worksOn = false; $('#logo').hidden = true; hourLock = null;
  if (plan) for (const s of C.SHOP) G.buy[s.key] = s.plan; G.cfg.plan = !!plan; applyBuy(); G.phase = 'shop'; if (plan) { check(); } else shop(0);
}
function applyBuy() { const b = Object.fromEntries(C.SHOP.map((s) => [s.key, G.buy[s.key] ?? s.plan])), c = G.cfg; c.tank = b.tank; c.place = b.place; c.lid = b.lid; c.filter = b.filter === 'internalS' ? 'internal' : b.filter; c.sponge = b.filter !== 'internal'; c.soil = b.soil; c.soilDepth = b.soil === 'none' ? 0 : c.soilDepth || 3; c.wood = b.decor === 'leaves' || b.decor === 'dragon'; c.stone = b.decor === 'dragon' ? 'dragon' : b.decor === 'lime' ? 'lime' : 'none'; c.cave = b.decor === 'cave'; const wd = String(b.decor).startsWith('set:'); c.items = wd ? setItems(b.decor.slice(4)) : []; c.leaves = b.decor === 'leaves' || wd ? 1 : 0; c.plants = b.plants === 'vitro' || b.plants === 'store' ? 'many' : b.plants; c.plantSrc = b.plants === 'store' ? 'store' : 'vitro'; c.heater = b.heater; c.cond = b.cond; c.mineral = b.mineral; const t = (a) => (b.tests === 'full' || (b.tests === 'mini' && (a === 'no2' || a === 'gh')) ? 1 : 0); c.tests = { nh4: t('nh4'), no2: t('no2'), no3: t('no3'), gh: t('gh'), kh: t('kh'), ph: t('ph') }; }
export const total = (g = G) => C.EXTRA.p + C.SHOP.reduce((a, s) => a + (s.opts.find((o) => o.v === g.buy?.[s.key])?.p || 0), 0);
const rub = (p) => (p ? nf(p) + ' ₽' : 'бесплатно');
function shop(i) {
  const s = C.SHOP[i]; mark({ s: 'shop', i }); cam(i < 3 ? 'room' : 'tank'); paint(); const cur = s.opts.find((o) => o.v === G.buy[s.key]), lab = () => `Дальше, ${nf(total())} ₽`;
  dock({ id: 'shop', title: s.t, aux: `${i + 1} из ${C.SHOP.length}`, line: cur ? cur.d : s.q, hint: s.hint, back: i ? () => shop(i - 1) : title,
    body: choices(s.opts.filter((o) => !o.w || o === cur).map((o) => ({ v: o.v, n: o.n, s: rub(o.p) })), cur?.v, (o) => { G.buy[s.key] = o.v; applyBuy(); paint(); setLine(s.opts.find((x) => x.v === o.v).d); setPrim(lab()); enter = nx; save(); }), sec: s.key === 'decor' ? [['Миры', () => sheet('worlds'), 'Готовые миры: город, корабль, сад, лес, деревня']] : [], prim: [cur ? lab() : 'Выбрать', nx, !cur] });
  function nx() { if (G.buy[s.key] === undefined) return; i + 1 < C.SHOP.length ? shop(i + 1) : check(); }
}
function check() { mark({ s: 'shop', i: C.SHOP.length - 1 }); cam('room'); paint(); const g = E.geo(G); dock({ id: 'check', title: 'Чек', aux: nf(total()) + ' ₽', line: `С водой и грунтом получится около ${nf(g.weight)} кг, чистой воды ${nf(g.full)} л. Креветок покупают позже, когда вода созреет.`, back: () => shop(C.SHOP.length - 1), sec: [['Список', () => sheet('receipt')]], prim: ['Купить и везти домой', () => { G.cost.gear = total(); E.spend(G, 'setup', 120); G.phase = 'build'; log('Куплено оборудование на ' + nf(total()) + ' ₽'); checkpoint('После покупки'); build(0); }] }); }
function build(i) {
  const list = C.BUILD.filter((b) => !b.skip || !b.skip(G.cfg)), s = list[i]; if (!s) { E.spend(G, 'setup', 40); E.setup(G); G.phase = 'fill'; mark({ s: 'fill' }); return bucket('fill'); }
  mark({ s: 'build', i }); cam(s.key === 'level' || s.key === 'loop' ? 'room' : 'tank'); paint(); G.done ||= {}; let v = G.done[s.key]; const cur = s.opts.find((o) => o.v === v), fin = () => { if (v === undefined) return; E.spend(G, 'setup', s.opts.find((o) => o.v === v).m); build(i + 1); };
  dock({ id: 'build', title: s.t, aux: `${i + 1} из ${list.length}`, line: cur ? cur.d : s.q, hint: s.hint, back: i ? () => build(i - 1) : null, body: choices(s.opts.map((o) => ({ v: o.v, n: o.n, s: o.m + ' мин' })), v, (o) => { v = o.v; G.done[s.key] = v; G.cfg[s.key] = v; paint(); setLine(s.opts.find((x) => x.v === v).d); setPrim('Готово'); enter = fin; }), prim: [cur ? 'Готово' : 'Выбрать', fin, !cur] });
}

/* ведро: вода → кондиционер → минералы → проверка → залить */
function bucket(purpose, st) {
  const fill = purpose === 'fill', c = G.cfg, cond = E.CONDITIONERS[c.cond], min = E.MINERALS[c.mineral], old = G.recipe; st = st || { i: 0, src: old?.srcUI, dose: 0, g: old ? old.gPerL * 10 : 0, rest: old?.restH ?? 12 };
  if (old && st.i === 0 && !st.touched) { st.dose = c.cond === 'prime' ? Math.round(old.mlPerL * 200) : old.mlPerL * 10; st.touched = 1; }
  const t = E.tap(G), mlOf = (d) => (c.cond === 'prime' ? d * 0.05 : d), cur = () => ({ src: st.src === 'hot' ? 'hot' : 'cold', srcUI: st.src, restH: st.src === 'aged' ? 48 : st.src === 'hot' ? 12 : st.rest, mlPerL: mlOf(st.dose) / 10, gPerL: st.g / 10 });
  const water = () => E.mixWater(G, { ...cur(), litres: 10, ml: mlOf(st.dose), g: st.g }); bucketUI = { litres: 9.5, cloudy: st.i > 2 && st.g ? 0.25 : 0, steam: st.src === 'hot' && st.i < 1 }; cam('bucket'); paint();
  const steps = ['src']; if (cond.mlPerL) steps.push('cond'); if (min.gh) steps.push('min'); steps.push('chk'); if (fill) steps.push('pour'); const k = steps[st.i], next = () => { st.i++; bucket(purpose, st); }, back = st.i ? () => { st.i--; bucket(purpose, st); } : fill ? null : () => { bucketUI = null; tank(); }, aux = fill ? `на ${nf(E.geo(G).full)} л` : 'на 10 л';
  if (k === 'src') { const S = C.SRC, d = (v) => S.opts.find((o) => o.v === v).d.replace('{T}', nf(t.T)); return dock({ id: 'bucket', title: S.t, aux, line: st.src ? d(st.src) : 'Кран на кухне, ведро на 10 литров.', hint: S.hint, back, body: choices(S.opts.map((o) => ({ v: o.v, n: o.n })), st.src, (o) => { st.src = o.v; bucketUI.steam = o.v === 'hot'; paint(); setLine(d(o.v)); setPrim('Набрать ведро'); enter = next; }, 'three'), sec: anyTest() ? [['Тест крана', () => tapTest(() => bucket(purpose, st))]] : [], prim: [st.src ? 'Набрать ведро' : 'Выбрать', next, !st.src] }); }
  if (k === 'cond') { const pr = c.cond === 'prime'; return dock({ id: 'bucket', title: cond.name, aux: 'на ведро 10 л', line: `На этикетке: ${cond.label}.${pr ? ' В одной капле 0,05 мл.' : ''} Сколько налить на ведро?`, short: 1, hint: pr ? 'План: дозу брать с этикетки. 10 литров — это четверть миллилитра, то есть 5 капель.' : 'План: дозу брать с этикетки. На 10 литров — 5 мл.', back, body: stepper(st.dose, { min: 0, max: pr ? 40 : 20, step: 1, fmt: (v) => (pr ? N(v, 'капля', 'капли', 'капель') : nf(v) + ' мл'), sub: (v) => (pr ? nf(v * 0.05, 2) + ' мл' : v ? 'колпачками' : 'не наливать') }, (v) => { st.dose = v; }), prim: ['Добавить', () => { fx('drop', { colour: '#8fd0ff' }); next(); }] }); }
  if (k === 'min') { const got = G.tapSeen?.gh; return dock({ id: 'bucket', title: 'Минералы', aux: 'на ведро 10 л', line: `${min.label}. Вишням нужно GH 6–8.${got ? ` В кране намерено GH ${got}.` : ''}`, short: 1, hint: `План: поднять GH до 6–8. В кране сейчас около ${nf(t.gh, 1)}, значит нужно добавить примерно ${nf(7 - t.gh, 1)}.`, back, body: stepper(st.g, { min: 0, max: 8, step: 0.25, fmt: (v) => nf(v, 2) + ' г', sub: (v) => `это +${nf(v * 0.1 * min.gh, 1)} GH${min.kh > 2 ? ` и +${nf(v * 0.1 * min.kh, 1)} KH` : ''}` }, (v) => { st.g = v; }), prim: ['Всыпать и размешать', next] }); }
  if (k === 'chk') { const w = water(), tests = ['gh', 'kh', 'ph'].filter((x) => c.tests[x]); let shown = false; const done = () => { G.recipe = cur(); if (fill) next(); else { bucketUI = null; log(`Новый рецепт воды: ${recipeText()}`); tank(); say(`Рецепт записан: ${recipeText()}. По нему пойдут все подмены.`); } };
    return dock({ id: 'bucket', title: 'Вода готова?', aux: nf(w.T) + ' °C', line: `${recipeText(cur())}. Постояла ${cur().restH >= 48 ? 'двое суток' : 'ночь'}, согрелась до комнатной.`, back, sec: tests.length ? [['Проверить', () => { if (shown) return; shown = true; for (const x of tests) E.spend(G, 'test', 4); const r = {}; for (const x of tests) r[x] = E.readTest(G, x, w, G.h + 7); const b = card(r); $('#line').after(b); $('#line').remove(); fx('drop', { colour: '#e8c34a' }); frame(); }]] : [], prim: [fill ? 'Заливать' : 'Записать рецепт', done] }); }
  if (k === 'pour') { let v; const P = C.POUR, pr = () => v !== undefined && fillUp(v); cam('tank'); return dock({ id: 'pour', title: P.t, aux: `${N(Math.ceil(E.geo(G).full / 10), 'ведро', 'ведра', 'вёдер')}`, line: 'Аквариум собран и стоит сухой.', hint: P.hint, back, body: choices(P.opts.map((o) => ({ v: o.v, n: o.n, s: o.m + ' мин' })), v, (o) => { v = o.v; setLine(P.opts.find((x) => x.v === v).d); setPrim('Залить'); enter = pr; }), prim: ['Выбрать', pr, true] }); }
}
export const recipeText = (r = G.recipe) => { if (!r) return 'рецепта ещё нет'; const p = [r.srcUI === 'hot' ? 'горячая вода' : r.srcUI === 'aged' ? 'отстоянная вода' : 'холодная вода']; if (G.cfg.cond !== 'none') p.push(G.cfg.cond === 'prime' ? N(Math.round(r.mlPerL * 200), 'капля', 'капли', 'капель') + ' Prime' : nf(r.mlPerL * 10) + ' мл AquaSafe'); if (G.cfg.mineral !== 'none') p.push(nf(r.gPerL * 10, 2) + ' г минералов'); return p.join(', ').replace(/^./, (x) => x.toUpperCase()); };
const anyTest = () => ['gh', 'kh', 'ph'].some((k) => G.cfg.tests[k]);
function tapTest(back) { const ks = ['gh', 'kh', 'ph'].filter((k) => G.cfg.tests[k]), w = E.tap(G), r = {}; for (const k of ks) { r[k] = E.readTest(G, k, w, G.h + 3); E.spend(G, 'test', 4); } G.tapSeen = r; log('Вода из крана: ' + Object.entries(r).map(([k, v]) => k.toUpperCase().replace('PH', 'pH') + ' ' + nf(v, k === 'ph' ? 1 : 0)).join(', ')); dock({ id: 'tap', title: 'Вода из крана', aux: dstr(G), body: card(r), prim: ['Понятно', back] }); }
async function fillUp(gentle) {
  busy = true; worksOn = true; G.cfg.gentle = gentle; const g = E.geo(G), r = G.recipe; if (!gentle) { G.b.dust = Math.min(1, G.b.dust + 0.35); G.p.stems *= 0.7; G.b.mulmN += 10; } E.spend(G, 'water', (gentle ? 15 : 4) + 8 * Math.ceil(g.full / 10)); G.cost.run += r.mlPerL * g.full * (G.cfg.cond === 'prime' ? 10 : 5) + r.gPerL * g.full * 15;
  const w = E.mixWater(G, { ...r, litres: g.full, ml: r.mlPerL * g.full, g: r.gPerL * g.full }); bucketUI = null; cam('tank'); const full = g.full; await stream('pour', full, 0, full, () => { E.pour(G, w); G.V = full; });
  G.phase = 'cycle'; G.h = 8; G.fillDay = E.dayNo(G) - 1; G.fillH = G.h; busy = false; worksOn = false; log('Аквариум залит, фильтр включён'); checkpoint('Перед запуском воды'); paint(); mark({ s: 'tank' }); tank();
}

/* карточка тестов: пробирка и шкала */
const colour = (k, v) => { if (k === 'gh') return '#3f9a62'; if (k === 'kh') return '#e2b93a'; const s = COL[k]; if (!s) return '#9cc'; let c = s[0][1]; for (const [x, y] of s) if (v >= x - 1e-6) c = y; return c; };
export const TN = { nh4: ['Аммоний', 2], no2: ['Нитриты', 2], no3: ['Нитраты', 0], gh: ['GH', 0], kh: ['KH', 0], ph: ['pH', 1] };
const tv = (k, v) => (k === 'nh4' || k === 'no2' ? (v === 0 ? '0' : nf(v, v < 1 ? (v * 100 % 10 ? 2 : 1) : 0)) : nf(v, k === 'ph' ? (v * 10 % 1 ? 2 : 1) : 0));
function card(r) { const b = document.createElement('div'); b.className = 'card'; b.dataset.ui = 'choices'; b.innerHTML = Object.keys(r).map((k) => `<div class="tst"><i style="--k:${colour(k, r[k])}"></i><b>${tv(k, r[k])}</b><span>${TN[k][0]}${k === 'gh' || k === 'kh' ? ', капель' : ''}</span></div>`).join(''); return b; }

/* ───────── главный экран: аквариум ───────── */
const ago = (k) => (G.last[k] ? (G.h - G.last[k].h) / 24 : 1e9), lastV = (k) => G.last[k]?.v;
function guide() { // подсказка строится только на том, что можно увидеть или измерить
  const c = G.cfg, d = E.dayNo(G) - (G.fillDay || 0), T = G.w.T, b = G.b, big = G.s.filter((s) => s.L >= 9).length, ph = G.phase;
  if (G.w.ins > 0.02 && G.insBy && ph !== 'cycle') return [`Креветки дёргаются и заваливаются набок. ${{ fleas: 'Похоже на капли от блох', fumi: 'Похоже на фумигатор', newplants: 'Похоже на отраву с нового куста' }[G.insBy]}: тесты её не покажут. Подменить половину воды и повторить завтра.`, 'water'];
  if (G.broken && G.h - G.broken > 40) return [c.filter === 'sponge' ? 'Пузырей из фильтра нет уже пару дней, и компрессор молчит. Бактериям в губке нечем дышать.' : 'Фильтр молчит уже пару дней, вода в нём стоит.', 'care'];
  if (b.dust > 0.35) return ['Вода мутная от грунта. Фильтр соберёт пыль за несколько дней.', null];
  if (ph === 'cycle') {
    if (d >= 3 && !G.care.on && !G.ready) return ['Запуск займёт недели четыре-пять. Корм и тесты можно поручить распорядку, чтобы не нажимать каждый раз.', 'care'];
    const fed = G.lastFeed != null ? (G.h - G.lastFeed) / 24 : 99, t = c.tests.no2;
    if (G.last.kh && lastV('kh') <= 1 && ago('kh') < 8) return ['KH почти кончилась. Бактерии её тратят, и pH может упасть. Нужна подмена воды с минералами.', 'water'];
    if (fed > 2.9 && !G.ready && !(G.care.on && G.care.ghost)) return [d < 2 || G.lastFeed == null ? 'Вода залита, живых бактерий почти нет. Им нужна еда: щепотка корма раз в 2–3 дня.' : `Бактериям пора подсыпать корма: последний раз ${N(Math.round(Math.min(fed, d)), 'день', 'дня', 'дней')} назад.`, 'food'];
    if (t && ago('no2') > 4 && d > 3 && !(G.care.on && G.care.testEvery)) return ['Пора проверить воду: аммоний и нитриты покажут, на каком этапе запуск.', 'test'];
    if (b.het > 0.55) return ['Вода побелела: размножаются бактерии, которые едят остатки. Это пройдёт само, менять воду не нужно.', null];
    if (G.ready) return ['Аммоний и нитриты держатся на нуле. Вода созрела: подменить 30 % и можно везти креветок.', 'life'];
    if (lastV('no2') >= 1) return [`Нитриты ${tv('no2', lastV('no2'))} мг/л: работает только первая группа бактерий. Ждать и не мыть губку.`, null];
    if (lastV('nh4') >= 0.5) return [`Аммоний ${tv('nh4', lastV('nh4'))} мг/л. Первые бактерии ещё размножаются, это обычно 2–3 недели.`, null];
    if (lastV('no2') === 0 && lastV('nh4') === 0 && d > 10) return ['Нули в тестах. Если они продержатся неделю, вода готова.', null];
    if (!t && d > 34) return ['Прошло больше месяца. Без тестов готовность воды видна только по календарю.', 'life'];
    return ['Аквариум живёт: по стеклу ползёт первый налёт, растения привыкают.', null];
  }
  if (!G.s.length) return ['Креветок не осталось. В разборе видно, что случилось. Можно вернуться к сохранённой точке.', null];
  if (b.foodN > 30 && E.overfed(G) > 2) return ['На дне лежит корм, который никто не доел. Он гниёт и портит воду: остатки убрать, неделю не сыпать.', 'food'];
  if (G.last.ph && lastV('ph') < 6.4 && ago('ph') < 8) return [`pH ${tv('ph', lastV('ph'))}: вода закисает, панцирь в такой истончается. Подменять понемногу водой с минералами.`, 'water'];
  const lost = G.dead.filter((x) => G.h - x.h < 24 * 7 && x.L >= 9 && !E.FISH[x.k]).length;
  if (big && big < 3) return [`${big === 1 ? 'Осталась одна креветка' : 'Осталось две креветки'}. Колонии из ${big === 1 ? 'неё' : 'них'} не получится. Можно подселить новых или вернуться к сохранённой точке в меню.`, 'life'];
  if (lost >= 3 && lost > big * 0.12) return [`За неделю погибло ${N(lost, 'креветка', 'креветки', 'креветок')}. Прежде чем что-то делать, стоит проверить воду.`, 'test'];
  if (big && b.gw < 0.4 && view().stress > 0.4) return ['Креветки мечутся у стёкол и поднимаются к поверхности. С водой что-то не так: тест и подмена.', c.tests.no2 ? 'test' : 'water'];
  if (T > 28.5) return [`Вода ${nf(T, 1)} °C. Кислорода меньше, икра зреет быстрее, старость тоже. ${G.set.fan ? 'Вентилятор уже дует.' : 'Помогает вентилятор над водой.'}`, G.set.fan ? null : 'care'];
  if (T < 19.5) return [`Вода ${nf(T, 1)} °C. Креветки живы, но почти не едят и не размножаются.${c.heater ? '' : ' Нужен нагреватель.'}`, c.heater ? null : 'care'];
  if (G.last.gh && lastV('gh') <= 4 && ago('gh') < 20) return [`GH ${lastV('gh')}: мало для линьки. Добавить минералов в рецепт воды.`, 'water'];
  if (G.last.gh && lastV('gh') >= 12) return [`GH ${lastV('gh')}: воду слишком долго доливали, соли накопились. Подменить мягкой водой.`, 'water'];
  if (G.last.kh && lastV('kh') <= 1) return ['KH на исходе, pH может упасть. Чаще подменять воду с минералами.', 'water'];
  if (!G.care.on) return ['Креветки обживаются. Чтобы не нажимать всё руками, можно задать распорядок ухода.', 'care'];
  if (b.gw > 0.35) return ['Вода зеленеет: слишком много света и питания. Меньше свет, больше растений.', 'care'];
  const hungry = G.s.reduce((a, s) => a + s.e, 0) / G.s.length; if (hungry < 0.75) return ['На корм набрасываются всей толпой: налёта на всех не хватает. Можно кормить больше.', 'food'];
  if (E.plantFrac(G).floats > 1.05) return ['Плавающие растения закрыли всю поверхность, внизу темно. Пора проредить.', 'care'];
  if (G.sn.length > 45) return [`Улиток уже ${G.sn.length}. Столько их бывает, когда корма больше, чем нужно. Лишних можно собрать.`, 'life'];
  if (b.clog > 0.5) return ['Пузырей стало меньше: губка забилась. Сполоснуть её в аквариумной воде.', 'care'];
  if (c.tests.gh && ago('gh') > 16) return ['Давно не проверяли жёсткость. Вода из крана меняется по сезонам.', 'test'];
  const eg = G.s.filter((s) => s.eg > 0).length, j = G.s.length - big; if (eg) return [`${eg === 1 ? 'Самка носит' : N(eg, 'самка носит', 'самки носят', 'самок носят')} икру. До мальков примерно ${N(Math.max(1, Math.round((1 - Math.max(...G.s.map((s) => s.eg || 0))) * E.incubation(T))), 'день', 'дня', 'дней')}.`, null];
  const gl = E.goals(G).find((x) => !x.done && x.m > 1), left = gl ? ` Дальше по списку «${gl.n}»: ${nf(gl.v)} из ${nf(gl.m)}${gl.u ? ' ' + gl.u : ''}`.replace(/\.?$/, '.') : '';
  const eat = G.p.moss > 0.05 ? 'щиплют мох' : 'собирают налёт'; if (j) return [`Мальки ${eat}, их видно уже ${nf(j)}.${left}`, null]; return [`Креветки ползают и ${eat}. Значит, всё в порядке.${left}`, null];
}
let sayText = null; const say = (t) => { if (current === 'tank') setLine(t); else sayText = t; };
export function tank() {
  hands.cancel(); extras.leave(); extras.done(); mark({ s: 'tank' }); photoSoon(); bagUI = null; bucketUI = null; worksOn = false; cam(angle); paint(); if (pend) { notes.unshift(pend); pend = null; } if (notes.length) return showNote();
  if (G.away && G.h < G.away.till) return dock({ id: 'leave', title: 'Чемоданы собраны', line: 'Вода долита доверху, фильтр работает. Дома никого не будет.', prim: ['Уехать', () => wait(Math.max(1, Math.round((G.away.till - G.h) / 24)))] });
  const [t, hot] = guide(), tip = G.stat.stocked != null && !opts.tz && scene && !sayText, box = document.createElement('div'); box.className = 'tools';
  box.innerHTML = [['food', 'Корм'], ['water', 'Вода'], ['test', 'Тесты'], ['care', 'Уход'], ['decor', 'Декор'], ['life', 'Жители']].map(([k, n]) => `<button class="tool${hot === k ? ' hot' : ''}" data-t="${k}">${ico(k)}${n}</button>`).join('');
  box.onclick = (e) => { const k = e.target.closest('.tool')?.dataset.t; if (k && !busy) ({ food: feedP, water: waterP, test: testP, care: careP, decor: extras.decorP, life: lifeP })[k](); };
  if (tip) setOpt('tz', 1); if (stride === 30 && !G.care.on) stride = 7;
  const lab = { 1: '1 день', 3: '3 дня', 7: 'Неделя', 30: 'До события' };
  dock({ id: 'tank', line: sayText || (tip ? 'Аквариум можно приблизить двумя пальцами или колёсиком. Нажатие на креветку, улитку, рыбу или Васю расскажет, кто это.' : t), body: box, sec: [[lab[stride], () => { stride = { 1: 3, 3: 7, 7: G.care.on ? 30 : 1, 30: 1 }[stride]; const b = $('#dock .sec'); b.textContent = lab[stride]; }, 'Сколько ждать']], prim: ['Ждать', () => wait(stride)] }); sayText = null;
}

/* что значит результат теста */
function readout(r) {
  if (r.no2 >= 0.25) return G.stat.stocked != null ? 'Нитриты есть, а креветки уже в воде. Нужна подмена.' : r.nh4 >= 0.5 ? 'Обе ступени сразу: аммоний ещё есть, нитриты уже появились.' : 'Аммоний уходит, нитриты копятся: вторая группа бактерий отстаёт.';
  if (r.nh4 >= 0.5) return 'Аммоний копится. Бактерий, которые его едят, пока мало.';
  if (r.gh != null && r.gh <= 4) return 'Жёсткость низкая, панцирю не хватит кальция.'; if (r.kh != null && r.kh <= 1) return 'KH почти на нуле, pH ничего не держит.'; if (r.no3 >= 40) return 'Нитратов много: реже кормить, чаще подменять, больше растений.';
  if (r.no2 != null && r.no2 <= 0.05) return G.phase === 'cycle' ? 'Нули. Вода готова, если они продержатся неделю.' : 'Аммония и нитритов нет, бактерии справляются.'; return 'Всё в пределах нормы для вишен.';
}
function onTest(r) { const F = G.flags; if (G.phase !== 'cycle') { if (r.no2 >= 0.5 && !F.n2w) { F.n2w = 1; note({ t: 'Нитриты в тесте', x: `Нитриты ${tv('no2', r.no2)} мг/л, а в воде креветки. Бактерии не успевают за кормом.`, why: 'no2' }); } return; }
  if (r.nh4 >= 0.5 && !F.a1) { F.a1 = 1; note({ t: 'Аммоний растёт', x: `Уже ${tv('nh4', r.nh4)} мг/л. Корм гниёт, как и задумано. Скоро на нём размножатся первые бактерии.` }); }
  if (r.no2 >= 0.5 && !F.n1) { F.n1 = 1; note({ t: 'Появились нитриты', x: `Нитриты ${tv('no2', r.no2)} мг/л. Первые бактерии заработали. Теперь очередь вторых, они растут медленнее.` }); }
  if (F.n1 && r.no2 <= 0.05 && (r.nh4 ?? 0) <= 0.05 && !F.n0) { F.n0 = 1; note({ t: 'Нитриты ушли', x: 'Аммоний и нитриты на нуле, появились нитраты. Если так продержится неделю, вода созрела.' }); } }

/* время */
const log = (t, bad) => { G.log.push({ h: G.h, t, b: bad ? 1 : 0 }); if (G.log.length > 400) G.log.splice(0, 60); };
const note = (o) => notes.push(o);
async function wait(days) {
  if (busy) return;
  busy = true; $('#dock').querySelectorAll('button').forEach((b) => (b.disabled = true)); setLine(days === 1 ? 'Проходит день' : days === 3 ? 'Проходит три дня' : days === 30 ? 'Дни идут, пока что-нибудь не случится' : days > 7 ? 'Дома никого, проходят две недели' : 'Проходит неделя'); const total = days * 24, ms = days === 1 ? 1500 : days === 3 ? 2200 : days === 30 ? 6500 : 3000; let i = 0, stop = false, dayDead = [], daySmall = 0; const gl0 = E.goals(G).filter((x) => x.done).length; hourLock = days === 1 ? null : 18; const T0 = performance.now(); let lastPaint = 0;
  await new Promise((ok) => { const tick = (t) => {
    const want = Math.min(total, Math.floor(((t - T0) / ms) * total)), t1 = performance.now(); while (i < want && !stop) { const ev = hour(); i++; for (const e of ev) if (e.k === 'dead') { dayDead.push(...e.list); daySmall += e.small; } if (E.hod(G.h) === 18 && !G.away) { milestones(); if (dayDead.length || daySmall) deaths(dayDead, daySmall); dayDead = []; daySmall = 0; if (days === 30 && E.goals(G).filter((x) => x.done).length > gl0) stop = true; if (notes.length) stop = true; } else if (notes.some((n) => n.now)) stop = true; if (performance.now() - t1 > 24) break; }
    if (t - lastPaint > 110) { lastPaint = t; paint(); hud(); } if (i >= total || stop) ok(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  if (dayDead.length || daySmall) deaths(dayDead, daySmall); hourLock = null; busy = false; milestones(); view(); if (!notes.length && !G.flags.vs && G.stat.stocked != null && scene && ['near', 'sleep', 'lid'].includes(catShown)) { G.flags.vs = 1; note({ t: 'У аквариума зритель', x: `${{ near: 'Вася сел рядом и следит за креветками.', sleep: 'Вася уснул у аквариума.', lid: 'Вася улёгся на крышку, ему тепло от лампы.' }[catShown]} Всю комнату показывает кнопка с камерой.`, room: 1 }); } save(); tank();
}
export function hour() { // один час: физика, события, распорядок
  const ev = E.step(G); for (const e of ev) {
    if (e.k === 'berried') { log('У самки появилась икра'); if (!G.flags.berr) { G.flags.berr = 1; note({ t: 'Первая икра', x: `У самки под хвостом ${N(e.n, 'икринка', 'икринки', 'икринок')}. При ${nf(G.w.T)} °C мальки появятся примерно через ${N(Math.round(E.incubation(G.w.T)), 'день', 'дня', 'дней')}.`, id: e.id }); } }
    if (e.k === 'born') { log(`Появились мальки: ${e.n}`); if (!G.flags.born) { G.flags.born = 1; note({ t: 'Мальки', x: `Вылупилось ${N(e.n, 'креветка', 'креветки', 'креветок')} по 2 мм, прозрачные копии взрослых. Личинок у вишен не бывает.`, id: e.id, close: 1 }); } }
    if (e.k === 'dropEggs') log('Самка сбросила икру при линьке', 1);
    if (e.k === 'fishDead') { log(`Погиб ${E.FISH[e.kind].ru}: ${E.CAUSE_RU[e.c]}`, 1); note({ t: 'Погибла рыба', x: `Погиб ${E.FISH[e.kind].ru}.`, why: e.c }); }
    if (e.k === 'snailDead' && e.n > 2) log(`Погибли улитки: ${e.n}`, 1);
  }
  if (G.away && G.h >= G.away.till) { const m = G.away.mode; G.away = null; log('Вернулись из отпуска'); note({ t: 'Дома', x: m === 'over' ? 'Сосед честно сыпал каждый день. Вода мутная, на дне корм.' : 'Воды стало меньше, аквариум зарос налётом. Креветки его и ели.' }); }
  for (const e of E.lifeEvents(G)) {
    if (e.k === 'power') { log(`Отключили свет на ${N(e.d, 'час', 'часа', 'часов')}`, 1); G.flags.pw = (G.flags.pw || 0) + 1; if (e.batt) log('Компрессор на батарейках включился сам'); else if ((G.flags.pw < 4 || e.storm) && !G.away) note({ t: e.storm ? 'Тайфун' : 'Отключили свет', x: `${e.storm ? 'Ветер порвал провода по всему району. ' : ''}Электричества не будет ${N(e.d, 'час', 'часа', 'часов')}. ${e.r == null ? 'Фильтр стоит, лампа погасла. Столько бактерии в губке потерпят.' : `Кислорода в воде хватит ${e.r >= 36 ? 'больше чем на сутки' : 'примерно на ' + N(e.r, 'час', 'часа', 'часов')}.`}${e.d > 11 ? ' Часть бактерий в губке за это время погибнет, послезавтра стоит проверить нитриты.' : ''}` }); }
    if (e.k === 'cat') { log('Вася лакал из аквариума', 1); catNow = 'lid'; if (!G.flags.cat) { G.flags.cat = 1; note({ t: 'Вася у воды', x: `Вася запрыгнул и напился из аквариума, расплескал ${nf(e.l, 1)} л. Крышки нет, он ещё вернётся.` }); } }
    if (e.k === 'trip') { log('Вода по проводу попала в розетку, выбило автомат', 1); note({ t: 'Выбило автомат', x: 'Капля сбежала по проводу прямо в розетку. Автомат сработал, света не было семь часов. Провод теперь висит петлёй ниже розетки.' }); G.cfg.loop = true; }
    if (e.k === 'leak') { G.V *= 0.55; G.cost.run += Math.round(E.TANKS[G.cfg.tank].price * 0.9); for (const s of G.s) s.sh += 2.5; G.cfg.level = true; log('Лопнул шов: стоял с перекосом', 1); note({ t: 'Аквариум потёк', x: 'Комод оказался неровным, стекло стояло с перекосом, и шов не выдержал. Половина воды на полу, пришлось срочно покупать новый и переселять всех.' }); }
    if (e.k === 'stuck') { log('Нагреватель залип и греет без остановки', 1); note({ t: 'Нагреватель залип', x: `Термостат не отключается, ${G.cfg.heater} Вт греют воду непрерывно. Заметить это можно только по термометру, дома хватились через сутки.` }); }
    if (e.k === 'puddle') log(`Под аквариумом лужа: вода ушла по шлангу, ${nf(e.l, 1)} л`, 1); if (e.k === 'ask') note({ ask: e.id, d: e.d, r: e.r, now: 1 });
  }
  if (E.hod(G.h) === 20 && G.care.on) { const did = E.routine(G); if (did.includes('wc')) log('Подмена воды по распорядку'); if (did.includes('cull')) log('Отсажены самые бледные креветки'); if (did.includes('test')) { const r = G.tests.at(-1).r; log('Тесты: ' + Object.entries(r).map(([k, v]) => TN[k][0] + ' ' + tv(k, v)).join(', ')); onTest(r); } }
  if (E.hod(G.h) === 10) catNow = null;
  return ev;
}
function deaths(list, small) {
  if (small > 5) log(`Мальков стало меньше: ${small}`); if (!list.length) return; const by = {}; for (const d of list) by[d.c] = (by[d.c] || 0) + 1; const c = Object.keys(by).sort((a, b) => by[b] - by[a])[0], n = list.length, adults = G.s.filter((s) => s.L >= 9).length, bad = !['age', 'base'].includes(c);
  log(`Погибло креветок: ${n} (${Object.entries(by).map(([k, v]) => E.CAUSE_RU[k] + (v > 1 ? ' ' + v : '')).join(', ')})`, 1);
  if (!G.s.length) return note({ t: 'Аквариум опустел', x: n === 1 ? 'Погибла последняя креветка.' : `Погибли последние ${N(n, 'креветка', 'креветки', 'креветок')}.`, why: c, end: 1 });
  for (const d of list) if (G.nm[d.id]) { const kids = G.s.filter((s) => s.mo === d.id || s.fa === d.id).length; note({ t: `Не стало: ${G.nm[d.id]}`, x: `Причина: ${E.CAUSE_RU[d.c]}. ${kids ? `В аквариуме живут дети: ${kids}.` : 'Детей в аквариуме нет.'}`, why: d.c }); }
  const quiet = G.flags.dq && G.h - G.flags.dq < 24 * 6 && n < 3; if (adults > 40 && n < 4) return; if (!bad && G.flags['d' + c] && n < 2) return; if (quiet) return; G.flags.dq = G.h; G.flags['d' + c] = 1;
  note({ t: n === 1 ? 'Погибла креветка' : `Погибло креветок: ${n}`, x: n === 1 ? `Одна лежит на боку и не шевелится. Осталось ${N(adults, 'взрослая', 'взрослые', 'взрослых')}.` : `Лежат на боку и не шевелятся. Осталось ${N(adults, 'взрослая', 'взрослые', 'взрослых')}.`, why: c });
}
function milestones() {
  const d = E.dayNo(G) - (G.fillDay || 0), F = G.flags, md = E.dateAt(G); if (G.phase === 'cycle') { const z = G.tests.filter((t) => t.r.no2 != null); const last = z.at(-1); if (last && last.r.no2 <= 0.05 && (last.r.nh4 ?? 0) <= 0.05 && G.h - last.h < 24 * 5) { let from = last.h; for (let i = z.length - 1; i >= 0; i--) { if (z[i].r.no2 <= 0.05 && (z[i].r.nh4 ?? 0) <= 0.05) from = z[i].h; else break; } if (last.h - from >= 24 * 6 && d >= 12 && !G.ready) { G.ready = G.h; log('Вода созрела: неделю нули по аммонию и нитритам'); checkpoint('Вода созрела'); note({ t: 'Вода созрела', x: `Неделю подряд аммоний и нитриты на нуле. Запуск занял ${N(d, 'день', 'дня', 'дней')}. Ещё неделя-другая, и на камнях нарастёт налёт, еда для креветок.` }); } } else if (last && last.r.no2 > 0.1) G.ready = null; }
  if (G.stat.stocked != null) { const a = Math.floor((G.h - G.stat.stocked) / 24); for (const m of [30, 90, 180]) if (a >= m && !F['m' + m]) { F['m' + m] = 1; checkpoint(m === 30 ? 'Месяц с креветками' : m === 90 ? 'Три месяца с креветками' : 'Полгода с креветками'); if (m === 180 && G.s.length) note({ t: 'Полгода с креветками', x: 'Репетиция прошла полный круг. В итогах видно, сколько это заняло времени и денег и что пошло не так.', rep: 1 }); } }
  const m = md.getMonth() * 100 + md.getDate(); if (!F.may && m >= 406 && m < 520) { F.may = 1; note({ t: 'Отопление выключили', x: 'В квартире стало прохладнее, вода остынет следом. А в кране сейчас паводок: вода мягче обычного, привычной дозы минералов может не хватить.' }); } if (!F.sum && m >= 610 && m < 720 && G.w.T > 26.5) { F.sum = 1; note({ t: 'Жара', x: `В комнате лето, вода уже ${nf(G.w.T, 1)} °C. В тёплой воде меньше кислорода.` }); }
  if (G.w.tann * 1.5 > 0.42 && !F.tea) { F.tea = 1; note({ t: 'Вода стала чайной', x: 'Это танины: они выходят из дерева и сухих листьев. Они безвредны. Цвет можно оставить или убрать углём в фильтре, кнопка «Вода», потом «Цвет».' }); } if (G.b.film > 0.5 && !F.film) { F.film = 1; note({ t: 'Плёнка на поверхности', x: 'Радужную плёнку дают белки и бактерии, когда вода сверху почти не движется. Она безвредна, но мешает воде дышать. Поможет чистая губка в фильтре, а снять плёнку можно бумажной салфеткой.' }); } if (F.dish == null && G.cfg.leaves > 0 && G.cfg.leaves < 0.26 && !F.vein && G.stat.stocked != null) { F.vein = 1; note({ t: 'От листьев остались жилки', x: 'Креветки съели сухие листья до кружева. Новые можно положить в любой день: «Уход», потом «Ещё дела».' }); }
  for (const g of E.goals(G)) if (g.done && !(F.gs ||= {})[g.id]) { F.gs[g.id] = 1; log('Цель: ' + g.n.toLowerCase()); if (C.GOAL[g.id] && G.s.length) note({ t: g.n, x: C.GOAL[g.id], good: 1, goal: 1 }); }
}
function goalsSeen() { const F = G.flags; if (!F.gs) { F.gs = {}; for (const g of E.goals(G)) if (g.done) F.gs[g.id] = 1; } } // старая попытка: не поздравлять задним числом
function showNote() {
  const n = notes.shift(); pend = n; save(); sfx(n.ask ? 'note' : n.why ? 'bad' : n.good || n.id || n.rep ? 'good' : 'note'); if (n.ask) return ask(n.ask, n.d, n.r); if (n.id && scene && G.s.some((s) => s.i === n.id)) { focusId = n.id; focusType = 'shrimp'; cam('close'); } if (n.room) cam('room'); const more = () => { pend = null; save(); tank(); };
  dock({ id: 'note', title: n.t, line: n.x, sec: [n.why ? ['Почему?', () => why(n.why, more, n.end)] : n.rep ? ['Итоги', () => sheet('report')] : n.goal ? ['Все цели', () => sheet('goals')] : null], prim: [n.end ? 'Итоги' : 'Понятно', () => { if (n.end) { sheet('report'); } more(); }] });
}
function root(c) { // не симптом, а причина: перекорм прячется за аммиаком, кислой водой и нехваткой кислорода
  const metal = c === 'cu' && G.cfg.items.find((i) => ITEMS[i.id]?.e.cu); if (metal) return ['Медь', `${ITEMS[metal.id].n}: ${metal.id === 'coins' ? 'в монетах медь, и вода понемногу её растворяет' : 'дешёвая краска облезает и отдаёт металлы в воду'}. Для креветок она ядовита в сотых долях миллиграмма.`, 'Убрать это из аквариума, подменивать по 20 % через день, в фильтр положить уголь.']; const x = E.overfed(G), lo = Math.min(E.pH(G), ...G.hist.slice(-12).map((q) => q[6])); if (G.stat.stocked == null || x < 3 || !C.OVER[c] || (c === 'shock' && lo > 6.2)) return C.WHY[c] || ['', '', ''];
  const t = C.OVER[c].replace('{ph}', nf(lo, 1)); return ['Перекорм', `За неделю насыпано ${x > 20 ? 'в десятки раз больше' : x > 9 ? 'раз в десять больше' : `в ${nf(x)} ${plural(Math.round(x), 'раз', 'раза', 'раз')} больше`}, чем съедают. Лишнее сгнило${t[0] === ',' ? '' : ' '}${t}.`, C.OVER.todo]; }
function why(c, more, end) { const [t, a, b] = root(c); let k = 0; const show = () => dock({ id: 'why', title: k ? 'Что делать' : t, line: k ? b : a, sec: k ? [] : [['Что делать', () => { k = 1; show(); }]], prim: [end ? 'Итоги' : 'Понятно', () => { if (end) sheet('report'); more(); }] }); show(); }
function ask(id, d, left) {
  extras.mark(id);
  const A = C.ASK[id], mix = A.opts.map((o, i) => [E.hash(G.seed, id.length * 31 + id.charCodeAt(0) + id.charCodeAt(1) * 7, i, 77), o]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); let v = null; paint(); dock({ id: 'ask', title: A.t, line: A.line.replace('{d}', N(d || 16, 'час', 'часа', 'часов')).replace('{r}', N(left || 9, 'час', 'часа', 'часов')), body: choices(mix.map((o) => ({ v: o.v, n: o.n })), null, (o) => { v = o.v; setLine(A.opts.find((x) => x.v === v).d); setPrim('Так и сделать'); enter = act; }), prim: ['Выбрать', () => act(), true] });
  function act() {
    if (!v) return; const o = A.opts.find((x) => x.v === v), ins = G.w.ins; log(`${A.t}: ${o.n.toLowerCase()}`); (G.dec ||= {})[id] = v;
    if (id === 'trip' && v !== 'home') { E.topOff(G, 'soft'); if (!G.care.on) { G.care.on = true; G.flags.careAuto = 1; } }
    const q = E.decide(G, id, v); if (G.w.ins > ins + 1e-9) G.insBy = id.startsWith('fleas') ? 'fleas' : id; if (id === 'ferti' && v !== 'none') G.last = {};
    const gone = []; let small = 0; while (E.hod(G.h) !== 18) for (const e of hour()) if (e.k === 'dead') { gone.push(...e.list); small += e.small; } pend = null; if (gone.length || small) deaths(gone, small); milestones(); if (id === 'trip' && v !== 'home') return tank();
    let t = o.r || ''; if (id === 'surplus' && v === 'sell') t += ` Выручка ${nf(q)} ₽.`; if (id === 'pale' && v === 'cull') t = `Отдано ${N(q, 'самая прозрачная', 'самые прозрачные', 'самых прозрачных')}. Остальные передадут цвет детям.`; if (id === 'plan' && v === 'med' && !q) t = 'Червей нет, вода после лекарства чуть помутнела.'; if (id === 'ferti' && v === 'hydro') fx('drop', { colour: '#7fd06a' });
    save(); if (t) say(t); tank();
  }
}


/* ───────── действия ───────── */
const home = () => tank();
function feedP() { let g = 0.12; const cyc = G.phase === 'cycle', L = (cyc ? 'Корм сгниёт и накормит бактерий.' : 'Сколько съедят за 2–3 часа.') + ' Насыпать можно и нажатием на воду.', F = [{ v: 0.03, n: 'Крошка', s: '0,03 г' }, { v: 0.12, n: 'Щепотка', s: '0,12 г' }, { v: 0.3, n: 'Горстка', s: '0,3 г' }];
  const give = (x, y) => { E.feed(G, g); G.lastFeed = G.h; sfx('feed'); fx('feed', { grams: g, x, y }); log(`Корм: ${nf(g, 2)} г`); paint(); tank(); say(cyc ? 'Крошки опустились на дно. Через пару дней тест покажет аммоний.' : G.f.length ? 'Крошки опускаются. Рыбы успевают первыми, креветки собирают то, что упало.' : 'Крошки опускаются, креветки уже ползут к ним.'); };
  dock({ id: 'feed', title: 'Корм', line: L, short: 1, hint: cyc ? 'План: щепотка раз в 2–3 дня, пока аквариум пустой.' : 'План: совсем понемногу через день, остатки убрать.', back: home, body: choices(F, g, (o) => { g = o.v; }), sec: G.b.foodN > 8 ? [['Убрать остатки', () => { E.skim(G); sfx('siphon'); fx('siphon', { litres: 1 }); log('Убраны остатки корма'); tank(); say('Остатки собраны сифоном.'); }]] : [], tap: give, prim: ['Насыпать', () => give()] }); }
function waterP() { const g = E.geo(G), miss = g.full - G.V; dock({ id: 'water', title: 'Вода', line: `${recipeText()}.`, short: 1, back: home, body: choices([{ v: 'c', n: 'Подменить', s: 'часть воды' }, { v: 't', n: 'Долить', s: miss > 0.05 ? `испарилось ${nf(miss, 1)} л` : 'уровень полный' }, { v: 'r', n: 'Рецепт', s: 'что в ведре' }], null, (o) => { if (o.v === 'c') changeP(); if (o.v === 't') miss > 0.05 ? topP(miss) : setLine('Доливать пока нечего, вода под самой крышкой.'); if (o.v === 'r') bucket('change'); }, 'three'), sec: [['Цвет', () => extras.colourP(), 'Цвет воды']], prim: ['К аквариуму', tank] }); }
function changeP() { let p = G.phase === 'cycle' ? 30 : 20; const g = E.geo(G); dock({ id: 'change', title: 'Подмена воды', line: 'Слить сифоном со дна и залить свежую по рецепту.', short: 1, hint: 'План: 10–20 % раз в неделю, 30 % при беде. Новая вода той же температуры и с минералами.', back: waterP, body: stepper(p, { min: 5, max: 90, step: 5, fmt: (x) => nf(x) + ' %', sub: (x) => nf((G.V * x) / 100, 1) + ' л, ' + (14 + 4 * Math.ceil((g.full * x) / 1000)) + ' мин' }, (x) => { p = x; }), sec: scene?.siphonAt && p <= 70 ? [['Быстро', () => autoChange(p), 'Подменить без сифона в руках']] : [], prim: scene?.siphonAt ? ['Взять сифон', () => hands.siphon(G.recipe, Math.min(70, p))] : ['Подменить', () => autoChange(p)] }); }
async function stream(name, litres, a, b, commit) { // уровень идёт вместе со струёй, дальше можно только когда она кончилась
  $('#dock').querySelectorAll('button').forEach((x) => (x.disabled = true)); setLine(name === 'pour' ? 'Льётся свежая вода.' : 'Грязная вода уходит в ведро.'); let t = 0; showV = a; paint(); if (name === 'pour') sfx('pour', 1 + litres * 0.14); const p = fx(name, { litres, onProgress: (k) => { if (showV == null) return; showV = a + (b - a) * Math.min(1, k); if (name === 'siphon') sfx('siphon'); const n = performance.now(); if (n - t > 80) { t = n; paint(); } } });
  let ok = false; p.then(() => { ok = true; }); await Promise.race([p, new Promise((q) => { let c = 0; const f = () => { if (ok || (!document.hidden && ++c > 90)) q(); else setTimeout(f, 500); }; f(); })]); commit?.(); showV = null; paint(); } // запас 45 с на случай, если сцена зависла
async function autoChange(p) { busy = true; works(true); const l = (G.V * p) / 100, V0 = G.V, full = E.geo(G).full; await stream('siphon', l, V0, V0 - l, () => E.drain(G, l, G.recipe.siphon ?? G.cfg.siphon)); log(`Подмена ${p} % воды`); await stream('pour', full - G.V, G.V, full, () => E.refill(G, G.recipe)); busy = false; works(false); save(); tank(); say(`Подменили ${p} % воды и собрали грязь со дна.`); }
function topP(miss) { let v = 'soft'; dock({ id: 'top', title: `Долить ${nf(miss, 1)} л`, line: 'Испаряется чистая вода, а соли остаются.', short: 1, back: waterP, body: choices([{ v: 'soft', n: 'Мягкой', s: 'только кондиционер' }, { v: 'mineral', n: 'С минералами', s: 'как для подмены' }], v, (o) => { v = o.v; }), prim: ['Долить', async () => { busy = true; works(true); const V0 = G.V; E.topOff(G, v); await stream('pour', miss, V0, G.V); busy = false; works(false); log(`Долито ${nf(miss, 1)} л`); paint(); tank(); say('Уровень снова под самой крышкой.'); }] }); }
function testP() {
  const have = Object.keys(G.cfg.tests).filter((k) => G.cfg.tests[k]); if (!have.length) { return dock({ id: 'test', title: 'Тестов нет', line: 'Аммиак и нитриты не видно и не слышно. Полный набор капельных тестов стоит 2 400 ₽.', back: home, prim: ['Купить', () => { G.cost.gear += 2400; for (const k of ['nh4', 'no2', 'no3', 'gh', 'kh', 'ph']) G.cfg.tests[k] = 1; log('Куплены тесты'); testP(); }] }); }
  const sets = [{ v: have.filter((k) => ['nh4', 'no2'].includes(k)), n: 'Аммоний и нитриты' }, { v: have.filter((k) => ['gh', 'kh'].includes(k)), n: 'Жёсткость GH и KH' }, { v: have, n: 'Все сразу' }].filter((s) => s.v.length).map((s) => ({ ...s, s: s.v.reduce((a, k) => a + (k === 'no3' ? 7 : 4), 0) + ' минут' })), l = G.tests.at(-1); let cur = G.phase === 'cycle' ? sets[0] : sets.at(-1); if (have.length < 3) sets.splice(0, sets.length - 1), (cur = sets[0]);
  dock({ id: 'test', title: 'Капельные тесты', line: l ? `Прошлый раз ${dstr(G, l.h)}: ${Object.entries(l.r).slice(0, 4).map(([k, v]) => TN[k][0] + ' ' + tv(k, v)).join(', ')}.` : 'Капли меняют цвет, цвет сверяют с карточкой. Глаз может ошибиться на ступень.', back: home, hint: 'План: при запуске аммиак и нитриты раз в 2–3 дня, потом GH и KH раз в 2–4 недели.', body: choices(sets, cur.v, (o) => { cur = o; }, sets.length > 1 ? '' : 'one'), sec: [['Быстро', () => { sfx('drop'); finishTest(E.doTest(G, cur.v), 1); }, 'Показать результат сразу']], prim: ['Капать', () => hands.handTest(cur.v)] });
}
function finishTest(r, done) { if (!done) E.recordTest(G, r); log('Тесты: ' + Object.entries(r).map(([k, v]) => TN[k][0] + ' ' + tv(k, v)).join(', ')); onTest(r); milestones(); save(); dock({ id: 'result', title: 'Результат', aux: dstr(G), line: readout(r), short: 1, body: card(r), sec: [['Графики', () => sheet('charts')]], prim: ['Понятно', tank] }); }
function careP() {
  const cyc = G.phase === 'cycle', pump = G.cfg.filter === 'sponge' ? 'Компрессор' : 'Фильтр', list = [G.broken ? { v: 'pump', n: pump + ' молчит' } : G.cfg.filter !== 'none' && { v: 'rinse', n: 'Губка фильтра' }, { v: 'scrape', n: 'Почистить стекло' }, cyc ? { v: 'bact', n: 'Бактерии' } : { v: 'trim', n: 'Растения' }, G.w.T > 26 ? { v: 'fan', n: G.set.fan ? 'Без вентилятора' : 'Вентилятор' } : { v: 'heat', n: 'Нагреватель' }].filter(Boolean);
  dock({ id: 'care', title: 'Уход', line: G.broken ? `${pump} включён в розетку, но не работает.` : G.care.on ? 'Распорядок включён, основное делается само.' : 'Регулярные дела можно поручить распорядку.', short: 1, back: home, body: choices(list, null, (o) => careDo(o.v)), sec: cyc ? [] : [['Ещё дела', () => sheet('deeds')]], prim: ['Распорядок', () => sheet('care')] });
}
function careDo(k) {
  if (k === 'pump') { const air = G.cfg.filter === 'sponge', days = Math.max(1, Math.round((G.h - G.broken) / 24)); let v = 'new'; return dock({ id: 'pump', title: air ? 'Компрессор не качает' : 'Фильтр не тянет', line: air ? 'Внутри порвалась резиновая мембрана, так бывает раз в год-два.' : 'Моторчик заклинило: в ротор попал песок.', short: 1, back: careP, body: choices([{ v: 'new', n: 'Купить новый', s: '900 ₽, сегодня' }, { v: 'fix', n: air ? 'Сменить мембрану' : 'Разобрать и почистить', s: '250 ₽, 40 минут' }], v, (o) => { v = o.v; }), prim: ['Готово', () => { E.fixPump(G, v); log(`${air ? 'Компрессор' : 'Фильтр'} стоял ${N(days, 'день', 'дня', 'дней')}, ${v === 'new' ? 'куплен новый' : 'починен'}`, days > 1); paint(); save(); tank(); say(days > 2 ? 'Фильтр снова работает. Часть бактерий за эти дни погибла, несколько дней нужно следить за тестами и меньше кормить.' : 'Фильтр снова работает. Бактерии почти не пострадали.'); }] }); }
  if (k === 'rinse') { let v = 'tank'; return dock({ id: 'rinse', title: 'Сполоснуть губку', line: 'На губке живут бактерии, которые чистят воду.', short: 1, back: careP, hint: 'План: в слитой аквариумной воде, не под краном.', body: choices([{ v: 'tank', n: 'В слитой воде', s: 'из аквариума' }, { v: 'tap', n: 'Под краном', s: 'дочиста' }], v, (o) => { v = o.v; }), prim: ['Сполоснуть', () => { E.rinseFilter(G, v); log('Губка: ' + (v === 'tap' ? 'под краном' : 'в аквариумной воде')); paint(); tank(); say(v === 'tap' ? 'Губка как новая, ни пятнышка.' : 'Коричневая муть ушла в ведро, губка снова тянет.'); }] }); }
  if (k === 'scrape') { E.scrape(G); worksOn = true; paint(); fx('scrape'); log('Почищено стекло'); paint(); tank(); say('Переднее стекло чистое. Заднее лучше оставить: там пасутся креветки.'); }
  if (k === 'trim') { E.trim(G); log('Прорежены растения'); paint(); tank(); say('Лишнее срезано. Вместе с зеленью из аквариума ушёл азот.'); }
  if (k === 'light') { let v = G.set.lightH; return dock({ id: 'light', title: 'Свет', line: 'Лампа включается в час дня.', short: 1, back: careP, hint: 'План: 6–8 часов в день.', body: stepper(v, { min: 0, max: 14, step: 1, fmt: (x) => nf(x) + ' ч', sub: () => 'в сутки' }, (x) => { v = x; }), prim: ['Поставить таймер', () => { G.set.lightH = v; log(`Свет ${v} ч в сутки`); paint(); tank(); }] }); }
  if (k === 'heat') { if (!G.cfg.heater) { let w = 25; return dock({ id: 'heat', title: 'Нагреватель', line: 'Нужен, когда в комнате холоднее 20 °C: в мае и начале октября.', short: 1, back: careP, body: choices([{ v: 25, n: '25 Вт', s: '1 300 ₽' }, { v: 100, n: '100 Вт', s: '900 ₽' }], w, (o) => { w = o.v; }), prim: ['Купить', () => { G.cfg.heater = w; G.cost.gear += w === 25 ? 1300 : 900; G.set.heatT = 23; log(`Куплен нагреватель ${w} Вт`); careDo('heat'); }] }); } let v = G.set.heatT; return dock({ id: 'heat', title: `Нагреватель ${G.cfg.heater} Вт`, line: `Сейчас в воде ${nf(G.w.T, 1)} °C.`, short: 1, back: careP, body: stepper(v, { min: 18, max: 30, step: 1, fmt: (x) => nf(x) + ' °C', sub: () => 'не ниже' }, (x) => { v = x; }), prim: ['Поставить', () => { G.set.heatT = v; log(`Нагреватель: ${v} °C`); tank(); }] }); }
  if (k === 'fan') { G.set.fan = !G.set.fan; if (G.set.fan && !G.flags.fan) { G.flags.fan = 1; G.cost.gear += 900; } log(G.set.fan ? 'Поставлен вентилятор над водой' : 'Вентилятор убран'); tank(); say(G.set.fan ? 'Крышка приоткрыта, вентилятор дует на воду. Она остынет на два-три градуса, но испаряться будет быстрее.' : 'Вентилятор убран.'); }
  if (k === 'bact') { let v = 'sponge'; return dock({ id: 'bact', title: 'Добавить бактерий', line: 'Бактерии можно не ждать, а принести.', short: 1, back: careP, hint: 'План: ускорить запуск можно губкой из здорового аквариума, её дают продавцы креветок.', body: choices([{ v: 'sponge', n: 'Кусок чужой губки', s: 'от продавца, даром' }, { v: 'bottle', n: 'Стартер в бутылке', s: '600 ₽' }], v, (o) => { v = o.v; }), prim: ['Добавить', () => { E.seedBacteria(G, v); if (v === 'bottle') G.cost.run += 600; log(v === 'sponge' ? 'Подсажена губка из здорового аквариума' : 'Добавлен бактериальный стартер'); tank(); say(v === 'sponge' ? 'Бурая губка легла рядом с фильтром. На ней миллионы нужных бактерий.' : 'Содержимое бутылки вылито. Сколько там живых бактерий, видно будет по тестам.'); }] }); }
}

/* ───────── жители ───────── */
function lifeP() {
  const s = G.s.filter((x) => x.k === 'n'), f = s.filter((x) => x.x === 'f' && x.L > x.Lm).length, m = s.filter((x) => x.x === 'm' && x.L > 13).length, j = s.filter((x) => x.L < 9).length, fk = {}; for (const x of G.f) fk[x.k] = (fk[x.k] || 0) + 1; const sn = G.sn.length;
  const line = !s.length && !G.f.length && !sn ? 'Пока пусто. Любой житель добавляет отходы.' : [s.length ? `Самок ${f}, самцов ${m}, подростков ${s.length - f - m - j}, мальков ${j}` : '', sn ? `улиток ${sn}` : '', ...Object.entries(fk).map(([k, n]) => `${{ oto: 'отоцинклюсов', cory: 'коридорасов', neon: 'неонов', ancistrus: 'анциструсов', betta: n === 1 ? 'петушок' : 'петушков' }[k]} ${n}`)].filter(Boolean).join(', ') + '.';
  dock({ id: 'life', title: 'Жители', line, back: home, body: choices([{ v: 's', n: 'Креветки вишня' }, { v: 'n', n: 'Улитки и амано' }, { v: 'f', n: 'Сомики и рыбки' }, { v: 'l', n: 'Все жители', s: 'список и имена' }], null, (o) => { if (o.v === 's') sellers(); if (o.v === 'n') others('n'); if (o.v === 'f') others('f'); if (o.v === 'l') sheet('folk'); }), sec: s.length ? [['Рассмотреть', () => look()]] : [], prim: ['К аквариуму', tank] });
}
function look(id, type = 'shrimp') {
  if (type !== 'shrimp') return lookAt(id, type); const list = G.s.filter((s) => s.L > 10); if (!list.length) { tank(); return say('Рассматривать пока некого.'); } const s = (id != null && G.s.find((x) => x.i === id)) || list[Math.floor(Math.random() * list.length)]; focusId = s.i; focusType = 'shrimp'; cam('close'); const age = Math.max(1, Math.round((G.h - s.b) / 24)), hunger = s.e > 0.85 ? 'сытая' : s.e > 0.5 ? 'голодноватая' : 'голодная', baby = s.L < 9;
  const nm = extras.nameOf(s.i), who = s.k === 'a' ? 'Амано' : baby ? 'Малёк' : s.x === 'f' ? 'Самка' : 'Самец', kn = extras.kin(s);
  dock({ id: 'look', title: nm || who, aux: (nm ? who.toLowerCase() + ', ' : '') + nf(s.L) + ' мм', line: `Возраст ${N(age, 'день', 'дня', 'дней')}${s.g ? ', ' + (s.x === 'f' && !baby ? (s.g > 1 ? 'внучка первых' : 'родилась здесь') : s.g > 1 ? 'внук первых' : 'родился здесь') : ''}, ${s.x === 'f' && !baby ? hunger : hunger.replace('ая', 'ый')}.${s.eg ? ` Носит ${N(s.n, 'икринку', 'икринки', 'икринок')}, готово на ${Math.round(s.eg * 100)} %.` : s.ov > 0.7 && s.x === 'f' ? ' За головой видно седло: зреет новая икра.' : ''} ${s.eg ? '' : ' До линьки ' + N(Math.max(1, Math.round((1 - s.m) * E.moltEvery(s.L, G.w.T))), 'день', 'дня', 'дней') + '.'}${kn ? ' ' + kn : ''}`, back: tank, sec: [['Имя', () => extras.nameP(s.i), 'Дать имя']], prim: ['Наблюдать', () => extras.watchP(s.i, 'shrimp')] });
}
function lookAt(id, type) {
  focusId = id; focusType = type;
  if (type === 'cat') { cam('close'); sfx('purr'); return dock({ id: 'look', title: 'Вася', aux: catShown === 'sleep' ? 'спит' : 'смотрит', line: !G.cfg.lid && catShown !== 'sleep' ? C.LOOK.cat[3] : C.LOOK.cat[{ near: 0, sleep: 1, lid: 2 }[catShown] ?? 0], back: tank, prim: ['К аквариуму', tank] }); }
  const list = type === 'fish' ? G.f : G.sn, x = list.find((q) => q.i === id); if (!x) return tank(); cam('close'); const F = E.FISH[x.k], ate = type === 'fish' ? (G.eaten || []).filter((q) => q.by === x.k).length : 0, nx = list[(list.indexOf(x) + 1) % list.length], nm = type === 'fish' ? F.ru : { r: 'катушка', m: 'мелания', n: 'неритина' }[x.k];
  dock({ id: 'look', title: nm[0].toUpperCase() + nm.slice(1), aux: nf(x.L) + ' мм', line: C.LOOK[x.k] + (ate ? ` За сутки ${G.f.filter((q) => q.k === x.k).length > 1 ? 'такие поймали' : 'поймал'} мальков: ${ate}.` : type === 'fish' && x.e < 0.5 ? ' Сейчас голодный.' : ''), back: tank, sec: type === 'fish' ? [['Отдать', () => { E.giveFish(G, x.i); log(`Отдан ${F.ru}`); paint(); save(); tank(); say('Сачок, банка, полчаса дороги. Рыба уехала в другой аквариум.'); }]] : [], prim: ['Наблюдать', () => extras.watchP(x.i, type)] });
}
function others(k) { const T = k === 'n' ? C.SNAIL_TXT : C.FISH_TXT; let v = Object.keys(T)[0]; dock({ id: 'others', title: k === 'n' ? 'Улитки и амано' : 'Сомики и рыбки', line: T[v].d, back: lifeP, hint: k === 'n' ? 'План: катушки 3–5 и несколько меланий вместе с креветками. Неритина — только при GH от 6. Амано — позже.' : 'План: только отоцинклюсы, через 2–3 месяца после запуска. Анциструс вырастает до 12 см, почти все рыбы едят мальков.', body: choices(Object.entries(T).map(([a, o]) => ({ v: a, n: o.n, s: nf(o.p) + ' ₽' })), v, (o) => { v = o.v; setLine(T[v].d); }), sec: k === 'n' && G.sn.length > 25 ? [['Собрать лишних', () => { const q = E.catchSnails(G); log(`Собрано улиток: ${q}`); paint(); tank(); say(`На лист салата за ночь собралось ${N(q, 'улитка', 'улитки', 'улиток')}. Утром лист вынули вместе с ними.`); }]] : [], prim: ['Купить', () => { const o = T[v]; if (k === 'f') E.buyFish(G, v, o.q); else if (v === 'a') E.buyAmano(G, o.q); else E.buySnails(G, v, o.q); if (G.phase === 'cycle' && G.stat.stocked == null) G.phase = 'cycle'; fx('release'); log('Новые жители: ' + o.n.toLowerCase()); paint(); save(); tank(); say(`${o.n.split(',')[0]} осматриваются.`); }] }); }
function sellers() {
  let v; const S = E.SELLERS, nx = () => v && count(); dock({ id: 'seller', title: 'Где купить вишен', line: G.ready || G.stat.stocked != null || G.phase === 'life' ? 'От продавца зависит, к какой воде они привыкли.' : 'По тестам вода ещё не созрела. Но продать их это никому не мешает.', back: lifeP, hint: 'План: в Хабаровске, у того, кто скажет, в какой воде они живут. Пересылка зимой рискованна.', body: choices(Object.keys(S).map((k) => ({ v: k, n: S[k].ru, s: S[k].price + ' ₽ за штуку' })), v, (o) => { v = o.v; setLine(C.SELLER_TXT[v]); setPrim('Дальше'); enter = nx; }), prim: ['Выбрать', nx, true] });
  function count() { let n = 12; dock({ id: 'count', title: 'Сколько взять', line: E.SELLERS[v].note[0].toUpperCase() + E.SELLERS[v].note.slice(1) + '. Отбираем самок и самцов.', short: 1, hint: 'План: для старта 10–15 штук, дальше размножатся сами.', back: sellers, body: stepper(n, { min: 5, max: 30, step: 1, fmt: (x) => N(x, 'штука', 'штуки', 'штук'), sub: (x) => nf(x * S[v].price + (v === 'mail' ? 700 : 0)) + ' ₽' + (v === 'mail' ? ' с доставкой' : '') }, (x) => { n = x; }), prim: ['Дальше', () => pack(v, n)] }); }
}
function pack(seller, n) {
  const e = E.env(G), P = E.PACKS; if (seller === 'mail') return arrive(seller, n, 'thermo'); let v = 'bag'; dock({ id: 'pack', title: 'Как везти', aux: `на улице ${nf(e.out)} °C`, line: C.PACK_TXT[v], hint: 'План: термосумка, при морозе грелка через слой ткани, ехать сразу домой.', back: sellers, body: choices(Object.keys(P).map((k) => ({ v: k, n: P[k].ru })), v, (o) => { v = o.v; setLine(C.PACK_TXT[v]); }, 'three'), prim: ['Домой', () => arrive(seller, n, v)] }); }
function arrive(seller, n, p) {
  const bag = E.buyShrimp(G, { seller, n, pack: p, choose: true }); log(`Куплено вишен: ${n}, ${E.SELLERS[seller].ru.toLowerCase()}`); bagUI = { stage: 'home', level: 0.3, shrimp: n, rate: 0 }; cam('bag'); let v = null; paint();
  const go = () => { if (v == null) return; E.spend(G, 'other', v ? 5 : 0); drip(bag, v); };
  dock({ id: 'float', title: 'Пакет дома', aux: `в пакете ${nf(bag.w.T)} °C`, line: `В аквариуме ${nf(G.w.T, 1)} °C. ${bag.w.T < 14 ? 'Креветки лежат на дне пакета и еле шевелятся.' : 'Креветки сидят на сетке, живые.'}`, hint: 'План: положить закрытый пакет на воду на 20–30 минут, чтобы выровнялась температура.', body: choices([{ v: 0, n: 'Сразу дальше', s: 'пакет на комоде' }, { v: 25, n: 'Положить на воду', s: '25 минут' }], v, (o) => { v = o.v; bagUI.stage = v ? 'float' : 'home'; paint(); setPrim('Дальше'); enter = go; }), prim: ['Выбрать', go, true] });
}
function drip(bag, fl) {
  let rate = 3, h = 2; bagUI = { stage: 'drip', level: 0.24, shrimp: bag.n, rate }; paint(); const calc = () => E.acclimate(G, bag, { floatMin: fl, rate, minutes: h * 60 }), txt = () => { const a = calc(); return a.V / bag.V < 1.05 ? 'Вода из аквариума не капает, креветки остаются в своей.' : `Банка стоит ниже аквариума, вода капает по трубке с узлом. Её станет в ${nf(a.V / bag.V, 1)} раза больше.`; };
  const a = stepper(rate, { min: 0, max: 10, step: 1, fmt: (x) => nf(x) + ' кап/с' }, (x) => { rate = x; bagUI.rate = x; paint(); setLine(txt()); }, 1), b = stepper(h, { min: 0, max: 5, step: 0.5, fmt: (x) => nf(x, x % 1 ? 1 : 0) + ' ч' }, (x) => { h = x; setLine(txt()); }, 1), two = document.createElement('div'); two.className = 'two'; two.append(a, b);
  dock({ id: 'drip', title: 'Капельная пересадка', line: txt(), short: 1, hint: 'План: 2–3 капли в секунду, 1,5–2 часа, пока воды не станет втрое больше.', body: two, prim: ['Выпустить', async () => {
    busy = true; const acc = calc(), k = acc.V / bag.V, pause = (ms) => new Promise((q) => setTimeout(q, ms)); E.spend(G, 'other', 10 + h * 6);
    if (k > 1.05) { setPrim('Капает', true); for (let i = 1; i <= 22; i++) { bagUI.level = Math.min(1, 0.24 * (1 + ((k - 1) * i) / 22)); paint(); if (i % 3 === 0) sfx('drop'); await pause(75); } await pause(300); }
    bagUI = null; worksOn = true; cam('tank'); E.release(G, bag, acc); if (G.phase === 'cycle') { G.phase = 'life'; G.care.g = G.recipe ? G.recipe.gPerL * 10 : 1.5; if (G.care.testEvery === 3) G.care.testEvery = 14; } paint(); await Promise.race([fx('release'), pause(1800)]); busy = false; worksOn = false; log(`Выпущено вишен: ${bag.n}. Разница GH при выпуске ${nf(Math.abs(acc.end.gh - G.w.gh), 1)}`); checkpoint('Креветки заселены'); save(); tank(); say(acc.sh + bag.sh > 3 ? 'Креветки сидят неподвижно: перемена была резкой. Ближайшие дни покажут, все ли справились.' : 'Креветки разбежались по мху. Свет до утра лучше не включать.'); }] });
}

/* ───────── шторки ───────── */
export function sheet(name, keep) { const top = keep ? $('#shB').scrollTop : 0; sheetOn = name; const h = sheetHTML(name, API); $('#shT').textContent = h.t; $('#shB').innerHTML = h.b; $('#shB').scrollTop = top; $('#sheet').inert = false; $('#sheet').classList.add('on'); bindSheet(name, $('#shB'), API); $('#shX').focus({ preventScroll: true }); }
export function closeSheet() { sheetOn = null; $('#sheet').classList.remove('on'); $('#sheet').inert = true; if (G && (current === 'tank' || current === 'care') && !busy) tank(); else if (current === 'arrange') extras.draw(); }
const API = { get extras() { return extras; }, sound: (v) => sound(v), get G() { return G; }, E, C, nf, N, plural, dstr, tv, TN, esc, total, sheet, closeSheet, setOpt, getOpt, checkpoints, loadCheckpoint, fresh, recipeText, tank, save, bucket: () => { closeSheet(); bucket('change'); }, title: () => { closeSheet(); save(true); title(); } };

/* ───────── ввод ───────── */
$('#menuBtn').onclick = () => { if (!busy) sheet('menu'); }; $('#shX').onclick = closeSheet; $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); }); for (const x of ['pointerup', 'click', 'keydown']) addEventListener(x, () => snd.wake(), true); $('#sndBtn').onclick = () => { sound(!opts.sound); if (opts.sound) sfx('note'); };
$('#viewBtn').onclick = () => { if (busy || !scene) return; if ((scene.zoom?.() || 1) > 1.05) return scene.zoomReset(); angle = { tank: 'surface', surface: 'room', room: 'tank' }[angle] || 'tank'; cam(angle); paint(); };
document.addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) { b.classList.add('pressed'); sfx('tap'); } }); for (const x of ['pointerup', 'pointercancel', 'pointerleave']) document.addEventListener(x, () => document.querySelectorAll('.pressed').forEach((b) => b.classList.remove('pressed')), true);
document.addEventListener('gesturestart', (e) => e.preventDefault()); document.addEventListener('contextmenu', (e) => { if (e.target.closest('.stage')) e.preventDefault(); });
addEventListener('keydown', (e) => { if (sheetOn) { if (e.key === 'Escape') closeSheet(); return; } if (busy) return; if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('button,input')) { e.preventDefault(); enter?.(); } else if (e.key === 'Escape') { if (esc_) esc_(); else sheet('menu'); } else if (/^[1-6]$/.test(e.key)) document.querySelectorAll('#dock .ch, #dock .tool')[+e.key - 1]?.click(); });
{ // сцена: один палец крутит или ведёт сифон, два приближают, нажатие выбирает
  const st = $('#c'), pt = new Map(); let mv = 0, pin = null, held = false; const free = () => ['tank', 'look', 'title', 'watch', 'night'].includes(current) && !busy, zoomOn = () => (['tank', 'arrange', 'night'].includes(current) || viewName === 'close') && !busy && scene?.zoomBy;
  const two = () => { const [a, b] = [...pt.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  st.addEventListener('pointerdown', (e) => { if (!pt.size) mv = 0; pt.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { st.setPointerCapture(e.pointerId); } catch { /* нет */ } if (dk.hold && pt.size === 1 && !busy) { held = true; dk.hold.start(e.clientX, e.clientY); } else if (pt.size === 2) { if (held && current === 'arrange') { held = false; dk.hold.end(); } mv = 99; pin = two(); } });
  st.addEventListener('pointermove', (e) => { const p = pt.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; mv += Math.abs(dx) + Math.abs(dy); p.x = e.clientX; p.y = e.clientY; if (held) return dk.hold?.move(p.x, p.y);
    if (pt.size === 2 && pin) { const q = two(); if (zoomOn()) { scene.zoomBy(q.d / Math.max(20, pin.d), q.x, q.y); scene.panBy?.(q.x - pin.x, q.y - pin.y); } pin = q; } else if (pt.size === 1 && mv > 8) { if (zoomOn() && viewName !== 'close' && scene.zoom() > 1.05) scene.panBy(dx, dy); else scene?.orbit?.(dx, dy); } });
  const up = (e) => { const had = pt.delete(e.pointerId); if (pt.size < 2) pin = null; if (held && !pt.size) { held = false; dk.hold?.end(); return; } if (!had || e.type === 'pointercancel' || pt.size || mv > 8 || !scene || !G) return; const x = e.clientX, y = e.clientY; if (dk.tap && !busy) return dk.tap(x, y); if (!free() || current === 'title') return;
    let p = null; try { p = scene.pick(x, y); } catch { /* нет */ } if (current === 'watch') { if (['shrimp', 'fish', 'snail'].includes(p?.type)) extras.watchP(p.id, p.type); return; } if (p?.type === 'shrimp' && G.s.some((s) => s.i === p.id)) look(p.id); else if (['fish', 'snail', 'cat'].includes(p?.type) && !(p.type === 'cat' && current === 'look')) lookAt(p.id, p.type); else if (current === 'look') tank(); else if (p?.type === 'filter') G.broken ? careDo('pump') : careP(); else if (p?.type === 'heater') careDo('heat'); };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  st.addEventListener('wheel', (e) => { if (!zoomOn()) return; e.preventDefault(); scene.zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), e.clientX, e.clientY); }, { passive: false });
}
const fixScroll = () => scrollTo(0, 0); addEventListener('orientationchange', fixScroll); visualViewport?.addEventListener('resize', fixScroll);
document.addEventListener('visibilitychange', () => { if (document.hidden && G && current !== 'title') save(true); });

/* ───────── звук: фильтр слышно, а когда он замолчал, это тоже слышно ───────── */
export function sound(on) { setOpt('sound', on); snd.toggle(on); }
setInterval(() => { if (G && !document.hidden) snd.tick({ filter: G.cfg.filter, clog: G.b.clog, run: G.V > 0.5 && !G.broken && (current === 'title' || E.env(G).power || G.batt > G.h) }); }, 100);

/* ───────── руки: капельный тест и сифон ───────── */
hands = createHands({ get G() { return G; }, E, TN, tv, nf, plural, dock, setLine, setPrim, setEnter: (f) => { enter = f; }, choices, cam, tank, paint, fx, stream, sfx, log, say, save, works, autoChange, finishTest, busy: (v) => { busy = v; }, scene: () => scene });

/* ───────── декор, блокнот, наблюдение ───────── */
const extras = createExtras({ get G() { return G; }, E, C, nf, N, plural, dstr, esc, dock, setLine, setPrim, setEnter: (f) => { enter = f; }, choices, cam, tank, waterP: () => waterP(), careP: () => careP(), look: (i) => look(i), lookAt: (i, t) => lookAt(i, t), paint, fx, sfx, log, say, save, sheet, closeSheet, works, setOpt, getOpt, pics, applyBuy: () => applyBuy(), shopAt: (k) => shop(C.SHOP.findIndex((s) => s.key === k)), night: (on) => { hourLock = on ? 1 : null; }, focus: (id, type) => { focusId = id; focusType = type; cam('close'); }, scene: () => scene });
/* раз в неделю снимок с одного места */
function pics() { const p = store.get('pics'); return p && G && p.seed === G.seed ? p.l : []; }
let photoT = 0; function photoSoon() { clearTimeout(photoT); if (!scene || G.V < 0.5 || G.phase === 'fill' || G.h - (G.picH ?? -999) < 24 * 7) return; photoT = setTimeout(() => { if (current !== 'tank' || busy || viewName !== 'tank' || document.hidden || (scene.zoom?.() || 1) > 1.05) return; try { const c = $('#c'), q = document.createElement('canvas'), w = Math.min(c.width, c.height), k = 360 / w; q.width = q.height = 360; scene.tick(0); q.getContext('2d').drawImage(c, (c.width - w) / 2, (c.height - w) * 0.56, w, w, 0, 0, 360, 360); const n = G.s.filter((s) => s.L >= 9).length, l = pics().filter((p) => p.h < G.h); l.push({ h: G.h, d: E.dayNo(G) - (G.fillDay || 0), n, j: G.s.length - n, s: q.toDataURL('image/jpeg', 0.7) }); while (l.length > 40) l.splice(1, 1); store.set('pics', { seed: G.seed, l }); G.picH = G.h; } catch { /* снимок не обязателен */ } }, 1100); }

/* ───────── запуск ───────── */
async function boot() {
  const bar = (p, t) => { $('#boot i').style.setProperty('--w', p + '%'); if (t) $('#bootTxt').textContent = t; }; bar(12);
  snd.toggle(!!opts.sound, true); title(); $('#logo').hidden = false; initCloud();
  try {
    const { createScene } = await import('./scene.js'); bar(60, 'Сажаю растения'); await new Promise((r) => setTimeout(r, 30));
    const cv = $('#c'), rm = matchMedia('(prefers-reduced-motion: reduce)').matches, low = (navigator.hardwareConcurrency || 4) <= 2 || /quality=low/.test(location.search);
    scene = await createScene(cv, { quality: low ? 'low' : 'high', reducedMotion: rm, seed: 7 }); let dprK = 1; const fit = () => { const r = $('#stage').getBoundingClientRect(); scene.resize(Math.round(r.width), Math.round(r.height), Math.min(devicePixelRatio || 1, 2) * dprK); frame(); }; fit(); new ResizeObserver(fit).observe($('#stage'));
    window.__scene = scene; paint(); cam(viewName, true); hud(); bar(100); let last = performance.now(), n = 0, sum = 0; const loop = (t) => { const raw = t - last, dt = Math.min(0.05, raw / 1000); last = t;
      if (!document.hidden) { scene.tick(dt); if (!busy && raw < 400) { sum += raw; if (++n >= 50) { const avg = sum / n; n = sum = 0; if (avg > 27 && dprK > 0.55) { dprK *= 0.82; fit(); } } } } // не хватает кадров — чуть снижаем чёткость
      if (!window.__stop) requestAnimationFrame(loop); }; scene.tick(0.016); requestAnimationFrame(loop); $('#boot').classList.add('off');
  } catch (e) { console.error(e); bar(0, 'Трёхмерная сцена не запустилась на этом устройстве. Сам симулятор работает: управление внизу.'); }
}
window.__GAME__ = { get G() { return G; }, set(o) { if (o.G) { G = E.migrate(typeof o.G === 'string' ? JSON.parse(o.G) : o.G); goalsSeen(); } notes = []; pend = null; $('#logo').hidden = true; hourLock = null; if (o.go) o.go(this.ui); }, ui: { title, shop, check, build, bucket, tank, feedP, waterP, testP, careP, lifeP, sellers, pack, arrive, drip, ask, look, sheet, fresh, why, careDo, others, wait, changeP, hands, lookAt, fixCat: (v) => { catNow = v; paint(); } }, get current() { return current; }, get notes() { return notes; }, E, note: (n) => { notes.push(n); tank(); } };
boot();
