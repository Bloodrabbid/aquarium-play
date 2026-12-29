// То, что делаешь руками: капельный тест и сифон. Игра даёт сюда всё нужное через ctx.
export const COL = { nh4: [[0, '#f2dc5a'], [0.25, '#d9d857'], [0.5, '#b9cf55'], [1, '#8bbf52'], [2, '#5aa84d'], [4, '#2f8b46'], [8, '#156a3b']], no2: [[0, '#f4ecc0'], [0.05, '#f3dcc3'], [0.1, '#f2c7c0'], [0.25, '#eda9b5'], [0.5, '#e283a4'], [1, '#d15a92'], [2, '#b7347f'], [5, '#8f1868']], no3: [[0, '#f4e87a'], [5, '#f5cf5c'], [10, '#f3b148'], [20, '#ec8a3a'], [40, '#de6231'], [80, '#c23e2b'], [160, '#981f26']], ph: [[5, '#e8903a'], [6, '#e9c43e'], [6.5, '#c8cf4a'], [7, '#8cc255'], [7.5, '#4fae72'], [8, '#2f93a0'], [8.5, '#2a6bb0'], [9, '#31459c']] };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), mix = (a, b, t) => '#' + hex(a).map((x, i) => Math.round(x + (hex(b)[i] - x) * t).toString(16).padStart(2, '0')).join('');
export function shade(k, v) { const s = COL[k], f = k === 'ph' ? (x) => x : Math.sqrt; if (v <= s[0][0]) return s[0][1]; for (let i = 1; i < s.length; i++) if (v <= s[i][0]) return mix(s[i - 1][1], s[i][1], (f(v) - f(s[i - 1][0])) / (f(s[i][0]) - f(s[i - 1][0]))); return s.at(-1)[1]; } // цвет между ступенями шкалы
const TITR = { gh: ['#c8402f', '#3f9a62', 'Капать по одной, пока красная вода не станет зелёной. Одна капля — один градус.'], kh: ['#3a6fc4', '#e2b93a', 'Капать по одной, пока синяя вода не станет жёлтой. Одна капля — один градус.'] };
const el = (h) => { const d = document.createElement('div'); d.innerHTML = h; return d.firstElementChild; };

