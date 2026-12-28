// decor.js — things to furnish the tank with: ITEMS is the catalogue, SETS are ready-made worlds.
// buildDecor(ctx, items, tools): items = [{ id, n, u, w, r }] → { grp, parts, solids, pts, moss, ledge, ground, near }
// Every item is built in its own space (y = 0 is the soil under it, +Z looks at the viewer) and placed with a matrix.
// The same item gives a mesh for the eye and a distance function for the animals, so nobody swims through a wall.
import * as THREE from 'three';
import { ITEMS as META, SETS, sizeK } from './items.js';
export { SETS, sizeK };

const PI = Math.PI, TAU = PI * 2, V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mat = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V3(s, s, s));
const STONE = 0, WOOD = 1, GLAZE = 2, PLASTER = 3, CLAY = 4, GLASS = 5;      // kind of surface, read by the shader

// ---- distance functions in the item's own space
const box = (cx, cy, cz, hx, hy, hz) => (x, y, z) => { const a = Math.abs(x - cx) - hx, b = Math.abs(y - cy) - hy, c = Math.abs(z - cz) - hz, u = a > 0 ? a : 0, v = b > 0 ? b : 0, w = c > 0 ? c : 0; return Math.sqrt(u * u + v * v + w * w) + Math.min(Math.max(a, b, c), 0); };
const cylY = (cx, cz, y0, y1, R0, R1 = R0) => (x, y, z) => { const t = clamp((y - y0) / (y1 - y0)), a = Math.hypot(x - cx, z - cz) - lerp(R0, R1, t), b = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0); };
const rod = (a, b, ra, rb = ra) => { const d = b.clone().sub(a), l2 = d.lengthSq() || 1e-6; return (x, y, z) => { const t = clamp(((x - a.x) * d.x + (y - a.y) * d.y + (z - a.z) * d.z) / l2), p = x - a.x - d.x * t, q = y - a.y - d.y * t, r = z - a.z - d.z * t; return Math.sqrt(p * p + q * q + r * r) - lerp(ra, rb, t); }; };
const cut = (f, ...g) => (x, y, z) => { let d = f(x, y, z); for (const q of g) d = Math.max(d, -q(x, y, z)); return d; };
const ell = (cx, cy, cz, rx, ry, rz) => { const m = Math.min(rx, ry, rz); return (x, y, z) => { const k = Math.hypot((x - cx) / rx, (y - cy) / ry, (z - cz) / rz), g = Math.hypot((x - cx) / (rx * rx), (y - cy) / (ry * ry), (z - cz) / (rz * rz)); return k < 0.05 ? -m : k * (k - 1) / Math.max(g, 1e-4); }; };

class Build {
  constructor(tools, seed) { this.t = tools; this.r = tools.makeRng(seed); this.p = []; this.n = []; this.c = []; this.d = []; this.i = []; this.solids = []; this.flats = []; this.rooms = []; this.M = mat(); this.S = 1; }
  // one item: everything until the next call lives in this space
  item(x, y, z, ry, s) { this.M = mat(x, y, z, 0, ry, 0, s); this.S = s; this.I = this.M.clone().invert(); this.ry = ry; this.o = V3(x, y, z); return this; }
  tone(hex, amp = 0.1) { const c = new THREE.Color(hex), f = 1 + (this.r() - 0.5) * 2 * amp, w = (this.r() - 0.5) * amp * 0.5; return [c.r * f * (1 + w), c.g * f, c.b * f * (1 - w)]; }
  // raw surface: pos and idx in item space (or in m), uv in cm along the grain
  add(pos, idx, uv, col, kind, m = null, nor = null) {
    const o = this.p.length / 3, N = pos.length / 3, X = m ? this.M.clone().multiply(m) : this.M, v = V3(), nm = new THREE.Matrix3().getNormalMatrix(X);
    if (!nor) { nor = new Float32Array(pos.length); const a = V3(), b = V3(), c = V3(); for (let t = 0; t < idx.length; t += 3) { const [i, j, k] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3]; a.set(pos[i], pos[i + 1], pos[i + 2]); b.set(pos[j], pos[j + 1], pos[j + 2]).sub(a); c.set(pos[k], pos[k + 1], pos[k + 2]).sub(a); b.cross(c); for (const q of [i, j, k]) { nor[q] += b.x; nor[q + 1] += b.y; nor[q + 2] += b.z; } } }
    const C = typeof col === 'string' ? this.tone(col) : col, f = typeof C === 'function';
    for (let i = 0; i < N; i++) { v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(X); this.p.push(v.x, v.y, v.z); v.set(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]).applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z); this.c.push(...(f ? C(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) : C)); this.d.push(kind, 0, uv ? uv[i * 2] : pos[i * 3], uv ? uv[i * 2 + 1] : pos[i * 3 + 1]); }
    for (const q of idx) this.i.push(q + o);
  }
  // block with a worn edge: 24 corners, 44 triangles; tb and tt narrow it at the bottom and at the top
  block(w, h, d, m, col, kind = STONE, { bev = 0.07, tb = 1, tt = 1, jit = 0.03 } = {}) {
    const H = [w / 2, h / 2, d / 2], pos = [], nor = [], uv = [], idx = [], id = (sx, sy, sz, ax) => ((sx > 0 ? 1 : 0) | (sy > 0 ? 2 : 0) | (sz > 0 ? 4 : 0)) * 3 + ax, r = this.r, off = r() * 40, long = H[0] >= H[1] && H[0] >= H[2] ? 0 : H[1] >= H[2] ? 1 : 2, wide = long === 0 ? (H[1] > H[2] ? 1 : 2) : long === 1 ? (H[0] > H[2] ? 0 : 2) : H[0] > H[1] ? 0 : 1; bev = Math.min(bev, H[0] * 0.45, H[1] * 0.45, H[2] * 0.45);
    for (let c = 0; c < 8; c++) { const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1], j = [(r() - 0.5) * 2 * jit, (r() - 0.5) * 2 * jit, (r() - 0.5) * 2 * jit]; for (let ax = 0; ax < 3; ax++) { const p = [0, 1, 2].map((k) => s[k] * (H[k] - (k === ax ? 0 : bev)) + j[k]), t = p[1] / h + 0.5; p[0] *= lerp(tb, tt, t); pos.push(...p); const n = [0, 0, 0]; n[ax] = s[ax]; nor.push(...n); uv.push(p[long] + off, p[wide] + p[3 - long - wide] + off * 0.7); } }
    const quad = (a, b, c, e, n) => { const P = (q) => V3(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]), A = P(a), f = P(b).sub(A).cross(P(c).sub(A)); if (f.dot(n) > 0) idx.push(a, b, c, a, c, e); else idx.push(a, c, b, a, e, c); };
    for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) { const [u, v] = [(ax + 1) % 3, (ax + 2) % 3], g = (su, sv) => { const q = [0, 0, 0]; q[ax] = s; q[u] = su; q[v] = sv; return id(...q, ax); }, n = V3(); n.setComponent(ax, s); quad(g(-1, -1), g(1, -1), g(1, 1), g(-1, 1), n); }
    for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) for (const q of [-1, 1]) { const u = (ax + 1) % 3, v = (ax + 2) % 3, g = (e, face) => { const k = [0, 0, 0]; k[ax] = e; k[u] = s; k[v] = q; return id(...k, face); }, n = V3(); n.setComponent(u, s); n.setComponent(v, q); quad(g(-1, u), g(1, u), g(1, v), g(-1, v), n); }
    for (let c = 0; c < 8; c++) { const s = V3(c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1), [a, b, e] = [c * 3, c * 3 + 1, c * 3 + 2]; s.x * s.y * s.z > 0 ? idx.push(a, b, e) : idx.push(a, e, b); }
    this.add(pos, idx, uv, col, kind, m, nor);
  }
  // body of revolution: rows of [radius, y]; rad(a, y, j) changes the radius, lift(a, j) the height
  lathe(rows, n, m, col, kind, { rad = null, lift = null, cap = [0, 0], uvs = 1 } = {}) {
    const pos = [], uv = [], idx = []; rows.forEach(([R, y], j) => { for (let i = 0; i <= n; i++) { const a = i % n / n * TAU, q = R * (rad ? rad(a, y, j) : 1), h = y + (lift ? lift(a, j) : 0); pos.push(Math.cos(a) * q, h, Math.sin(a) * q); uv.push(h, i / n * TAU * Math.max(R, 0.4) * uvs); } });
    const w = n + 1; for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < n; i++) { const a = j * w + i, b = a + w; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const nor = new Float32Array(pos.length), a = V3(), b = V3(), c = V3(); for (let t = 0; t < idx.length; t += 3) { const q = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3]; a.fromArray(pos, q[0]); b.fromArray(pos, q[1]).sub(a); c.fromArray(pos, q[2]).sub(a); b.cross(c); for (const k of q) { nor[k] += b.x; nor[k + 1] += b.y; nor[k + 2] += b.z; } }
    for (let j = 0; j < rows.length; j++) { const f = j * w * 3, l = f + n * 3; for (let k = 0; k < 3; k++) nor[f + k] = nor[l + k] = nor[f + k] + nor[l + k]; }
    this.add(pos, idx, uv, col, kind, m, nor);
    for (const [e, on] of [[0, cap[0]], [rows.length - 1, cap[1]]]) if (on) { const p2 = [], u2 = [], i2 = [], o = e * w * 3; let cy = 0; for (let i = 0; i < n; i++) cy += pos[o + i * 3 + 1] / n; for (const t of [1, 0.55]) for (let i = 0; i < n; i++) { const q = o + i * 3; p2.push(pos[q] * t, lerp(cy, pos[q + 1], t) + (t < 1 ? (this.r() - 0.5) * 0.12 * on : 0), pos[q + 2] * t); u2.push(pos[q] * t, pos[q + 2] * t); } p2.push(0, cy, 0); u2.push(0, 0); for (let i = 0; i < n; i++) { const k = (i + 1) % n; e ? i2.push(i, i + n, k, k, i + n, k + n, i + n, 2 * n, k + n) : i2.push(i, k, i + n, k, k + n, i + n, i + n, k + n, 2 * n); } this.add(p2, i2, u2, col, kind, m); }
  }
  // branch, root, rib, rope: a tube along points with its own radius at each
  tube(pts, rad, sides, col, kind, { rough = 0, seg = 0, flat = 1 } = {}) {
    const c = new THREE.CatmullRomCurve3(pts), n = seg || Math.max(4, Math.round(c.getLength() / 0.7)), F = c.computeFrenetFrames(n), pos = [], uv = [], idx = [], L = c.getLength(), R = (t) => { const q = t * (rad.length - 1), i = Math.min(rad.length - 2, Math.floor(q)); return lerp(rad[i], rad[i + 1], q - i); }, sd = this.r() * 50, w = sides + 1;
    for (let j = 0; j <= n; j++) { const t = j / n, p = c.getPointAt(t), r0 = R(t); for (let i = 0; i <= sides; i++) { const a = i % sides / sides * TAU, k = r0 * (1 + rough * this.t.vnoise3(Math.cos(a) * 1.6 + sd, Math.sin(a) * 1.6, t * L * 0.9)), x = Math.cos(a) * k, y = Math.sin(a) * k * flat; pos.push(p.x + F.normals[j].x * x + F.binormals[j].x * y, p.y + F.normals[j].y * x + F.binormals[j].y * y, p.z + F.normals[j].z * x + F.binormals[j].z * y); uv.push(t * L + sd, i / sides * TAU * r0); } }
    for (let j = 0; j < n; j++) for (let i = 0; i < sides; i++) { const a = j * w + i, b = a + w; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    for (const [j, f] of [[0, 1], [n, 0]]) { const p = c.getPointAt(j / n), k = pos.length / 3; pos.push(p.x, p.y, p.z); uv.push(j / n * L + sd, 0); for (let i = 0; i < sides; i++) { const a = j * w + i; f ? idx.push(k, a + 1, a) : idx.push(k, a, a + 1); } }
    this.add(pos, idx, uv, col, kind); return c;
  }
  // flat wall with holes, thickness along z
  panel(pts, holes, th, m, col, kind, bev = 0.05) {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))); for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    const g = new THREE.ExtrudeGeometry(s, { depth: th - 2 * bev, bevelEnabled: true, bevelSize: bev, bevelThickness: bev, bevelOffset: -bev, bevelSegments: 1, curveSegments: 6, steps: 1 }); g.translate(0, 0, -th / 2 + bev); const P = [...g.attributes.position.array], uv = []; for (let i = 0; i < P.length; i += 3) uv.push(P[i], P[i + 1]); this.add(P, P.map((_, i) => i).filter((i) => i < P.length / 3), uv, col, kind, m, [...g.attributes.normal.array]); g.dispose();
  }
  // round rough stone, squashed to rx ry rz
  boulder(rx, ry, rz, m, col, kind = STONE, { seed = 1, amp = 0.16, det = 4, flatTop = 9 } = {}) {
    const g = new THREE.IcosahedronGeometry(1, det), P = g.attributes.position, key = new Map(), pos = [], idx = [], v = V3(), uv = [];
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); const k = `${Math.round(v.x * 1e3)},${Math.round(v.y * 1e3)},${Math.round(v.z * 1e3)}`; let q = key.get(k); if (q === undefined) { q = pos.length / 3; key.set(k, q); const f = 1 + amp * (1.5 * this.t.fbm3(v.x * 1.1 + seed * 7.1, v.y * 1.1, v.z * 1.1, 3) + 0.35 * this.t.vnoise3(v.x * 4 + seed, v.y * 4, v.z * 4)); pos.push(v.x * f * rx, Math.min(v.y * f * ry, flatTop + 0.08 * this.t.vnoise3(v.x * 3, 2, v.z * 3)), v.z * f * rz); uv.push(v.x * rx, v.z * rz); } idx.push(q); } g.dispose();
    this.add(pos, idx, uv, col, kind, m);
  }
  // solid for the animals: f in the space of the item (or of m), bounding sphere c, r
  solid(f, c, r, m = null) {
    const X = m ? this.M.clone().multiply(m) : this.M, inv = X.clone().invert().elements, S = this.S, w = c.clone().applyMatrix4(X), R = r * S;
    const core = (x, y, z) => f(inv[0] * x + inv[4] * y + inv[8] * z + inv[12], inv[1] * x + inv[5] * y + inv[9] * z + inv[13], inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) * S;
    this.solids.push({ x: w.x, y: w.y, z: w.z, r: R, f(x, y, z, g) { if (g) { const e = 0.04; g[0] = core(x + e, y, z) - core(x - e, y, z); g[1] = core(x, y + e, z) - core(x, y - e, z); g[2] = core(x, y, z + e) - core(x, y, z - e); } return core(x, y, z); } });
  }
  sbox(cx, cy, cz, hx, hy, hz, m = null) { this.solid(box(cx, cy, cz, hx, hy, hz), V3(cx, cy, cz), Math.hypot(hx, hy, hz), m); }
  srod(a, b, ra, rb = ra) { this.solid(rod(a, b, ra, rb), a.clone().add(b).multiplyScalar(0.5), a.distanceTo(b) / 2 + Math.max(ra, rb)); }
  scurve(c, n, rad) { for (let i = 0; i < n; i++) this.srod(c.getPointAt(i / n), c.getPointAt((i + 1) / n), rad(i / n), rad((i + 1) / n)); }
  // a room: its inner walls and floor are dark
  room(f) { const e = this.M.clone().invert().elements; this.rooms.push((x, y, z) => f(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]) * this.S); }
  // low flat thing that shrimp walk over: its top becomes the ground
  flat(cx, cz, hx, hz, top) { const s = this.S, p = V3(cx, top, cz).applyMatrix4(this.M); this.flats.push({ x: p.x, z: p.z, c: Math.cos(this.ry), s: Math.sin(this.ry), hx: hx * s, hz: hz * s, top: p.y }); }
}

