// items.js — the shelf: what can be put into the tank. Pure data, used by the simulator, the shop and the scene.
// s: scale in a 30-litre tank; r: footprint radius; n name, p price, w×h size in cm, m what it is made of;
// e: what it does to life — surf m² for biofilm, hide shelter, vol litres pushed out, tan tea colour, gh hardness, cu copper
export const ITEMS = {
  tower: { s: 1.15, r: 3.7, n: 'Башня в руинах', p: 1450, w: 8, h: 15, m: 'керамика без глазури', e: { surf: 0.05, hide: 0.35, vol: 0.18 } },
  gate: { s: 1.1, r: 4, n: 'Арка', p: 890, w: 8, h: 9, m: 'керамика без глазури', e: { surf: 0.02, hide: 0.12, vol: 0.09 } },
  temple: { s: 1.03, r: 5.6, n: 'Храм с колоннами', p: 1650, w: 11, h: 11, m: 'керамика без глазури', e: { surf: 0.035, hide: 0.2, vol: 0.12 } },
  column: { s: 1.08, r: 3.4, n: 'Упавшая колонна', p: 290, w: 9, h: 1.5, m: 'керамика без глазури', e: { surf: 0.006, hide: 0.06, vol: 0.02 } },
  amphora: { s: 0.96, r: 2.6, n: 'Амфора', p: 420, w: 5, h: 3, m: 'обожжённая глина', e: { surf: 0.008, hide: 0.15, vol: 0.03 } },
  rubble: { s: 1.05, r: 2.4, n: 'Обломки стены', p: 180, w: 6, h: 1, m: 'керамика без глазури', e: { surf: 0.004, hide: 0.05, vol: 0.01 } },
  slab: { s: 1.08, r: 1.5, n: 'Каменная плитка', p: 60, w: 3, h: 0.5, m: 'керамика без глазури', e: { surf: 0.001, vol: 0.003 } },
  ship: { s: 1.2, r: 8, n: 'Затонувший корабль', p: 2900, w: 24, h: 17, m: 'смола для аквариума', e: { surf: 0.09, hide: 0.6, vol: 0.12 } },
  chest: { s: 1.12, r: 2, n: 'Сундук', p: 560, w: 4, h: 3, m: 'смола для аквариума', e: { surf: 0.006, hide: 0.05, vol: 0.03 } },
  barrel: { s: 1.16, r: 1.8, n: 'Бочка на боку', p: 390, w: 4, h: 3, m: 'смола для аквариума', e: { surf: 0.005, hide: 0.03, vol: 0.03 } },
  barrel2: { s: 1.05, r: 1.4, n: 'Бочка стоячая', p: 390, w: 3, h: 3, m: 'смола для аквариума', e: { surf: 0.004, hide: 0.02, vol: 0.02 } },
  anchor: { s: 0.88, r: 2.6, n: 'Якорь', p: 340, w: 5, h: 1, m: 'смола для аквариума', e: { surf: 0.003, hide: 0.03, vol: 0.01 } },
  bridge: { s: 1.17, r: 5.2, n: 'Красный мостик', p: 980, w: 13, h: 6, m: 'смола для аквариума', e: { surf: 0.02, hide: 0.2, vol: 0.03 } },
  lantern: { s: 1.14, r: 2.4, n: 'Каменный фонарь', p: 870, w: 6, h: 12, m: 'гранит', e: { surf: 0.02, hide: 0.08, vol: 0.06 } },
  pagoda: { s: 1.14, r: 3, n: 'Пагода', p: 1250, w: 7, h: 13, m: 'гранит', e: { surf: 0.03, hide: 0.12, vol: 0.08 } },
  rock1: { s: 1.2, r: 2.9, n: 'Большой валун', p: 350, w: 7, h: 5, m: 'базальт', e: { surf: 0.012, hide: 0.06, vol: 0.12 } },
  rock2: { s: 1.2, r: 2.4, n: 'Валун', p: 250, w: 6, h: 3.5, m: 'базальт', e: { surf: 0.009, hide: 0.05, vol: 0.07 } },
  rock3: { s: 1.2, r: 1.5, n: 'Камень', p: 120, w: 3.5, h: 1.5, m: 'базальт', e: { surf: 0.003, hide: 0.02, vol: 0.02 } },
  stream: { s: 1.0, r: 2, free: 1, n: 'Сухой ручей', p: 240, w: 6, h: 0.5, m: 'речная галька', e: { surf: 0.012, hide: 0.05, vol: 0.05 } },
  step: { s: 1.2, r: 1.4, n: 'Плоский камень', p: 80, w: 3, h: 0.5, m: 'базальт', e: { surf: 0.001, vol: 0.004 } },
  stump: { s: 1.26, r: 5, n: 'Полый пень', p: 1750, w: 14, h: 12, m: 'керамика без глазури', e: { surf: 0.06, hide: 0.5, vol: 0.2 } },
  log: { s: 1.22, r: 3.6, n: 'Полое бревно', p: 780, w: 11, h: 4, m: 'керамика без глазури', e: { surf: 0.025, hide: 0.35, vol: 0.06 } },
  fly: { s: 1.24, r: 2.6, n: 'Мухоморы', p: 640, w: 7, h: 10, m: 'глазурь для посуды', e: { surf: 0.008, hide: 0.08, vol: 0.02 } },
  shroom: { s: 1.26, r: 2, n: 'Подберёзовики', p: 420, w: 5, h: 5, m: 'глазурь для посуды', e: { surf: 0.004, hide: 0.06, vol: 0.01 } },
  shroom2: { s: 1.26, r: 1.3, n: 'Грибы малые', p: 230, w: 3, h: 3, m: 'глазурь для посуды', e: { surf: 0.002, hide: 0.03, vol: 0.004 } },
  hill: { s: 0.97, r: 5.2, n: 'Дом на скале', p: 1850, w: 11, h: 13, m: 'керамика без глазури', e: { surf: 0.04, hide: 0.35, vol: 0.28 } },
  mill: { s: 0.97, r: 4.4, n: 'Башня с крышей', p: 1560, w: 9, h: 15, m: 'керамика без глазури', e: { surf: 0.04, hide: 0.3, vol: 0.2 } },
  cottage: { s: 0.97, r: 3.2, n: 'Домик', p: 940, w: 6, h: 6, m: 'керамика без глазури', e: { surf: 0.018, hide: 0.3, vol: 0.05 } },
  hut: { s: 0.97, r: 2.7, n: 'Хижина', p: 780, w: 5, h: 6, m: 'керамика без глазури', e: { surf: 0.013, hide: 0.25, vol: 0.04 } },
  pot: { s: 1.1, r: 3, n: 'Глиняный горшок', p: 70, w: 5, h: 4, m: 'обожжённая глина', e: { surf: 0.012, hide: 0.3, vol: 0.05 } },
  tubes: { s: 0.9, r: 3.2, n: 'Трубочки для креветок', p: 520, w: 6, h: 5, m: 'обожжённая глина', e: { surf: 0.04, hide: 0.6, vol: 0.06 } },
  root: { s: 1.0, r: 5, n: 'Корень', p: 690, w: 12, h: 8, m: 'мопани, вымоченный', wood: 1, e: { surf: 0.06, hide: 0.25, vol: 0.12, tan: 0.6 } },
  coco: { s: 1.05, r: 3.4, n: 'Скорлупа кокоса', p: 260, w: 7, h: 3, m: 'скорлупа, выварена', wood: 1, e: { surf: 0.02, hide: 0.35, vol: 0.03, tan: 0.5 } },
  marbles: { s: 1.0, r: 2.6, n: 'Стеклянные шарики', p: 150, w: 7, h: 1.5, m: 'стекло', e: { surf: 0.004, hide: 0.04, vol: 0.02 } },
  shells: { s: 1.1, r: 2.8, n: 'Ракушки с моря', p: 0, w: 7, h: 1.5, m: 'собраны на берегу', e: { surf: 0.006, hide: 0.05, vol: 0.02, gh: 0.02 } },
  castle: { s: 1.1, r: 4.4, n: 'Яркий замок', p: 390, w: 9, h: 14, m: 'крашеный пластик с рынка', e: { surf: 0.02, hide: 0.2, vol: 0.12, cu: 0.95 } },
  coins: { s: 1.0, r: 2.4, n: 'Монетки на счастье', p: 0, w: 5, h: 0.3, m: 'мелочь из кармана', e: { surf: 0.001, cu: 1.5 } },
};
// ready-made sets: [item, u, w, turn], places in fractions of the half length and half width
export const SETS = {
  city: { n: 'Затонувший город', list: [['tower', 0.42, -0.18, -0.32], ['gate', 0.04, -0.36, -0.10], ['temple', -0.42, -0.05, 0.20], ['column', 0.24, 0.58, 0.35], ['amphora', 0.72, 0.42, 0.9], ['rubble', -0.22, 0.56, 0.2], ['slab', -0.02, 0.12, 0.2], ['slab', 0.10, 0.32, -0.15], ['slab', -0.10, 0.36, 0.5]] },
  ship: { n: 'Затонувший корабль', list: [['ship', 0.02, -0.16, 0.16], ['chest', 0.52, 0.50, -0.45], ['barrel', -0.42, 0.52, 0.5], ['barrel2', -0.66, 0.36, 0.3], ['anchor', 0.10, 0.56, 0.2], ['amphora', 0.78, 0.16, 1.2]] },
  japan: { n: 'Японский сад', list: [['stream', 0.02, 0.06, 0], ['bridge', 0.02, 0.08, 0.10], ['lantern', 0.62, 0.02, 0.3], ['pagoda', -0.46, -0.36, 0.5], ['rock1', 0.34, -0.50, 0.2], ['rock2', -0.76, 0.20, 0.4], ['rock3', -0.58, 0.50, 1.0], ['rock3', 0.80, 0.44, 0.5], ['step', -0.24, 0.62, 0.3], ['step', -0.39, 0.74, 0.8], ['step', 0.36, 0.72, 0.1]] },
  forest: { n: 'Лесной пень', list: [['stump', -0.22, -0.20, 0.05], ['log', 0.46, 0.04, -0.42], ['fly', 0.24, -0.46, 0.3], ['shroom', -0.66, 0.38, 0], ['shroom2', 0.18, 0.62, 0], ['rock3', 0.74, 0.50, 0.7], ['rock3', -0.40, 0.68, 2]] },
  village: { n: 'Деревня на скалах', list: [['hill', 0.46, -0.24, 0.2], ['mill', -0.34, -0.42, -0.1], ['cottage', -0.52, 0.26, 0.42], ['hut', 0.02, 0.06, -0.1], ['slab', -0.30, 0.58, 0.3], ['slab', -0.12, 0.54, 0.1], ['slab', 0.05, 0.52, -0.2], ['rubble', 0.70, 0.62, 0.3]] },
};

export const sizeK = ({ L, H, W }) => Math.min(1.3, Math.max(0.55, Math.min(L / 41, H / 30, W / 25)));
const sum0 = { surf: 0, hide: 0, vol: 0, tan: 0, gh: 0, cu: 0 }; let key = null, val = sum0;
export function itemSum(items, tank) { // what everything together does; remembered, because it is asked every hour
  if (!items || !items.length) return sum0; const k = items.length + ':' + tank.L + items.map((i) => i.id).join(); if (k === key) return val; key = k; val = { ...sum0 }; const z = sizeK(tank);
  for (const it of items) { const e = ITEMS[it.id]?.e; if (!e) continue; for (const q in e) val[q] = (val[q] || 0) + e[q] * (q === 'surf' ? z * z : q === 'vol' ? z ** 3 : 1); } return val;
}
