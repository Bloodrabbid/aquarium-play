// Plants and bark seen from close by.
//
// From afar a moss frond is fifteen flat triangles and that is enough. Near the lens the same frond grows real leaflets, needles get thin and
// round, leaves bend smoothly and bark has height. Every near shape starts exactly as the far one (m = 0) and turns into the detailed one
// while it comes closer (m = 1), so nothing jumps. m follows the size on the screen: pixels per centimetre.
import * as THREE from 'three';

const f32 = (a, n) => new THREE.Float32BufferAttribute(a, n), norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a, b) => a.map((x, i) => x - b[i]), mad = (a, b, k) => a.map((x, i) => x + b[i] * k), mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

// uNear: pixels a centimetre has at distance 1, where the change begins, where it is complete. uBand: depth of the sharp layer, its half thickness
export const NEAR_V = /* glsl */`
uniform vec4 uNear, uBand; varying float vNm;
float nearM(vec3 c){ float d = max(-(viewMatrix * vec4(c, 1.)).z, .1); return smoothstep(uNear.y, uNear.z, uNear.x / d) * (1. - smoothstep(uBand.y * .74, uBand.y * .96, abs(d - uBand.x))); }
`;

/* ---- moss: a strand keeps its place and thins to a stalk, pairs of pointed, slightly hollow leaflets unfold along it */
export function mossNear(far, strands, rnd) {
  const p = [], n = [], t = [], u = [], o = [], k = [], idx = [], P = far.attributes.position, N = far.attributes.normal, T = far.attributes.aT, U = far.attributes.aU;
  const put = (pos, off, nn, ta, uu, kk) => { p.push(...pos); o.push(...off); n.push(...nn); t.push(ta); u.push(...uu); k.push(...kk); return p.length / 3 - 1; };
  for (let i = 0; i < P.count; i++) { const [b, , w] = strands[Math.floor(i / 3)], pos = [P.getX(i), P.getY(i), P.getZ(i)], thin = i % 3 === 2 ? [0, 0, 0] : sub(b, pos).map((x) => x * 0.80); void w; idx.push(put(pos, thin, [N.getX(i), N.getY(i), N.getZ(i)], T.getX(i), [U.getX(i), U.getY(i)], [0, 0, 0])); }
  for (const [a, b, w, t0, t1] of strands) {
    const d = sub(b, a), L = Math.hypot(...d), e = norm(d), s = norm(cross(e, [0, 0, 1])), up = norm(cross(s, e)), m = Math.max(3, Math.round(L / (L > 0.6 ? 0.035 : 0.041))); void w;
    for (let i = 0; i < m; i++) for (const q of [-1, 1]) {
      const h = (i + 0.30 + (q > 0 ? 0.5 : 0) + (rnd() - 0.5) * 0.3) / m, z = 0.092 * (1 - 0.40 * h) * (0.78 + 0.44 * rnd()), root = mad(a, e, L * Math.min(h, 0.985)), dir = norm(mad(mad(e.map((x) => x * (0.74 + 0.5 * h)), s, q * (0.62 + 0.22 * rnd()) * (1 - 0.35 * h)), up, (rnd() - 0.42) * 0.55)), side = norm(cross(dir, up)), top = norm(cross(side, dir)), hw = z * (0.37 + 0.07 * rnd()), ta = t0 + (t1 - t0) * h;
      const tip = mad(dir.map((x) => x * z), top, -z * 0.10 * rnd()), l = mad(mad(dir.map((x) => x * z * 0.38), side, hw), top, hw * 0.42), r = mad(mad(dir.map((x) => x * z * 0.38), side, -hw), top, hw * 0.42), nl = norm(mad(top, side, -0.62)), nr = norm(mad(top, side, 0.62));
      const A = put(root, [0, 0, 0], top, ta, [0, 0], [0, 0, 1]), B = put(root, tip, top, Math.min(1, ta + 0.16), [0, 1], [1, 1, 1]), C = put(root, l, nl, ta + 0.05, [1, 0.4], [0.5, 0, 1]), D = put(root, r, nr, ta + 0.05, [-1, 0.4], [0.5, 0, 1]); idx.push(A, C, B, A, B, D);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', f32(p, 3)); g.setAttribute('normal', f32(n, 3)); g.setAttribute('aT', f32(t, 1)); g.setAttribute('aU', f32(u, 2)); g.setAttribute('aO', f32(o, 3)); g.setAttribute('aK', f32(k, 3)); g.setIndex(idx); return g;
}

/* ---- a whorl of hornwort: a wedge becomes a thin round needle that curves up and forks once more, with tiny teeth */
export function whorlNear(rnd, seed, nd, half) {
  // the same numbers as in the far whorl (see shapeW in scene.js), so both start from one picture
  const q = rnd(seed), V = { p: [], n: [], t: [], u: [], o: [], k: [] }, idx = [];
  // p0, w0: place and half width in the far shape; p1, w1: in the detailed one. aU = (share of the way, side), aK = (w0, w1, kind)
  const put = (p0, p1, f, side, w0, w1, ta) => { V.p.push(...p0); V.o.push(...sub(p1, p0)); V.n.push(0, 1, 0); V.t.push(ta); V.u.push(f, side); V.k.push(w0, w1, 1); return V.p.length / 3 - 1; };
  const strip = (l) => { for (let i = 0; i + 1 < l.length; i++) { const [a, b] = l[i], [c, d] = l[i + 1]; idx.push(a, b, d, a, d, c); } };
  { const h = half + 0.07; for (const [x, y] of [[-1, -h], [1, -h], [1, h], [-1, h]]) { V.p.push(x, y, 0); V.o.push(0, 0, 0); V.n.push(0, 0.4, 1); V.t.push(0.12); V.u.push(-3, 0); V.k.push(0, 0, 0); } idx.push(0, 1, 2, 0, 2, 3); }
  for (let i = 0; i < nd; i++) {
    const a = i / nd * Math.PI * 2 + q.range(-0.14, 0.14), L = q.range(0.78, 1.12), c = Math.cos(a), s = Math.sin(a), w = 0.027, up = q.range(0.14, 0.34), o = q.range(-0.1, 0.1), on = (f, e = 0) => { const d = L * f, k = o * f + e; return [c * d - s * k, up * f + Math.abs(e) * 0.4, s * d + c * k]; };
    const bow = (f, e = 0, lift = 0) => { const v = on(f, e); v[1] += 0.16 * f * f * L + lift; return v; }, thick = (f) => 0.0165 * (1 - 0.62 * f) * (f > 0.985 ? 0.15 : 1), g = i % 2 ? 0.21 : -0.21, kk = 0.45;
    const main = []; for (const f of [0.02, 0.28, 0.54, 0.80, 1]) main.push([1, -1].map((e) => put(on(f), bow(f), f, e, w * (1 - f), thick(f), 0.1 + 0.9 * f))); strip(main);
    // the fork: at first a wedge between two points of the needle
    const e0 = on(0.42), e1 = on(0.56), tip = on(0.96, g), fork = []; for (const h of [0, 0.55, 1]) { const f = 0.45 + 0.51 * h, p1 = bow(f, g * Math.pow(h, 0.8), 0); fork.push([put(mix(e1, tip, h), p1, f, 1, 0, thick(f) * 0.92, kk + 0.55 * h), put(mix(e0, tip, h), p1, f, -1, 0, thick(f) * 0.92, kk + 0.55 * h)]); } strip(fork);
    // second forks grow out of the first ones
    for (const [root, side] of [[(f) => bow(f), -Math.sign(g)], [(f) => bow(f, g * Math.pow((f - 0.45) / 0.51, 0.8)), Math.sign(g)]]) { const f0 = 0.66, r0 = root(f0), l = []; for (const h of [0, 1]) { const f = f0 + 0.30 * h, p1 = mad(root(f), [-s, 0.35, c], side * 0.10 * h); p1[1] += 0.03 * h; l.push([1, -1].map((e) => put(r0, p1, f, e, 0, thick(f) * 0.8, 0.6 + 0.4 * h))); } strip(l); }
    for (const f of [0.36, 0.70]) { const r0 = bow(f), e = f * 97 % 1 > 0.5 ? 1 : -1, p1 = mad(bow(f + 0.055), [-s, 0.4, c], e * 0.028), A = put(r0, bow(f - 0.02), f, 1, 0, 0.004, 0.1 + 0.9 * f), B = put(r0, bow(f + 0.02), f, -1, 0, 0.004, 0.1 + 0.9 * f), C = put(r0, p1, f, 1, 0, 0, 0.1 + 0.9 * f); idx.push(A, B, C); }
  }
  return pack(V, idx);
}
const pack = (V, idx) => { const f = (a, n) => f32(a, n), out = { p: f(V.p, 3), n: f(V.n, 3), t: f(V.t, 1), u: f(V.u, 2), o: f(V.o, 3), k: f(V.k, V.kn || 3), idx }; if (V.m) out.m = f(V.m, 3); return out; };

/* ---- a pair of leaves: the folded cards bend smoothly, the edge waves a little, veins press into the blade */
export function pairNear(M, half) {
  const V = { p: [], n: [], t: [], u: [], o: [], k: [], m: [] }, idx = [], NU = 10, NW = 3;
  { const h = half + 0.07; for (const [x, y] of [[-1, -h], [1, -h], [1, h], [-1, h]]) { V.p.push(x, y, 0); V.o.push(0, 0, 0); V.n.push(0, 0.4, 1); V.m.push(0, 0.4, 1); V.t.push(0.12); V.u.push(-3, 0); V.k.push(0, 0, 0); } idx.push(0, 1, 2, 0, 2, 3); }
  const y = (t) => 0.03 + 0.42 * t - 0.40 * t * t;
  for (const s of [-1, 1]) for (const e of [-1, 1]) {
    const q = (t, v) => [s * (0.02 + 1.05 * t), y(t) + v * 0.085 * (1 - 0.5 * t), e * v * 0.34], flat = (t) => norm([s * (0.40 * t - 0.15), 1, e * -0.32]), fine = (t, v) => { const c = q(t, v); c[1] += 0.030 * v * v - 0.012 * v + 0.020 * v * Math.sin(t * 15 + s * 2 + e) * Math.sin(t * Math.PI) - 0.05 * t * t * v; c[2] *= 1.02; return c; };
    const nrm = (t, v) => { const d = 0.02, a = sub(fine(Math.min(1, t + d), v), fine(Math.max(0, t - d), v)), b = sub(fine(t, Math.min(1, v + 0.1)), fine(t, Math.max(0, v - 0.1))); let r = norm(cross(a, b)); if (r[1] < 0) r = r.map((x) => -x); return norm(mix(r, [r[0], r[1], 0], 1 - Math.min(1, v * 2.2))); };        // the two halves share a soft rib
    const base = V.p.length / 3; for (let i = 0; i <= NU; i++) for (let j = 0; j <= NW; j++) { const t = i / NU, v = j / NW, g = Math.min(M - 1, Math.floor(t * M)), t0 = g / M, t1 = (g + 1) / M, h = (t - t0) / (t1 - t0), p0 = mix(q(t0, v), q(t1, v), h), n0 = flat((t0 + t1) / 2), c = (x) => 0.2 + 0.65 * x; V.p.push(...p0); V.o.push(...sub(fine(t, v), p0)); V.n.push(...n0); V.m.push(...nrm(t, v)); V.t.push(c(t) + 0.08 * v); V.u.push(t, v); V.k.push(0, 0, 1); }
    for (let i = 0; i < NU; i++) for (let j = 0; j < NW; j++) { const a = base + i * (NW + 1) + j, b = a + NW + 1; idx.push(a, b, b + 1, a, b + 1, a + 1); }
  }
  return pack(V, idx);
}

/* ---- wood: the skin of a branch is a net of four-sided patches. Near the lens a patch is drawn as a fine grid: round instead of faceted,
   with cracks, fibres and knots pressed in by the height of the bark */
export const PATCH_N = 7;
export const WOOD_V = /* glsl */`
attribute vec4 aQ; uniform highp sampler2D tWd; uniform sampler2D tBarkH; uniform vec4 uNear, uBand; varying float vNm; varying float vBh;
vec4 wq(float i, int k){ int n = int(i + .5) * 3 + k; return texelFetch(tWd, ivec2(n % 1536, n / 1536), 0); }
vec3 wdP, wdN; vec4 wdW;
float barkH(vec4 w){                                      // the same tiles as in the colour of the bark
  float ln = 6. * w.w, lv = log2(max(ln, .2) / 8.), l0 = floor(lv), fr = smoothstep(.36, .64, lv - l0), by = w.y * .125, h = 0.;
  for (int i = 0; i < 2; i++) { float k = i == 0 ? 1. - fr : fr; if (k < .004) continue; float n = exp2(l0 + float(i)); vec2 uv = vec2(n < .9 ? (.5 - abs(w.x - .5)) * n + fract((l0 + float(i)) * .37) + w.y * .004 : w.x * n + fract((l0 + float(i)) * .37), by); h += k * textureLod(tBarkH, uv, 1.).r; }
  return h;
}
void woodPatch(vec2 g){
  vec4 a0 = wq(aQ.x, 0), b0 = wq(aQ.y, 0), c0 = wq(aQ.z, 0), d0 = wq(aQ.w, 0), a1 = wq(aQ.x, 1), b1 = wq(aQ.y, 1), c1 = wq(aQ.z, 1), d1 = wq(aQ.w, 1); vec2 a2 = wq(aQ.x, 2).xy, b2 = wq(aQ.y, 2).xy, c2 = wq(aQ.z, 2).xy, d2 = wq(aQ.w, 2).xy;
  vec4 f = g.x + g.y <= 1. ? vec4(1. - g.x - g.y, g.x, g.y, 0.) : vec4(0., 1. - g.y, 1. - g.x, g.x + g.y - 1.), s = vec4((1. - g.x) * (1. - g.y), g.x * (1. - g.y), (1. - g.x) * g.y, g.x * g.y);   // two flat triangles, and the smooth patch
  vec3 p = a0.xyz * f.x + b0.xyz * f.y + c0.xyz * f.z + d0.xyz * f.w, q = a0.xyz * s.x + b0.xyz * s.y + c0.xyz * s.z + d0.xyz * s.w; float d = max(-(viewMatrix * vec4(p, 1.)).z, .1);
  vNm = smoothstep(uNear.y, uNear.z, uNear.x / d) * (1. - smoothstep(uBand.y * .70, uBand.y * .96, abs(d - uBand.x)));
  s = mix(f, s, vNm); wdN = normalize(a1.xyz * s.x + b1.xyz * s.y + c1.xyz * s.z + d1.xyz * s.w); wdW = vec4(a2 * s.x + b2 * s.y + c2 * s.z + d2 * s.w, a1.w * s.x + b1.w * s.y + c1.w * s.z + d1.w * s.w, a0.w * s.x + b0.w * s.y + c0.w * s.z + d0.w * s.w);
  vec3 r = (q - dot(q - a0.xyz, a1.xyz) * a1.xyz) * s.x + (q - dot(q - b0.xyz, b1.xyz) * b1.xyz) * s.y + (q - dot(q - c0.xyz, c1.xyz) * c1.xyz) * s.z + (q - dot(q - d0.xyz, d1.xyz) * d1.xyz) * s.w;
  vBh = barkH(wdW); wdP = mix(p, mix(q, r, .75), vNm) + wdN * (vBh - .68) * .15 * min(1., wdW.w * 1.3) * vNm;
}
`;
export function woodNear(geo) {
  const P = geo.attributes.position, N = geo.attributes.normal, W = geo.attributes.aWood, I = geo.index.array, n = P.count, w = 1536, h = Math.ceil(n * 3 / w), D = new Float32Array(w * h * 4);
  for (let i = 0; i < n; i++) D.set([P.getX(i), P.getY(i), P.getZ(i), W.getW(i), N.getX(i), N.getY(i), N.getZ(i), W.getZ(i), W.getX(i), W.getY(i), 0, 0], i * 12);
  const tex = new THREE.DataTexture(D, w, h, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
  // four corners of every patch: the net is written as (a, a+1, b) (b, a+1, b+1)
  const m = I.length / 6, quads = new Float32Array(m * 4), mid = new Float32Array(m * 7); for (let i = 0; i < m; i++) { const q = [I[i * 6], I[i * 6 + 1], I[i * 6 + 2], I[i * 6 + 5]]; quads.set(q, i * 4); let x = 0, y = 0, z = 0, a = 0, b = 0, c = 0, r = 0; for (const k of q) { x += P.getX(k) / 4; y += P.getY(k) / 4; z += P.getZ(k) / 4; a += N.getX(k) / 4; b += N.getY(k) / 4; c += N.getZ(k) / 4; } for (const k of q) r = Math.max(r, Math.hypot(P.getX(k) - x, P.getY(k) - y, P.getZ(k) - z)); mid.set([x, y, z, r, a, b, c], i * 7); }
  const g = new THREE.InstancedBufferGeometry(), p = [], idx = [], k = PATCH_N; for (let j = 0; j <= k; j++) for (let i = 0; i <= k; i++) p.push(i / k, j / k, 0); for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const a = j * (k + 1) + i, b = a + k + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); } g.setAttribute('position', f32(p, 3)); g.setAttribute('normal', f32(p.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3)); g.setIndex(idx);
  return { tex, quads, mid, geo: g };
}