// ============ parts of the city
const LIME = '#9f9888', LIME2 = '#87816f', MARBLE = '#b3aea2', TERRA = '#9c5a3a';

function column(b, { h, r = 0.62, broken = 0, cap = true, base = true, m = mat() }) {
  const at = (q) => m.clone().multiply(q), y0 = base ? 0.72 : 0, col = b.tone(MARBLE, 0.07), sd = b.r() * 30, a0 = b.r() * TAU, nd = Math.max(1, Math.round((h - y0) / 2)), rows = [];
  if (base) { b.block(r * 3.1, 0.36, r * 3.1, at(mat(0, 0.16)), LIME, STONE); b.lathe([[r * 1.42, 0.32], [r * 1.5, 0.42], [r * 1.42, 0.53], [r * 1.18, 0.57], [r * 1.22, 0.66], [r * 1.05, 0.73]], 28, m, col, STONE); }
  for (let d = 0; d < nd; d++) { const a = lerp(y0, h, d / nd), c = lerp(y0, h, (d + 1) / nd); for (const [y, k] of [[a + 0.015, 0.95], [a + 0.07, 1], [(a + c) / 2, 1], [c - 0.07, 1], [c - 0.015, 0.95]]) rows.push([r * k * (1 - 0.15 * ((y - y0) / Math.max(h - y0, 6))), y]); }
  const last = rows.length - 1; b.lathe(rows, 48, m, col, STONE, { cap: [base ? 0 : 1, 1], rad: (a, y) => (1 - 0.10 * Math.abs(Math.sin(a * 6))) * (1 - 0.10 * smooth(0.25, 0.6, b.t.vnoise3(Math.cos(a) * 1.2 + sd, y * 0.5, Math.sin(a) * 1.2))), lift: broken ? (a, j) => (j > last - 3 ? (j - last + 3) / 3 * broken * (Math.cos(a - a0) * 0.6 + b.t.vnoise3(Math.cos(a) * 1.5 + sd, 3, Math.sin(a) * 1.5) * 0.7) : 0) : null });
  if (cap && !broken) { b.lathe([[r * 0.86, h - 0.05], [r * 0.95, h + 0.05], [r * 0.9, h + 0.1], [r * 1.3, h + 0.36], [r * 1.36, h + 0.44]], 28, m, col, STONE); b.block(r * 2.9, 0.34, r * 2.9, at(mat(0, h + 0.6)), MARBLE, STONE, { bev: 0.06 }); }
  b.solid(cylY(0, 0, -0.2, h + (cap && !broken ? 0.75 : 0), r * 1.02, r * 0.9), V3(0, h / 2, 0), Math.hypot(h / 2 + 0.8, r * 1.2), m); if (base) b.sbox(0, 0.2, 0, r * 1.55, 0.3, r * 1.55, m);
}

function temple(b) {
  // two steps, four columns, a beam and what is left of the pediment
  const rowOf = (w, d, y, n) => { for (let i = 0; i < n; i++) b.block(w / n * 1.0, 0.72, d, mat((i + 0.5) / n * w - w / 2, y, 0, 0, 0, 0), LIME, STONE, { bev: 0.08, jit: 0.04 }); };
  rowOf(10.4, 5.4, 0.0, 6); rowOf(9.2, 4.3, 0.66, 5); b.sbox(0, 0, 0, 5.2, 0.36, 2.7); b.sbox(0, 0.66, 0, 4.6, 0.36, 2.15); b.flat(0, 0, 5.2, 2.7, 0.36); b.flat(0, 0, 4.6, 2.15, 1.02);
  const X = [-3.7, -1.25, 1.2, 3.65], Y = 1.0; column(b, { h: 6.6, m: mat(X[0], Y, 0.7) }); column(b, { h: 6.6, m: mat(X[1], Y, 0.7) }); column(b, { h: 6.6, m: mat(X[2], Y, 0.7) }); column(b, { h: 3.5, broken: 1.1, m: mat(X[3], Y, 0.7) });
  column(b, { h: 2.1, broken: 0.9, m: mat(X[0], Y, -1.2) }); column(b, { h: 4.7, broken: 1.2, m: mat(X[2], Y, -1.2) });
  const top = Y + 6.6 + 0.77; b.block(2.75, 0.8, 1.5, mat(-2.65, top + 0.4, 0.7), MARBLE, STONE, { bev: 0.09 }); b.block(2.95, 0.8, 1.5, mat(0.2, top + 0.4, 0.7, 0, 0, -0.01), MARBLE, STONE, { bev: 0.09 }); b.block(5.9, 0.26, 1.85, mat(-1.2, top + 0.92, 0.7), LIME, STONE, { bev: 0.07 });
  for (let i = 0; i < 7; i++) if (i !== 4) b.block(0.42, 0.5, 0.16, mat(-3.75 + i * 0.86, top + 0.42, 1.5), LIME2, STONE, { bev: 0.04 });
  b.sbox(-1.2, top + 0.5, 0.7, 2.95, 0.56, 0.9);
  b.panel([[-4.1, 0], [1.6, 0], [1.75, 0.35], [1.2, 0.62], [1.3, 1.05], [0.5, 1.3], [0.35, 1.72], [-0.3, 1.5], [-3.9, 0.22]].map(([x, y]) => [x, y]), [], 1.1, mat(0, top + 1.04, 0.7), LIME, STONE, 0.08); b.sbox(-0.6, top + 1.5, 0.7, 2.0, 0.45, 0.55);
}

function tower(b, { R = 2.9, h = 12, roof = false, col = LIME, ruin = 1, bw = 1.02, bh = 0.62, door = PI / 2, wins = [[0.42, 0.45], [2.35, 0.66], [1.62, 0.70], [4.4, 0.5]] }) {
  // courses of real blocks; doors and windows are the blocks that are missing
  const n = Math.round(TAU * R / bw), th = 0.8, sd = b.r() * 90, dang = (a, c) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))), top = (a) => h - ruin * (2.6 * smooth(-0.3, 0.9, Math.cos(a - 0.35)) + 1.6 * (b.t.vnoise3(Math.cos(a) * 1.7 + sd, 1, Math.sin(a) * 1.7) + 0.4)), W = 0.95, D = 1.15, dh = 3.3;
  const open = (a, y) => { const d = dang(a, door) * R; if (d < D && y < dh - 1.15 * (d / D) ** 2 * 0.9 && y > -0.2) return true; return wins.some(([c, t]) => { const q = dang(a, c) * R, u = y - t * h; return q < W * 0.72 && u > -0.9 && u < 0.95 - 0.5 * (q / W) ** 2; }); };
  const out = 2 * (R + th / 2) * Math.tan(PI / n), rows = Math.ceil(h / bh) + 2;
  for (let j = -2; j < rows; j++) for (let i = 0; i < n; i++) { const a = (i + (j & 1 ? 0.5 : 0)) / n * TAU, y = (j + 0.5) * bh; if (y > top(a) || open(a, y)) continue; const out1 = (b.r() - 0.4) * 0.12, tilt = y > top(a) - bh * 1.1 ? (b.r() - 0.5) * 0.12 * ruin : 0; b.block(out, bh * 1.0, th, mat(Math.cos(a) * (R + out1), y, Math.sin(a) * (R + out1), 0, PI / 2 - a, tilt), col, STONE, { bev: 0.085, jit: 0.035 }); }
  // arch over the door, sills under the windows
  for (let i = -3; i <= 3; i++) { const t = i / 3 * 1.18, x = Math.sin(t) * 1.35, y = dh - 1.45 + Math.cos(t) * 1.45, a = door - x / R; b.block(0.62, 0.62, th + 0.35, mat(Math.cos(a) * (R + 0.08), y, Math.sin(a) * (R + 0.08), 0, PI / 2 - a, -t), LIME2, STONE, { bev: 0.08, tb: 0.78 }); }
  for (const [c, t] of wins) if (t * h < top(c) + 0.5) b.block(1.9, 0.3, th + 0.4, mat(Math.cos(c) * (R + 0.1), t * h - 1.02, Math.sin(c) * (R + 0.1), 0, PI / 2 - c), LIME2, STONE);
  const rel = (c, y, w, hh) => { const s = Math.sin(c), q = Math.cos(c); return (x, yy, z) => Math.max(Math.abs(x * s - z * q) - w, Math.abs(yy - y) - hh, -(x * q + z * s)); }, hs = [rel(door, dh / 2, D, dh / 2), ...wins.map(([c, t]) => rel(c, t * h, W * 0.7, 0.9))], ringA = (x, y, z) => { const q = Math.hypot(x, z); return Math.max(Math.abs(q - R) - th / 2 - 0.04, y - top(Math.atan2(z, x)), -1.2 - y); };
  b.solid((x, y, z) => { let d = ringA(x, y, z); for (const f of hs) d = Math.max(d, -f(x, y, z)); return d * 0.85; }, V3(0, h / 2, 0), Math.hypot(h / 2 + 1, R + 0.6));
  b.room((x, y, z) => Math.max(Math.hypot(x, z) - R + 0.12, y - (roof ? h + 1 : top(Math.atan2(z, x)) - 1.2)));
  if (roof) { const Rr = R + 1.0, Hr = R * 1.75; for (let j = 0; j < 9; j++) { const t0 = j / 9, rr = Rr * (1 - t0) + 0.12, m = Math.max(5, Math.round(TAU * rr / 0.72)); for (let i = 0; i < m; i++) { const a = (i + (j & 1) * 0.5) / m * TAU; b.block(TAU * rr / m * 1.06, 0.16, 1.15 * Hr / 9 * 1.35, mat(Math.cos(a) * rr * 0.95, h - 0.2 + Hr * t0 + 0.32, Math.sin(a) * rr * 0.95, Math.atan2(Hr, Rr), PI / 2 - a, 0), roof, CLAY, { bev: 0.05, jit: 0.03, tt: 0.95 }); } } b.lathe([[0.32, h + Hr - 0.5], [0.2, h + Hr + 0.1], [0.26, h + Hr + 0.3], [0.05, h + Hr + 0.75]], 10, null, roof, CLAY, { cap: [0, 1] }); b.solid((x, y, z) => { const q = Math.hypot(x, z), u = (y - h) / Hr; return Math.max((q - Rr * (1 - u)) * 0.85, h - 0.15 - y); }, V3(0, h + Hr / 2, 0), Math.hypot(Hr / 2 + 0.5, Rr)); }
}