export function createHands(X) {
  let vial = null, tool = null, kill = null;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ── капельный тест: капли считает игрок, цвет сверяет игрок ── */
  function handTest(kinds) {
    const r = {}; let i = 0, live = true; const G = X.G, stop = () => { live = false; vial = null; X.tank(); };
    kill = () => { live = false; vial = null; }; X.cam('test'); next();
    function next() { if (!live) return; if (i >= kinds.length) { vial = null; X.cam('tank'); return X.finishTest(r); } vial = { on: true, fill: 0.5, colour: '#eef3f1', drops: 0, shake: false }; X.paint(); (TITR[kinds[i]] ? titr : tone)(kinds[i]); }
    const put = (k, v) => { r[k] = v; i++; next(); };
    function titr(k) {
      const truth = X.E.readTest(G, k), [a, b, line] = TITR[k]; let n = 0; const box = el('<div class="cnt"><b>0</b><span>капель</span></div>');
      const drop = () => { if (n > truth + 4) return X.setLine('Цвет давно сменился. Можно записывать.'); n++; X.fx('dropIn', { colour: a }); X.sfx('drop'); vial = { ...vial, drops: n, colour: n >= truth ? b : n === truth - 1 && truth > 2 ? mix(a, b, 0.25) : a }; setTimeout(X.paint, 300); box.children[0].textContent = n; box.children[1].textContent = X.plural(n, 'капля', 'капли', 'капель'); const s = document.querySelector('#dock [data-a=s0]'); if (s) s.disabled = false; };
      X.dock({ id: 'drop', title: X.TN[k][0] === 'GH' ? 'Жёсткость GH' : 'Жёсткость KH', aux: kinds.length > 1 ? `${i + 1} из ${kinds.length}` : '', line, short: 1, back: stop, body: box, tap: drop, sec: [['Записать', () => n && put(k, n), '', ' w']], prim: ['Капнуть', drop] });
      document.querySelector('#dock [data-a=s0]').disabled = true;
    }
    function tone(k) {
      const name = X.TN[k][0], need = { nh4: 5, no2: 4, no3: 6, ph: 3 }[k], real = X.E.exact(G)[k]; let n = 0, wait = false;
      const drop = async () => { if (wait || !live) return; n++; X.fx('dropIn', { colour: COL[k][0][1] }); X.sfx('drop'); vial = { ...vial, drops: n, colour: mix('#eef3f1', COL[k][0][1], n / need) }; setTimeout(X.paint, 300); if (n < need) return X.setPrim(`Капнуть, ещё ${need - n}`);
        wait = true; X.setPrim('Взболтать и ждать', true); await pause(500); vial = { ...vial, shake: true }; X.paint(); await pause(1100); if (!live) return; vial = { ...vial, shake: false, colour: shade(k, real) }; X.paint(); await pause(700); if (live) scale(); };
      X.dock({ id: 'drop', title: name, aux: kinds.length > 1 ? `${i + 1} из ${kinds.length}` : '', line: `В пробирке 5 мл воды из аквариума. Нужно ${need} ${X.plural(need, 'капля', 'капли', 'капель')} реагента.`, short: 1, back: stop, tap: drop, prim: [`Капнуть, ещё ${need}`, drop] });
      function scale() {
        let v; const S = COL[k].filter(([x]) => k !== 'ph' || (x >= 6 && x <= 8.5)), box = el(`<div class="cmp" data-ui="choices"><i style="background:${shade(k, real)}"></i><div style="grid-template-columns:repeat(${S.length},minmax(0,1fr))">${S.map(([x, c], q) => `<button data-q="${q}" aria-checked="false" aria-label="${X.tv(k, x)}" style="--k:${c}"><u></u>${X.tv(k, x)}</button>`).join('')}</div></div>`), ok = () => v !== undefined && put(k, v);
        box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; e.stopPropagation(); v = S[+b.dataset.q][0]; for (const x of box.querySelectorAll('button')) x.setAttribute('aria-checked', x === b); X.setPrim('Записать ' + X.tv(k, v)); X.setEnter(ok); };
        X.dock({ id: 'scale', title: name, aux: kinds.length > 1 ? `${i + 1} из ${kinds.length}` : '', line: 'Сверху цвет из пробирки. На какой он похож больше всего?', short: 1, back: stop, body: box, prim: ['Выбрать цвет', ok, true] });
      }
    }
  }

  /* ── сифон: ведёшь пальцем по грунту, грязь уходит там, где провёл ── */
  function siphon(recipe, pct = 20) {
    const G = X.G, sc = X.scene(), g = X.E.geo(G); if (!sc?.siphonAt) return X.autoChange(pct);
    const V0 = G.V, V1 = V0 * (1 - pct / 100), NX = 12, NZ = 6, clean = new Float32Array(NX * NZ), mulm0 = G.b.mulmN, food0 = G.b.foodN, kids = []; let done = false, down = false, x = 0, y = 0, last = performance.now(), tp = 0, seen = 0, full = false, miss = 0;
    kill = () => { done = true; tool = null; }; tool = { on: true }; X.cam('tank'); sc.zoomReset?.(true); X.works(true); X.paint();
    const cover = () => clean.reduce((a, b) => a + Math.min(1, b), 0) / clean.length, box = el(`<div class="cnt two2"><div><b>0 из ${X.nf(V0 - V1, 1)} л</b><span>слито</span></div><div><b>0 %</b><span>дна пройдено</span></div></div>`);
    const upd = () => { const v = V0 - G.V, b = box.querySelectorAll('b'); b[0].textContent = `${X.nf(v, 1)} из ${X.nf(V0 - V1, 1)} л`; b[1].textContent = X.nf(cover() * 100) + ' %'; X.setPrim(full ? 'Залить свежую' : v > 0.3 ? 'Хватит, заливать' : 'Сначала слить воду', v <= 0.3); };
    const tick = (t) => { if (done) return; const dt = Math.min(0.06, (t - last) / 1000); last = t;
      if (down && G.V <= V1 + 0.01 && !full) { full = true; X.setLine('Слито сколько хотели. Осталось залить свежую воду.'); sc.siphonAt(x, y, false); upd(); }
      if (down && !full) { const q = sc.siphonAt(x, y, true) || {}; if (q.inside === false) { if ((miss += dt) > 0.7 && miss < 90) { miss = 99; X.setLine('Ниже: колокол сифона должен стоять на грунте.'); } } else { if (miss) { if (miss > 90) X.setLine('Вести пальцем по грунту, не отрывая.'); miss = 0; } X.E.drain(G, g.full * 0.03 * dt, false); const cx = Math.floor((q.x / g.L + 0.5) * NX), cz = Math.floor((q.z / g.W + 0.5) * NZ);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = cx + i, b = cz + j; if (a < 0 || b < 0 || a >= NX || b >= NZ) continue; const c = b * NX + a, was = Math.min(1, clean[c]); clean[c] = Math.min(1, clean[c] + dt * (i || j ? 0.7 : 2.6)); const d = (clean[c] - was) / clean.length; if (d > 0) X.E.suck(G, mulm0 * d * 0.92, food0 * d * 0.95); }
        for (const id of q.near || []) { const s = G.s.find((k) => k.i === id); if (s && s.L < 7 && Math.random() < 0.55 * dt) { const o = X.E.takeOut(G, id); if (o) kids.push(o); } } }
        X.sfx('siphon'); } else if (down === false && x) sc.siphonAt(x, y, false);
      if (t - tp > 130) { tp = t; X.paint(); if (++seen % 2) upd(); } requestAnimationFrame(tick); };
    const finish = () => { if (V0 - G.V <= 0.3 || done) return; done = true; tool = null; X.paint(); const v = V0 - G.V, cv = cover(); if (!kids.length) return pourBack(v, cv);
      let c; const go = () => { if (!c) return; if (c === 'save') { for (const s of kids) { s.sh += 0.6; X.E.putBack(G, s); } X.E.spend(G, 'water', 6); } else { G.stat.lost += kids.length; X.log(`Вылито вместе с водой мальков: ${kids.length}`, 1); } pourBack(v, cv, c === 'save' ? kids.length : 0); };
      X.dock({ id: 'kids', title: 'В ведре кто-то плавает', line: `Вместе с грязью трубка утянула ${kids.length} ${X.plural(kids.length, 'малька', 'мальков', 'мальков')}. ${kids.length === 1 ? 'Его' : 'Их'} видно только на светлом дне ведра.`, body: X.choices([{ v: 'save', n: 'Выловить пипеткой', s: '6 минут' }, { v: 'no', n: 'Вылить как есть' }], null, (o) => { c = o.v; X.setPrim('Готово'); X.setEnter(go); }), prim: ['Выбрать', go, true] }); };
    async function pourBack(v, cv, saved) { const own = X.pourIn?.(); if (own) { await own; X.E.refill(G, recipe); } else { X.busy(true); await X.stream('pour', X.E.geo(G).full - G.V, G.V, X.E.geo(G).full, () => X.E.refill(G, recipe)); } X.works(false); X.busy(false); X.log(`Подмена ${X.nf((v / V0) * 100)} % воды, дно пройдено на ${X.nf(cv * 100)} %`); X.paint(); X.save(); X.tank(); X.say(saved ? `Мальки вернулись домой. Подменили ${X.nf((v / V0) * 100)} % воды.` : cv > 0.6 ? `Подменили ${X.nf((v / V0) * 100)} % воды, дно чистое.` : `Подменили ${X.nf((v / V0) * 100)} % воды. На дне ещё осталась грязь.`); }
    const quit = () => { if (V0 - G.V > 0.3) return finish(); done = true; tool = null; X.works(false); X.tank(); };
    X.dock({ id: 'siphon', title: 'Сифон', line: 'Вести пальцем по грунту, не отрывая.', short: 1, back: quit, body: box, hint: 'План: за раз 10–20 % воды, это 3–5 литров. Весь грунт за один раз чистить не нужно.', hold: { start(a, b) { down = true; x = a; y = b; }, move(a, b) { x = a; y = b; }, end() { down = false; } }, prim: ['Сначала слить воду', finish, true] });
    requestAnimationFrame(tick);
  }
  return { handTest, siphon, cancel() { kill?.(); kill = null; }, vial: () => vial, tool: () => tool };
}
