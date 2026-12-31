// folk.js — список жителей: поиск по словам и отбор по группам. Ничего не меняет в аквариуме, только читает.
const FEW = 40, MANY = 80, SN = { r: 'Катушка', m: 'Мелания', n: 'Неритина', h: 'Хелена' };
const plain = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ').toLowerCase().replace(/ё/g, 'е'), up = (s) => s[0].toUpperCase() + s.slice(1);

export function createFolk({ E, nf, N, G, A, whoRow }) {
  const st = { q: '', k: 'all', n: MANY }; // что ищем, какая группа, сколько строк показать
  const day = (g, x) => Math.max(1, Math.round((g.h - x.b) / 24)), life = (d) => (d > 60 ? N(Math.round(d / 30), 'месяц', 'месяца', 'месяцев') : N(d, 'день', 'дня', 'дней'));
  const btn = (x, id, t, s) => `<button data-x="${x}" data-id="${id}"><span>${t}</span><small>${s}</small></button>`;
  // группа: ключ, заголовок, жители, строка, слова для поиска
  function groups(g) {
    const sh = g.s.slice().sort((a, b) => !!g.nm[b.i] - !!g.nm[a.i] || (b.eg > 0) - (a.eg > 0) || b.L - a.L), big = sh.filter((s) => s.L >= 9 || g.nm[s.i]), row = (s) => whoRow(g, s, day(g, s)), L = g.land, out = [];
    const add = (k, t, l, r, w) => { if (l.length) out.push({ k, t, l, r, w: w || (() => '') }); }, word = (s) => (s.k === 'a' ? 'амано' : s.x === 'f' ? 'креветка вишня самка' : 'креветка вишня самец') + (s.eg > 0 ? ' с икрой' : '') + (s.L < 13.5 ? ' подросток' : '');
    add('nm', 'С именами', big.filter((s) => g.nm[s.i]), row, word); add('egg', 'С икрой', big.filter((s) => s.eg > 0), row, word); add('f', 'Самки', big.filter((s) => s.k !== 'a' && s.x === 'f' && s.L > s.Lm), row, word); add('m', 'Самцы', big.filter((s) => s.k !== 'a' && s.x === 'm' && s.L > 13), row, word);
    add('kid', 'Подростки', big.filter((s) => s.k !== 'a' && !(s.x === 'f' ? s.L > s.Lm : s.L > 13)), row, word); add('ama', 'Амано', big.filter((s) => s.k === 'a'), row, word);
    add('fish', 'Рыбы', g.f, (f) => btn('fish', f.i, up(E.FISH[f.k].ru), `${nf(f.L)} мм`), () => 'рыба рыбка сом'); add('sn', 'Улитки', g.sn, (s) => btn('snail', s.i, SN[s.k], `${nf(s.L)} мм`), () => 'улитка');
    if (L) { const hid = (c) => (c.hid > g.h ? 'закопался перед линькой' : c.eg > 0 ? 'с икрой' : c.e < 0.35 ? 'голодный' : life(day(g, c))); add('crab', 'Крабы', L.crab.slice().sort((a, b) => b.L - a.L), (c) => btn('crab', c.i, `${c.L < 15 ? 'Крабик' : c.x === 'f' ? 'Крабиха' : 'Краб'}, ${nf(c.L * 0.84)} мм`, hid(c)), () => 'краб вампировый'); add('mini', 'Микрокрабы', L.mini, (c) => btn('crab', c.i, 'Микрокраб', life(day(g, c))), () => 'краб'); }
    return { out, small: sh.length - big.length };
  }
  function list(g, { out, small }) {
    const q = st.q.trim().toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean), hit = (o, x) => { const t = plain(o.r(x)) + ' ' + o.w(x); return q.every((w) => t.includes(w)); };
    if (st.k === 'all' && !q.length) { // без отбора: каждый один раз, в первой подходящей группе
      const seen = new Set(); return out.map((o) => { const l = o.l.filter((x) => !seen.has(x.i) && seen.add(x.i)); return l.length ? `<h3>${o.k === 'f' && out.some((z) => z.k === 'egg') ? 'Самки без икры' : o.t}, ${nf(l.length)}</h3>${l.slice(0, FEW).map(o.r).join('')}${l.length > FEW ? `<button class="more" data-fk="${o.k}">Показать всех: ${nf(o.l.length)}</button>` : ''}` : ''; }).join('') + (small ? `<p>И ${N(small, 'малёк', 'малька', 'мальков')}.</p>` : '');
    }
    const seen = new Set(), rows = []; for (const o of out) if (st.k === 'all' || o.k === st.k) for (const x of o.l) if (!seen.has(x.i) && (!q.length || hit(o, x))) { seen.add(x.i); rows.push(o.r(x)); }
    if (!rows.length) return `<p>Никого не нашлось. Попробуй имя, размер, характер или цвет: «смелая», «25 мм», «синяя».</p>`;
    return `<h3>${N(rows.length, 'житель', 'жителя', 'жителей')}</h3>${rows.slice(0, st.n).join('')}${rows.length > st.n ? `<button class="more" data-fm="1">Показать ещё ${nf(Math.min(MANY, rows.length - st.n))}</button>` : ''}`;
  }
  const chips = ({ out }) => { if (st.k !== 'all' && !out.some((o) => o.k === st.k)) st.k = 'all'; return out.length < 2 ? '' : [{ k: 'all', t: 'Все' }, ...out].map((o) => `<button data-fk="${o.k}" aria-pressed="${st.k === o.k}">${o.t}${o.l ? `<i>${nf(o.l.length)}</i>` : ''}</button>`).join(''); };
  return {
    sheet() {
      const g = G(), z = groups(g), n = z.out.reduce((a, o) => a + (o.k === 'nm' || o.k === 'egg' ? 0 : o.l.length), 0); if (!z.out.length) return { t: 'Жители', b: '<p>Пока никого нет.</p>' }; if (n < 8) { st.q = ''; st.k = 'all'; } st.n = MANY;
      return { t: 'Жители', b: `${n >= 8 ? `<input type="search" id="fkQ" value="${A.esc(st.q)}" placeholder="Имя, размер, характер" aria-label="Найти жителя" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><div class="fk" id="fkC">${chips(z)}</div>` : ''}<div class="menu" id="fkL">${list(g, z)}</div>` };
    },
    bind(el) {
      const q = el.querySelector('#fkQ'), c = el.querySelector('#fkC'), l = el.querySelector('#fkL'); if (!l) return; let z = null; const draw = (all) => { const g = G(); z ||= groups(g); if (all && c) { const x = c.scrollLeft; c.innerHTML = chips(z); c.scrollLeft = x; } l.innerHTML = list(g, z); };
      if (q) { q.oninput = () => { st.q = q.value; st.n = MANY; draw(); }; q.onkeydown = (e) => { if (e.key === 'Enter') q.blur(); }; }
      const pick = (e) => { const b = e.target.closest('[data-fk],[data-fm]'); if (!b) return; e.stopPropagation(); if (b.dataset.fm) st.n += MANY; else { st.k = b.dataset.fk; st.n = MANY; if (l.contains(b)) el.scrollTop = 0; } draw(1); if (b.dataset.fk) c?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }; if (c) c.onclick = pick; l.onclick = pick;
    },
  };
}