function gate(b, { w = 3.6, h = 4.6, wall = 3.4 }) {
  // two piers, a round arch of wedge stones, a broken wall on top
  const th = 1.5, bh = 0.66, pw = 1.7, ys = h - w / 2; for (const s of [-1, 1]) for (let j = -1; j * bh < ys; j++) { const y = (j + 0.5) * bh, two = j & 1; if (two) for (const q of [-1, 1]) b.block(pw / 2, bh, th, mat(s * (w / 2 + pw / 2) + q * pw / 4, y), LIME, STONE, { bev: 0.09, jit: 0.04 }); else b.block(pw, bh, th * 1.02, mat(s * (w / 2 + pw / 2), y), LIME, STONE, { bev: 0.09, jit: 0.04 }); }
  const N = 11, R = w / 2 + 0.55; for (let i = 0; i < N; i++) { const a = (i + 0.5) / N * PI, key = i === (N - 1) / 2; b.block(2 * (R + 0.55) * Math.tan(PI / N / 2) * 1.01, key ? 1.35 : 1.1, th + (key ? 0.3 : 0.14), mat(Math.cos(a) * (R + (key ? 0.1 : 0)), ys + Math.sin(a) * (R + (key ? 0.1 : 0)), 0, 0, 0, a - PI / 2), key ? LIME2 : LIME, STONE, { bev: 0.08, tb: (R - 0.55) / (R + 0.55), jit: 0.03 }); }
  const top = (x) => ys + R + 0.6 + 1.5 * smooth(-0.2, 1, x / 4) + 0.9 * b.t.vnoise3(x * 0.7, 5, 1), X = w / 2 + pw; for (let j = 0; j < 14; j++) { const y = ys + (j + 0.5) * bh; for (let i = -5; i < 5; i++) { const x = (i + (j & 1 ? 0.5 : 0) + 0.5) * 1.05; if (Math.abs(x) > X - 0.3 || y > top(x) || Math.hypot(x, Math.max(0, y - ys)) < R + 0.62) continue; b.block(1.06, bh, th * 0.94, mat(x, y, (b.r() - 0.5) * 0.08), LIME, STONE, { bev: 0.09, jit: 0.04 }); } }
  const arch = (x, y, z) => Math.max(y < ys ? Math.abs(x) - w / 2 : Math.hypot(x, y - ys) - w / 2, Math.abs(z) - 2); b.solid((x, y, z) => Math.max(Math.abs(z) - th / 2 - 0.05, Math.abs(x) - X, y - top(clamp(x, -X, X)) - 0.3, -arch(x, y, z)) * 0.9, V3(0, h * 0.6, 0), Math.hypot(X, h * 0.9 + 1));
}

function amphora(b, m, s = 1, col = TERRA) {
  const P = [[0.12, 0], [0.42, 0.06], [0.36, 0.3], [0.9, 0.95], [1.3, 1.9], [1.32, 2.6], [0.95, 3.35], [0.5, 3.75], [0.44, 4.35], [0.66, 4.55], [0.64, 4.68], [0.46, 4.62], [0.32, 4.3], [0.36, 3.7], [0.8, 3.2], [1.16, 2.55], [1.14, 1.9], [0.7, 0.95], [0.02, 0.6]].map(([r, y]) => [r * s, y * s]), c = b.tone(col, 0.06), O = b.M; b.lathe(P, 26, m, c, CLAY, { rad: (a, y) => 1 + 0.012 * Math.sin(y * 9) });
  b.M = O.clone().multiply(m); for (const q of [-1, 1]) b.tube([V3(q * 0.42 * s, 4.25 * s, 0), V3(q * 1.15 * s, 4.2 * s, 0), V3(q * 1.35 * s, 3.6 * s, 0), V3(q * 1.02 * s, 3.05 * s, 0)], [0.13 * s, 0.13 * s, 0.13 * s, 0.17 * s], 8, c, CLAY); b.M = O;
  b.solid((x, y, z) => { const q = Math.hypot(x, z), e = ell(0, 2.2 * s, 0, 1.33 * s, 2.0 * s, 1.33 * s)(x, y, z), n = Math.max(q - 0.6 * s, y - 4.65 * s, 3 * s - y), out = Math.min(e, n), inn = Math.min(ell(0, 2.2 * s, 0, 1.12 * s, 1.75 * s, 1.12 * s)(x, y, z), Math.max(q - 0.4 * s, 3 * s - y)); return Math.max(out, -inn); }, V3(0, 2.3 * s, 0), 2.7 * s, m);
}

function rubble(b, list, col = LIME) { for (const [x, z, w, h, d, ry, rz] of list) { const y = h * 0.28; b.block(w, h, d, mat(x, y, z, (b.r() - 0.5) * 0.3, ry, rz), col, STONE, { bev: 0.12, jit: 0.08 }); b.sbox(0, 0, 0, w / 2, h / 2, d / 2, mat(x, y, z, 0, ry, rz)); } }

// ============ parts of the ship
const OAK = '#6e543b', OAK2 = '#57432f', IRON = '#5a4334';
function ship(b, s = 1) {
  // hull: x along the keel, stations t from the stern (0) to the bow (1); planks are strips between two angles
  const L = 17, half = (t) => 2.9 * Math.pow(Math.sin(PI * clamp(0.13 + 0.87 * (1 - t) * 0.98)) , 0.55) * (t > 0.6 ? Math.pow(1 - smooth(0.6, 1.02, t), 0.75) : 1), keel = (t) => 0.2 + 2.2 * Math.pow(smooth(0.72, 1.05, t), 1.6) + 0.5 * (1 - smooth(0, 0.2, t)), rim = (t) => 4.6 + 1.5 * smooth(0.6, 1, t) + 1.9 * (1 - smooth(0.02, 0.3, t)), X = (t) => (t - 0.5) * L, pt = (t, u, sd, off = 0) => { const B = half(t) + off, y0 = keel(t), h = rim(t) - y0, a = u * 1.42; return V3(X(t) + 0.5 * u * smooth(0.85, 1, t), y0 - off * 0.6 * (1 - u) + h * (1 - Math.cos(a)) / (1 - Math.cos(1.42)) * 0.96, sd * B * Math.pow(Math.sin(a) / Math.sin(1.42), 0.8)); };
  const hole = (t, u, sd) => { const n = 0.24 * b.t.vnoise3(t * 9 + sd * 5, u * 2.5, 2); if (sd > 0) return Math.hypot((t - 0.56) / 0.17, (u - 0.72) / 0.42) + n * 1.6 < 1 || Math.hypot((t - 0.2) / 0.07, (u - 0.5) / 0.16) + n < 1; return u > 0.93 - 0.5 * smooth(0.45, 0.62, t) * (1 - smooth(0.75, 0.86, t)) + n; };
  const ns = 8, nt = 26, th = 0.22; for (const sd of [-1, 1]) for (let i = 0; i < ns; i++) { let run = []; const u0 = i / ns + 0.006, u1 = (i + 1) / ns - 0.012, end = () => { if (run.length > 1) { const pos = [], uv = [], idx = [], off = b.r() * 60, c = b.tone(i > ns - 2 ? OAK2 : OAK, 0.2); for (const [q, t] of run.entries()) { const wob = 0.05 * (b.r() - 0.5); for (const [u, o] of [[u0, wob], [u1, wob + 0.05], [u1, wob - th], [u0, wob - th]]) { const p = pt(t, u, sd, o); pos.push(p.x, p.y, p.z); uv.push(t * L + off, u * 5 + o + off); } if (q) for (let k = 0; k < 4; k++) { const a = (q - 1) * 4 + k, e = (q - 1) * 4 + (k + 1) % 4; sd > 0 ? idx.push(a, a + 4, e, e, a + 4, e + 4) : idx.push(a, e, a + 4, e, e + 4, a + 4); } } const z = (run.length - 1) * 4; sd > 0 ? idx.push(0, 1, 2, 0, 2, 3, z, z + 2, z + 1, z, z + 3, z + 2) : idx.push(0, 2, 1, 0, 3, 2, z, z + 1, z + 2, z, z + 2, z + 3); const P = [], U = [], I = []; for (const q of idx) { P.push(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]); U.push(uv[q * 2], uv[q * 2 + 1]); I.push(I.length); } b.add(P, I, U, c, WOOD); } run = []; }; const shift = b.r() * 0.6; for (let j = 0; j <= nt; j++) { const t = clamp((j + (j && j < nt ? shift : 0)) / nt), um = (u0 + u1) / 2; if (hole(t, um, sd) || (b.r() < 0.012 && i > 1)) end(); else run.push([t]), run[run.length - 1] = t; } run = run.map((t) => t); end(); }
  const c1 = b.tone(OAK2, 0.05); for (let i = 0; i < 12; i++) { const t = 0.06 + i * 0.079, cut = i === 6 || i === 8 ? 0.8 : 1.03; b.tube([1, 0.75, 0.5, 0.25, 0.02].map((u) => pt(t, u * cut, 1, -0.38)).concat([0.25, 0.5, 0.75, 1].map((u) => pt(t, u * (i % 5 === 2 ? 0.9 : 1.02), -1, -0.38))), [0.15, 0.2, 0.22, 0.22, 0.2, 0.15], 6, b.tone(OAK2, 0.12), WOOD, { seg: 18, rough: 0.12 }); }
  b.tube([V3(X(0) - 0.2, 6.6, 0), V3(X(0) - 0.1, 0.5, 0), V3(X(0.3), 0, 0), V3(X(0.72), 0.05, 0), V3(X(0.92), 1.7, 0), V3(X(1.03), 4.6, 0), V3(X(1.06), 7.2, 0)], [0.24, 0.3, 0.3, 0.3, 0.3, 0.28, 0.18], 8, c1, WOOD, { rough: 0.1, seg: 40 });
  b.tube([V3(X(0.95), 5.7, 0), V3(X(1.2), 7.3, 0.1), V3(X(1.38), 8.4, 0.2)], [0.26, 0.2, 0.12], 8, c1, WOOD, { rough: 0.1 });            // bowsprit
  for (const [t0, t1, y, w] of [[0.02, 0.26, 5.6, 0.9], [0.68, 0.9, 5.0, 0.8]]) for (let k = -4; k <= 4; k++) { const z = k * 0.62; if (Math.abs(z) > half((t0 + t1) / 2) * w - 0.2 || (t0 > 0.5 && k === 2)) continue; const l = (t1 - t0) * L * b.r.range(0.8, 1), hm = t0 > 0.5 ? clamp((half(t1) - Math.abs(z)) / half(t0) * 1.6, 0.35, 1) : 1; b.block(l * hm, 0.2, 0.58, mat(X(t0) + l * hm / 2 + 0.1, y + b.r.range(-0.05, 0.05), z, b.r.range(-0.04, 0.04), 0, 0.03), b.tone(OAK, 0.2), WOOD, { bev: 0.04 }); }
  b.sbox(X(0.14), 5.6, 0, 2.0, 0.15, 2.3); b.sbox(X(0.78), 5.0, 0, 1.5, 0.15, 1.6);
  for (let i = 0; i < 5; i++) b.block(0.24, 1.1, 0.24, mat(X(0.02 + i * 0.055), 7.0, 2.35, 0, 0, b.r.range(-0.08, 0.08)), OAK2, WOOD, { bev: 0.04 }); b.block(4.3, 0.22, 0.34, mat(X(0.13), 7.6, 2.35, 0, 0, 0.02), OAK2, WOOD, { bev: 0.05 });
  // mast with a yard, broken off, and two slack ropes
  const top = V3(X(0.44) - 1.1, 14.4, -0.5); b.tube([V3(X(0.44), 0.4, 0), V3(X(0.44) - 0.5, 7, -0.2), top], [0.42, 0.36, 0.24], 12, b.tone(OAK, 0.05), WOOD, { rough: 0.08 }); b.srod(V3(X(0.44), 0.4, 0), top, 0.44, 0.27); b.tube([V3(X(0.44) - 4.3, 10.4, 0.7), V3(X(0.44) - 0.8, 11.1, 0.05), V3(X(0.44) + 2.5, 11.5, -0.6)], [0.13, 0.22, 0.12], 8, OAK2, WOOD, { rough: 0.1 }); b.srod(V3(X(0.44) - 4.3, 10.4, 0.7), V3(X(0.44) + 2.5, 11.5, -0.6), 0.2);
  b.lathe([[0.4, 11.9], [0.95, 12.15], [1.05, 12.9], [0.95, 12.95], [0.85, 12.25], [0.35, 12.2]], 14, mat(-0.95 + X(0.44), 0, -0.42), OAK2, WOOD); b.solid(cylY(X(0.44) - 0.95, -0.42, 11.9, 12.95, 0.5, 1.05), V3(X(0.44) - 0.95, 12.4, -0.42), 1.3);
  for (const [a, e] of [[V3(X(0.44) - 0.95, 11.8, -0.3), V3(X(0.92), 5.7, 0.1)], [V3(X(0.44) - 0.95, 11.8, -0.3), V3(X(0) - 0.15, 6.5, 0)], [V3(X(0.44) - 4.2, 10.4, 0.7), V3(X(0.12), 7.6, 2.35)]]) { const m = a.clone().lerp(e, 0.5); m.y -= 0.7; b.tube([a, m, e], [0.055, 0.055], 5, '#8a7a5e', CLAY, { seg: 14 }); }
  // the hull as a thin shell, open at the hole and from above
  b.solid((x, y, z) => { const t = clamp(x / L + 0.5), e = Math.abs(x) - L / 2, B = Math.max(half(t), 0.12), y0 = keel(t), h = rim(t) - y0, v = clamp((y - y0) / h), a = Math.acos(clamp(1 - v / 0.96 * (1 - Math.cos(1.42)), -1, 1)), w = B * Math.pow(Math.sin(Math.max(a, 0.02)) / Math.sin(1.42), 0.8), sd = z > 0 ? 1 : -1; let d = y < y0 ? Math.hypot(y0 - y, Math.max(0, Math.abs(z) - 0.2)) : Math.abs(Math.abs(z) - w) * lerp(0.55, 0.95, v); d -= 0.2; d = Math.max(d, y - rim(t)); if (e > 0) d = Math.hypot(Math.max(d, 0), e); const q = Math.hypot((t - 0.56) / 0.15, (a / 1.42 - 0.72) / 0.36); if (z > 0 && q < 1) d = Math.max(d, (1 - q) * 1.6); return d * 0.85; }, V3(0, 3.2, 0), 10);
}
function barrel(b, m) { b.lathe([[0.2, 0.1], [0.92, 0.1], [0.95, 0], [1.02, 0.02], [1.2, 0.8], [1.27, 1.45], [1.2, 2.1], [1.02, 2.88], [0.95, 2.9], [0.92, 2.8], [0.2, 2.8]], 30, m, OAK, WOOD, { cap: [1, 1], rad: (a) => 1 - 0.018 * smooth(0.86, 1, Math.abs(Math.cos(a * 7.5))) }); for (const y of [0.42, 0.95, 1.95, 2.48]) { const R = y < 0.7 || y > 2.2 ? 1.14 : 1.24; b.lathe([[R - 0.03, y - 0.13], [R + 0.045, y - 0.12], [R + 0.055, y + 0.12], [R - 0.03, y + 0.13]], 30, m, IRON, CLAY); } b.solid(cylY(0, 0, 0, 2.9, 1.22), V3(0, 1.45, 0), 1.95, m); }
function chest(b, m) {
  const at = (q) => m.clone().multiply(q), W = 3.2, D = 2.1, H = 1.35, t = 0.2; for (let i = 0; i < 3; i++) for (const s of [-1, 1]) { b.block(W, H / 3 * 0.98, t, at(mat(0, (i + 0.5) * H / 3, s * (D / 2 - t / 2))), OAK, WOOD, { bev: 0.04 }); b.block(t, H / 3 * 0.98, D - 0.1, at(mat(s * (W / 2 - t / 2), (i + 0.5) * H / 3, 0)), OAK, WOOD, { bev: 0.04 }); } b.block(W, 0.2, D, at(mat(0, 0.1, 0)), OAK2, WOOD);
  const lid = at(mat(0, H, -D / 2, -1.05)), N = 8; for (let i = 0; i < N; i++) { const a = (i + 0.5) / N * PI, R = D / 2 - 0.08; b.block(W, 2 * R * Math.tan(PI / N / 2) * 1.02, 0.17, lid.clone().multiply(mat(0, Math.sin(a) * R * 0.8, D / 2 - Math.cos(a) * R, -(PI / 2 - a) + 0, 0, 0)).multiply(mat(0, 0, 0, PI / 2)), OAK, WOOD, { bev: 0.035 }); }
  for (const x of [-1.15, 1.15]) { for (const s of [-1, 1]) b.block(0.3, H + 0.04, 0.1, at(mat(x, H / 2, s * (D / 2 + 0.03))), IRON, CLAY, { bev: 0.03 }); } b.block(0.5, 0.6, 0.14, at(mat(0, H - 0.3, D / 2 + 0.05)), IRON, CLAY, { bev: 0.05 });
  for (let i = 0; i < 34; i++) { const x = (b.r() - 0.5) * (W - 0.7), z = (b.r() - 0.5) * (D - 0.7), y = H - 0.38 + 0.3 * (1 - Math.abs(x) / 1.6) * b.r(); b.lathe([[0.02, -0.03], [0.2, -0.035], [0.22, 0], [0.2, 0.035], [0.02, 0.03]], 12, at(mat(x, y, z, b.r.range(-0.6, 0.6), 0, b.r.range(-0.6, 0.6))), '#a8883f', GLAZE); }
  b.sbox(0, H / 2, 0, W / 2, H / 2 + 0.05, D / 2, m); b.sbox(0, 0.4, 1.0, W / 2, 0.45, 1.05, lid);
}
function anchor(b, m) { const O = b.M; b.M = O.clone().multiply(m); const c = b.tone(IRON, 0.05), A = V3(0, 0, 0), T = V3(0, 5.2, 0); b.tube([A, V3(0, 2.6, 0), T], [0.26, 0.22, 0.18], 8, c, CLAY, { rough: 0.12 }); b.tube([V3(-1.25, 4.5, 0), V3(1.25, 4.5, 0)], [0.17, 0.17], 8, c, CLAY, { rough: 0.1 }); b.tube([V3(-1.95, 1.5, 0), V3(-1.45, 0.45, 0), V3(0, -0.12, 0), V3(1.45, 0.45, 0), V3(1.95, 1.5, 0)], [0.1, 0.24, 0.28, 0.24, 0.1], 8, c, CLAY, { rough: 0.12, seg: 22 }); for (const s of [-1, 1]) b.block(0.8, 0.95, 0.14, mat(s * 1.72, 1.35, 0, 0, 0, s * 0.35), c, CLAY, { tt: 0.25, bev: 0.04 }); const ring = []; for (let i = 0; i <= 10; i++) ring.push(V3(Math.sin(i / 10 * TAU) * 0.42, 5.55 - Math.cos(i / 10 * TAU) * 0.42, 0.05)); b.tube(ring, [0.09, 0.09], 6, c, CLAY, { seg: 22 }); b.srod(A, T, 0.28); b.srod(V3(-1.25, 4.5, 0), V3(1.25, 4.5, 0), 0.2); b.srod(V3(-1.9, 1.4, 0), V3(0, 0, 0), 0.3); b.srod(V3(1.9, 1.4, 0), V3(0, 0, 0), 0.3); b.M = O; }

// ============ parts of the garden
const GRAN = '#8b8a84', GRAN2 = '#74746f', RED = '#8e2f22', DARK = '#3a2a22';
const poly = (R, y, n = 6) => [R, y];
function flaredRoof(b, n, R, h, y, m, col, th = 0.28) { // n-sided roof with lifted corners
  const pos = [], idx = [], uv = [], K = n * 6, J = 7, c = b.tone(col, 0.06), ring = (t, low) => { for (let i = 0; i < K; i++) { const a = i / K * TAU, s = ((a / TAU * n) % 1) - 0.5, side = Math.cos(PI / n) / Math.cos(s * TAU / n), q = Math.abs(s) * 2, rr = lerp(R, R * 0.13, t) * side, lift = h * Math.pow(t, 1.55) + 0.30 * R * 0.5 * Math.pow(q, 3) * Math.pow(1 - t, 2.2); pos.push(Math.cos(a) * rr, y + lift - (low ? th * (1 - 0.5 * t) : 0), Math.sin(a) * rr); uv.push(rr, a * 2); } };
  for (let j = 0; j <= J; j++) ring(j / J, false); for (let j = 0; j <= J; j++) ring(1 - (1 - j / J) * 1, true); const w = K; const face = (a, e, flip) => { for (let i = 0; i < K; i++) { const k = (i + 1) % K; flip ? idx.push(a + i, a + k, e + i, e + i, a + k, e + k) : idx.push(a + i, e + i, a + k, e + i, e + k, a + k); } };
  for (let j = 0; j < J; j++) face(j * w, (j + 1) * w, false); const o = (J + 1) * w; for (let j = 0; j < J; j++) face(o + j * w, o + (j + 1) * w, true); face(o, 0, false);
  const P = [], U = [], I = []; for (const q of idx) { P.push(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]); U.push(uv[q * 2], uv[q * 2 + 1]); I.push(I.length); } // soft normals on the slopes, a crease at the eaves
  const N = new Float32Array(P.length), acc = new Map(), A = V3(), B = V3(), C = V3(), tri = []; for (let t = 0; t < P.length; t += 9) { A.fromArray(P, t); B.fromArray(P, t + 3).sub(A); C.fromArray(P, t + 6).sub(A); B.cross(C); const f = B.clone(), g = f.clone().normalize(); tri.push(g); for (let k = 0; k < 3; k++) { const key = `${P[t + k * 3].toFixed(3)},${P[t + k * 3 + 1].toFixed(3)},${P[t + k * 3 + 2].toFixed(3)}`; let L = acc.get(key); if (!L) acc.set(key, L = []); L.push([f, g, t + k * 3]); } }
  for (const L of acc.values()) for (const [, g, i] of L) { A.set(0, 0, 0); for (const [f, h2] of L) if (g.dot(h2) > 0.72) A.add(f); A.normalize(); N[i] = A.x; N[i + 1] = A.y; N[i + 2] = A.z; }
  b.add(P, I, U, c, STONE, m, N);
}
const prism = (b, n, R0, R1, y0, y1, m, col, bev = 0.06, turn = 0) => { const k = Math.cos(PI / n), f = (a) => { const s = (((a - turn) / TAU * n) % 1 + 1) % 1 - 0.5; return k / Math.cos(s * TAU / n); }; b.lathe([[R0 - bev, y0], [R0, y0 + bev], [lerp(R0, R1, 0.5), (y0 + y1) / 2], [R1, y1 - bev], [R1 - bev, y1]], n * 6, m, col, STONE, { rad: f, cap: [0, 0.4] }); };
function lantern(b) {
  prism(b, 6, 1.75, 1.6, -0.6, 0.55, null, GRAN2); b.lathe([[1.25, 0.5], [1.15, 0.75], [0.72, 0.95]], 24, null, GRAN, STONE, { cap: [0, 1] }); b.lathe([[0.62, 0.9], [0.55, 1.4], [0.53, 2.6], [0.7, 2.68], [0.7, 2.88], [0.53, 2.96], [0.55, 4.2], [0.64, 4.5]], 22, null, GRAN, STONE); prism(b, 6, 0.95, 1.65, 4.45, 5.15, null, GRAN); prism(b, 6, 1.65, 1.65, 5.12, 5.42, null, GRAN2);
  for (let i = 0; i < 6; i++) { const a = (i + 0.5) / 6 * TAU; b.block(0.34, 1.75, 0.34, mat(Math.cos(a) * 1.02, 6.25, Math.sin(a) * 1.02, 0, -a), GRAN, STONE, { bev: 0.05 }); if (i % 3 === 1) b.block(0.95, 1.75, 0.16, mat(Math.cos(a + PI / 6) * 0.86, 6.25, Math.sin(a + PI / 6) * 0.86, 0, PI / 2 - a - PI / 6), GRAN2, STONE); }
  prism(b, 6, 1.25, 1.25, 7.05, 7.3, null, GRAN2); flaredRoof(b, 6, 2.65, 1.45, 7.45, null, GRAN, 0.34); b.lathe([[0.42, 8.75], [0.5, 8.95], [0.3, 9.1], [0.5, 9.4], [0.48, 9.7], [0.22, 10.05], [0.03, 10.3]], 18, null, GRAN2, STONE, { cap: [0, 0.2] });
  b.solid(cylY(0, 0, -0.6, 0.9, 1.65), V3(0, 0.1, 0), 1.9); b.solid(cylY(0, 0, 0.6, 4.6, 0.66), V3(0, 2.6, 0), 2.2); b.solid(cylY(0, 0, 4.45, 5.4, 1.5), V3(0, 4.9, 0), 1.7); b.solid(cylY(0, 0, 5.4, 7.3, 1.15), V3(0, 6.3, 0), 1.6); b.solid(cylY(0, 0, 7.15, 10, 2.55, 0.1), V3(0, 8.3, 0), 2.9);
}
function pagoda(b) {
  prism(b, 4, 2.6, 2.5, -0.6, 0.6, null, GRAN2, 0.08); prism(b, 4, 2.0, 2.0, 0.6, 1.0, null, GRAN, 0.06); let y = 1.0; [[1.5, 2.0, 3.1], [1.2, 1.35, 2.7], [1.0, 1.2, 2.35], [0.82, 1.05, 2.0]].forEach(([r, h, R], i) => { if (i) prism(b, 4, r, r * 0.96, y - 0.05, y + h, null, GRAN); else { for (const s of [-1, 1]) for (const q of [-1, 1]) b.block(0.55, h, 0.55, mat(s * 0.78, y + h / 2, q * 0.78), GRAN, STONE, { bev: 0.06 }); b.block(1.4, h, 0.2, mat(0, y + h / 2, -0.9), GRAN2, STONE); } flaredRoof(b, 4, R, 0.95, y + h + 0.14, null, GRAN, 0.32); b.solid(cylY(0, 0, y - 0.1, y + h, i ? r * 0.86 : 0.35), V3(0, y + h / 2, 0), h / 2 + r); b.solid(cylY(0, 0, y + h - 0.2, y + h + 1.0, R * 0.8, R * 0.2), V3(0, y + h + 0.4, 0), R); y += h + 0.62; });
  for (const s of [-1, 1]) for (const q of [-1, 1]) b.srod(V3(s * 0.78, 1, q * 0.78), V3(s * 0.78, 3, q * 0.78), 0.32); b.lathe([[0.36, y + 0.2], [0.42, y + 0.45], [0.2, y + 0.6], [0.3, y + 0.8], [0.18, y + 0.95], [0.27, y + 1.15], [0.15, y + 1.3], [0.22, y + 1.5], [0.03, y + 2.3]], 16, null, GRAN2, STONE); b.sbox(0, 0.2, 0, 1.75, 0.8, 1.75); b.srod(V3(0, y, 0), V3(0, y + 2, 0), 0.3, 0.1);
}
function bridge(b, { L = 11, H = 2.6, W = 3.4 }) {
  // arched deck of separate boards, handrails on posts
  const R = (L * L / 4 + H * H) / (2 * H), A = Math.asin(L / 2 / R), P = (a, up = 0) => [Math.sin(a) * (R + up), Math.cos(a) * (R + up) - R + H], n = Math.round(L / 0.62), y0 = 0.25; for (let i = 0; i < n; i++) { const a = lerp(-A, A, (i + 0.5) / n), [x, y] = P(a); b.block(2 * A * R / n * 0.93, 0.2, W + b.r.range(-0.08, 0.08), mat(x, y + y0, 0, 0, 0, -a), b.tone('#6b4a34', 0.14), WOOD, { bev: 0.04, jit: 0.015 }); }
  const rail = (up, z, r, col) => { const p = []; for (let i = 0; i <= 12; i++) { const [x, y] = P(lerp(-A, A, i / 12), up); p.push(V3(x, y + y0, z)); } return b.tube(p, [r, r], 8, col, GLAZE, { seg: 28 }); }, red = b.tone(RED, 0.03);
  for (const s of [-1, 1]) { const z = s * (W / 2 - 0.2); rail(-0.32, z * 0.86, 0.24, red); rail(1.75, z, 0.15, red); rail(0.98, z, 0.09, red); for (let i = 0; i <= 6; i++) { const a = lerp(-A, A, i / 6), [x, y] = P(a, 0), end = i === 0 || i === 6 || i === 3; b.block(end ? 0.36 : 0.24, end ? 2.45 : 1.75, end ? 0.36 : 0.24, mat(x, y + y0 + (end ? 1.1 : 0.8), z), red, GLAZE, { bev: 0.04, jit: 0.01 }); if (end) b.lathe([[0.1, 0], [0.22, 0.12], [0.24, 0.3], [0.03, 0.62]], 10, mat(x, y + y0 + 2.3, z), DARK, CLAY); b.srod(V3(x, y + y0, z), V3(x, y + y0 + 2, z), 0.2); }
    for (let i = 0; i < 6; i++) { const [xa, ya] = P(lerp(-A, A, i / 6), 1.75), [xb, yb] = P(lerp(-A, A, (i + 1) / 6), 1.75); b.srod(V3(xa, ya + y0, z), V3(xb, yb + y0, z), 0.17); } }
  b.solid((x, y, z) => { const q = Math.hypot(x, y - y0 - H + R), e = Math.abs(x) - L / 2; return Math.max(Math.abs(q - R + 0.1) - 0.3, Math.abs(z) - W / 2, e, -(y + 0.5)); }, V3(0, H / 2, 0), Math.hypot(L / 2, H / 2 + 0.5, W / 2));
}

// ============ parts of the forest
const BARK = '#5b4633', BARK2 = '#46362a', CUT = '#927454';
function stump(b, { R = 3.4, h = 7.4 }) {
  // hollow tree: ribbed bark, an uneven rim, roots that grip the soil and a way in between them
  const N = 96, sd = b.r() * 40, vn = b.t.vnoise3, ridge = (a, y) => { const w = a + 0.12 * vn(a * 2, y * 0.35, sd), q = Math.abs(((w * 15 / TAU) % 1 + 1) % 1 - 0.5) * 2; return 0.075 * (Math.pow(q, 0.6) - 0.6) + 0.05 * vn(Math.cos(a) * 3, y * 0.9, Math.sin(a) * 3 + sd); }, lobes = [0.35, 1.05, 2.15, 3.2, 4.1, 5.2], foot = (a) => Math.max(...lobes.map((l) => Math.exp(-((Math.atan2(Math.sin(a - l), Math.cos(a - l)) / 0.26) ** 2)))), prof = (a, y) => R * (0.80 + 0.10 * smooth(h * 0.6, h, y) + (0.30 + 0.45 * foot(a)) * Math.exp(-Math.max(y, 0) / 1.5)) * (1 + ridge(a, y)), topY = (a) => h + 1.5 * vn(Math.cos(a) * 1.4 + sd, 7, Math.sin(a) * 1.4) + 1.3 * Math.max(0, Math.cos(a - 3.9)) + 0.35 * vn(a * 9, 3, sd), door = 1.6, wayIn = (a, y) => { const d = Math.atan2(Math.sin(a - door), Math.cos(a - door)) * R * 0.95; return Math.hypot(d / 1.35, (y - 0.9) / 2.5) - 1; };
  const M = 30, pos = [], uv = [], idx = [], id = (j, i) => j * (N + 1) + i, inner = 0.62; for (const inn of [0, 1]) for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) { const a = i % N / N * TAU, y = lerp(-0.8, topY(a), j / M), f = inn ? Math.max(0.5, prof(a, Math.max(y, 1.2)) - (0.75 + 0.35 * (1 - j / M)) - (j === M ? -0.12 : 0)) : prof(a, y); pos.push(Math.cos(a) * f, y, Math.sin(a) * f); uv.push(y + 20 * inn, a * R * 0.9); }
  const o = (M + 1) * (N + 1), hole = (j, i) => { const a = (i + 0.5) / N * TAU, y = lerp(-0.8, topY(a), (j + 0.5) / M); return wayIn(a, y) < 0; }; for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const H = hole(j, i); if (!H) { idx.push(id(j, i), id(j + 1, i), id(j, i + 1), id(j + 1, i), id(j + 1, i + 1), id(j, i + 1)); idx.push(o + id(j, i), o + id(j, i + 1), o + id(j + 1, i), o + id(j + 1, i), o + id(j, i + 1), o + id(j + 1, i + 1)); } for (const [dj, di, p, q] of [[0, 1, [j, i + 1], [j + 1, i + 1]], [1, 0, [j + 1, i + 1], [j + 1, i]]]) { const j2 = j + dj, i2 = (i + di) % N; if (j2 >= M) continue; const H2 = hole(j2, i2); if (H !== H2) { const [A, B] = H2 ? [p, q] : [q, p]; idx.push(id(...A), id(...B), o + id(...A), o + id(...A), id(...B), o + id(...B)); } } }
  for (let i = 0; i < N; i++) idx.push(id(M, i), o + id(M, i), id(M, i + 1), o + id(M, i), o + id(M, i + 1), id(M, i + 1));
  const cb = b.tone(BARK, 0.02), cc = b.tone(CUT, 0.02), ci = b.tone('#4a3624', 0.02); b.add(pos, idx, uv, (x, y, z) => { const a = Math.atan2(z, x), q = Math.hypot(x, z), t = topY(a); if (y > t - 0.14 && q < prof(a, t) - 0.12) return cc; return q < prof(a, Math.max(y, 1.2)) - 0.55 ? ci : cb; }, WOOD);
  lobes.forEach((l, k) => { const far = b.r.range(2.0, 3.6), bend = b.r.range(-0.5, 0.5), c = b.tube([[R * 0.95, 1.15], [R * 1.25, 0.55], [R * 1.25 + far * 0.5, 0.18], [R * 1.25 + far, -0.45]].map(([q, y], i) => V3(Math.cos(l + bend * i / 3) * q, y, Math.sin(l + bend * i / 3) * q)), [0.62, 0.6, 0.42, 0.18], 10, cb, WOOD, { rough: 0.22, seg: 12 }); b.scurve(c, 3, (t) => lerp(0.62, 0.22, t)); });
  b.room((x, y, z) => Math.max(Math.hypot(x, z) - R * 0.72, y - h + 1.5));
  b.solid((x, y, z) => { const a = Math.atan2(z, x), q = Math.hypot(x, z), w = wayIn(a, y) * 1.3, out = q - prof(a, y), inn = Math.max(0.5, prof(a, Math.max(y, 1.2)) - 1.0) - q; return Math.max(out, inn, y - topY(a), -w) * 0.8; }, V3(0, h * 0.5, 0), Math.hypot(h * 0.65, R * 1.75));
}
function hollowLog(b, { L = 9, R = 1.7 }) { const N = 44, M = 16, pos = [], uv = [], idx = [], vn = b.t.vnoise3, sd = b.r() * 40, e = (a, s) => s * (L / 2 + 0.55 * vn(Math.cos(a) * 1.8, s * 3 + sd, Math.sin(a) * 1.8)), r = (a, x) => R * (1 + 0.05 * Math.sin(x * 0.9) + 0.07 * (Math.pow(Math.abs(((a * 11 / TAU + 0.15 * vn(x * 0.6, a, sd)) % 1 + 1) % 1 - 0.5) * 2, 0.6) - 0.6) + 0.06 * vn(x * 0.8, Math.cos(a) * 2, Math.sin(a) * 2 + sd)); for (const inn of [0, 1]) for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) { const a = i % N / N * TAU, x = lerp(e(a, -1), e(a, 1), j / M), q = r(a, x) - inn * 0.42; pos.push(x, Math.sin(a) * q, Math.cos(a) * q); uv.push(x + inn * 20, a * R); } const w = N + 1, o = (M + 1) * w; for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const a = j * w + i, c = a + w; idx.push(a, a + 1, c, c, a + 1, c + 1, o + a, o + c, o + a + 1, o + c, o + c + 1, o + a + 1); } for (let i = 0; i < N; i++) { const a = i, c = M * w + i; idx.push(a, o + a, a + 1, a + 1, o + a, o + a + 1, c, c + 1, o + c, c + 1, o + c + 1, o + c); }
  const cb = b.tone(BARK, 0.03), cc = b.tone(CUT, 0.03), ci = b.tone('#4a3624', 0.02), m = mat(0, R * 0.72, 0), lim = L / 2 - 0.5; b.add(pos, idx, uv, (x, y, z) => (Math.hypot(y, z) < R * 0.86 - 0.02 ? (Math.abs(x) > lim ? cc : ci) : cb), WOOD, m); b.M = b.M.clone(); b.room((x, y, z) => Math.max(Math.hypot(y - R * 0.72, z) - R + 0.25, Math.abs(x) - L / 2 + 0.7)); b.solid((x, y, z) => { const q = Math.hypot(y, z); return Math.max(Math.abs(q - R + 0.2) - 0.26, Math.abs(x) - L / 2); }, V3(), Math.hypot(L / 2, R + 0.2), m);
  const O = b.M; b.M = O.clone().multiply(m); const c = b.tube([V3(1.2, R * 0.7, 0.3), V3(1.9, R * 1.5, 0.7), V3(2.2, R * 2.0, 0.8)], [0.42, 0.32, 0.26], 10, cb, WOOD, { rough: 0.15 }); b.scurve(c, 2, () => 0.36); b.M = O; }
function mushroom(b, m, h, R, col, dots = 0) { // glazed clay on a leg
  const O = b.M; b.M = O.clone().multiply(m); const c = b.tone('#b3a68c', 0.05), cap = b.tone(col, 0.06), lean = b.r.range(-0.12, 0.12) * h, k = b.tube([V3(0, -0.6, 0), V3(lean * 0.2, h * 0.4, 0), V3(lean, h, 0)], [R * 0.36, R * 0.24, R * 0.2], 12, c, PLASTER, { rough: 0.06 }); b.scurve(k, 2, () => R * 0.3); const q = mat(lean, h - R * 0.12, 0, b.r.range(-0.1, 0.1), 0, -lean / h * 1.2);
  b.lathe([[R * 0.18, 0.06 * R], [R * 0.6, 0.02 * R], [R * 0.93, -0.06 * R], [R, 0.0], [R * 0.985, 0.12 * R], [R * 0.86, 0.36 * R], [R * 0.62, 0.56 * R], [R * 0.32, 0.67 * R], [R * 0.02, 0.7 * R]], 32, q, cap, GLAZE); b.lathe([[R * 0.2, 0.055 * R], [R * 0.9, -0.055 * R]], 32, q.clone().multiply(mat(0, -0.012, 0)), '#a39274', PLASTER, { rad: (a) => 1 + 0.02 * Math.sin(a * 40) });
  for (let i = 0; i < dots; i++) { const a = i * 2.4 + b.r(), t = Math.sqrt((i + 0.6) / dots) * 0.82, y = 0.7 * R * Math.pow(1 - t * t * 0.96, 0.62), s = R * b.r.range(0.07, 0.13), nx = t * 0.75; b.lathe([[s, 0], [s * 0.75, s * 0.35], [0.01, s * 0.45]], 9, q.clone().multiply(mat(Math.cos(a) * R * t, y - s * 0.1, Math.sin(a) * R * t, Math.sin(a) * nx, 0, -Math.cos(a) * nx)), '#c9bfa6', PLASTER); }
  b.solid(ell(0, 0.18 * R, 0, R, 0.52 * R, R), V3(0, 0.2 * R, 0), R * 1.05, q); b.M = O; }

// ============ parts of the village
const WASH = '#b9ab92', TILE = '#8d4a31', TILE2 = '#4d5256';
const archHole = (x, y, w, h) => { const p = [[x - w / 2, y]]; for (let i = 0; i <= 8; i++) { const a = PI - i / 8 * PI; p.push([x + Math.cos(a) * w / 2, y + h - w / 2 + Math.sin(a) * w / 2]); } p.push([x + w / 2, y]); return p; };
function house(b, { w = 4.2, d = 3.8, h = 3.6, rh = 2.5, roof = TILE, wash = WASH, door = [0, 1.5, 2.5], wins = [], side = 1, chim = 1 }) {
  const t = 0.34, col = b.tone(wash, 0.04), wh = ([x, y, a, c]) => [[x - a / 2, y], [x - a / 2, y + c], [x + a / 2, y + c], [x + a / 2, y]], gable = [[-w / 2, -0.8], [w / 2, -0.8], [w / 2, h], [0, h + rh], [-w / 2, h]];
  b.panel(gable, [archHole(door[0], 0.12, door[1], door[2]), ...wins.map(wh)], t, mat(0, 0, d / 2 - t / 2), col, PLASTER, 0.06); b.panel(gable, [wh([0, h * 0.42, 1.0, 1.0])], t, mat(0, 0, -d / 2 + t / 2), col, PLASTER, 0.06);
  for (const s of [-1, 1]) b.panel([[-d / 2 + t * 0.6, -0.8], [d / 2 - t * 0.6, -0.8], [d / 2 - t * 0.6, h + 0.1], [-d / 2 + t * 0.6, h + 0.1]], s === side ? [wh([0, h * 0.42, 1.1, 1.0])] : [], t, mat(s * (w / 2 - t / 2), 0, 0, 0, PI / 2), col, PLASTER, 0.06);
  for (const [x, y, a, c] of wins) { b.block(a + 0.5, 0.2, 0.34, mat(x, y - 0.1, d / 2 + 0.06), OAK2, WOOD, { bev: 0.04 }); b.block(a + 0.4, 0.2, 0.26, mat(x, y + c + 0.1, d / 2 + 0.02), OAK2, WOOD, { bev: 0.04 }); b.block(0.12, c, 0.12, mat(x, y + c / 2, d / 2 - 0.16), OAK2, WOOD, { bev: 0.02 }); b.block(a, 0.12, 0.12, mat(x, y + c / 2, d / 2 - 0.16), OAK2, WOOD, { bev: 0.02 }); }
  for (let i = -3; i <= 3; i++) { const a = i / 3 * PI / 2, R = door[1] / 2 + 0.2; b.block(0.46, 0.42, 0.42, mat(door[0] + Math.sin(a) * R, 0.12 + door[2] - door[1] / 2 + Math.cos(a) * R, d / 2 + 0.02, 0, 0, -a), LIME2, STONE, { bev: 0.06, tb: 0.8 }); }
  for (let j = 0; j < 3; j++) for (const s of [-1, 1]) b.block(0.42, 0.48, 0.42, mat(door[0] + s * (door[1] / 2 + 0.2), 0.2 + j * 0.47, d / 2 + 0.02), LIME2, STONE, { bev: 0.06 }); b.block(door[1] + 1.0, 0.36, 0.9, mat(door[0], -0.04, d / 2 + 0.42), LIME2, STONE);
  const a = Math.atan2(rh, w / 2), sl = Math.hypot(w / 2, rh) + 0.75, nr = Math.max(4, Math.round(sl / 0.72)), over = 0.5, nc = Math.round((d + 2 * over) / 0.66), tw = (d + 2 * over) / nc; for (const s of [-1, 1]) { const pl = mat(0, h + rh + 0.12, 0, 0, s > 0 ? 0 : PI, 0).multiply(mat(0, 0, 0, 0, 0, -a)); b.block(sl, 0.16, d + 2 * over - 0.2, pl.clone().multiply(mat(sl / 2, -0.12, 0)), OAK2, WOOD); for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) b.block(sl / nr * 1.35, 0.15, tw * 0.97, pl.clone().multiply(mat((j + 0.5) * sl / nr, 0.05 + b.r.range(-0.02, 0.03), (i + 0.5 - nc / 2) * tw, 0, b.r.range(-0.03, 0.03), 0.10)), b.tone(roof, 0.17), CLAY, { bev: 0.055, jit: 0.02 }); b.sbox(sl / 2, 0, 0, sl / 2, 0.2, d / 2 + over, pl); }
  for (let i = 0; i < nc; i++) b.block(0.5, 0.26, tw * 1.03, mat(0, h + rh + 0.24, (i + 0.5 - nc / 2) * tw, 0, 0, 0), b.tone(roof, 0.12), CLAY, { bev: 0.1, tt: 0.6 });
  if (chim) { for (let j = 0; j < 5; j++) b.block(0.85, 0.5, 0.85, mat(chim * w * 0.26, h + rh * 0.35 + j * 0.49, -d * 0.18), LIME2, STONE, { bev: 0.06 }); b.block(1.1, 0.22, 1.1, mat(chim * w * 0.26, h + rh * 0.35 + 2.4, -d * 0.18), LIME2, STONE); b.sbox(chim * w * 0.26, h + rh * 0.35 + 1.1, -d * 0.18, 0.48, 1.5, 0.48); }
  b.room(box(0, h / 2, 0, w / 2 - t * 0.6, h / 2 + 1.5, d / 2 - t * 0.6));
  b.solid(cut(box(0, h / 2 - 0.3, 0, w / 2, h / 2 + 0.5, d / 2), box(0, h / 2, 0, w / 2 - t, h / 2 + 0.5, d / 2 - t), box(door[0], door[2] / 2, d / 2, door[1] / 2, door[2] / 2 + 0.1, 1)), V3(0, h / 2, 0), Math.hypot(w / 2, h / 2 + 1, d / 2));
}
function stairs(b, n, w, m, rise = 0.42, run = 0.62) { for (let i = 0; i < n; i++) { const H = (i + 1) * rise + 0.6; b.block(w, H, run * 1.05, m.clone().multiply(mat(0, H / 2 - 0.6, -i * run)), LIME2, STONE, { bev: 0.07, jit: 0.035 }); } b.solid((x, y, z) => Math.max(Math.abs(x) - w / 2, Math.min(y - clamp(-z / run + 1, 0, n) * rise, 9) * 0.8, z - run / 2, -z - n * run + run / 2), V3(0, n * rise / 2, -n * run / 2), Math.hypot(w / 2, n * rise, n * run / 2), m); }
function terrace(b, { rx, rz, h, seed }) { // natural rock with a flat top
  b.boulder(rx * 1.12, h * 1.7, rz * 1.12, mat(0, -h * 0.55, 0), '#7f786b', STONE, { seed, amp: 0.2, det: 5, flatTop: h * 1.55 }); b.solid((x, y, z) => Math.max(ell(0, -h * 0.55, 0, rx * 1.12, h * 1.7, rz * 1.12)(x, y, z), y - h), V3(0, h * 0.2, 0), Math.hypot(Math.max(rx, rz) * 1.15, h)); }

// ============ parts of everyday things
function pot(b) { // broken clay flower pot on its side
  const m = mat(0, 1.55, 0, 0.1, 0.35, -PI / 2 + 0.12), c = b.tone(TERRA, 0.04), P = [[1.05, 0], [1.15, 0.05], [1.62, 3.0], [1.92, 3.02], [1.98, 3.9], [1.86, 3.95], [1.72, 3.86], [1.62, 3.2], [1.42, 2.8], [1.0, 0.25], [0.1, 0.22]]; b.lathe(P, 34, m, c, CLAY, { cap: [1, 0] }); b.solid((x, y, z) => { const q = Math.hypot(x, z), R = lerp(1.15, 1.9, clamp(y / 3.9)); return Math.max(Math.abs(y - 1.95) - 1.98, q - R, -Math.max(q - R + 0.26, 0.24 - y)); }, V3(0, 1.95, 0), 2.8, m); b.room((x, y, z) => { const p = V3(x, y, z).applyMatrix4(b._pi ||= m.clone().invert()); return Math.max(Math.hypot(p.x, p.z) - 1.5, 0.3 - p.y, p.y - 3.2); });
  for (const [x, z, r, q] of [[2.9, 1.1, 0.4, 0.9], [3.5, -0.2, 1.9, 0.7], [1.9, 2.1, 2.8, 0.6]]) { const pos = [], idx = [], n = 7; for (let j = 0; j <= 4; j++) for (let i = 0; i <= n; i++) { const a = (i / n - 0.5) * 1.1, t = 1 - 0.3 * Math.abs(i / n - 0.5) * j; pos.push(Math.sin(a) * 1.8 * q, Math.cos(a) * 1.8 * q - 1.55 * q, (j / 4 - 0.5) * 2 * q * t); } for (let j = 0; j < 4; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, e = a + n + 1; idx.push(a, e, a + 1, e, e + 1, a + 1, a, a + 1, e, e, a + 1, e + 1); } const P2 = [], I2 = []; for (const k of idx) { P2.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); I2.push(I2.length); } b.add(P2, I2, null, c, CLAY, mat(x, 0.05, z, 0.1, r, 0.08)); } }
function tubes(b) { // breeders' clay tubes stacked in a pyramid
  const R = 0.98, L = 5.4, c = ['#8a5238', '#7a4a34', '#94593c']; [[-2, 0], [0, 0], [2, 0], [-1, 1], [1, 1], [0, 2]].forEach(([q, j], i) => { const m = mat(q * R, R + j * R * 1.74, b.r.range(-0.25, 0.25), PI / 2, 0, 0); b.lathe([[R, -L / 2], [R, L / 2], [R - 0.06, L / 2 + 0.05], [R - 0.22, L / 2], [R - 0.24, 0], [R - 0.22, -L / 2], [R - 0.06, -L / 2 - 0.05], [R, -L / 2]], 26, m, c[i % 3], CLAY); b.solid((x, y, z) => Math.max(Math.abs(Math.hypot(x, z) - R + 0.12) - 0.13, Math.abs(y) - L / 2), V3(), Math.hypot(L / 2, R), m); b.room((x, y, z) => Math.max(Math.hypot(x - q * R, y - R - j * R * 1.74) - R + 0.14, Math.abs(z) - L / 2 + 0.4)); }); }
function spiderWood(b) { // small branchy root
  const c = b.tone('#6a4c36', 0.04), arms = [[0, 0.5, 6.4, 7.6], [1.15, 0.3, 5.6, 2.6], [2.2, 0.7, 5.0, 5.2], [3.3, 0.35, 6.2, 1.6], [4.4, 0.6, 5.2, 6.4], [5.4, 0.3, 4.6, 0.9]]; for (const [a, up, l, y] of arms) { const p = [V3(0, 2.0, 0), V3(Math.cos(a) * l * 0.35, 2.4 + y * 0.12, Math.sin(a) * l * 0.35), V3(Math.cos(a + 0.18) * l * 0.7, lerp(2.4, y, 0.55) + 0.4, Math.sin(a + 0.18) * l * 0.7), V3(Math.cos(a + 0.05) * l, y, Math.sin(a + 0.05) * l * 0.8)], t = b.tube(p, [0.95, 0.72, 0.45, 0.16], 12, c, WOOD, { rough: 0.24, seg: 18 }); b.scurve(t, 5, (q) => lerp(0.9, 0.2, q)); if (up > 0.45) { const q = t.getPointAt(0.55), s = b.tube([q, q.clone().add(V3(Math.cos(a - 0.9) * 1.2, 1.1, Math.sin(a - 0.9) * 1.2)), q.clone().add(V3(Math.cos(a - 0.7) * 2.4, 1.6, Math.sin(a - 0.7) * 2.2))], [0.34, 0.24, 0.1], 8, c, WOOD, { rough: 0.2 }); b.scurve(s, 2, () => 0.24); } }
  b.boulder(1.35, 1.25, 1.25, mat(0, 1.8, 0), c, WOOD, { seed: 4, amp: 0.22, det: 3 }); b.solid(ell(0, 1.8, 0, 1.3, 1.2, 1.2), V3(0, 1.8, 0), 1.4); }
function coconut(b) { // half a coconut with a door
  const R = 3.2, c = b.tone('#4b3526', 0.05), rim = (a) => Math.abs(Math.atan2(Math.sin(a - PI / 2), Math.cos(a - PI / 2))), door = (a) => 1.75 * Math.sqrt(Math.max(0, 1 - (rim(a) / 0.5) ** 2)), rows = [], n = 60; for (let j = 0; j <= 14; j++) rows.push([1, j / 14]); const sh = (inn) => { const pos = [], idx = [], uv = []; for (let j = 0; j <= 14; j++) for (let i = 0; i <= n; i++) { const a = i / n * TAU, y0 = -0.3 + door(a), e0 = Math.asin(clamp(y0 / R, -0.1, 0.9)), e = lerp(e0, PI / 2, j / 14), q = R - (inn ? 0.36 : 0) + (inn ? 0 : 0.05 * b.t.vnoise3(a * 9, e * 3, 1)); pos.push(Math.cos(a) * Math.cos(e) * q, Math.sin(e) * q * 0.94, Math.sin(a) * Math.cos(e) * q); uv.push(e * 3 + 9 * inn, a * 3); } for (let j = 0; j < 14; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, k = a + n + 1; inn ? idx.push(a, a + 1, k, k, a + 1, k + 1) : idx.push(a, k, a + 1, k, k + 1, a + 1); } if (!inn) for (let i = 0; i < n; i++) idx.push(-i - 1); return [pos, idx.filter((q) => q >= 0), uv]; };
  const [p0, i0, u0] = sh(0), [p1, i1, u1] = sh(1); b.add(p0, i0, u0, c, WOOD); b.add(p1, i1, u1, '#8b7256', WOOD); const pos = [], idx = []; for (let i = 0; i <= n; i++) pos.push(p0[i * 3], p0[i * 3 + 1], p0[i * 3 + 2], p1[i * 3], p1[i * 3 + 1], p1[i * 3 + 2]); for (let i = 0; i < n; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3); b.add(pos, idx, null, '#a08a68', WOOD);
  b.room((x, y, z) => Math.hypot(x, y / 0.94, z) - R + 0.3); b.solid((x, y, z) => { const q = Math.hypot(x, y / 0.94, z), a = Math.atan2(z, x), d = Math.abs(q - R + 0.18) - 0.2; return Math.max(d, -(Math.hypot(x / 1.45, (y - 0.1) / 1.6) - 1) * 1.2 * (z > 0 ? 1 : -9), -0.5 - y); }, V3(0, 1.4, 0), R + 0.2); }
function castle(b) { // bright painted plastic castle
  const wall = '#c9a7a0', roof = '#3e5f9e'; for (const [x, z, R, h] of [[-3, -0.4, 1.3, 6.2], [3, -0.4, 1.3, 5.2], [0, -1.2, 1.6, 8.0]]) { b.lathe([[R * 1.05, -0.6], [R, 0.4], [R * 0.96, h - 0.5], [R * 1.12, h - 0.4], [R * 1.12, h]], 28, mat(x, 0, z), wall, GLAZE); b.lathe([[R * 1.3, h - 0.05], [R * 1.28, h + 0.1], [R * 0.6, h + R * 1.5], [0.05, h + R * 2.7]], 28, mat(x, 0, z), roof, GLAZE); b.solid(cylY(x, z, -0.6, h, R), V3(x, h / 2, z), h / 2 + R); b.solid(cylY(x, z, h, h + R * 2.6, R * 1.25, 0.05), V3(x, h + R, z), R * 2); b.block(0.5, 0.9, 0.16, mat(x, h * 0.68, z + R * 0.98), '#2c2a30', PLASTER); }
  b.panel([[-3, -0.6], [3, -0.6], [3, 3.4], [-3, 3.4]], [archHole(0, 0, 2.0, 2.7)], 0.9, mat(0, 0, 0.3), wall, GLAZE, 0.06); for (let i = -3; i <= 3; i++) b.block(0.5, 0.55, 0.95, mat(i * 0.86, 3.65, 0.3), wall, GLAZE); b.solid(cut(box(0, 1.5, 0.3, 3, 2.2, 0.45), box(0, 1.1, 0.3, 1, 1.6, 1)), V3(0, 1.5, 0.3), 3.8); }
function coins(b) { for (let i = 0; i < 17; i++) { const a = i * 2.4, q = 0.55 * Math.sqrt(i) * 1.05, R = b.r.range(0.72, 0.98); b.lathe([[0.02, -0.06], [R, -0.06], [R + 0.03, 0], [R, 0.06], [R * 0.86, 0.045], [0.02, 0.05]], 26, mat(Math.cos(a) * q, 0.14 + 0.07 * (i % 3), Math.sin(a) * q, b.r.range(-0.12, 0.12), 0, b.r.range(-0.12, 0.12)), i % 3 ? '#a5603a' : '#b3873f', GLAZE); } b.flat(0, 0, 1.6, 1.6, 0.25); }
function shells(b) { for (const [x, z, s, ry, tilt] of [[0, 0, 2.2, 0.2, 1.05], [2.5, 0.9, 1.45, 0.7, 0.8], [-2.3, 1.1, 1.2, -0.5, 0.9]]) { const pos = [], uv = [], idx = [], N = 40, M = 12; for (const inn of [0, 1]) for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) { const v = j / M, a = (i / N - 0.5) * 2.5, rib = 1 + 0.07 * Math.cos(a * 20) * v, r = v * s * rib * (1 - 0.10 * Math.abs(a) ** 2 * 0.5); pos.push(Math.sin(a) * r, Math.sin(v * PI * 0.62) * s * 0.42 * Math.cos(a * 0.55) - inn * 0.09, -Math.cos(a) * r + s * 0.45); uv.push(v * 4, a * 3); } const w = N + 1, o = (M + 1) * w; for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const a = j * w + i, k = a + w; idx.push(a, a + 1, k, k, a + 1, k + 1, o + a, o + k, o + a + 1, o + k, o + k + 1, o + a + 1); } b.add(pos, idx, uv, ['#c98a72', '#b9785c', '#c7a184'][Math.round(s) % 3], PLASTER, mat(x, 0.05, z, tilt, ry, 0)); b.solid(ell(0, s * 0.15, 0, s * 0.95, s * 0.36, s * 0.7), V3(0, s * 0.15, 0), s, mat(x, 0, z, tilt, ry, 0)); }
  b.tube([V3(-0.2, 0.5, 2.6), V3(0.7, 0.75, 2.8), V3(1.7, 0.4, 3.1), V3(2.5, 0.14, 3.3)], [0.72, 0.62, 0.36, 0.05], 18, '#a8765a', PLASTER, { rough: 0.12, seg: 20 }); }
function marbles(b) { ['#35608a', '#2f7a63', '#8a3f4a', '#8f7a36', '#5b4a86', '#35608a', '#2f7a63', '#b0b4b8', '#8a3f4a', '#2f7a63', '#35608a', '#8f7a36'].forEach((c, i) => { const a = i * 2.4, q = 1.05 * Math.sqrt(i) * 0.95, R = 0.74; b.lathe(Array.from({ length: 11 }, (_, j) => [Math.max(0.01, Math.sin(j / 10 * PI) * R), -Math.cos(j / 10 * PI) * R]), 22, mat(Math.cos(a) * q, R * 0.85, Math.sin(a) * q), c, GLASS); b.solid(ell(0, 0, 0, R, R, R), V3(), R, mat(Math.cos(a) * q, R * 0.85, Math.sin(a) * q)); }); }
const rock = (a, h, c, sd, col = '#5c6062') => (b) => { b.boulder(a, h, c, mat(0, h * 0.2, 0), col, STONE, { seed: sd, amp: 0.2, det: 5 }); b.solid(ell(0, h * 0.2, 0, a * 1.02, h * 1.02, c * 1.02), V3(0, h * 0.2, 0), Math.max(a, h, c) * 1.1); };
const shrooms = (list) => (b) => { for (const [x, z, h, R, c, d] of list) mushroom(b, mat(x, 0, z), h, R, c, d); };

// ============ how every item of items.js is built; moss: where it likes to grow [x, y, z, R]
const MAKE = {
  tower: { make: (b) => tower(b, { h: 12.6 }), moss: [[-1.2, 11, 0.4, 2.6], [1.5, 0.6, 3.6, 2]] },
  gate: { make: (b) => gate(b, {}), moss: [[0.6, 7.2, 0, 2.8]] },
  temple: { make: temple, moss: [[-0.4, 9.6, 0.7, 2.4], [-3.6, 1.2, 2.3, 2.2]] },
  column: { make: (b) => { column(b, { h: 5.6, base: false, broken: 0.9, cap: false, m: mat(-2.8, 0.42, 0, 0, 0, -PI / 2 + 0.05) }); column(b, { h: 1.5, base: false, broken: 0.3, cap: false, m: mat(3.6, 0.35, 0.7, 0.1, 0.5, -PI / 2) }); }, moss: [[0, 0.9, 0, 2]] },
  amphora: { make: (b) => amphora(b, mat(-1.8, 1.05, 0, 0.15, 0, -PI / 2 + 0.16)), moss: [] },
  rubble: { make: (b) => rubble(b, [[-1.9, 0.6, 1.7, 1.0, 1.2, 0.5, 0.2], [0, -0.6, 1.3, 0.9, 1.0, 1.2, -0.15], [1.8, 0.6, 0.95, 0.7, 0.8, 0.2, 0.3], [-0.6, 1.3, 0.8, 0.6, 0.7, 0.9, 0.1]]), moss: [] },
  slab: { make: (b) => { b.block(2.6, 0.5, 2.0, mat(0, 0.02, 0, 0.03, 0, 0.02), LIME2, STONE, { bev: 0.09, jit: 0.1 }); b.flat(0, 0, 1.3, 1.0, 0.27); }, moss: [] },
  ship: { make: (b) => { const M = b.M; b.M = M.clone().multiply(mat(0, -0.75, 0, 0.2, 0, 0.055)); ship(b); b.M = M; }, moss: [[-6, 6.4, 0, 2.8], [6, 5.2, 0, 2.6], [-0.4, 11, 0, 1.6], [0.5, 2.6, 1, 3]] },
  chest: { make: (b) => chest(b, mat(0, -0.12, 0, 0.05, 0, -0.06)), moss: [[0, 1.8, -0.8, 1.5]] },
  barrel: { make: (b) => barrel(b, mat(-1.4, 0.92, 0, 0, 0, -PI / 2 + 0.06)), moss: [[0, 2.1, 0, 1.7]] },
  barrel2: { make: (b) => barrel(b, mat(0, -0.35, 0, 0.08, 0, 0.1)), moss: [] },
  anchor: { make: (b) => anchor(b, mat(0, 0.35, 0, -PI / 2 + 0.25, 0.5, 0).multiply(mat(0, -2.6, 0))), moss: [] },
  bridge: { make: (b) => bridge(b, {}), moss: [] },
  lantern: { make: lantern, moss: [[1.0, 0.8, 1.0, 2.1]] },
  pagoda: { make: pagoda, moss: [[-1.4, 1.1, 1.6, 2.2]] },
  rock1: { make: rock(2.9, 3.4, 2.1, 7), moss: [[0, 3.6, 0, 2.7]] },
  rock2: { make: rock(2.5, 2.4, 2.0, 3), moss: [[0, 2.6, 0, 2.4]] },
  rock3: { make: rock(1.5, 1.1, 1.3, 5), moss: [[0, 1.2, 0, 1.6]] },
  stream: { make: (b) => { const r = b.r; for (let i = 0; i < 110; i++) { const v = i / 110, z = lerp(-6.5, 7.5, v), x = 1.6 * Math.sin(v * 5 - 0.6) + (r() - 0.5) * 4.2 * (0.7 + 0.5 * v), s = r.range(0.28, 0.62), y = b.soil(x, z); if (y == null) continue; b.boulder(s, s * 0.55, s * r.range(0.7, 0.95), mat(x, y + 0.1, z, 0, r() * TAU, 0), r() < 0.3 ? '#77756d' : '#a29d90', STONE, { seed: i, amp: 0.08, det: 1 }); } }, moss: [] },
  step: { make: (b) => { b.boulder(1.35, 0.42, 1.05, mat(0, 0.05, 0), '#6e706d', STONE, { seed: 23, amp: 0.1, det: 3, flatTop: 0.3 }); b.flat(0, 0, 1.0, 0.8, 0.34); }, moss: [] },
  stump: { make: (b) => stump(b, {}), moss: [[-1.6, 8.2, -1.4, 2.4], [2.6, 1.0, 3.2, 2.4], [-2.4, 1.0, 3.4, 2.3]] },
  log: { make: (b) => hollowLog(b, {}), moss: [[-0.8, 2.8, 0, 2.6], [3.4, 2.4, 0.4, 1.8]] },
  fly: { make: shrooms([[0, 0, 6.4, 2.2, '#8e3526', 13], [2.3, 0.7, 4.3, 1.55, '#8e3526', 10], [-1.7, 1.3, 3.2, 1.2, '#8e3526', 8]]), moss: [] },
  shroom: { make: shrooms([[0, 0, 3.0, 1.25, '#94683c'], [1.5, 0.6, 2.0, 0.9, '#94683c'], [-1.1, 0.9, 1.6, 0.75, '#94683c'], [0.5, 1.5, 1.2, 0.6, '#94683c']]), moss: [] },
  shroom2: { make: shrooms([[0, 0, 1.7, 0.8, '#94683c'], [1.0, 0.3, 1.2, 0.58, '#94683c'], [-0.7, 0.5, 0.95, 0.48, '#94683c']]), moss: [] },
  hill: { make: (b) => { const M = b.M; terrace(b, { rx: 5.0, rz: 4.3, h: 3.4, seed: 3 }); b.M = M.clone().multiply(mat(-0.1, 3.4, 0.2, 0, -0.38)); house(b, { w: 4.4, d: 4.0, h: 3.6, rh: 2.7, wins: [[0, 3.95, 1.0, 1.0]], side: -1 }); b.M = M; stairs(b, 8, 2.0, mat(-1.4, 0, 7.0, 0, -0.3)); }, moss: [[3.6, 2.6, 2.2, 2.4], [-0.2, 9.9, -0.6, 1.6], [-3.6, 2.4, 1.4, 1.8]] },
  mill: { make: (b) => { const M = b.M; terrace(b, { rx: 4.6, rz: 3.9, h: 1.6, seed: 9 }); b.M = M.clone().multiply(mat(0, 1.6, 0, 0, 0.2)); tower(b, { R: 2.25, h: 8.2, ruin: 0, roof: TILE2, col: '#a3967c', bw: 0.95, bh: 0.6, door: PI / 2, wins: [[PI / 2 - 0.1, 0.72], [0.2, 0.55], [2.95, 0.55]] }); b.M = M; }, moss: [[2.6, 1.8, 2.2, 2.4], [-2.8, 1.6, 1.8, 2.2]] },
  cottage: { make: (b) => house(b, { w: 4.6, d: 3.8, h: 2.9, rh: 2.3, roof: TILE, door: [-0.85, 1.5, 2.3], wins: [[1.15, 1.05, 1.1, 1.0]], side: 1, chim: -1 }), moss: [[0.6, 5.2, -0.6, 1.9]] },
  hut: { make: (b) => house(b, { w: 3.6, d: 3.4, h: 2.5, rh: 2.2, roof: '#7b5238', wash: '#a89b8a', door: [0, 1.4, 2.1], wins: [[0, 2.85, 0.8, 0.8]], side: 1, chim: 1 }), moss: [] },
  pot: { make: pot, moss: [[0.4, 3.2, 0, 1.8]] },
  tubes: { make: tubes, moss: [[0, 5.2, 0, 1.6]] },
  root: { make: spiderWood, moss: [[0, 3.2, 0, 2.6], [4.2, 5.4, 0.5, 1.8]] },
  coco: { make: coconut, moss: [[0, 3.1, 0, 2.6]] },
  marbles: { make: marbles, moss: [] },
  shells: { make: shells, moss: [] },
  castle: { make: castle, moss: [] },
  coins: { make: coins, moss: [] },
};
export const ITEMS = Object.fromEntries(Object.entries(META).map(([k, m]) => [k, { ...m, ...MAKE[k] }]));
const hashOf = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

// nearest place where the whole thing is between the panes; a thing longer than the tank stands in the middle
const keep = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : clamp(v, lo, hi)), GAP = 0.35;
export const inside = (x, z, e, hL, hW) => [keep(x, GAP - hL - e[0], hL - GAP - e[1]), keep(z, GAP - hW - e[2], hW - GAP - e[3])];
export function buildDecor(ctx, items, tools) {
  const { hL, hW, soilAt, seed } = ctx, k = sizeK(ctx), parts = [], S = [], flats = [], rooms = [];
  for (const it of items) {
    const D = ITEMS[it.id]; if (!D) continue; let b, x = clamp(it.u, -0.97, 0.97) * hL, z = clamp(it.w, -0.97, 0.97) * hW, y, ext, ry = it.r || 0; const s = k * D.s;
    for (let go = 0; go < 16; go++) { // built where it was put; if a wall or a bowsprit sticks out through the glass, built again a little further in, or turned along the tank
    b = new Build(tools, seed * 31 + hashOf(it.id) + (it.n || 0) * 13); y = D.free ? 0 : soilAt(x, z);
    b.soil = (a, c) => { const p = V3(a, 0, c).applyMatrix4(b.M); return Math.abs(p.x) > hL - 0.5 || Math.abs(p.z) > hW - 0.5 ? null : soilAt(p.x, p.z) / s; };
    b.item(x, y, z, ry, s); D.make(b); b.M = mat(x, y, z, 0, ry, 0, s);
    ext = [9, -9, 9, -9]; for (let i = 0; i < b.p.length; i += 3) { const a = b.p[i] - x, c = b.p[i + 2] - z; if (a < ext[0]) ext[0] = a; if (a > ext[1]) ext[1] = a; if (c < ext[2]) ext[2] = c; if (c > ext[3]) ext[3] = c; }
    if (ext[3] - ext[2] > 2 * (hW - GAP) && Math.abs(Math.sin(ry)) > 0.02) { const q = Math.round(ry / Math.PI) * Math.PI - ry; ry += Math.sign(q || 1) * Math.min(0.14, Math.abs(q) || 0.14); continue; }
    const [nx, nz] = inside(x, z, ext, hL, hW); if (Math.abs(nx - x) + Math.abs(nz - z) < 0.05) break; x = nx; z = nz; }
    parts.push({ it, D, b, x, y, z, s, ext }); S.push(...b.solids); flats.push(...b.flats); rooms.push(...b.rooms); }
  // contact shade: how close the nearest wall is along the normal
  const dist = (x, y, z) => { let d = 9; for (const s of S) { const q = Math.hypot(x - s.x, y - s.y, z - s.z) - s.r; if (q < d) { const e = s.f(x, y, z, null); if (e < d) d = e; } } return d; };
  const grp = new THREE.Group(), all = [], moss = [], more = []; let tris = 0, sum = 0; mt ||= material(tools);
  for (const P of parts) {
    const { b } = P, n = b.p.length / 3; for (let i = 0; i < n; i++) { const [x, y, z, a, c, e] = [b.p[i * 3], b.p[i * 3 + 1], b.p[i * 3 + 2], b.n[i * 3], b.n[i * 3 + 1], b.n[i * 3 + 2]], near = dist(x + a * 0.5, y + c * 0.5, z + e * 0.5) / 0.5, far = dist(x + a * 1.5, y + c * 1.5, z + e * 1.5) / 1.5, soil = smooth(-0.2, 1.1, y - soilAt(clamp(x, -hL, hL), clamp(z, -hW, hW))); b.d[i * 4 + 1] = 1 - clamp(0.25 + 0.4 * clamp(near) + 0.35 * clamp(far)) * lerp(0.62, 1, c > 0.4 ? 1 : soil); for (const f of rooms) { const q = f(x + a * 0.1, y + c * 0.1, z + e * 0.1); if (q < 0) b.d[i * 4 + 1] = Math.max(b.d[i * 4 + 1], 0.55 + 0.4 * smooth(0, -0.9, q)); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3)); g.setAttribute('aD', new THREE.Float32BufferAttribute(b.d, 4)); g.setIndex(b.i);
    const mesh = new THREE.Mesh(g, mt); mesh.userData = { type: 'decor', n: P.it.n }; grp.add(mesh); P.mesh = mesh; tris += b.i.length / 3;
    // points on the surface, evenly by area, for moss, perches and shade
    const pts = [], I = b.i, A = V3(), B = V3(), C = V3(), cum = new Float32Array(I.length / 3); let area = 0; for (let t = 0; t < cum.length; t++) { A.fromArray(b.p, I[t * 3] * 3); B.fromArray(b.p, I[t * 3 + 1] * 3).sub(A); C.fromArray(b.p, I[t * 3 + 2] * 3).sub(A); area += B.cross(C).length() / 2; cum[t] = area; }
    const r = tools.makeRng(seed + 77 + (P.it.n || 0)), N = Math.min(3600, Math.round(area * 5)); for (let q = 0; q < N; q++) { const h = r() * area; let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; cum[m] < h ? (lo = m + 1) : (hi = m); } let u = r(), v = r(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const [i, j, l] = [I[lo * 3] * 3, I[lo * 3 + 1] * 3, I[lo * 3 + 2] * 3]; A.fromArray(b.p, i); B.fromArray(b.p, j).sub(A); C.fromArray(b.p, l).sub(A); const p = A.clone().addScaledVector(B, u).addScaledVector(C, v), nn = B.cross(C).normalize().clone(); if (p.y < soilAt(clamp(p.x, -hL, hL), clamp(p.z, -hW, hW)) + 0.1 || Math.abs(p.x) > hL - 0.4 || Math.abs(p.z) > hW - 0.4) continue; if (dist(p.x + nn.x * 0.45, p.y + nn.y * 0.45, p.z + nn.z * 0.45) < 0.2) continue; pts.push({ p, n: nn, k: P.D.wood ? 'wood' : 'stone' }); }
    P.pts = pts; P.area = area; sum += area; all.push(...pts); P.D.moss.forEach(([x, y, z, R], i) => (i ? more : moss).push([V3(x, y, z).applyMatrix4(b.M), R * P.s]));
    b.p = b.n = b.c = b.d = b.i = null;
  }
  const ledge = (c, far) => { let s = null, d = far; for (const o of all) if (o.n.y > 0.45) { const q = o.p.distanceToSquared(c); if (q < d) { d = q; s = o; } } return s; };
  const ground = (x, z, s) => { let m = s; for (const f of flats) { const dx = x - f.x, dz = z - f.z, u = Math.abs(dx * f.c - dz * f.s) - f.hx, v = Math.abs(dx * f.s + dz * f.c) - f.hz, e = Math.max(u, v); if (e < 0.35) m = Math.max(m, lerp(f.top, s, smooth(0, 0.35, e))); } return m; };
  return { grp, parts, solids: S, pts: all, moss: [...moss, ...more].slice(0, 9), ledge, ground, dist, k, near: (x, y, z) => { let d = dist(x, y, z); for (const f of rooms) { const q = f(x, y + 0.4, z); if (q < 0) d = Math.min(d, -0.2 + 0.25 * q); } return d; }, tris, area: sum };
}

let mt = null;
function material({ patch, GROW_FC }) {
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.93, vertexColors: true }), 'decor', {
    vp: 'attribute vec4 aD; varying vec4 vDc; varying vec3 vDn;', vb: 'vDc = aD; vDn = objectNormal;',
    fp: 'varying vec4 vDc; varying vec3 vDn; vec3 dcG; float dcR;',
    fc: /* glsl */`{
      vec3 w = vAqW, b = abs(vDn); b = pow(b, vec3(4.)); b /= b.x + b.y + b.z; vec3 c = diffuseColor.rgb; float K = floor(vDc.x + .5), cav = vDc.y;
      vec4 A = texture2D(tAqN, w.zy * .10) * b.x + texture2D(tAqN, w.xz * .10) * b.y + texture2D(tAqN, w.xy * .10) * b.z;
      vec4 B = texture2D(tAqN, w.zy * .41 + .3) * b.x + texture2D(tAqN, w.xz * .41 + .3) * b.y + texture2D(tAqN, w.xy * .41 + .3) * b.z;
      vec4 D = texture2D(tAqN, w.zy * 1.1 + .1) * b.x + texture2D(tAqN, w.xz * 1.1 + .1) * b.y + texture2D(tAqN, w.xy * 1.1 + .1) * b.z;
      dcG = aqTriSlope(w, b, .13, 0.) * .4 + aqTriSlope(w, b, .41, .3) * .7 + aqTriSlope(w, b, 1.1, .1) * .7; dcR = .93;
      if (K == 0.) { c *= mix(.70, 1.18, smoothstep(.28, .74, A.r * .65 + B.g * .42)); c = mix(c, c * vec3(1.10, .98, .78), smoothstep(.48, .78, A.b) * .7); c = mix(c, c * vec3(.62, .66, .60), smoothstep(.52, .80, B.r) * .6); c *= .74 + .5 * D.g; }
      else if (K == 1.) { vec2 u = vDc.zw; float g1 = texture2D(tAqN, vec2(u.x * .035, u.y * .50)).r, g2 = texture2D(tAqN, vec2(u.x * .11, u.y * 1.7)).g, g3 = texture2D(tAqN, vec2(u.x * .05 + .4, u.y * .9)).b; c *= .52 + .62 * g1 + .42 * g2; c *= 1. - .62 * smoothstep(.60, .74, g3); c = mix(c, vec3(dot(c, vec3(.4))) * vec3(1.06, 1., .88), smoothstep(.45, .8, A.r) * .5); dcG = dcG * .45; }
      else if (K == 2.) { c *= .82 + .34 * A.r; float ch = smoothstep(.66, .74, D.r * .6 + B.b * .45); c = mix(c, vec3(.16, .115, .08), ch * .75); dcG *= .22; dcR = mix(.42, .85, ch); }
      else if (K == 3.) { c *= .80 + .36 * A.g; c = mix(c, c * vec3(.70, .64, .55), smoothstep(.50, .74, B.r) * .55); c *= .88 + .22 * D.g; dcG *= .5; }
      else if (K == 5.) { float f = pow(1. - abs(dot(normalize(vNormal), normalize(vViewPosition))), 1.6); c = mix(c * .55, c * 1.9 + .10, f) + .10 * smoothstep(.6, .8, A.r + .3 * B.r); dcG *= 0.; dcR = .12; }
      else { c *= .68 + .6 * B.g; c = mix(c, c * vec3(1.35, 1.32, 1.25), smoothstep(.55, .8, A.r) * .35); c *= .84 + .3 * D.r; dcG *= .55; dcR = .86; }
      c = mix(c, vec3(.155, .125, .078), smoothstep(.50, .95, vDn.y) * smoothstep(.44, .74, A.g * .6 + B.r * .45) * .38);       // silt settles on ledges
      c *= mix(1., .16, cav * cav * .55 + cav * .45); diffuseColor.rgb = c; }` + GROW_FC,
    fr: 'roughnessFactor = dcR;', fn: 'normal = aqTilt(normal, dcG, 1.15);' });
}
