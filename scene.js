// scene.js — room, tank, water, light, soil, hardscape, plants, equipment, bucket, effects, cameras, picking.
// Contract: CONTRACT.md. World unit = 1 cm, origin = centre of the tank's inner floor, +Z looks at the viewer.
//
// How the picture is made
//  1. ONE LIGHTING MODEL. The chunks of three.js are patched (section 2), so every built-in material in the tank
//     scene, creatures included, gets the lamp, caustics, soft shade and water absorption by itself.
//     All numbers live in one Float32Array, AQ, shared by every material (see the table in section 2).
//  2. SHADE. A coarse 3D grid (light that reaches a point, openness) is computed on the CPU when plants or
//     hardscape change. It replaces shadow maps and ambient occlusion.
//  3. ROOM. A separate scene is rendered to a small target, blurred by depth and drawn as a backdrop.
//     It is redrawn only when the camera or the room changes. Glass samples it, which looks like refraction.
//  4. MIRRORS. The water surface from below and the side panes show total internal reflection. A side pane is drawn
//     pixel for pixel: only the part of it that is on the screen, every frame, or every second one when both are seen.
import * as THREE from 'three';
import { createCreatures } from './creatures.js';
import { createTrayView } from './tray.js';
import { terrain, buildLand, DEW } from './land.js';
import { createLandLife } from './landlife.js';
import { buildDecor, ITEMS, inside, sizeK } from './decor.js';
import { createCritters } from './critters.js';
import { createBench, makeField } from './bench.js';
import { createNear, PANE, TOP } from './near.js';
import { NEAR_V, mossNear, whorlNear, pairNear, WOOD_V, woodNear } from './closeup.js';

// ============================================================ 1. small helpers

const PI = Math.PI, TAU = PI * 2;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lin = (hex) => new THREE.Color(hex);              // sRGB hex → linear working colour

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  const r = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (a, b) => a + (b - a) * r();
  r.sign = () => (r() < 0.5 ? -1 : 1);
  r.gauss = () => (r() + r() + r() + r() - 2) * 1.0;     // roughly N(0, .58)
  return r;
}

// lattice hash and gradient noise, 2D periodic (for textures) and 3D (for geometry)
function hash3(x, y, z) { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const c = (i, j, k) => hash3(xi + i, yi + j, zi + k);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
function fbm3(x, y, z, oct = 4) { let a = 0.5, s = 0; for (let i = 0; i < oct; i++) { s += a * vnoise3(x, y, z); x = x * 2.03 + 11.3; y = y * 2.03 + 5.7; z = z * 2.03 + 3.1; a *= 0.5; } return s; }
function gnoise2(x, y, per, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fade(fx), v = fade(fy);
  const g = (i, j) => { const a = hash3(((xi + i) % per + per) % per, ((yi + j) % per + per) % per, seed) * TAU; return Math.cos(a) * (fx - i) + Math.sin(a) * (fy - j); };
  return lerp(lerp(g(0, 0), g(1, 0), u), lerp(g(0, 1), g(1, 1), u), v) * 1.5;
}
function tfbm(u, v, per, oct, seed) { let a = 0.5, s = 0; for (let i = 0; i < oct; i++) { s += a * gnoise2(u * per, v * per, per, seed + i); per *= 2; a *= 0.5; } return s; }

// ---------- geometry kit: everything static is merged from simple arrays
class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.m = []; this.i = []; }
  get count() { return this.p.length / 3; }
  // add a THREE geometry with one colour and (roughness, metalness)
  add(g, color = 0xffffff, rough = 0.6, metal = 0, mtx = null) {
    const o = this.count, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, col = color.isColor ? color : lin(color);
    const v = V3(), nm = mtx ? new THREE.Matrix3().getNormalMatrix(mtx) : null;
    for (let k = 0; k < P.count; k++) {
      v.fromBufferAttribute(P, k); if (mtx) v.applyMatrix4(mtx); this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, k); if (nm) v.applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z);
      this.uv.push(U ? U.getX(k) : 0, U ? U.getY(k) : 0);
      this.c.push(col.r, col.g, col.b); this.m.push(rough, metal);
    }
    const flip = mtx && mtx.determinant() < 0;
    if (g.index) for (let k = 0; k < g.index.count; k += 3) { const a = g.index.getX(k), b = g.index.getX(k + 1), c = g.index.getX(k + 2); flip ? this.i.push(o + a, o + c, o + b) : this.i.push(o + a, o + b, o + c); }
    else for (let k = 0; k < P.count; k += 3) flip ? this.i.push(o + k, o + k + 2, o + k + 1) : this.i.push(o + k, o + k + 1, o + k + 2);
    g.dispose();
    return this;
  }
  // long: no edge stays longer than this (cm, 0 = as it is). Smooth light is worked out at the corners, so they must not be too far apart. An edge is
  // always cut in its middle, whichever side asks for it, so no cracks open between neighbours
  build(long = 7) {
    if (long) {
      const { p, n, uv, c, m } = this, L = long * long, mid = new Map(), out = [], todo = this.i, d2 = (a, b) => (p[a * 3] - p[b * 3]) ** 2 + (p[a * 3 + 1] - p[b * 3 + 1]) ** 2 + (p[a * 3 + 2] - p[b * 3 + 2]) ** 2;
      const half = (a, b) => { const k = a < b ? a * 1e6 + b : b * 1e6 + a; let q = mid.get(k); if (q !== undefined) return q; q = p.length / 3; mid.set(k, q); for (let i = 0; i < 3; i++) { p.push((p[a * 3 + i] + p[b * 3 + i]) / 2); c.push((c[a * 3 + i] + c[b * 3 + i]) / 2); } const x = n[a * 3] + n[b * 3], y = n[a * 3 + 1] + n[b * 3 + 1], z = n[a * 3 + 2] + n[b * 3 + 2], l = Math.hypot(x, y, z) || 1; n.push(x / l, y / l, z / l); for (let i = 0; i < 2; i++) { uv.push((uv[a * 2 + i] + uv[b * 2 + i]) / 2); m.push((m[a * 2 + i] + m[b * 2 + i]) / 2); } return q; };
      while (todo.length) { const z = todo.pop(), y = todo.pop(), x = todo.pop(), a = d2(x, y), b = d2(y, z), e = d2(z, x), q = Math.max(a, b, e); if (q <= L) { out.push(x, y, z); continue; } const [u, v, w] = q === a ? [x, y, z] : q === b ? [y, z, x] : [z, x, y], h = half(u, v); todo.push(u, h, w, h, v, w); }
      this.i = out;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aRM', new THREE.Float32BufferAttribute(this.m, 2));
    g.setIndex(this.i);
    return g;
  }
}
const at = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V3(sx, sy, sz));

// box with rounded edges
function rbox(w, h, d, r = 0.2, k = 2) {
  const n = 2 * k + 1, g = new THREE.BoxGeometry(1, 1, 1, n, n, n), P = g.attributes.position, N = g.attributes.normal, H = [w / 2, h / 2, d / 2];
  r = Math.min(r, H[0], H[1], H[2]);
  const dir = V3();
  for (let i = 0; i < P.count; i++) {
    const c = [P.getX(i), P.getY(i), P.getZ(i)], q = [0, 0, 0], s = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const id = Math.round((c[a] + 0.5) * n);             // 0..n
      s[a] = id <= k ? -1 : 1;
      const e = id <= k ? (k - id) / k : (id - k - 1) / k;  // 0 in the flat part, 1 on the edge
      q[a] = s[a] * Math.tan(e * PI / 4);
    }
    dir.set(q[0], q[1], q[2]); if (dir.lengthSq() < 1e-6) dir.set(N.getX(i), N.getY(i), N.getZ(i)); dir.normalize();
    P.setXYZ(i, s[0] * (H[0] - r) + dir.x * r, s[1] * (H[1] - r) + dir.y * r, s[2] * (H[2] - r) + dir.z * r);
    N.setXYZ(i, dir.x, dir.y, dir.z);
  }
  return g;
}
const cyl = (r0, r1, h, seg = 20, open = false) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, open);
// a coarse copy for the mirrors: same vertices and material, fewer of them used
function coarse(mesh, idx) { const g = new THREE.BufferGeometry(); for (const k in mesh.geometry.attributes) g.setAttribute(k, mesh.geometry.attributes[k]); g.setIndex(idx); const m = new THREE.Mesh(g, mesh.material); m.layers.set(1); m.raycast = () => {}; return m; }
// tube along points; radius may be a function of t
function tube(pts, r, seg = 8, steps = 40) {
  const curve = new THREE.CatmullRomCurve3(pts), rad = typeof r === 'function' ? r : () => r, g = new THREE.TubeGeometry(curve, steps, 1, seg, false), P = g.attributes.position, N = g.attributes.normal;
  for (let i = 0; i <= steps; i++) { const c = curve.getPointAt(i / steps), R = rad(i / steps); for (let j = 0; j <= seg; j++) { const k = i * (seg + 1) + j; P.setXYZ(k, c.x + N.getX(k) * R, c.y + N.getY(k) * R, c.z + N.getZ(k) * R); } }
  return g;
}

// ============================================================ 2. shared numbers and shader chunks
//  0 half L, half W, water level y, H            | 1 lamp now (0..1), time, caustic strength, wet specular factor
//  2 absorption rgb per cm, base scatter         | 3 scatter colour rgb, extra haze near the floor
//  4 room light inside the water rgb, z of the lamp | 5..7 rows of the camera's world matrix
//  8 camera position, algae                      | 9 ambient daylight on objects in the tank rgb, night 0..1
// 10 lamp colour rgb, soil bounce                | 11 target w, h, exposure, pass: 0 mirror or room, 1 screen, 2 macro (graded later)
// 12 moss, stems, floats, anubias                | 13 health, biofilm, mulm, dry leaves
// 14 sun beam colour rgb, amount                 | 15 sun direction xyz, ripple height
// 16 bubble column x, z, strength, column base y | 17 daylight colour in the room rgb, daylight amount
// 18 centre of the free frame (0..1), vignette, grain | 19 bounce colour of the soil rgb, film
// 20..23 ripple rings: x, z, start time, strength | 24 shrimp under the macro lens xyz, radius that plants leave free (0 = off)
// 25 floating bag x, z, radius (0 = none), y of its bottom
// 26 shadows of the lamp: slant of the light x, z, strength (0 = off), height of the box that casts them
const AQ = new Float32Array(4 * 43);
const aqSet = (i, x, y, z, w) => { i *= 4; if (x !== undefined) AQ[i] = x; if (y !== undefined) AQ[i + 1] = y; if (z !== undefined) AQ[i + 2] = z; if (w !== undefined) AQ[i + 3] = w; };

// textures shared by reference: uniforms are cloned per material, so clone() returns the same object
function shareTex(t) { t.clone = () => t; return t; }
const LG = { nx: 44, ny: 34, nz: 28 };                   // light grid size
LG.data = new Uint8Array(LG.nx * LG.ny * LG.nz * 2).fill(255);
LG.tex = shareTex(new THREE.Data3DTexture(LG.data, LG.nx, LG.ny, LG.nz));
LG.tex.format = THREE.RGFormat; LG.tex.type = THREE.UnsignedByteType; LG.tex.minFilter = LG.tex.magFilter = THREE.LinearFilter; LG.tex.unpackAlignment = 1; LG.tex.needsUpdate = true;

function dataTex(w, h, data, { srgb = false, repeat = true, mips = true, fmt = THREE.RGBAFormat } = {}) {
  const t = new THREE.DataTexture(data, w, h, fmt);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = mips;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = mips ? 4 : 1; t.needsUpdate = true;
  return t;
}
// R soft fbm, G fine fbm, B ridges, A white noise; tiles
function makeNoiseTex(S = 256) {
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = (y * S + x) * 4;
    d[i] = clamp(tfbm(u, v, 4, 5, 11) * 0.95 + 0.5) * 255;
    d[i + 1] = clamp(tfbm(u, v, 16, 4, 37) * 1.05 + 0.5) * 255;
    d[i + 2] = clamp(1 - Math.abs(tfbm(u, v, 6, 4, 71)) * 3.2) * 255;
    d[i + 3] = hash3(x, y, 5) * 255;
  }
  return shareTex(dataTex(S, S, d));
}
// slopes of the noise above (RG: fine, BA: soft) for smooth relief without screen-space steps
function makeSlopeTex(src) {
  const S = src.image.width, a = src.image.data, d = new Uint8Array(S * S * 4), at_ = (x, y, c) => a[(((y + S) % S) * S + (x + S) % S) * 4 + c];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4; for (let c = 0; c < 2; c++) { const g = c ? 0 : 1, k = c ? 3.2 : 1.5; d[i + c * 2] = clamp(128 + (at_(x + 1, y, g) - at_(x - 1, y, g)) * k, 0, 255); d[i + c * 2 + 1] = clamp(128 + (at_(x, y + 1, g) - at_(x, y - 1, g)) * k, 0, 255); } }
  return shareTex(dataTex(S, S, d));
}
// Real caustics: photons refracted by a periodic sum of waves and collected on a floor. Stored / 4.
function makeCausticTex(S = 512, seed = 3) {
  const r = makeRng(seed), waves = [];
  for (let i = 0; i < 26; i++) { const k = 2 + Math.floor(Math.pow(r(), 1.4) * 9), a = r() * TAU, kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k), m = Math.hypot(kx, ky) || 1; waves.push([kx * TAU, ky * TAU, r() * TAU, 0.0105 / Math.pow(m, 1.65)]); }
  const N = S, acc = [new Float32Array(S * S), new Float32Array(S * S), new Float32Array(S * S)], depth = [0.92, 1, 1.09];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i + r() * 0.9) / N, v = (j + r() * 0.9) / N; let gx = 0, gy = 0;
    for (const w of waves) { const c = Math.cos(w[0] * u + w[1] * v + w[2]) * w[3]; gx += c * w[0]; gy += c * w[1]; }
    for (let ch = 0; ch < 3; ch++) {
      const px = (((u - gx * 0.155 * depth[ch]) % 1) + 1) % 1 * S, py = (((v - gy * 0.155 * depth[ch]) % 1) + 1) % 1 * S;
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0, A = acc[ch], x1 = (x0 + 1) % S, y1 = (y0 + 1) % S, X0 = x0 % S, Y0 = y0 % S;
      A[Y0 * S + X0] += (1 - fx) * (1 - fy); A[Y0 * S + x1] += fx * (1 - fy); A[y1 * S + X0] += (1 - fx) * fy; A[y1 * S + x1] += fx * fy;
    }
  }
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) for (let ch = 0; ch < 3; ch++) { // small blur removes photon noise
    const A = acc[ch]; let s = 0, w = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = (a ? 1 : 2) * (b ? 1 : 2); s += k * A[((y + a + S) % S) * S + (x + b + S) % S]; w += k; }
    d[(y * S + x) * 4 + ch] = clamp(s / w / 4) * 255; d[(y * S + x) * 4 + 3] = 255;
  }
  return shareTex(dataTex(S, S, d));
}
// baked textures from img/: a flat colour until the picture arrives, then the picture
const TX = {}, TXL = {};
function tx(name) {
  if (TX[name]) return TX[name]; const nrm = name.endsWith('_n'), t = shareTex(new THREE.DataTexture(new Uint8Array(nrm ? [128, 128, 255, 255] : { quartz_c: [205, 188, 158, 255], bark_c: [92, 64, 42, 255], walnut_c: [98, 64, 38, 255], plaster_c: [204, 204, 204, 255] }[name] || [70, 62, 54, 255]), 1, 1));
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = nrm ? 4 : 8; t.colorSpace = nrm || name === 'plaster_c' ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.needsUpdate = true; TX[name] = t;
  TXL[name] = new Promise((ok) => { const im = new Image(); im.onload = () => { t.dispose(); t.isDataTexture = false; t.image = im; t.flipY = true; t.unpackAlignment = 4; t.needsUpdate = true; TXL.fresh?.(); ok(1); }; im.onerror = () => ok(0); im.src = new URL('./img/' + name + '.webp', import.meta.url).href; }); return t;
}
const txs = (o) => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, { value: tx(n) }]));
export function preload(soil = 'quartz') { const l = ['bark', 'foam', 'walnut', 'plaster', ...(soil === 'none' ? [] : [soil])].flatMap((n) => [n + '_c', n + '_n']); l.forEach(tx); return Promise.race([Promise.all(l.map((n) => TXL[n])), new Promise((r) => setTimeout(r, 9000))]); }
function makeDotTex(S = 64) {
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const r = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2), i = (y * S + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 255 * Math.pow(clamp(1 - r), 2.2); }
  return dataTex(S, S, d, { repeat: false });
}
let texNoise = null, texCaustic = null, texSlope = null;
// what the lamp sees: heights of everything in the tank, looked at from above along slightly slanted light
const SHADE = { rt: null, tex: null, cam: null };
function makeShade(S = 512) {
  // Materials write the height themselves (alphahash_fragment in patchChunks), so no second pass is needed to copy the depth. They also have the
  // finished picture bound while they draw, and a picture cannot be read and written at once: two of them take turns behind one shared texture.
  const one = () => { const t = new THREE.WebGLRenderTarget(S, S, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }); return t; };
  SHADE.rt = one(); SHADE.next = one(); SHADE.base = one(); const h = new THREE.Texture(); h.version = 0; h.minFilter = h.magFilter = THREE.NearestFilter; h.generateMipmaps = false; SHADE.tex = shareTex(h);      // version 0: three.js binds it as it is and never uploads
  const c = SHADE.cam = new THREE.Camera(); c.layers.set(3); c.matrixAutoUpdate = false; c.isOrthographicCamera = true;
}

const AQ_DECL = /* glsl */`
uniform vec4 uAq[27];
uniform highp sampler2D tAqS;
uniform highp sampler3D tAqL;
uniform sampler2D tAqC;
uniform sampler2D tAqN;
uniform sampler2D tAqD;
#define AQ_SCREEN (uAq[11].w > .5 && uAq[11].w < 1.5)
#define AQ_LENS (uAq[11].w > 1.5)
#define AQ_FINE (1. + (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584)))) + 2. - 4. * fract(uAq[11].w)) * vec3(.0104, .0104, .0208))      // the lens keeps 6 bits after the point: a grain of the same size hides the steps, see lensTarget
float aqExpo(vec2 fc){                                    // exposure, vignette around the free part of the frame
  vec2 q = (fc / uAq[11].xy - uAq[18].xy) * vec2(min(1., uAq[11].x / uAq[11].y), 1.);
  return uAq[11].z * (1. - uAq[18].z * smoothstep(.12, .95, length(q)));
}
vec3 aqCurve(vec3 c){                                    // filmic curve, split tone
  float l0 = dot(c, vec3(.2126, .7152, .0722));
  vec3 x = c * .62;
  x = (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14);
  float l1 = l0 * .62; l1 = (l1 * (2.51 * l1 + .03)) / (l1 * (2.43 * l1 + .59) + .14);
  vec3 k = c * (l1 / max(l0, 1e-4));                    // hue-true version of the same curve
  x = mix(x, min(k, 1.), .35);
  float l = dot(x, vec3(.2126, .7152, .0722));
  x = mix(x, x * vec3(.95, .99, 1.055), (1. - smoothstep(0., .35, l)) * .5);  // cool shadows
  x = mix(x, x * vec3(1.025, 1.0, .965), smoothstep(.4, 1., l));              // warm lights
  x = clamp(x, 0., 1.);
  return mix(12.92 * x, 1.055 * pow(x, vec3(1. / 2.4)) - .055, step(.0031308, x));
}
vec3 aqGrain(vec3 x, vec2 fc){ vec3 h = fract(vec3(fc.xyx) * .1031 + uAq[18].w * .137); h += dot(h, h.yzx + 33.33); return x + (fract((h.x + h.y) * h.z) - .5) * .011; }
vec3 aqFilmic(vec3 c, vec2 fc){ return aqGrain(aqCurve(c), fc); }
vec3 aqGrade(vec3 c, vec2 fc){ return aqFilmic(max(c, 0.) * aqExpo(fc), fc); }
`;
// everything that needs the world position of a fragment
const AQ_LIGHT = /* glsl */`
float aqInside(vec3 p){
  vec3 h = vec3(uAq[0].x + .9, uAq[0].w * .5 + 1.2, uAq[0].y + .9), q = abs(p - vec3(0., uAq[0].w * .5, 0.));
  vec3 e = 1. - smoothstep(h - .15, h + .25, q); return e.x * e.y * e.z;
}
float aqWet(vec3 p){ return 1. - smoothstep(uAq[0].z - .05, uAq[0].z + .1, p.y); }
// lamp light at a point of the tank, before shade
float aqLampAt(vec3 p){
  float x = p.x / uAq[0].x, z = p.z / uAq[0].y, d = max(uAq[0].z - p.y, 0.);
  return (1. - .1 * x * x - .3 * x * x * x * x) * (1. - .2 * z * z) * (exp(-d * .032) * .90 + .11);
}
// light, matt film behind the back pane, lit by the lamp: brightest in the middle under the bar
vec3 aqFilm(vec3 p){ float x = p.x / uAq[0].x, y = clamp((uAq[0].w - p.y) / uAq[0].w, 0., 1.), glow = exp(-x * x * 1.0 - y * y * 2.4); return uAq[10].rgb * uAq[1].x * (vec3(.112, .118, .115) * (1.05 - .35 * y) + vec3(.215, .225, .218) * glow) + uAq[9].rgb * vec3(.20, .205, .20); }
vec2 aqGrid(vec3 p){ return texture(tAqL, vec3(p.x / (2. * uAq[0].x) + .5, p.y / uAq[0].w, p.z / (2. * uAq[0].y) + .5)).rg; }
// taps of the shade below: a golden-angle spiral, ready numbers instead of sines
const vec2 AQ_A[5] = vec2[5](vec2(.25, 0.), vec2(-.40557, .37150), vec2(.07437, -.84674), vec2(.69960, .91272), vec2(-1.42780, -.25277));
const vec2 AQ_B[9] = vec2[9](vec2(.10691, .21006), vec2(-.38231, -.14321), vec2(.48882, -.19705), vec2(-.26901, .56260), vec2(-.20597, -.67644), vec2(.67305, .39764), vec2(-.83153, .17546), vec2(.53133, -.74231), vec2(.11668, .96480));
// how much of the lamp reaches a point: the higher the thing that is in the way, the softer the edge
float aqShade(vec3 p){
  if (uAq[26].z < .01) return 1.;
  vec2 k = .5 / (uAq[0].xy + 1. + .5 * uAq[26].w * uAq[26].xy), uv = (p.xz + (p.y - .5 * uAq[26].w) * uAq[26].xy) * k; uv = vec2(uv.x + .5, .5 - uv.y); vec2 cm = vec2(k.x, k.y);
  float an = fract(52.9829 * fract(AQ_NOISE)) * 6.2832; vec4 R = vec4(cos(an), -sin(an), sin(an), cos(an)) * cm.xyxy;      // the spiral turned: two arrows, x and y of every tap go along them
  float H = uAq[26].w, b = 0., n = 0., base = p.y + .22;
  for (int i = 0; i < 5; i++) { float h = textureLod(tAqS, uv + R.xy * AQ_A[i].x + R.zw * AQ_A[i].y, 0.).r * H; if (h > base) { b += h; n += 1.; } }
  if (n < .5) return 1.;
  R *= clamp((b / n - p.y) * .062, .10, 1.5); float l = 9., g = H / .35, o = base / .35;
  for (int i = 0; i < 9; i++) { float h = clamp(textureLod(tAqS, uv + R.xy * AQ_B[i].x + R.zw * AQ_B[i].y, 0.).r * g - o, 0., 1.); l -= h * h * (3. - 2. * h); }
  return mix(1., l / 9., uAq[26].z);
}
vec3 aqCaustic(vec3 p){
  float t = uAq[1].y; vec2 uv = p.xz * .046 + p.y * vec2(.010, -.006);
  vec3 a = texture2D(tAqC, uv + vec2(t * .0075, t * .0043)).rgb, b = texture2D(tAqC, mat2(.8, -.6, .6, .8) * uv * 1.31 + vec2(-t * .0061, t * .0072)).rgb;
  vec3 c = min(a, b) * 4. * 1.45; c = c * c * .62 + c * .30;   // mean is close to 1, crisp ridges
  float d = uAq[0].z - p.y;
  return mix(vec3(1.), c, uAq[1].z * smoothstep(.5, 9., d) * aqWet(p));
}
vec3 aqSunBeam(vec3 p){                                   // low sun through the side glass, broken by the window frame
  if (uAq[14].w < .01) return vec3(0.);
  vec3 s = uAq[15].xyz; float k = (p.x + uAq[0].x) / max(-s.x, .05); vec3 h = p + s * k;   // where the ray enters the left pane
  float y = h.y / uAq[0].w, z = h.z / uAq[0].y;
  float m = smoothstep(.12, .3, y) * (1. - smoothstep(.86, 1.02, y)) * smoothstep(-.95, -.7, z) * (1. - smoothstep(.45, .8, z));
  m *= 1. - .8 * (1. - smoothstep(.03, .09, abs(z + .12)));
  return uAq[14].rgb * uAq[14].w * m;
}
vec3 aqAmbient(vec3 n, vec3 p){
  float up = n.y * .5 + .5; vec2 g = aqGrid(p);
  vec3 a = uAq[10].rgb * uAq[1].x * aqLampAt(p) * mix(uAq[19].rgb, vec3(.305, .320, .305), up) * mix(.35, 1., g.r);
  return (a + uAq[9].rgb * (.45 + .55 * up)) * mix(.16, 1., g.g);
}
// absorption and scattering along the part of the view ray that lies in the water
void aqWaterTS(vec3 P, out vec3 T, out vec3 S){      // T: what passes, S: what the water adds
  vec3 ro = uAq[8].xyz, v = P - ro; float tm = length(v); vec3 rd = v / tm, inv = 1. / (rd + vec3(1.3e-5));
  vec3 a = (vec3(-uAq[0].x - .04, -.04, -uAq[0].y - .04) - ro) * inv, b = (vec3(uAq[0].x + .04, uAq[0].z, uAq[0].y + .04) - ro) * inv;
  vec3 mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), max(mn.z, 0.)), t1 = min(min(mx.x, mx.y), min(mx.z, tm)), d = t1 - t0;
  T = vec3(1.); S = vec3(0.); if (d <= .01) return;
  float st = d / 3.;
  if (uAq[3].w < 1e-5 && uAq[2].w <= .006) {             // clear water is the same everywhere: what a step takes away is found once
    vec3 ext = uAq[2].rgb + uAq[2].w, tr = exp(-ext * st), k = uAq[3].rgb * (uAq[2].w / ext) * (1. - tr), A = uAq[10].rgb * uAq[1].x;
    for (int i = 0; i < 3; i++) { vec3 p = ro + rd * (t0 + st * (float(i) + .5)); S += T * k * (A * aqLampAt(p) + uAq[4].rgb + aqSunBeam(p) * .35); T *= tr; }
    return;
  }
  for (int i = 0; i < 3; i++) {
    vec3 p = ro + rd * (t0 + st * (float(i) + .5));
    float dens = uAq[2].w + uAq[3].w * exp(-p.y * .11);
    if (uAq[2].w > .006) { vec2 q = p.xy * vec2(.011, .015) + p.z * vec2(.013, .007); float n = texture2D(tAqN, q + uAq[1].y * vec2(.0022, .0012)).r * .65 + texture2D(tAqN, q * 2.3 - uAq[1].y * vec2(.003, -.001)).r * .35; dens *= .25 + 1.5 * smoothstep(.22, .78, n); }
    vec3 L = uAq[10].rgb * uAq[1].x * aqLampAt(p) + uAq[4].rgb + aqSunBeam(p) * .35;
    vec3 ext = uAq[2].rgb + dens, tr = exp(-ext * st);
    S += T * uAq[3].rgb * L * (dens / ext) * (1. - tr); T *= tr;
  }
}
vec3 aqWaterK(vec3 col, vec3 P, float keep){ vec3 T, S; aqWaterTS(P, T, S); return col * T + S * keep; }
vec3 aqWater(vec3 col, vec3 P){ return aqWaterK(col, P, 1.); }
`;
const AQ_REST = /* glsl */`
// green-brown film: patches that start in corners and at edges. e = distance to the nearest edge in cm
float aqAlgae(vec2 c, float e){
  float g = uAq[8].w; if (g < .004) return 0.;
  float n = texture2D(tAqN, c * .021).r * .62 + texture2D(tAqN, c * .083 + .37).r * .3 + texture2D(tAqN, c * .33).g * .22;
  float thr = 1.20 - g * .80 + smoothstep(0., 9., e) * .34 * (1.2 - g);
  float m = smoothstep(thr - .12, thr + .34, n + .12);
  return m * (.62 + .55 * texture2D(tAqN, c * .45).g);
}
vec3 aqTilt(vec3 n, vec3 g, float k){ g = (viewMatrix * vec4(g, 0.)).xyz; return normalize(n - k * (g - n * dot(g, n))); }   // g: slope in world space
vec3 aqUvSlope(vec3 p, vec2 uv, vec2 g){                  // slope given in texture space, moved to world space
  vec3 a = dFdx(p), b = dFdy(p); vec2 u = dFdx(uv), v = dFdy(uv); vec3 n = cross(a, b), bp = cross(b, n), ap = cross(n, a); return ((bp * u.x + ap * v.x) * g.x + (bp * u.y + ap * v.y) * g.y) / (dot(a, bp) + 1e-9); }
vec3 aqTriSlope(vec3 p, vec3 b, float s, float o){ vec4 x = texture2D(tAqD, p.zy * s + o) - .5, y = texture2D(tAqD, p.xz * s + o) - .5, z = texture2D(tAqD, p.xy * s + o) - .5; return vec3(0., x.y, x.x) * b.x + vec3(y.x, 0., y.y) * b.y + vec3(z.x, z.y, 0.) * b.z; }
vec3 aqBump(vec3 vp, vec3 n, float h, float k){           // surface detail from a height value
  vec3 sx = dFdx(vp), sy = dFdy(vp), r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) * k; float ad = abs(det); g *= min(1., 1.2 * ad / (length(g) + 1e-9)); return normalize(ad * n - g);   // no detail is steeper than 50 degrees: thin ribs do not turn into black dashes
}
`;

const AQ_FUNCS = '#define AQ_NOISE dot(gl_FragCoord.xy, vec2(.06711056, .00583715))\n' + AQ_LIGHT + AQ_REST;
// Light by vertices. A needle or a leaflet a few points wide is a triangle of one or two points, and the graphics chip shades at least a block of
// 2 x 2 points for each: the same place is lit many times over. What changes slowly in space (water in front, the grid of open space, falloff of the
// lamp) is found at the corners and blended across. AQ_VL 2 does so with shade and caustics as well: for shapes smaller than their pattern.
const VL_IO = 'varying vec4 vLa, vLb, vLt; varying vec3 vLs;';
const VL_VERT = VL_IO + '\n#define AQ_NOISE dot(p, vec3(7.131, 3.917, 5.373))\n' + AQ_LIGHT + /* glsl */`
#ifdef AQ_SITE
void aqVertexLight(vec3 p){                                 // fronds of moss: everything was found once for the frond, see SITES
  if (uAq[11].w < -.5) { vLa = vLb = vLt = vec4(0.); vLs = vec3(0.); return; } uvec4 h_ = site(0, 3); vec4 a = halves(h_.xy), b = halves(h_.zw), c = halves(site(1, 0).xy); if (uAq[11].w < .5) { vec3 T, S; aqWaterTS(p, T, S); a.rgb = T; b.rgb = S; }
  vLa = vec4(a.w, c.y, b.w, c.x); vLt = vec4(a.rgb, c.z); vLs = b.rgb; vLb = vec4(1.);
#ifdef AQ_SITE_NEAR                                         // close up every corner looks for itself
  if (a.w > .01) vLb = vec4(aqCaustic(p), aqShade(p));
#else
  if (a.w > .01) {                                          // caustics and shade: two columns by four rows of places on the frond
    float y = clamp((sQ.y - .1) * 3.3333, 0., 2.999); uvec4 d = site(1, 1), e = site(1, 2), q = y < 1. ? d : y < 2. ? uvec4(d.zw, e.xy) : e;
    vec2 h = mix(mix(unpackHalf2x16(q.x), unpackHalf2x16(q.y), sQ.x), mix(unpackHalf2x16(q.z), unpackHalf2x16(q.w), sQ.x), fract(y)); vLb = vec4(vec3(h.x), h.y);
  }
#endif
}
#elif defined(AQ_NODE)
void aqVertexLight(vec3 p){
  if (uAq[11].w < -.5) { vLa = vLb = vLt = vec4(0.); vLs = vec3(0.); return; } uvec4 h_ = node(2, 2), k_ = node(2, 3); vec4 a = halves(h_.xy), b = halves(h_.zw), c = halves(k_.xy); if (uAq[11].w < .5) { vec3 T, S; aqWaterTS(p, T, S); a.rgb = T; b.rgb = S; } vLa = vec4(a.w, c.y, b.w, c.x); vLt = vec4(a.rgb, c.z); vLs = b.rgb; vLb = vec4(1.);
#if AQ_VL == 2 || AQ_VL == 3
#if AQ_VL == 3
  if (vLa.x > .01) { vec4 e = halves(k_.zw); vec2 q = min(abs(nQ), 1.3); vLb = vec4(aqCaustic(p), clamp(c.w + q.x * ((nQ.x > 0. ? e.x : e.y) - c.w) + q.y * ((nQ.y > 0. ? e.z : e.w) - c.w), 0., 1.)); }
#else
  if (vLa.x > .01) vLb = vec4(aqCaustic(p), aqShade(p));
#endif
#endif
}
#else
void aqVertexLight(vec3 p){
  if (uAq[11].w < -.5) { vLa = vLb = vLt = vec4(0.); vLs = vec3(0.); return; }      // the lamp's shade picture has no light in it
  vec2 g = aqGrid(p); vLa = vec4(aqInside(p), g, aqLampAt(p)); vLb = vec4(1.);
#if AQ_VL == 2 || AQ_VL == 3
  if (vLa.x > .01) vLb = vec4(aqCaustic(p), aqShade(p));
#endif
  vec3 b = aqSunBeam(p); vec3 T; aqWaterTS(p, T, vLs); vLt = vec4(T, uAq[14].w < .01 ? 0. : dot(b, vec3(1.)) / max(dot(uAq[14].rgb, vec3(1.)), 1e-4));
}
#endif
`;
// The whole light of one place, with the same formulas as in three.js but put together for what is in a tank: no metal, grey shine, two lamps of
// known kind. three.js spends about 650 instructions of a graphics chip on it, this spends half. Light that depends on caustics and shade
// (lamp L, its shine G, sky A) is kept apart, so these two may be found for every point while the rest comes from the corners.
const FULL_FN = /* glsl */`
#ifdef AQ_METAL
#define F_ vec3
#else
#define F_ float
#endif
F_ aqGgx(vec3 L, vec3 V, vec3 N, float a, float nl, float nv, F_ F0){ vec3 H = normalize(L + V); float nh = clamp(dot(N, H), 0., 1.), vh = clamp(dot(V, H), 0., 1.), a2 = a * a, d = nh * nh * (a2 - 1.) + 1.;
  float f = exp2((-5.55473 * vh - 6.98316) * vh); return .5 / max(nl * sqrt(a2 + (1. - a2) * nv * nv) + nv * sqrt(a2 + (1. - a2) * nl * nl), 1e-6) * .31830989 * a2 / (d * d) * (F0 * (1. - f) + f); }
// g: open space, la: falloff of the lamp, sun: beam from the window. D, L, A are multiplied by the colour of the surface, S and G are added
void aqFull(vec3 p, vec3 N, vec3 V, float ro, F_ F0, float in_, vec2 g, float la, vec3 sun, out vec3 D, out vec3 S, out vec3 L, out vec3 G, out vec3 A){
  float wet = 1. - smoothstep(uAq[0].z - .05, uAq[0].z + .1, p.y), nv = clamp(dot(N, V), 0., 1.), a = ro * ro; F0 *= mix(1., uAq[1].w, in_ * wet); vec3 Nw = (vec4(N, 0.) * viewMatrix).xyz;
  L = directionalLights[0].color * uAq[10].rgb * (uAq[1].x * mix(.10 * exp(-.045 * length(p.xz * vec2(.7, 1.))), la * mix(g.x, 1., uAq[26].z * .45), in_) * (in_ > .5 ? 1.75 : 1.));
  vec3 c1 = directionalLights[1].color * mix(1., .12 * g.y, in_) + sun * in_ * 3.; float n0 = clamp(dot(N, directionalLights[0].direction), 0., 1.), n1 = clamp(dot(N, directionalLights[1].direction), 0., 1.);
  L *= n0; c1 *= n1; G = L * aqGgx(directionalLights[0].direction, V, N, a, n0, nv, F0); S = c1 * aqGgx(directionalLights[1].direction, V, N, a, n1, nv, F0); L *= .31830989;
  float up = Nw.y * .5 + .5; vec3 am = (uAq[10].rgb * (uAq[1].x * la * mix(.35, 1., g.x)) * mix(uAq[19].rgb, vec3(.305, .320, .305), up) + uAq[9].rgb * (.45 + .55 * up)) * (mix(.16, 1., g.y) * in_);
  A = am * (mix(1.12, .66, min(uAq[26].z * 1.2, 1.)) - .26); D = (c1 + ambientLightColor * (1. - in_) + mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, dot(N, hemisphereLights[0].direction) * .5 + .5)) * .31830989 + am * .26;
  vec3 ibl = textureLod(tEnvI, envMapRotation * Nw, 0.).rgb * (envMapIntensity * mix(1., .12 * g.y, in_)), R = (vec4(mix(reflect(-V, N), N, a), 0.) * viewMatrix).xyz;
  float mp = ro >= .8 ? 3. - ro * 5. : ro >= .4 ? 5. - ro * 7.5 : ro >= .305 ? (.4 - ro) / .095 + 2. : (.305 - ro) / .095 + 3.;
  vec3 ra = (ro >= 1. ? textureLod(tEnvI, envMapRotation * R, 0.).rgb : textureLod(tEnvC, envMapRotation * R, 4. - mp).rgb) * (envMapIntensity * mix(1., mix(.25, 1., g.y), in_));
  vec4 q = ro * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); float a4 = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a4 + q.zw;
  float Em = 1. - ab.x - ab.y; F_ ss = F0 * ab.x + ab.y, Fa = F0 + (1. - F0) * .047619, ms = ss * Fa / (1. - Em * Fa) * Em; S += ra * ss + ibl * ms; D += ibl * (1. - ss - ms);
}
`;
// AQ_VL 3: all of it is found at the corners, a point is left with its colour, the outline and the film curve. For things of a few points across,
// where the light has no room to change inside a triangle. AQ_VL 4: caustics and shade stay with the point: for leaves large enough to show them.
const LIGHT_U = `struct DirectionalLight { vec3 direction; vec3 color; }; uniform DirectionalLight directionalLights[2];
struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; }; uniform HemisphereLight hemisphereLights[1];
uniform vec3 ambientLightColor;
`;
const VL_FULL = /* glsl */`
centroid varying vec3 vVd, vVe;
#if AQ_VL > 3
varying vec3 vVl, vVa, vVg;
#endif
#ifdef AQ_COAT
varying vec3 vVg;
#endif
` + LIGHT_U + `uniform float envMapIntensity, roughness; uniform mat3 envMapRotation; uniform samplerCube tEnvC, tEnvI;
` + FULL_FN + /* glsl */`
#ifdef AQ_COAT
// light in the coat of the cat, found at the corners: he sits in the room and his hair is short, so light changes slowly along him. h, tip: height in
// the hair, open: how deep the place lies, glow: light of the tank from the point "from". vVd is multiplied by the colour, vVg by the wet film. Hair lets
// light through (t), is lit softly past the edge of the shade (w), has a rim of light in the loose tips and lights itself from below
void aqCoat(vec3 p, vec3 N, vec3 V, float h, float tip, float open, vec3 glow, vec3 from, vec4 clip){
  vVd = vVe = vVg = vec3(0.); if (uAq[11].w < -.5) return; float t = .22 + .45 * h, w = .12 + .45 * t, nv = clamp(dot(N, V), 0., 1.), a = .3844, in_ = vLa.x; vec3 Nw = (vec4(N, 0.) * viewMatrix).xyz, d = vec3(0.), sum = d;
  for (int i = 0; i < 2; i++) {                             // on the lid he lies close to the lamp: in_ is not zero there
    vec3 l = directionalLights[i].direction, c = directionalLights[i].color; if (i == 0) c *= uAq[10].rgb * (uAq[1].x * mix(.10 * exp(-.045 * length(p.xz * vec2(.7, 1.))), vLa.w * mix(vLa.y, 1., uAq[26].z * .45), in_)) * (in_ > .5 ? vLb.rgb * (vLb.w * 1.75) : vec3(1.)); else c = c * mix(1., .12 * vLa.z, in_) + aqSunBeam(p) * (in_ * 3.);
    float nl = dot(N, l), n0 = clamp(nl, 0., 1.);
    d += c * (clamp((nl + w) / ((1. + w) * (1. + w)), 0., 1.) + (pow(clamp(dot(V, -normalize(l + N * .35)), 0., 1.), 2.5) + clamp(.25 - .75 * nl, 0., 1.) * .5) * t * 1.6); vVg += c * (n0 * aqGgx(l, V, N, a, n0, nv, .04)); sum += c;
  }
  vec3 irr = ambientLightColor * (1. - in_) + mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, dot(N, hemisphereLights[0].direction) * .5 + .5), ibl = textureLod(tEnvI, envMapRotation * Nw, 0.).rgb * (envMapIntensity * mix(1., .12 * vLa.z, in_)), R = (vec4(mix(reflect(-V, N), N, a), 0.) * viewMatrix).xyz, ra = textureLod(tEnvC, envMapRotation * R, 4. - (5. - .62 * 7.5)).rgb * (envMapIntensity * mix(1., mix(.25, 1., vLa.z), in_));
  if (in_ > 0.) irr += aqAmbient(Nw, p) * (in_ * 3.14159 * mix(.26, mix(1.12, .66, min(uAq[26].z * 1.2, 1.)), in_ > .5 ? vLb.w : 1.));
  vec4 q = .62 * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); float a4 = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a4 + q.zw; float Em = 1. - ab.x - ab.y, ss = .04 * ab.x + ab.y, ms = ss * .0857142 / (1. - Em * .0857142) * Em, gl = clamp(dot(Nw, normalize(from - p)) * .75 + .25, 0., 1.);
  vVd = (d + irr) * .31830989 + ibl * (1. - ss - ms) + (glow * gl * gl + (sum * .10 + irr * .20) * (pow(1. - nv, 2.5) * tip) + (sum * .085 + irr * .10) * (.5 - .5 * Nw.y)) * open; vVe = ra * ss + ibl * ms;
  float x = 1.; if (AQ_SCREEN) x = aqExpo((clip.xy / max(clip.w, 1e-3) * .5 + .5) * uAq[11].xy); vec3 T = vLt.rgb * x; vVd *= T; vVg *= T; vVe = vVe * T + vLs * x;
}
#endif
void aqVertexFull(vec3 p, vec3 N, vec3 V, vec3 C, float E, vec4 clip){                      // C: colour known at the corner, E: light let through, as a share of the lamp
  vVd = vVe = vec3(0.); if (uAq[11].w < -.5) return; if (!(dot(N, N) > .5)) N = V; vec3 D, S, L, G, A; aqFull(p, N, V, max(roughness, .0525), .04, vLa.x, vLa.yz, vLa.w, aqSunBeam(p), D, S, L, G, A);
  D += uAq[10].rgb * (uAq[1].x * vLa.w * vLa.y * E); float x = 1.; if (AQ_SCREEN) x = aqExpo((clip.xy / max(clip.w, 1e-3) * .5 + .5) * uAq[11].xy); vec3 T = vLt.rgb * x; C *= T;
#if AQ_VL > 3
  vVl = C * L; vVa = C * A; vVg = G * T; if (vLa.x <= .5) { vVd += vVl; vVl = vec3(0.); vVe += vVg; vVg = vec3(0.); }
#else
  D += L * vLb.rgb * vLb.w + A * vLb.w; S += G * vLb.rgb * vLb.w;
#endif
  vVd += C * D; vVe += S * T + vLs * x;
}
#ifdef AQ_SITE
void aqSiteFull(float h){                                   // h: how young, 0 to 1. Light and colour are multiplied out for both ends, a corner only blends
  vVd = vVe = vec3(0.); if (uAq[11].w < -.5) return; uvec4 u = site(0, 0), v = site(0, 1), w = site(0, 2); vec4 a = halves(u.xy), b = halves(u.zw), c = halves(v.xy), d = halves(v.zw), e = halves(w.xy), f = halves(w.zw); float x = AQ_SCREEN ? unpackHalf2x16(site(1, 0).y).y : 1., q = vLb.r * vLb.w;
  vVd = (mix(a.rgb, vec3(a.a, b.rg), h) + mix(vec3(b.ba, c.r), c.gba, h) * q + mix(d.rgb, vec3(d.a, e.rg), h) * vLb.w) * vLt.rgb * x; vVe = ((vec3(e.ba, f.r) + f.gba * q) * vLt.rgb + vLs) * x;
}
#endif
#ifdef AQ_NLIT
void aqNodeFull(vec3 p, vec3 N, vec3 V, vec3 C, float E, vec4 clip){      // the same light, found once for the whole whorl
  vVd = vVe = vec3(0.); if (uAq[11].w < -.5) return; uvec4 u_ = node(2, 0), v_ = node(2, 1); vec4 a = halves(u_.xy), b = halves(u_.zw), c = halves(v_.xy), d = halves(v_.zw); vec3 D = a.rgb, L = vec3(a.a, b.rg), A = vec3(b.ba, c.r), S = c.gba, G = d.rgb;
  float x = 1.; if (AQ_SCREEN) x = aqExpo((clip.xy / max(clip.w, 1e-3) * .5 + .5) * uAq[11].xy); vec3 T = vLt.rgb * x; C *= T;
#if AQ_VL > 3
  // leaves of all slopes: the lamp by its angle, light from all sides between a flat leaf and one on edge
  if (!(dot(N, N) > .5)) N = V; vec3 l = directionalLights[0].direction, u = viewMatrix[1].xyz; float nl = clamp(dot(N, l), 0., 1.), nv = clamp(dot(N, V), 0., 1.), up = max(dot(N, u), -.3); vec2 k = unpackHalf2x16(node(1, 2).w); L *= nl / max(dot(u, l), .1);
  D = D * mix(k.y, 1., up) + (directionalLights[1].color * mix(1., .12 * vLa.z, vLa.x) + aqSunBeam(p) * vLa.x * 3.) * (clamp(dot(N, directionalLights[1].direction), 0., 1.) * .31830989) + uAq[10].rgb * (uAq[1].x * vLa.w * vLa.y * E);
  G = L * (3.14159265 * aqGgx(l, V, N, .36, nl, nv, .04 * mix(1., uAq[1].w, vLa.x))); vVl = C * L; vVa = C * A * mix(k.x, 1., up); vVg = G * T; if (vLa.x <= .5) { vVd += vVl; vVl = vec3(0.); vVe += vVg; vVg = vec3(0.); }
#else
  D += uAq[10].rgb * (uAq[1].x * vLa.w * vLa.y * E) + L * vLb.rgb * vLb.w + A * vLb.w; S += G * vLb.rgb * vLb.w;
#endif
  vVd += C * D; vVe += S * T + vLs * x;
}
#endif
`;
// AQ_ROUGH: gravel, wood, stones. Nothing is mirrored in them, and of the whole light only three things follow every bump: how the lamp, the window and the sky
// fall on it. The rest (the faint shine of the room, the sky above and below, falloff) is the same for a whole palm of ground and comes from the corners.
// AQ_ROUGH 1 takes the shine of the lamp from the corners too, 2 finds it for every point, 3 is for balls drawn on a flat sheet that faces the viewer
const ROUGH_IO = 'varying vec3 vRs, vRa, vRb, vRk;';      // shine of the room and the window; sky: its even part and what grows upwards; strength of the lamp, its shine, share of the room
const VL_ROUGH = ROUGH_IO + LIGHT_U + `uniform float envMapIntensity, roughness; uniform mat3 envMapRotation; uniform samplerCube tEnvC, tEnvI;
` + FULL_FN.slice(0, FULL_FN.indexOf('// g: open space')) + /* glsl */`
void aqVertexRough(vec3 p, vec3 N, vec3 V){
  vRs = vRa = vRb = vRk = vec3(0.); if (uAq[11].w < -.5) return; if (!(dot(N, N) > .5)) N = V; float in_ = vLa.x, la = vLa.w, ro = max(roughness, .0525), a = ro * ro, nv = clamp(dot(N, V), 0., 1.), F0 = .04 * mix(1., uAq[1].w, in_ * aqWet(p)); vec2 g = vLa.yz; vec3 Nw = (vec4(N, 0.) * viewMatrix).xyz;
  vRk.x = uAq[1].x * mix(.10 * exp(-.045 * length(p.xz * vec2(.7, 1.))), la * mix(g.x, 1., uAq[26].z * .45), in_) * (in_ > .5 ? 1.75 : 1.); float n0 = clamp(dot(N, directionalLights[0].direction), 0., 1.), n1 = clamp(dot(N, directionalLights[1].direction), 0., 1.);
  vRk.y = vRk.x * n0 * aqGgx(directionalLights[0].direction, V, N, a, n0, nv, F0); vRs = (directionalLights[1].color * mix(1., .12 * g.y, in_) + aqSunBeam(p) * in_ * 3.) * (n1 * aqGgx(directionalLights[1].direction, V, N, a, n1, nv, F0));
  float k = mix(.16, 1., g.y) * in_, q0 = envMapIntensity * mix(1., .12 * g.y, in_); vec3 c = uAq[10].rgb * (uAq[1].x * la * mix(.35, 1., g.x)); vRa = (c * uAq[19].rgb + uAq[9].rgb * .45) * k; vRb = (c * (vec3(.305, .320, .305) - uAq[19].rgb) + uAq[9].rgb * .55) * k;
  vec3 ibl = textureLod(tEnvI, envMapRotation * Nw, 0.).rgb * q0, R = (vec4(mix(reflect(-V, N), N, a), 0.) * viewMatrix).xyz, ra = (ro >= 1. ? textureLod(tEnvI, envMapRotation * R, 0.).rgb : textureLod(tEnvC, envMapRotation * R, 4. - (ro >= .8 ? 3. - ro * 5. : 5. - ro * 7.5)).rgb) * (envMapIntensity * mix(1., mix(.25, 1., g.y), in_));
  vec4 q = ro * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04); float a4 = min(q.x * q.x, exp2(-9.28 * sqrt(nv * nv + .3))) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a4 + q.zw;      // bumps turn to the viewer, so along the ground there is less shine than on a flat sheet
  float Em = 1. - ab.x - ab.y, ss = F0 * ab.x + ab.y, Fa = F0 + (1. - F0) * .047619, ms = ss * Fa / (1. - Em * Fa) * Em; vRs += ra * ss + ibl * ms; vRk.z = q0 * (1. - ss - ms);
}
`;
const FS_ROUGH = ROUGH_IO + FULL_FN.slice(0, FULL_FN.indexOf('// g: open space')) + /* glsl */`
void aqRough(vec3 p, vec3 N, vec3 V, float ro, out vec3 D, out vec3 S, out vec3 L, out vec3 G, out vec3 A){
  vec3 Nw = (vec4(N, 0.) * viewMatrix).xyz; float up = Nw.y * .5 + .5, n0 = clamp(dot(N, directionalLights[0].direction), 0., 1.); vec3 am = max(vRa + vRb * up, 0.); L = directionalLights[0].color * uAq[10].rgb;
#if AQ_ROUGH > 1
  G = L * (vRk.x * n0 * aqGgx(directionalLights[0].direction, V, N, ro * ro, n0, clamp(dot(N, V), 0., 1.), .04 * mix(1., uAq[1].w, vLa.x * aqWet(p))));
#else
  G = L * vRk.y;
#endif
  L *= vRk.x * n0 * .31830989; A = am * (mix(1.12, .66, min(uAq[26].z * 1.2, 1.)) - .26); S = vRs;
  D = ((directionalLights[1].color * mix(1., .12 * vLa.z, vLa.x) + uAq[14].rgb * (vLt.w * vLa.x * 3.)) * clamp(dot(N, directionalLights[1].direction), 0., 1.) + ambientLightColor * (1. - vLa.x) + mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, up)) * .31830989 + am * .26 + textureLod(tEnvI, envMapRotation * Nw, 0.).rgb * vRk.z;
}
`;
const VL_FRAG = (() => { const cut = (n) => { const a = AQ_LIGHT.indexOf(n), b = AQ_LIGHT.indexOf('\n}\n', a) + 3; return AQ_LIGHT.slice(a, b); }, line = (n) => { const a = AQ_LIGHT.indexOf(n); return AQ_LIGHT.slice(a, AQ_LIGHT.indexOf('\n', a) + 1); }; return VL_IO + /* glsl */`
#if AQ_VL > 2
centroid varying vec3 vVd, vVe;
#endif
#if AQ_VL > 3
varying vec3 vVl, vVa, vVg;
#endif
#ifdef AQ_COAT
varying vec3 vVg;
#endif
#ifdef AQ_BODY
varying vec3 vBt, vBs, vBe;
#endif
#define AQ_NOISE dot(gl_FragCoord.xy, vec2(.06711056, .00583715))
#ifdef AQ_SHARP
` + cut('float aqInside(') + `#else
float aqInside(vec3 p){ return vLa.x; }
#endif
float aqLampAt(vec3 p){ return vLa.w; }
vec2 aqGrid(vec3 p){ return vLa.yz; }
vec3 aqSunBeam(vec3 p){ return uAq[14].rgb * vLt.w; }
vec3 aqWaterK(vec3 col, vec3 P, float keep){ return col * vLt.rgb + vLs * keep; }
vec3 aqWater(vec3 col, vec3 P){ return col * vLt.rgb + vLs; }
` + line('float aqWet(') + `#if AQ_VL == 2 || AQ_VL == 3
vec3 aqCaustic(vec3 p){ return vLb.rgb; }
float aqShade(vec3 p){ return vLb.w; }
#else
` + line('const vec2 AQ_A[5]') + line('const vec2 AQ_B[9]') + cut('float aqShade(') + cut('vec3 aqCaustic(') + '#endif\n' + cut('vec3 aqAmbient(') + AQ_REST; })();

let chunksPatched = false;
function patchChunks() {
  if (!texNoise) { texNoise = makeNoiseTex(); texSlope = makeSlopeTex(texNoise); texCaustic = makeCausticTex(); }
  if (!SHADE.rt) makeShade(); if (!ENVC.rt) makeEnvC();
  if (chunksPatched) return; chunksPatched = true;
  const C = THREE.ShaderChunk, U = { uAq: { value: AQ }, tAqL: { value: LG.tex }, tAqC: { value: texCaustic }, tAqN: { value: texNoise }, tAqD: { value: texSlope }, tAqS: { value: SHADE.tex }, tEnvC: { value: ENVC.tex }, tEnvI: { value: ENVC.soft } };
  for (const k in THREE.ShaderLib) Object.assign(THREE.ShaderLib[k].uniforms, U);
  C.common += AQ_DECL;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vAqW;\n#ifdef AQ_VL\n' + VL_VERT + '\n#if AQ_VL > 2\n' + VL_FULL + GROW_V + '\n#elif defined(AQ_ROUGH)\n' + VL_ROUGH + '\n#endif\n#endif\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n { vec4 aqM = vec4(mvPosition.xyz, 1.); vAqW = vec3(dot(uAq[5], aqM), dot(uAq[6], aqM), dot(uAq[7], aqM)); }\n#ifdef AQ_VL\n aqVertexLight(vAqW);\n#if AQ_VL > 2\n AQ_CORNER\n#elif defined(AQ_ROUGH)\n aqVertexRough(vAqW, normalize(AQ_ROUGH > 2 ? vViewPosition : vNormal), normalize(vViewPosition));\n#endif\n#endif\n#endif';
  C.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vAqW;\n#ifdef AQ_VL\n' + VL_FRAG + '\n#else\n' + AQ_FUNCS + '\n#endif\n#endif';
  C.cube_uv_reflection_fragment = C.cube_uv_reflection_fragment.replace('vec4 textureCubeUV( sampler2D envMap, vec3 sampleDir, float roughness ) {', `#ifdef STANDARD
  uniform samplerCube tEnvC, tEnvI;
  #endif
  vec4 textureCubeUV( sampler2D envMap, vec3 sampleDir, float roughness ) {
  #ifdef STANDARD
    if ( roughness >= cubeUV_r6 && roughness < 1. ) return vec4( textureLod( tEnvC, sampleDir, 4. - roughnessToMip( roughness ) ).rgb, 1. );
    if ( roughness >= 1. ) return vec4( textureLod( tEnvI, sampleDir, 0. ).rgb, 1. );      // light from all sides: so smooth that a tiny cube holds it
  #endif`);
  C.fog_fragment = '';
  C.alphahash_fragment += '\n#ifdef USE_FOG\n if (uAq[11].w < -.5) { gl_FragColor = vec4(1. - gl_FragCoord.z, 0., 0., 1.); return; }\n#if defined(AQ_VL) && AQ_VL > 2\n { vec3 D = vVd, S = vVe;\n#if AQ_VL > 3\n { float sh = aqShade(vAqW);\n#ifdef AQ_DRY\n vec3 q = vec3(sh);\n#else\n vec3 q = aqCaustic(vAqW) * sh;\n#endif\n D += vVl * q + vVa * sh; S += vVg * q; }\n#endif\n#ifdef AQ_COAT\n S += vVg * gFilm;\n#endif\n#ifdef AQ_BODY\n S += gThinColor * vBt * gThin + (vBs + vBe * cSpecOcc) * gFilm;\n#endif\n vec3 c = min(diffuseColor.rgb * D + S, vec3(8.)); gl_FragColor = vec4(AQ_SCREEN ? aqFilmic(max(c, 0.), gl_FragCoord.xy) : AQ_LENS ? c * AQ_FINE : c, clamp(diffuseColor.a, 0., 1.)); return; }\n#endif\n#endif\n';   // the lamp's shade picture needs only the outline
  C.tonemapping_fragment = /* glsl */`
#ifdef USE_FOG
  gl_FragColor.rgb = aqWater(gl_FragColor.rgb, vAqW);
#endif
if (AQ_SCREEN) gl_FragColor.rgb = aqGrade(gl_FragColor.rgb, gl_FragCoord.xy); else if (AQ_LENS) gl_FragColor.rgb *= AQ_FINE;
if (!(gl_FragColor.a >= 0. && gl_FragColor.a <= 1.)) gl_FragColor.a = 1.;                              // a needle seen edge-on may have no normal: no white sparks from it
if (!(dot(gl_FragColor.rgb, vec3(1.)) < 1e4)) gl_FragColor.rgb = diffuseColor.rgb * .3;
gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(8.));
`;
  // light 0 is the tank lamp, light 1 the window
  C.lights_fragment_begin = C.lights_fragment_begin
    .replace('IncidentLight directLight;', /* glsl */`IncidentLight directLight;
#ifdef USE_FOG
  float aqIn = aqInside(vAqW); vec2 aqG = aqGrid(vAqW); vec3 aqN = inverseTransformDirection(geometryNormal, viewMatrix);
  vec3 aqLampC = uAq[10].rgb * uAq[1].x * mix(.10 * exp(-.045 * length(vAqW.xz * vec2(.7, 1.))), aqLampAt(vAqW) * mix(aqG.r, 1., uAq[26].z * .45), aqIn);
  float aqSh = aqIn > .5 ? aqShade(vAqW) : 1.; if (aqIn > .5) aqLampC *= aqCaustic(vAqW) * aqSh * 1.75;
#endif`)
    .replace('getDirectionalLightInfo( directionalLight, directLight );', /* glsl */`getDirectionalLightInfo( directionalLight, directLight );
#ifdef USE_FOG
  #if UNROLLED_LOOP_INDEX == 0
    directLight.color *= aqLampC;
  #else
    directLight.color *= mix(1., .12 * aqG.g, aqIn); directLight.color += aqSunBeam(vAqW) * aqIn * 3.;
  #endif
#endif`)
    .replace('vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );', /* glsl */`vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
#ifdef USE_FOG
  irradiance = irradiance * (1. - aqIn) + aqAmbient(aqN, vAqW) * aqIn * 3.14159 * mix(.26, mix(1.12, .66, min(uAq[26].z * 1.2, 1.)), aqSh);
#endif`);
  // under water the refractive step is small: no dry plastic sheen
  C.lights_fragment_end = /* glsl */`
#if defined(USE_FOG) && defined(RE_IndirectSpecular)
  iblIrradiance *= mix(1., .12 * aqG.g, aqIn); radiance *= mix(1., mix(.25, 1., aqG.g), aqIn);
#endif
` + C.lights_fragment_end;
  C.lights_physical_pars_fragment += '\n#if defined(USE_FOG) && (defined(AQ_FAST) || defined(AQ_OWN))\n#ifdef AQ_ROUGH\n' + FS_ROUGH + '\n#else\n' + FULL_FN + '\n#endif\n#endif\n';
  C.lights_physical_fragment = `#if defined(USE_FOG) && defined(AQ_FAST)
{ float ro = roughnessFactor, in_ = aqInside(vAqW), sh = in_ > .5 ? aqShade(vAqW) : 1.; vec3 D, S, L, G, A, q = in_ > .5 ? aqCaustic(vAqW) * sh : vec3(1.);
#if AQ_FAST > 1
  { vec3 d = max(abs(dFdx(nonPerturbedNormal)), abs(dFdy(nonPerturbedNormal))); ro = min(max(ro, .0525) + max(max(d.x, d.y), d.z), 1.); }
#endif
#ifdef AQ_METAL
  vec3 F0 = mix(vec3(.04), diffuseColor.rgb, metalnessFactor); diffuseColor.rgb *= 1. - metalnessFactor;
#else
  const float F0 = .04;
#endif
#ifdef AQ_ROUGH
  aqRough(vAqW, normal, normalize(vViewPosition), ro, D, S, L, G, A);
#else
  aqFull(vAqW, normal, normalize(vViewPosition), ro, F0, in_, aqGrid(vAqW), aqLampAt(vAqW), aqSunBeam(vAqW), D, S, L, G, A);
#endif
  vec3 c = aqWater(diffuseColor.rgb * (D + L * q + A * sh) + S + G * q + totalEmissiveRadiance, vAqW); if (!(c.r + c.g + c.b < 1e4)) c = diffuseColor.rgb * .3; c = min(max(c, 0.), vec3(8.)); gl_FragColor = vec4(AQ_SCREEN ? aqGrade(c, gl_FragCoord.xy) : AQ_LENS ? c * AQ_FINE : c, clamp(diffuseColor.a, 0., 1.)); return; }
#endif
` + C.lights_physical_fragment;
  C.lights_physical_fragment += '\n#ifdef USE_FOG\n material.specularColor *= mix(1., uAq[1].w, aqInside(vAqW) * aqWet(vAqW));\n#endif\n';
}

// The close-up lens cuts away whatever swims in front of its subject by moving the near plane. The ground must stay: its depth stops at that plane.
const KEEP_NEAR = 'if (gl_Position.w > 0.) gl_Position.z = max(gl_Position.z, -.9999 * gl_Position.w);';
// The room as seen by rough things. three.js finds a blurred reflection with two look-ups in a packed picture and a page of arithmetic for every
// point of every surface. Here the same blurred pictures are laid out once as a cube with levels, one for each step of roughness, and the
// graphics chip mixes the levels itself: one look-up. Smooth things (roughness under 0.21) keep the original.
const ENVC = { rt: null, tex: null, all: null, soft: null, N: 9 };
function makeEnvC() { const rt = ENVC.rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }), t = rt.texture; t.mipmaps = Array.from({ length: ENVC.N }, () => ({})); t.isRenderTargetTexture = false; t.version = 0; ENVC.tex = shareTex(t);
  const a = ENVC.all = new THREE.WebGLCubeRenderTarget(32, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); a.texture.isRenderTargetTexture = false; a.texture.version = 0; ENVC.soft = shareTex(a.texture); }     // as with the shade picture: one texture for all materials
function layEnv(renderer, tex) {
  const { N, rt } = ENVC;
  const h = tex.image.height, max = Math.log2(h) - 2, rough = [0.21, 0.305, 0.4, 0.4 + 0.4 / 3, 0.4 + 0.8 / 3, 0.8, 1, 1, 1];
  const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { envMap: { value: tex }, uR: { value: 0 }, uF: { value: 0 } }, defines: { ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: 1 / (3 * Math.max(2 ** max, 7 * 16)), CUBEUV_TEXEL_HEIGHT: 1 / h, CUBEUV_MAX_MIP: max.toFixed(1) }, vertexShader: 'varying vec2 vU; void main(){ vU = position.xy; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vU; uniform sampler2D envMap; uniform float uR, uF;\n#include <cube_uv_reflection_fragment>\n void main(){ vec2 q = vU; vec3 d = uF < .5 ? vec3(1., -q.y, -q.x) : uF < 1.5 ? vec3(-1., -q.y, q.x) : uF < 2.5 ? vec3(q.x, 1., q.y) : uF < 3.5 ? vec3(q.x, -1., -q.y) : uF < 4.5 ? vec3(q.x, -q.y, 1.) : vec3(-q.x, -q.y, -1.); gl_FragColor = vec4(textureCubeUV(envMap, normalize(d), uR).rgb, 1.); }` });
  const sc = new THREE.Scene(), q = new THREE.Mesh(fullTri(), m), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); q.frustumCulled = false; sc.add(q); for (let l = 0; l < N; l++) for (let f = 0; f < 6; f++) { m.uniforms.uR.value = rough[l]; m.uniforms.uF.value = f; rt.viewport.set(0, 0, 256 >> l, 256 >> l); renderer.setRenderTarget(rt, f, l); renderer.render(sc, cam); } m.uniforms.uR.value = 1; for (let f = 0; f < 6; f++) { m.uniforms.uF.value = f; renderer.setRenderTarget(ENVC.all, f); renderer.render(sc, cam); } renderer.setRenderTarget(null); q.geometry.dispose(); m.dispose();
  return { dispose() { rt.dispose(); ENVC.all.dispose(); } };
}
// adds code to a built-in material. Keys: vp vn vt vb vw (vertex: declarations, normal, view normal, position, world position w)
// fp fc fr fn fe (fragment: declarations, colour, roughness, normal, emission)
// "discard" only marks a point as gone, and the chip goes on with its colour; only "return" ends the work. The condition is always true: without it the
// translator of the browser would drop what stands after discard
const GONE = '{ if (uAq[0].x > 0.) discard; gl_FragColor = vec4(0.); return; }', gone = (f) => f.replace(/\bdiscard;/g, GONE);
const cutTail = (f, at) => { const a = at ? f.indexOf(at) : -1; return a < 0 ? f : f.slice(0, a) + '}\n'; };
const SOLID = /^(kit|soil|wood|stone|cave|decor|landsoil|landwall)/;      // big things: drawn after the cut-out ones
function patch(mat, key, s) {
  const vl = s.vl ?? 1; if (vl) mat.defines = { ...mat.defines, AQ_VL: vl }; const fast = s.fast ?? (vl && vl < 3 ? 1 : 0); if (fast) mat.defines = { ...mat.defines, AQ_FAST: fast };
  if (s.rough) mat.defines = { ...mat.defines, AQ_ROUGH: s.rough }; if (s.dry) mat.defines = { ...mat.defines, AQ_DRY: '' };      // above the water: no caustics
  mat.userData.solid = SOLID.test(key);
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    if (s.uniforms) Object.assign(sh.uniforms, s.uniforms);
    const V = (a, b) => { sh.vertexShader = sh.vertexShader.replace(a, () => b); }, F = (a, b) => { sh.fragmentShader = sh.fragmentShader.replace(a, () => b); };
    if (vl > 2) V('#include <common>', '#define AQ_CORNER ' + (s.vk || 'aqVertexFull(vAqW, normalize(vNormal), normalize(vViewPosition), vec3(1.), 0., gl_Position);').replace(/\s*\n\s*/g, ' ') + '\n#include <common>');      // what a corner knows: normal, colour, light let through
    if (s.vp) V('#include <common>', '#include <common>\n' + s.vp);
    if (s.vn) V('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + s.vn);
    if (s.vt) V('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n' + s.vt);
    if (s.vb) V('#include <begin_vertex>', '#include <begin_vertex>\n' + s.vb);
    if (s.vw) V('#include <project_vertex>', 'vec4 mvPosition = vec4(transformed, 1.);\n#ifdef USE_INSTANCING\n mvPosition = instanceMatrix * mvPosition;\n#endif\n{ vec3 w = mvPosition.xyz;\n' + s.vw + '\n mvPosition.xyz = w; }\nmvPosition = modelViewMatrix * mvPosition; gl_Position = projectionMatrix * mvPosition;');
    if (s.keepNear) V('#include <fog_vertex>', '#include <fog_vertex>\n' + KEEP_NEAR);
    if (s.fp) F('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + s.fp);
    if (s.fc) F('#include <color_fragment>', '#include <color_fragment>\n' + gone(s.fc));
    if (s.fr) F('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + s.fr);
    if (s.fn) F('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + s.fn);
    if (s.fe) F('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + s.fe);
    // these shaders are finished half-way (see alphahash_fragment and lights_physical_fragment). The rest is cut off: a driver counts everything it mentions as
    // used, and then four times more numbers than needed travel with every corner of every small leaf
    if (sh.fog) sh.fragmentShader = cutTail(sh.fragmentShader, vl > 2 ? '#include <roughnessmap_fragment>' : fast ? '#include <lights_fragment_begin>' : '');
  };
  return mat;
}
// algae on stones, wood and leaves; needs vAqW
const GROW_FC = /* glsl */`
#ifdef USE_FOG
{ float g = uAq[8].w * aqWet(vAqW) * aqInside(vAqW); if (g > .01) { float n = texture2D(tAqN, vAqW.xz * .06 + vAqW.y * .05).r + .35 * texture2D(tAqN, vAqW.xy * .31).g;
  float m = smoothstep(1.05 - g * .75, 1.4 - g * .6, n + .25) * aqGrid(vAqW).r; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075, .098, .018) * (.6 + n * .6), m * .85); } }
#endif
`;
// the same for a corner of a small leaf
const GROW_V = 'vec3 aqGrow(vec3 c, vec3 p){ float g = uAq[8].w * vLa.x * (1. - smoothstep(uAq[0].z - .05, uAq[0].z + .1, p.y)); if (g > .01) { float n = textureLod(tAqN, p.xz * .06 + p.y * .05, 1.).r + .35 * textureLod(tAqN, p.xy * .31, 1.).g, m = smoothstep(1.05 - g * .75, 1.4 - g * .6, n + .25) * vLa.y; c = mix(c, vec3(.075, .098, .018) * (.6 + n * .6), m * .85); } return c; }';
// one material for everything made of plastic, metal, painted things: colour and roughness come from vertices
function kitMaterial(extra = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, ...extra });
  m.defines = { ...m.defines, AQ_METAL: '' }; m.defines.AQ_SHARP = ''; return patch(m, 'kit', { vl: 1, fast: 2,                          // long boxes and tubes are cut to pieces of 7 cm in Geo.build; the edge of the water is found for every point
    vp: 'attribute vec2 aRM; varying vec2 vRM;', vb: 'vRM = aRM;', fp: 'varying vec2 vRM;',
    fr: 'roughnessFactor = vRM.x;', fn: 'metalnessFactor = vRM.y;',
  });
}
// a ShaderMaterial that knows the shared numbers
// vl: smooth light from the corners, for sheets that are cut into a grid
function aqShader({ vs, fs, uniforms = {}, vl = 0, ...opt }) {
  if (vl) { opt.defines = { ...opt.defines, AQ_VL: 1 }; const e = vs.lastIndexOf('}'); vs = VL_VERT + vs.slice(0, e) + ' aqVertexLight(vW); }'; }
  fs = gone(fs); return new THREE.ShaderMaterial({
    uniforms: { uAq: { value: AQ }, tAqL: { value: LG.tex }, tAqC: { value: texCaustic }, tAqN: { value: texNoise }, tAqD: { value: texSlope }, tAqS: { value: SHADE.tex }, ...uniforms },
    vertexShader: AQ_DECL + '\nvarying vec3 vW; varying vec2 vUv;\n' + vs,
    fragmentShader: AQ_DECL + '\nvarying vec3 vW; varying vec2 vUv;\n' + (vl ? VL_FRAG : AQ_FUNCS) + fs + '\n', ...opt,
  });
}
const VS_PLAIN = 'void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const OUT = 'if (AQ_SCREEN) gl_FragColor.rgb = aqGrade(gl_FragColor.rgb, gl_FragCoord.xy); else if (AQ_LENS) gl_FragColor.rgb *= AQ_FINE;';

// ============================================================ 3. soil, stones, wood, cave, dry leaves

const SOILS = {
  quartz: { tile: 8, cells: 34, round: 0, rough: 0.72, size: 0.13, pal: ['#e6dcc9', '#d9ccb4', '#cbb898', '#efe8da', '#bda988', '#a8926f', '#d8d2c6', '#c7b7a0', '#8f7b5d'], gap: '#6b5942', bounce: [0.30, 0.27, 0.21] },
  dark: { tile: 8, cells: 26, round: 0.25, rough: 0.66, size: 0.17, pal: ['#2d2c2e', '#3b3937', '#494540', '#232326', '#57514a', '#6b645b', '#34322f', '#2a2a2f', '#7a7167'], gap: '#0d0c0c', bounce: [0.075, 0.072, 0.065] },
  active: { tile: 8, cells: 25, round: 1, rough: 0.93, size: 0.165, pal: ['#3d2f26', '#4a3a2f', '#33271f', '#574437', '#41332a', '#63503f', '#2c211a'], gap: '#0e0a08', bounce: [0.055, 0.042, 0.03] },
};

// top view of a pile of grains: every pixel belongs to the highest grain above it

const unitKey = (x, y, z) => `${Math.round(x * 4000)},${Math.round(y * 4000)},${Math.round(z * 4000)}`;
function weld(g) {                                        // joins equal vertices so that normals are smooth
  const P = g.attributes.position, map = new Map(), pos = [], idx = [];
  for (let i = 0; i < P.count; i++) { const k = unitKey(P.getX(i), P.getY(i), P.getZ(i)); let j = map.get(k); if (j === undefined) { j = pos.length / 3; map.set(k, j); pos.push(P.getX(i), P.getY(i), P.getZ(i)); } idx.push(j); }
  g.dispose(); return { pos, idx, map };
}

// one stone: local shape around 0, returns positions and cavity
function stoneShape(kind, seed, detail, sx, sy, sz) {
  const r = makeRng(seed), { pos, idx, map } = weld(new THREE.IcosahedronGeometry(1, detail)), cav = [], v = V3(), o = seed * 1.37;
  // the same stone for a view from afar: every second point, a quarter of the triangles
  const low = []; if (detail % 2) { const g = new THREE.IcosahedronGeometry(1, (detail - 1) / 2), P = g.attributes.position; for (let i = 0; i < P.count; i++) low.push(map.get(unitKey(P.getX(i), P.getY(i), P.getZ(i)))); g.dispose(); if (low.includes(undefined)) low.length = 0; }
  const pits = [], planes = [];
  if (kind === 'dragon') for (let i = 0; i < 46; i++) { const d = V3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(); pits.push([d, 0.07 + Math.pow(r(), 2) * 0.2, 0.12 + r() * 0.24]); }
  else for (let i = 0; i < 13; i++) planes.push([V3(r() - 0.5, (r() - 0.5) * 0.9, r() - 0.5).normalize(), 0.66 + r() * 0.24]);
  for (let i = 0; i < pos.length; i += 3) {
    v.set(pos[i], pos[i + 1], pos[i + 2]); let R, c = 0;
    if (kind === 'dragon') {
      const rid = 1 - Math.abs(vnoise3(v.x * 2.3 + o, v.y * 1.5, v.z * 2.3)), f = fbm3(v.x * 1.3 + o, v.y * 1.1, v.z * 1.3 + o, 4);
      R = 0.82 + f * 0.5 + (rid - 0.6) * 0.24 + fbm3(v.x * 6 + o, v.y * 9, v.z * 6, 3) * 0.1;
      c = clamp(0.5 - rid) * 1.2;
      for (const [d, rad, dep] of pits) { const q = Math.acos(clamp(v.dot(d), -1, 1)) / rad; if (q < 1.25) { const s = 1 - smooth(0.55, 1.15, q); R -= dep * s; R += 0.02 * Math.exp(-Math.pow((q - 1.1) * 7, 2)); c = Math.max(c, s); } }
    } else {
      R = 1.1; for (const [d, k] of planes) { const q = v.dot(d); if (q > 0.05) R = Math.min(R, k / q); }
      const str = Math.sin((v.y * 9 + v.x * 3 + fbm3(v.x * 2 + o, v.y * 2, v.z * 2, 3) * 5)); R *= 0.97 + str * 0.028; c = clamp(-str * 0.8) * 0.55;
      const f = fbm3(v.x * 4 + o, v.y * 4, v.z * 4, 4); R += f * 0.12; c = Math.max(c, clamp(-f * 2.2 - 0.1));
    }
    pos[i] = v.x * R * sx; pos[i + 1] = v.y * R * sy; pos[i + 2] = v.z * R * sz; cav.push(clamp(c));
  }
  return { pos, idx, cav, low };
}

function stoneMaterial(kind) {
  const dragon = kind === 'dragon';
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.92 }), 'stone' + kind, { rough: 2,
    vp: 'attribute float aCav; varying float vCav; varying vec3 vLn;', vb: 'vCav = aCav; vLn = objectNormal;',
    fp: 'varying float vCav; varying vec3 vLn; vec3 stG; uniform sampler2D tStn, tStnN; vec3 stSl(vec3 t){ t = t * 2. - 1.; return vec3(-t.xy / max(t.z, .3), 0.); }', uniforms: txs({ tStn: kind + '_c', tStnN: kind + '_n' }),
    fc: /* glsl */`{
      vec3 w = vAqW, b = abs(vLn); b = pow(b, vec3(4.)); b /= b.x + b.y + b.z;
      vec4 A = texture2D(tAqN, w.zy * .11) * b.x + texture2D(tAqN, w.xz * .11) * b.y + texture2D(tAqN, w.xy * .11) * b.z;
      vec4 B = texture2D(tAqN, w.zy * .37 + .3) * b.x + texture2D(tAqN, w.xz * .37 + .3) * b.y + texture2D(tAqN, w.xy * .37 + .3) * b.z;
      stG = aqTriSlope(w, b, .11, 0.) * .6 + aqTriSlope(w, b, .37, .3) * .9 + aqTriSlope(w, b, .95, .1) * .8;
      ${dragon ? `
      vec3 c = mix(vec3(.17, .112, .058), vec3(.36, .27, .165), smoothstep(.3, .7, A.r + (B.g - .5) * .5));
      vec4 D = texture2D(tAqN, w.zy * .95 + .1) * b.x + texture2D(tAqN, w.xz * .95 + .1) * b.y + texture2D(tAqN, w.xy * .95 + .1) * b.z; B = mix(B, D, .4);
      c = mix(c, vec3(.27, .255, .165), smoothstep(.5, .75, A.b) * .5);            // greenish clay
      c = mix(c, vec3(.52, .44, .31), smoothstep(.62, .85, B.r) * .45);
      c *= mix(1.12, .13, vCav) * (.66 + .62 * B.g);` : `
      vec3 c = mix(vec3(.105, .118, .13), vec3(.255, .27, .28), smoothstep(.28, .75, A.r * .7 + B.g * .4));
      vec4 D = texture2D(tAqN, w.zy * .95 + .1) * b.x + texture2D(tAqN, w.xz * .95 + .1) * b.y + texture2D(tAqN, w.xy * .95 + .1) * b.z; B = mix(B, D, .4);
      float vein = smoothstep(.93, .985, A.b) + .7 * smoothstep(.955, .99, B.b); c = mix(c, vec3(.62, .62, .59), clamp(vein, 0., 1.) * .8);   // calcite
      c = mix(c, vec3(.2, .165, .12), smoothstep(.6, .8, B.r) * .35);
      c *= mix(1.1, .2, vCav) * (.68 + .6 * B.g);`}
      { float s = ${dragon ? '.155' : '.13'}; vec3 T = texture2D(tStn, w.zy * s).rgb * b.x + texture2D(tStn, w.xz * s + .37).rgb * b.y + texture2D(tStn, w.xy * s + .71).rgb * b.z; vec3 X = stSl(texture2D(tStnN, w.zy * s).xyz), Y = stSl(texture2D(tStnN, w.xz * s + .37).xyz), Z = stSl(texture2D(tStnN, w.xy * s + .71).xyz);
        c = mix(c, T * mix(1.12, .16, vCav) * (.80 + .4 * A.r), .82); stG = vec3(0., X.y, X.x) * b.x + vec3(Y.x, 0., Y.y) * b.y + vec3(Z.x, Z.y, 0.) * b.z; }
      diffuseColor.rgb = c; }` + GROW_FC,
    fn: 'normal = aqTilt(normal, stG, 1.5);',
  });
}

// driftwood limb: a tapering, twisting tube with ridges. Adds to the arrays of o and leaves surface samples for moss
function limb(o, pts, r0, r1, seed, segs, rings) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), len = curve.getLength(), fr = curve.computeFrenetFrames(rings, false), base = o.pos.length / 3, c = V3(), d = V3(), rnd = makeRng(seed);
  const knots = []; for (let i = 0; i < 3 + len * 0.12; i++) knots.push([rnd(), rnd() * TAU, 0.2 + rnd() * 0.35]);
  const flat = 0.72 + rnd() * 0.22, twist = rnd.range(-0.9, 0.9), hull = [];   // hull: the measured radius around the axis, for sdf()
  for (let i = 0; i <= rings; i++) {
    const t = i / rings; curve.getPointAt(t, c); let R = lerp(r0, r1, Math.pow(t, 0.8)); R *= 1 + 0.13 * vnoise3(t * len * 0.22, seed, 0); if (i === rings) R *= 0.25; const rad = new Float32Array(segs); hull.push({ c: c.clone(), n: fr.normals[i], b: fr.binormals[i], rad, ang: segs });
    for (let j = 0; j <= segs; j++) {
      const a = (j % segs) / segs * TAU, aa = a + twist * t, ca = Math.cos(a), sa = Math.sin(a), s = t * len;
      const n1 = vnoise3(Math.cos(aa) * 1.9 + seed, Math.sin(aa) * 1.9, s * 0.10), n2 = vnoise3(Math.cos(aa) * 5 + seed, Math.sin(aa) * 5, s * 0.16);
      let k = 1 + n1 * 0.3 + (0.35 - Math.abs(n2)) * 0.24, cav = smooth(0.12, 0.5, Math.abs(n2)) * 0.2 + smooth(0.05, -0.55, n1) * 0.5;
      cav = Math.max(cav, 1 - smooth(0, 0.16, Math.abs(n2 - 0.32)) - 0.25);
      for (const kn of knots) { const da = Math.atan2(Math.sin(a - kn[1]), Math.cos(a - kn[1])) * R, ds = (t - kn[0]) * len, q = Math.hypot(da, ds) / (R * 0.75); if (q < 1.6) { k += kn[2] * Math.exp(-q * q * 2.5); cav = Math.max(cav, Math.exp(-q * q * 14)); } }
      d.copy(fr.normals[i]).multiplyScalar(ca).addScaledVector(fr.binormals[i], sa * flat);
      if (j < segs) rad[Math.round(((Math.atan2(sa * flat, ca) / TAU + 1) % 1) * segs) % segs] = d.length() * R * k;
      o.pos.push(c.x + d.x * R * k, c.y + d.y * R * k, c.z + d.z * R * k); o.wd.push(j / segs, s + seed * 5.3, clamp(cav), R);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const a = base + i * (segs + 1) + j, b = a + segs + 1; o.idx.push(a, a + 1, b, b, a + 1, b + 1); }
  o.seams.push([base, rings, segs]);
  for (const h of hull) for (let q = 0; q < segs; q++) if (!h.rad[q]) h.rad[q] = h.rad[(q + 1) % segs] || h.rad[(q + segs - 1) % segs];
  return { curve, len, hull, r: (t) => lerp(r0, r1, Math.pow(t, 0.8)) };
}

function buildWood(ctx) {
  const { hL, hW, H, k, soilAt, high } = ctx, r = makeRng(ctx.seed + 41), o = { pos: [], idx: [], wd: [], seams: [] }, sx = hL / 20.5, sz = hW / 12.5, top = H * 0.86;
  const wt = ctx.woodT || {}, wf = wt.f ? -1 : 1, wx = (wt.x || 0) * hL, X = (x) => clamp(wf * x * sx + wx, -hL + 0.9, hL - 0.9), P = (x, y, z) => V3(X(x), y, z * sz), g = soilAt(X(-2), -1 * sz), sy = Math.min(1.25, (top - g) / 26);
  const Q = (x, y, z) => P(x, g + y * sy, z), Gd = (x, dy, z) => V3(X(x), soilAt(X(x), z * sz) + dy, z * sz), D3 = (x, y, z) => V3(x * wf, y, z);
  const seg = high ? 16 : 11, ring = (l) => Math.round(l * (high ? 1.9 : 1.2)), limbs = [];
  const add = (pts, r0, r1, seed, sg = seg) => { const len = new THREE.CatmullRomCurve3(pts).getLength(), v0 = o.pos.length / 3, L = limb(o, pts, r0 * k, r1 * k, seed, sg, Math.max(8, ring(len))); L.v0 = v0; L.v1 = o.pos.length / 3; L.axis = Array.from({ length: 22 }, (_, i) => [L.curve.getPointAt(i / 21), L.r(i / 21)]); limbs.push(L); return L; };
  // main silhouette is composed by hand: two rising arms and three roots that hold the soil
  const A = add([Q(0.5, -2.2, -1), Q(-1.6, 3.2, -1), Q(-5.2, 8.6, -2.4), Q(-9, 12.4, -2), Q(-12.4, 17.6, -0.6), Q(-15.8, 21.6, 0.6)], 2.5, 0.28, 3);
  const B = add([Q(-2.4, -2, 0.2), Q(0.4, 3.6, 0.4), Q(4.4, 7.4, 1.2), Q(8, 12.6, 0.2), Q(10.4, 18.6, -2), Q(14.6, 23.4, -3.4)], 2.25, 0.24, 7);
  add([Q(-1.6, 1.6, 0.8), Gd(3.6, 1.7, 4), Gd(8.4, 0.9, 6.6), Gd(12.6, 0.35, 6.4), Gd(16, -0.7, 7.6)], 1.7, 0.3, 11);
  add([Q(-1.2, 1.8, 0.5), Gd(-6, 1.9, 3.6), Gd(-10.4, 1.1, 6), Gd(-13.6, -0.6, 8.6)], 1.55, 0.35, 13);
  add([Q(-1, 1.4, -0.6), Gd(4, 1.3, -4), Gd(8.8, -0.6, -7)], 1.5, 0.5, 17);
  const child = (L, t, dir, len, seed, depth) => {      // side branches curl away and taper to tips
    const p0 = L.curve.getPointAt(t), tan = L.curve.getTangentAt(t), R = L.r(t), d = tan.clone().multiplyScalar(0.55).add(dir).normalize(), pts = [p0.clone().addScaledVector(tan, -R * 0.4)], p = p0.clone(), rr = makeRng(seed);
    for (let i = 1; i <= 4; i++) { p.addScaledVector(d, len / 4); pts.push(p.clone()); d.add(V3(rr() - 0.5, (rr() - 0.38) * 0.9, rr() - 0.5).multiplyScalar(0.75)).normalize(); p.y = Math.min(p.y, top + 1); p.x = clamp(p.x, -hL + 1, hL - 1); p.z = clamp(p.z, -hW + 1, hW - 1.2); }
    const C = add(pts, R / k * 0.66, 0.13, seed, depth > 1 ? Math.max(7, seg - 7) : Math.max(8, seg - 4));
    if (depth < 2 && len > 4) child(C, 0.42 + rr() * 0.25, V3(rr() - 0.5, rr() * 0.7, rr() - 0.5).normalize(), len * 0.55, seed * 7 + 1, depth + 1);
  };
  child(A, 0.4, D3(-0.35, 0.75, 0.5), 9 * k, 23, 1); child(A, 0.62, D3(-0.8, -0.1, 0.5), 8 * k, 29, 1); child(A, 0.8, D3(0.3, 0.8, -0.3), 5.5 * k, 31, 2);
  child(B, 0.36, D3(0.8, 0.1, 0.6), 8.5 * k, 37, 1); child(B, 0.55, D3(-0.55, 0.75, 0.2), 9 * k, 43, 1); child(B, 0.75, D3(0.75, 0.1, 0.4), 6.5 * k, 47, 1); child(B, 0.88, D3(-0.3, 0.8, 0.4), 4 * k, 53, 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(o.pos, 3)); geo.setAttribute('aWood', new THREE.Float32BufferAttribute(o.wd, 4)); geo.setIndex(o.idx); geo.computeVertexNormals();
  const N = geo.attributes.normal, a = V3(), b = V3();
  for (const [bs, rings, sg] of o.seams) for (let i = 0; i <= rings; i++) { const p = bs + i * (sg + 1), q = p + sg; a.fromBufferAttribute(N, p).add(b.fromBufferAttribute(N, q)).normalize(); N.setXYZ(p, a.x, a.y, a.z); N.setXYZ(q, a.x, a.y, a.z); }
  { // where limbs grow into each other the light does not reach: a soft dark seam instead of a bright line
    const A = geo.attributes.aWood, PP0 = geo.attributes.position, q = V3(); for (const L of limbs) for (let i = L.v0; i < L.v1; i++) { q.fromBufferAttribute(PP0, i); let d = 9; for (const M of limbs) if (M !== L) for (const [c, R] of M.axis) d = Math.min(d, c.distanceTo(q) - R); if (d < 1.1) A.setZ(i, Math.max(A.getZ(i), 0.85 * (1 - smooth(-0.1, 1.1, d)))); }
  }
  const det = high ? woodNear(geo) : null, N1 = { uNear: { value: new THREE.Vector4(1, 1e6, 2e6, 0) }, uBand: { value: new THREE.Vector4() }, tWd: { value: det?.tex || null } };
  const matOf = (near) => patch(new THREE.MeshStandardMaterial({ roughness: 0.9 }), 'wood' + near, { rough: 2,
    vp: near ? 'varying vec4 vWd;' + WOOD_V : 'attribute vec4 aWood; varying vec4 vWd;', vn: near ? 'woodPatch(position.xy); objectNormal = wdN;' : '', vb: near ? 'vWd = wdW; transformed = wdP;' : 'vWd = aWood;', fp: (near ? 'varying float vNm; varying float vBh; float fbA; vec3 wdF;' : '') + 'varying vec4 vWd; vec3 wdG; uniform sampler2D tBark, tBarkN;', uniforms: near ? { ...txs({ tBark: 'bark_c', tBarkN: 'bark_n', tBarkH: 'barkh_n' }), ...N1 } : txs({ tBark: 'bark_c', tBarkN: 'bark_n' }),
    fc: /* glsl */`{
      // the grain keeps its real size along the whole limb: as the branch thins, fewer tiles go around it (two neighbouring counts are cross-faded)
      float ln = 6.0 * vWd.w, lv = log2(max(ln, .2) / 8.), l0 = floor(lv), fr = smoothstep(.36, .64, lv - l0), by = vWd.y * .125; vec2 fd = vec2(dFdx(vWd.x), dFdy(vWd.x)), vd = vec2(dFdx(by), dFdy(by)); vec3 bk = vec3(0.); wdG = vec3(0.); vec3 pa = dFdx(vAqW), pb = dFdy(vAqW), pn = cross(pa, pb), qa = cross(pb, pn), qb = cross(pn, pa); float pd = dot(pa, qa) + 1e-9;
      for (int i = 0; i < 2; i++) { float w = i == 0 ? 1. - fr : fr; if (w < .004) continue; float n = exp2(l0 + float(i)), m = n < .9 ? (vWd.x < .5 ? n : -n) : n; vec2 uv = vec2(n < .9 ? (.5 - abs(vWd.x - .5)) * n + fract((l0 + float(i)) * .37) + vWd.y * .004 : vWd.x * n + fract((l0 + float(i)) * .37), by), gx = vec2(fd.x * m, vd.x), gy = vec2(fd.y * m, vd.y);
        bk += w * textureGrad(tBark, uv, gx, gy).rgb; vec3 bn = textureGrad(tBarkN, uv, gx, gy).xyz * 2. - 1.; vec2 g = -bn.xy / max(bn.z, .3) * vec2(ln / n, 8.); wdG += w * ((qa * gx.x + qb * gy.x) * g.x + (qa * gx.y + qb * gy.y) * g.y) / pd; }
      float bg = texture2D(tAqN, vAqW.xy * .035 + vAqW.z * .02).r;
      vec2 u = vec2(vWd.x * 8., vWd.y * .05);
      float f4 = texture2D(tAqN, u * vec2(2.6, 4.2) + .7).g; float f1 = texture2D(tAqN, u * vec2(.25, 1.)).g, f2 = texture2D(tAqN, u * vec2(.5, 1.6) + .4).b, f3 = texture2D(tAqN, u * vec2(1., 3.) + .2).g, big = texture2D(tAqN, vAqW.xy * .035 + vAqW.z * .02).r;
      vec2 g1 = texture2D(tAqD, u * vec2(.25, 1.)).xy - .5, g3 = texture2D(tAqD, u * vec2(1., 3.) + .2).xy - .5; vec2 g4 = texture2D(tAqD, u * vec2(2.6, 4.2) + .7).xy - .5;
      vec3 c = mix(vec3(.052, .027, .013), vec3(.235, .128, .062), smoothstep(.25, .75, f1 * .6 + big * .55));
      c = mix(c, vec3(.42, .285, .165), smoothstep(.52, .82, f3 * .55 + f1 * .5) * .5 * (1. - vWd.z));      // worn ridges
      c = mix(c, vec3(.018, .010, .006), smoothstep(.72, .97, f2) * .45);                                    // cracks
      c *= .74 + .52 * smoothstep(.30, .66, f4 * .6 + f3 * .4);                                               // fine grain
      float k1 = texture2D(tAqN, u * vec2(1.25, .8) + .6).b, k2 = texture2D(tAqN, u * vec2(2.7, 1.9) + .15).b; c *= 1. - .72 * smoothstep(.80, .97, k1) - .42 * smoothstep(.82, .98, k2) * (1. - smoothstep(.80, .97, k1)); c *= 1. + .30 * smoothstep(.55, .74, k1) * (1. - smoothstep(.74, .84, k1));   // long splits with worn lips
      c = mix(c, bk * mix(vec3(.55, .44, .37), vec3(1.0, .92, .84), smoothstep(.25, .75, bg)), .92);
      c *= mix(1.10, .13, vWd.z);
      float bf = uAq[13].y * aqWet(vAqW), rim = 1. - abs(dot(normalize(vNormal), normalize(vViewPosition)));  // biofilm: pale fuzz, seen at the outline
      c = mix(c, vec3(.42, .42, .37), bf * (.16 + .55 * rim * rim) * smoothstep(.4, .7, texture2D(tAqN, u * vec2(.5, 2.)).r + .1));
      ` + (near ? /* glsl */`{ // closer than the photo of the bark can show: single fibres and dark cracks
        fbA = vWd.x * ln * 1.05 + (texture2D(tAqN, vec2(vWd.x * 2., vWd.y * .045)).g - .5) * .55; float fb = texture2D(tAqN, vec2(fbA * 1.15, vWd.y * .085)).g, f6 = texture2D(tAqN, vec2(fbA * 2.9 + .3, vWd.y * .21)).r; c *= 1. + vNm * ((fb - .5) * .82 + (f6 - .5) * .62 + .05); c *= mix(1., mix(.36, 1.18, smoothstep(.12, .60, vBh)), vNm * .85);
        // relief of the fibres from the slope texture: a height differentiated on the screen gives a net of dots at the scale of a pixel
        float ts = float(textureSize(tAqD, 0).x) * .333; vec2 w1 = (texture2D(tAqD, vec2(vWd.x * 2., vWd.y * .045)).xy - .502) * ts * .55, s1 = (texture2D(tAqD, vec2(fbA * 1.15, vWd.y * .085)).xy - .502) * ts;
        wdF = ((qa * fd.x + qb * fd.y) * (s1.x * 1.15 * (ln * 1.05 + w1.x * 2.)) + (qa * vd.x + qb * vd.y) * 8. * (s1.x * 1.15 * w1.y * .045 + s1.y * .085)) / pd * (.020 * vNm); }` : '') + `
      diffuseColor.rgb = c; }` + GROW_FC,
    fn: near ? 'normal = aqTilt(normal, wdG, 1.25 + .6 * vNm); normal = aqTilt(normal, wdF * min(1., 1.2 / (length(wdF) + 1e-6)), 1.);' : 'normal = aqTilt(normal, wdG, 1.25);',
  });
  const mat = matOf('');
  const mesh = new THREE.Mesh(geo, mat); mesh.userData = { type: 'wood' }; if (det) mesh.userData.near = { ...det, mat: matOf('N'), u: N1, lo: 45, hi: 95, cap: 420 };
  // surface samples for moss, perches, shade
  const PP = geo.attributes.position, samples = [];
  const buried = (i, p) => limbs.some((L) => (i < L.v0 || i >= L.v1) && L.axis.some(([c, R]) => c.distanceToSquared(p) < (R * 0.95 + 0.12) ** 2));   // points swallowed by a neighbouring limb
  for (let i = 0; i < PP.count; i++) if (!buried(i, a.fromBufferAttribute(PP, i))) samples.push({ p: V3().fromBufferAttribute(PP, i), n: V3().fromBufferAttribute(N, i), R: o.wd[i * 4 + 3] });
  const low = []; for (const [bs, rings, sg] of o.seams) { const R = [], C = []; for (let i = 0; i < rings; i += 2) R.push(i); R.push(rings); for (let j = 0; j < sg; j += 2) C.push(j); C.push(sg); for (let i = 0; i + 1 < R.length; i++) for (let j = 0; j + 1 < C.length; j++) { const a = bs + R[i] * (sg + 1) + C[j], b = bs + R[i + 1] * (sg + 1) + C[j], c = bs + R[i] * (sg + 1) + C[j + 1], d = bs + R[i + 1] * (sg + 1) + C[j + 1]; low.push(a, c, b, b, c, d); } }
  return { mesh, samples, A, B, limbs, low: coarse(mesh, low) };
}

function buildStones(ctx, kind, coarse = false) {
  const { hL, hW, k, soilAt, high } = ctx, sd = coarse ? 5 : high ? 14 : 10, list = kind === 'dragon'
    ? [[0.30, 0.02, 4.6, 6.4, 3.9, 0.3, 0.15, 1], [0.56, -0.18, 3.5, 4.4, 3.2, 1.7, -0.2, 2], [-0.42, 0.34, 3.0, 2.7, 2.6, 0.9, 0.2, 3], [0.12, 0.42, 1.9, 1.5, 1.7, 2.4, 0, 4], [-0.63, 0.52, 1.4, 1.0, 1.2, 0.2, 0, 5], [0.66, 0.2, 1.5, 1.2, 1.4, 1.2, 0, 6]]
    : [[0.31, 0.0, 5.0, 6.8, 3.4, 0.2, 0.22, 11], [0.60, -0.12, 3.8, 3.9, 3.0, 0.9, 0.3, 12], [-0.44, 0.32, 3.3, 2.5, 2.4, 2.8, 0.25, 13], [0.10, 0.44, 2.1, 1.3, 1.6, 1.1, 0.1, 14], [-0.64, 0.55, 1.5, 0.9, 1.1, 0.4, 0, 15], [0.70, 0.24, 1.5, 1.1, 1.2, 2.0, 0, 16]];
  const pos = [], idx = [], cav = [], v = V3(), stones = [], shapes = [];
  for (const [u, w, sx, sy, sz, ry, rz, seed] of list) {
    const d = ctx.stoneT?.d?.[stones.length], x = clamp(u * hL + (d ? d[0] : 0), -0.90 * hL, 0.90 * hL), z = clamp(w * hW + (d ? d[1] : 0), -0.86 * hW, 0.86 * hW), y = soilAt(x, z), S = stoneShape(kind, seed, Math.max(coarse ? 3 : 6, Math.round(sd * Math.min(1, 0.35 + sx / 6))), sx * k, sy * k, sz * k), m = at(x, y + sy * k * 0.34, z, 0, ry, rz), o = pos.length / 3;
    let ty = -9; for (let i = 0; i < S.pos.length; i += 3) { v.set(S.pos[i], S.pos[i + 1], S.pos[i + 2]).applyMatrix4(m); pos.push(v.x, v.y, v.z); ty = Math.max(ty, v.y); }
    for (const i of S.idx) idx.push(i + o); for (const c of S.cav) cav.push(c);
    stones.push({ x, z, r: Math.max(sx, sz) * k * 0.8, top: ty, v0: o, v1: pos.length / 3 }); if (!coarse) shapes.push({ local: S.pos, m });
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aCav', new THREE.Float32BufferAttribute(cav, 1)); g.setIndex(idx); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, stoneMaterial(kind)); mesh.userData = { type: 'stone' };
  return { mesh, stones, shapes };
}

// a fired-clay half pot: vault with thickness and an uneven rim
function buildCave(ctx) {
  const { hL, hW, k, soilAt } = ctx, R = 2.5 * k, D = 4.6 * k, n = 26, m = 12, pos = [], idx = [];
  const ringPt = (a, z, r) => { const wob = 1 + 0.03 * vnoise3(Math.cos(a) * 2, z, 3); return [Math.cos(a) * r * wob, Math.sin(a) * r * 1.02 * wob, z]; };
  const grid = (f, nu, nv, flip) => { const o = pos.length / 3; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...f(i / nu, j / nv)); for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = o + j * (nu + 1) + i, b = a + nu + 1; flip ? idx.push(a, b, a + 1, b, b + 1, a + 1) : idx.push(a, a + 1, b, b, a + 1, b + 1); } };
  const th = 0.34 * k, prof = (t) => R * (1 - 0.16 * t * t), A = (u) => -0.12 + u * (PI + 0.24);
  grid((u, v) => ringPt(A(u), D / 2 - v * D, prof(v)), n, m, true);                                                                         // outside
  grid((u, v) => ringPt(A(u), D / 2 - v * D, prof(v) - th), n, m, false);                                                                   // inside
  grid((u, v) => { const p = ringPt(A(u), D / 2, prof(0) - th * v); p[2] += Math.sin(v * PI) * th * 0.45; return p; }, n, 4, false);           // rim
  grid((u, v) => ringPt(A(u), -D / 2 - Math.sin(v * PI / 2) * 0.5 * k, prof(1) * Math.cos(v * PI / 2)), n, 6, true);                          // closed back
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const x = clamp(0.50 * hL + (ctx.caveT ? ctx.caveT[0] : 0), -hL + R + 0.4, hL - R - 0.4), z = clamp(0.40 * hW + (ctx.caveT ? ctx.caveT[1] : 0), -hW + D * 0.6, hW - D * 0.6), mat = patch(new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide }), 'cave', {
    fp: 'vec3 cvG;', fc: /* glsl */`{ float a = texture2D(tAqN, vAqW.xz * .12 + vAqW.y * .09).r, b = texture2D(tAqN, vAqW.xy * .5 + vAqW.z * .3).g, s = texture2D(tAqN, vAqW.xy * 1.1 + vAqW.z * .7).a; cvG = aqTriSlope(vAqW, vec3(.4, .3, .3), .5, 0.);
      vec3 c = mix(vec3(.20, .098, .058), vec3(.33, .185, .115), a * .8 + b * .3); c = mix(c, vec3(.46, .39, .32), smoothstep(.58, .8, a) * .45); c *= .8 + .3 * b; diffuseColor.rgb = c * (gl_FrontFacing ? 1. : .55); }` + GROW_FC,
    fn: 'normal = aqTilt(normal, cvG, .9);' });
  const mesh = new THREE.Mesh(g, mat); mesh.position.set(x, soilAt(x, z) - 0.25, z); mesh.rotation.y = -0.42; mesh.userData = { type: 'cave' };
  return { mesh, x, z, r: R * 1.2, top: mesh.position.y + R, R, D, th };
}

// dry catappa leaves: large, curled, leathery. Shrimp eat them down to the veins (uEat)
const LEAF = { uEat: { value: 0 } };
function buildDryLeaves(ctx) {
  const { hL, hW, k, groundAt } = ctx, spots = [[-0.30, 0.62, 6.6, 0.5], [0.26, 0.66, 5.4, 2.2], [-0.70, 0.24, 5.0, -0.8], [0.72, 0.60, 4.8, 3.8]], pos = [], uv = [], idx = [], tone = [], nu = 9, nv = 16, r = makeRng(ctx.seed + 8);
  spots.forEach(([u, w, len, ry], q) => {
    const o = pos.length / 3, cx = u * hL, cz = w * hW, L = len * k, c = Math.cos(ry), s = Math.sin(ry), curl = r.range(0.12, 0.42), tw = r.range(-0.3, 0.3);
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const v = j / nv, a = i / nu * 2 - 1, wd = L * 0.3 * Math.pow(Math.sin(PI * Math.pow(clamp(v * 0.96 + 0.02), 0.72)), 0.8), x = a * wd, y = (v - 0.5) * L;
      let h = Math.pow(Math.abs(a), 2.2) * wd * 0.55 * curl + Math.pow(Math.abs(v - 0.45) * 2, 3) * L * 0.05 * curl + a * tw * v * 1.4 - 0.12 * Math.cos(a * 14 + v * 26) * 0.35 * (1 - Math.abs(a));
      const X = clamp(cx + x * c - y * s, -hL + 0.2, hL - 0.2), Z = clamp(cz + x * s + y * c, -hW + 0.2, hW - 0.2);
      pos.push(X, groundAt(X, Z) + 0.12 + h * 0.8, Z); uv.push(i / nu, v); tone.push(q / spots.length, r());
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = o + j * (nu + 1) + i, b = a + nu + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 2)); g.setIndex(idx); g.computeVertexNormals();
  const mat = patch(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), 'dryleaf', {
    vp: 'attribute vec2 aTone; varying vec4 vLf;', vb: 'vLf = vec4(uv, aTone);', fp: 'varying vec4 vLf; float lfH; uniform float uEat;',
    uniforms: LEAF, fc: /* glsl */`{ if (vLf.z > uAq[13].w - .02) discard;
      vec2 u = vLf.xy; float a = abs(u.x - .5) * 2., mid = 1. - smoothstep(.02, .07, a), vn = abs(fract(u.y * 9. - a * 1.5) - .5) * 2.; float rib = max(mid, (1. - smoothstep(.0, .13, vn)) * .8);
      float n = texture2D(tAqN, u * .55 + vLf.z).r, f = texture2D(tAqN, u * 2.6 + vLf.z).g; lfH = rib * .5 + f * .35; { float eat = uEat * 1.15 - .08 + vLf.w * .06, bite = n * .62 + f * .38; if (uEat > .01 && rib < .55 && bite < .22 + eat * .62) discard; }
      vec3 c = mix(vec3(.070, .030, .013), vec3(.185, .088, .036), smoothstep(.25, .75, n)); c = mix(c, vec3(.028, .015, .009), smoothstep(.55, .72, f) * .75); c = mix(c, vec3(.27, .155, .07), rib * .5); c *= .85 + .3 * f; diffuseColor.rgb = c; }` + GROW_FC,
    fn: 'normal = aqBump(-vViewPosition, normal, lfH, .10);' });
  const mesh = new THREE.Mesh(g, mat); mesh.userData = { type: 'leaf' };
  const per = (nu + 1) * (nv + 1) * 3, sheets = spots.map(([u, w, len, ry], q) => { const L = len * k; return { P: pos.slice(q * per, (q + 1) * per), nu, nv, cx: u * hL, cz: w * hW, c: Math.cos(ry), s: Math.sin(ry), L, tone: q / spots.length, wide: (v) => L * 0.3 * Math.pow(Math.sin(PI * Math.pow(clamp(v * 0.96 + 0.02), 0.72)), 0.8) }; });
  return { mesh, sheets, spots: spots.map(([u, w, len]) => ({ x: u * hL, z: w * hW, r: len * k * 0.4 })) };
}

// soil body: top surface, plus the cut that is seen through the glass
// the six sides of a pebble: where each one looks and how far it lies from the middle. The same for the whole pebble, so a close-up takes them from the corners
const SIDES = 'flat varying vec4 vSa, vSb, vSc; flat varying vec3 vSz, vSy; vec3 side(int i, vec2 g){ float h = fract(sin(float(i) * 7.1 + g.y * 91.) * 437.5), f = float(i) * 1.0472 + g.x * 6.283 + .55 * h; return vec3(cos(f), sin(f), .60 + .30 * h); }\n';
const DECO = { makeRng, vnoise3, fbm3, patch, GROW_FC };
function buildSoil(ctx, kind) {
  const { hL, hW, soilAt, high, stones } = ctx, K = SOILS[kind], nx = high ? 72 : 50, nz = high ? 40 : 28, pos = [], uv = [], sec = [], idx = [], T = K.tile;
  const contact = (x, z) => { let a = 1; if (!ctx.loose) for (const s of stones) { const d = (Math.hypot(x - s.x, z - s.z) - s.r) / 1.6; a = Math.min(a, 0.45 + 0.55 * smooth(-0.6, 1, d)); } if (ctx.decor && !ctx.loose) a = Math.min(a, 0.38 + 0.62 * smooth(-0.2, 2.2, ctx.decor.near(x, soilAt(x, z) + 0.35, z)) - 0.22 * smooth(-0.2, -0.8, ctx.decor.near(x, soilAt(x, z) + 0.35, z))); return a; };
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const x = lerp(-hL, hL, i / nx), z = lerp(-hW, hW, j / nz); { const h = soilAt(x, z); pos.push(x, h, z); uv.push(x / T, -z / T); sec.push(h < 0.07 ? -3 : -1, contact(x, z)); } }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const wall = (n, f) => { const o = pos.length / 3, m = 6; for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) { const [x, z, u] = f(i / n), h = soilAt(x, z), y = h * (1 - j / m); pos.push(x, y, z); uv.push(u / T + 0.37, y / T + 0.21); sec.push(h - y, 1); } for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = o + j * (n + 1) + i, b = a + n + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); } };
  wall(nx, (t) => [lerp(-hL, hL, t), hW - 0.02, lerp(-hL, hL, t)]); wall(nz, (t) => [hL - 0.02, lerp(hW, -hW, t), -lerp(hW, -hW, t)]); wall(nz, (t) => [-hL + 0.02, lerp(-hW, hW, t), lerp(-hW, hW, t)]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aSec', new THREE.Float32BufferAttribute(sec, 2)); g.setIndex(idx); g.computeVertexNormals();
  // a thin layer has holes that show the bottom. Cut-outs are dear: the chip has to finish the colour of whatever lies behind them, so a thick layer gets paint without them
  const paint = (holes) => patch(new THREE.MeshStandardMaterial({ map: tx(kind + '_c'), normalMap: tx(kind + '_n'), normalScale: new THREE.Vector2(1.15, 1.15), roughness: K.rough }), 'soil' + holes, {
    rough: 2, keepNear: true, vp: 'attribute vec2 aSec; varying vec2 vSec;', vb: 'vSec = aSec;', fp: 'varying vec2 vSec; uniform sampler2D tCln; float slW;', uniforms: CLEAN.u,
    fc: /* glsl */`{ vec3 px = dFdx(vAqW), py = dFdy(vAqW); slW = 0.; if (vSec.x < -.1) { vec3 gn = abs(normalize(cross(px, py))); slW = smoothstep(.82, .55, gn.y);      // steep slopes take the picture from the side; most of the ground is flat and skips it
      if (slW > 0.) { bool fz = gn.z > gn.x; diffuseColor.rgb = mix(diffuseColor.rgb, textureGrad(map, (fz ? vAqW.xy : vAqW.zy) * SOILT, (fz ? px.xy : px.zy) * SOILT, (fz ? py.xy : py.zy) * SOILT).rgb, slW); }
      ${holes ? 'if (vSec.x < -.5 && vAqW.y < .34 && vAqW.y < .04 + .30 * textureGrad(tAqN, vAqW.xz * .63, px.xz * .63, py.xz * .63).g * textureGrad(tAqN, vAqW.xz * .21, px.xz * .21, py.xz * .21).r) discard;' : ''} } }
      diffuseColor.rgb *= 1.12 * mix(vec3(1.), vec3(1.10, 1.0, .84), smoothstep(.12, .45, dot(diffuseColor.rgb, vec3(.33))));
      { vec2 q = vAqW.xz; float n = texture2D(tAqN, q * .023).r, n2 = texture2D(tAqN, q * .11 + .5).r;
      diffuseColor.rgb *= (.78 + .44 * n) * vSec.y;
      if (vSec.x < 0.) { if (uAq[13].z > .01) { float mu = uAq[13].z * (1. - texture2D(tCln, q / (2. * uAq[0].xy) + .5).r); float m = smoothstep(1.02 - mu * .8, 1.25 - mu * .55, n2 + n * .45 + .12 * texture2D(tAqN, q * .8).g); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.085, .052, .024) * (.7 + .6 * texture2D(tAqN, q * .6).g), m * .8 * smoothstep(.01, .10, mu)); } }
      else { float dp = vSec.x + (n2 - .5) * .5; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.333))) * vec3(1.05, 1., .9), .15) * mix(1.12, .24, smoothstep(.0, 2.6, dp)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05, .075, .02), smoothstep(.1, .9, uAq[8].w) * (1. - smoothstep(.3, 1.5, dp)) * .6); } }`.replaceAll('SOILT', (1 / T).toFixed(5)),
    fn: 'if (slW > 0.) normal = normalize(mix(normal, nonPerturbedNormal, slW));',
  }), mats = [], thin = () => { const p = g.attributes.position.array; for (let i = (nx + 1) * (nz + 1) - 1; i >= 0; i--) if (p[i * 3 + 1] < 0.34) return 1; return 0; }, mat = () => mats[thin()] ||= paint(thin());
  const mesh = new THREE.Mesh(g, mat()); mesh.userData = { type: 'soil', contact() { const a = g.attributes.aSec, p = g.attributes.position; for (let i = 0; i < (nx + 1) * (nz + 1); i++) a.setY(i, contact(p.getX(i), p.getZ(i))); a.needsUpdate = true; } }; let turn = 0;
  mesh.userData.reshape = (all) => { const p = g.attributes.position, a = g.attributes.aSec, top = (nx + 1) * (nz + 1); for (let i = 0; i < top; i++) { const h = soilAt(p.getX(i), p.getZ(i)); p.setY(i, h); a.setX(i, h < 0.07 ? -3 : -1); } let o = top; for (const n of [nx, nz, nz]) { for (let i = 0; i <= n; i++) { const h = soilAt(p.getX(o + i), p.getZ(o + i)); for (let j = 0; j <= 6; j++) { const q = o + j * (n + 1) + i, y = h * (1 - j / 6); p.setY(q, y); a.setX(q, h - y); } } o += 7 * (n + 1); } p.needsUpdate = a.needsUpdate = true; mesh.material = mat(); g.computeVertexNormals(); if (all || ++turn % 3 === 0) { const A = grains.instanceMatrix.array; for (let i = 0; i < N; i++) { const h = soilAt(A[i * 16 + 12], A[i * 16 + 14]); A[i * 16 + 13] = h < 0.12 ? -60 : h + lift[i]; } grains.instanceMatrix.needsUpdate = true; } };
  // loose grains give the surface a real edge; more of them near the viewer. Each is two triangles with a shaded crystal or ball drawn on them
  const N = high ? 6900 : 2500, gg = new THREE.PlaneGeometry(2, 2), aG = instAttr(N, 2), round = K.round > 0.5;
  const grainMat = (near) => patch(new THREE.MeshStandardMaterial({ roughness: K.rough, alphaToCoverage: high }), 'grain' + near + round + high, { vl: 2, rough: 3,
    keepNear: true, vp: 'attribute vec2 aG; varying vec4 vG;' + (near ? SIDES : ''), vb: 'vG = vec4(position.xy, aG);' + (near ? '{ vec4 d[3]; for (int i = 0; i < 6; i++) { vec3 s = side(i, aG); d[i >> 1] = (i & 1) == 0 ? vec4(s.xy / s.z, d[i >> 1].zw) : vec4(d[i >> 1].xy, s.xy / s.z); if (i < 3) vSz[i] = s.z; else vSy[i - 3] = s.z; } vSa = d[0]; vSb = d[1]; vSc = d[2]; }' : ''),
    vw: 'vec3 rt = vec3(uAq[5].x, uAq[6].x, uAq[7].x), up = vec3(uAq[5].y, uAq[6].y, uAq[7].y); w = instanceMatrix[3].xyz + (rt * position.x * instanceMatrix[0].x + up * position.y * instanceMatrix[1].y);',
    fp: (near ? SIDES : '') + `varying vec4 vG; vec3 grN; uniform sampler2D tCln;\n#define CUT ${high ? '.04' : '.5'}`,
    fc: round ? '{ float r = dot(vG.xy, vG.xy); diffuseColor.a = 1. - smoothstep(1. - 1.5 * fwidth(r), 1., r); if (diffuseColor.a < CUT) discard; grN = vec3(vG.xy, sqrt(1. - r)); diffuseColor.rgb *= mix(.45, 1.15, vG.y * .5 + .5); }'
      : `{ vec2 q = vG.xy, G = vec2(0.); float S = 0., rot = vG.z * 6.283;   // a worn pebble: six soft sides, no hard polygon
        ${near ? 'vec4 d[3] = vec4[3](vSa, vSb, vSc); for (int i = 0; i < 6; i++) { vec2 d_ = (i & 1) == 0 ? d[i >> 1].xy : d[i >> 1].zw; float e = dot(q, d_); if (e > 0.) { float w = e * e * e * e; S += w * e; G += d_ * (w * (i < 3 ? vSz[i] : vSy[i - 3])); } }' : 'for (int i = 0; i < 6; i++) { float h = fract(sin(float(i) * 7.1 + vG.w * 91.) * 437.5), f = float(i) * 1.0472 + rot + .55 * h; vec2 d = vec2(cos(f), sin(f)); float e = dot(q, d) / (.60 + .30 * h); if (e > 0.) { float w = e * e * e * e * e; S += w; G += d * w / e; } }'}
        float r = pow(S, .2), aa = min(1.5 * fwidth(r), .4); diffuseColor.a = 1. - smoothstep(1. - aa, 1., r); if (diffuseColor.a < CUT) discard; r = min(r, 1.);
        vec3 tilt = normalize(vec3(vG.zw * 1.1 - .55, 1.)); vec4 t1 = texture2D(tAqN, q * .055 + vG.zw * 3.), t2 = texture2D(tAqN, q * .19 + vG.wz * 5.); vec3 dome = vec3(normalize(G + 1e-5) * r * r, sqrt(max(1. - r * r * r, .02)));
        grN = normalize(mix(dome, tilt, .42 * (1. - smoothstep(.45, .8, r))) + vec3(t2.r - .5, t2.g - .5, 0.) * .45);
        float vein = smoothstep(.06, .0, abs(t1.r - .5)) * step(.6, vG.w); diffuseColor.rgb *= (.70 + .50 * t1.g + .18 * t2.b) * mix(.42, 1.14, vG.y * .5 + .5) * (1. - .35 * smoothstep(.75, 1., r)); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, .92, .70), smoothstep(.52, .7, t1.b) * .7); diffuseColor.rgb += vein * .10; }`,
    fn: 'normal = grN;\n{ float mu = uAq[13].z * (1. - texture2D(tCln, vAqW.xz / (2. * uAq[0].xy) + .5).r); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.085, .054, .026), smoothstep(.15, 1., mu) * .72 * smoothstep(.25, .6, texture2D(tAqN, vAqW.xz * .11 + .5).r + .15)); }', uniforms: CLEAN.u,
  }), grains = new THREE.InstancedMesh(gg, grainMat(''), N), r = makeRng(ctx.seed + 77), m = new THREE.Matrix4(), q = new THREE.Quaternion(), pal = K.pal.map(lin), col = new THREE.Color(), lift = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const z = hW * (1 - 1.96 * Math.pow(r(), i < N * 0.2 ? 9 : 1.35)) - 0.12, x = lerp(-hL + 0.12, hL - 0.12, r()), s = K.size * (0.62 + 0.62 * r());
    const h0 = soilAt(x, z); lift[i] = s * r.range(-0.25, 0.45); m.compose(V3(x, h0 < 0.12 ? -60 : h0 + lift[i], z), q, V3(s * r.range(0.85, 1.3), s * r.range(0.75, 1.05), s)); grains.setMatrixAt(i, m); aG.setXY(i, r(), r());
    grains.setColorAt(i, col.copy(pal[Math.floor(Math.pow(r(), 1.25) * pal.length)]).multiplyScalar(r.range(0.85, 1.15) * contact(x, z)));
  }
  gg.setAttribute('aG', aG); grains.frustumCulled = false; grains.userData = { type: 'soil' }; grains.renderOrder = 120; mesh.renderOrder = 130;
  // a macro shot looks along the ground: a dense patch of single stones stands where the camera looks, always the same stones in the same place
  const MN = high ? 1700 : 800, mg = new THREE.PlaneGeometry(2, 2), mA = instAttr(MN, 2), patchM = new THREE.InstancedMesh(mg, grainMat(round ? '' : 'N'), MN), step = K.size * 1.02; mg.setAttribute('aG', mA); patchM.frustumCulled = false; patchM.count = 0; patchM.visible = false; patchM.userData = { type: 'soil' }; patchM.renderOrder = 110; patchM.raycast = () => {}; patchM.setColorAt(0, col); let mi = 1e9, mj = 0;
  const hash = (i, j, k) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  mesh.userData.macro = (x, z, on) => {
    if (!on) { if (patchM.visible) { patchM.visible = false; mi = 1e9; } return; } const ci = Math.round(x / step), cj = Math.round(z / step); if (Math.abs(ci - mi) < 5 && Math.abs(cj - mj) < 5) return; mi = ci; mj = cj; let n = 0; const R = Math.floor(Math.sqrt(MN / Math.PI)) - 1;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { const d = Math.hypot(di, dj) / R; if (d > 1 || n >= MN) continue; const i = ci + di, j = cj + dj, px = (i + 0.9 * hash(i, j, 1)) * step, pz = (j + 0.9 * hash(i, j, 2)) * step; if (Math.abs(px) > hL - 0.1 || Math.abs(pz) > hW - 0.1) continue; const h0 = soilAt(px, pz); if (h0 < 0.12) continue;
      const sz = K.size * (0.45 + 0.55 * hash(i, j, 3)) * smooth(1, 0.75, d); m.compose(V3(px, h0 + sz * (hash(i, j, 4) * 0.55 - 0.32), pz), q, V3(sz * (0.85 + 0.45 * hash(i, j, 5)), sz * (0.7 + 0.3 * hash(i, j, 6)), sz)); patchM.setMatrixAt(n, m); mA.setXY(n, hash(i, j, 7), hash(i, j, 8)); patchM.setColorAt(n, col.copy(pal[Math.floor(Math.pow(hash(i, j, 9), 1.25) * pal.length)]).multiplyScalar((0.85 + 0.3 * hash(i, j, 10)) * contact(px, pz))); n++; }
    patchM.count = n; patchM.visible = n > 0; patchM.instanceMatrix.needsUpdate = patchM.instanceColor.needsUpdate = mA.needsUpdate = true;
  };
  const low = []; for (let j = 0; j < nz; j += 4) for (let i = 0; i < nx; i += 4) { const a = j * (nx + 1) + i, b = Math.min(nz, j + 4) * (nx + 1) + i, k = Math.min(nx, i + 4) - i; low.push(a, b, a + k, b, b + k, a + k); }
  return { mesh, grains, patch: patchM, low: coarse(mesh, low) };
}

// ============================================================ 4. plants
// Growth and health are read from AQ inside the vertex shaders, so a change of state costs nothing.

const PLANT_V = /* glsl */`
vec3 aqSway(vec3 p, float t){                             // slow current plus a push away from the bubble column
  float a = sin(t * .83 + p.x * .21 + p.y * .16) + .5 * sin(t * 1.61 + p.z * .37 + p.y * .29), b = sin(t * .69 + p.z * .27 - p.y * .13) + .5 * cos(t * 1.37 + p.x * .33);
  vec2 d = p.xz - uAq[16].xy; float k = uAq[16].z * exp(-dot(d, d) * .006);
  vec3 s = vec3(a * .16 + d.x * k * .05 + k * .12 * sin(t * 3.1 + p.y), 0., b * .13 + d.y * k * .05);
  if (uAq[25].z > 0.) { vec2 q = p.xz - uAq[25].xy; float l = length(q) + .01; s.xz += q / l * max(uAq[25].z + .7 - l, 0.) * smoothstep(uAq[25].w - 2.5, uAq[25].w + .5, p.y); }   // leaves give way to the floating bag
  return s;
}
`;
// Leaves give way to animals: a point is moved out of every sphere, with a wide soft edge. A plant bends as a whole, so the
// field reaches further up (grow = 1, rooted below) or down (grow = -1, hanging roots) than towards the fixed end.
const PUSH_V = (high) => /* glsl */`
#define PUN ${high ? 24 : 8}
uniform vec4 uPu[PUN];
vec3 aqPush(vec3 p, float grow){
  vec3 s = vec3(0.); for (int i = 0; i < PUN; i++) { vec4 q = uPu[i]; if (q.w <= 0.) break; vec3 d = p - q.xyz; if (d.y * grow > 0.) d.y *= .42; float l = length(d), R = q.w * 2.3; if (l < R) { float f = 1. - l / R; s += d / (l + .03) * q.w * .9 * f * f * (3. - 2. * f) * vec3(1., .3, 1.); } }
  float m = length(s); return s * min(1., 3.2 / max(m, .001));
}
`;
// 1 = keep, 0 = fold away: plants part along the line between the macro lens and its shrimp
const PART_V = /* glsl */`
float aqPart(vec3 b){ float R = uAq[24].w; if (R < .01) return 1.; vec3 d = normalize(uAq[8].xyz - uAq[24].xyz), q = b - uAq[24].xyz; float h = dot(q, d); return max(1. - smoothstep(-.2 * R, .3 * R, h), smoothstep(.8 * R, 1.5 * R, length(q - d * h))); }
`;
// colour of a living leaf: h = 0 old and deep, 1 young tip; sick plants turn yellow, then brown and glassy
const PLANT_F = /* glsl */`
vec3 aqLeaf(vec3 deep, vec3 tip, float h, float rnd){
  vec3 c = mix(deep, tip, h) * (.8 + .4 * rnd); c = max(mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1.22), 0.) * 1.12; float sick = max(1. - uAq[13].x - .12, 0.) * 1.14, s = smoothstep(rnd * .75, rnd * .75 + .5, sick * 1.15);
  c = mix(c, vec3(.285, .225, .045) * (.45 + .6 * h), s * .9); return mix(c, vec3(.115, .068, .030) * (.7 + .5 * h), smoothstep(.45, 1.0, sick * 1.25 - rnd * .45) * .88);
}
`;
const UPN = (k) => `transformedNormal = normalize(mix(normalize(transformedNormal), normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz), ${k}));`;

function instAttr(n, size) { return new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); }

// a Java moss frond: irregular feather of tiny leaves, about 1 long
function mossFrond(seed) {
  const r = makeRng(seed), p = [], t = [], u = [], n = [], strands = [], bend = (y) => 0.42 * y * y, tri = (a, b, c, ta, tb, tc) => { strands.push([a.map((x, i) => (x + b[i]) / 2), c, 0, ta, tc]); p.push(...a, ...b, ...c); t.push(ta, tb, tc); u.push(-1, 0, 1, 0, 0, 1); for (let i = 0; i < 3; i++) n.push(0, 0.25, 1); };
  tri([-0.045, 0, 0], [0.045, 0, 0], [0.004, 1, bend(1)], 0, 0, 1);
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) {
    const y = 0.08 + i * 0.125 + r() * 0.06, L = (0.30 * Math.sin(PI * Math.min(1, (y + 0.22) / 1.22)) + 0.07) * r.range(0.6, 1.25), a = r.range(0.7, 1.2), z = bend(y), w = 0.058;
    tri([0, y - w, z], [0, y + w, z], [Math.sin(a) * L * s, y + Math.cos(a) * L, z + r.range(-0.13, 0.17)], y * 0.55, y * 0.55, 0.45 + y * 0.55);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1)); g.setAttribute('aU', new THREE.Float32BufferAttribute(u, 2)); g.userData.strands = strands;
  return g;
}

const MOSS_C = (m) => `mix(vec3(.010, .021, .006), vec3(.022, .034, .008), ${m}.z), mix(vec3(.085, .150, .026), vec3(.215, .245, .052), ${m}.z * ${m}.z)`;      // old and young colour of a frond
function buildMoss(ctx) {
  const { wood, stones, k, high, soilAt, hL, hW } = ctx, r = makeRng(ctx.seed + 5), N = high ? 2700 : 1400, list = [], up = V3(0, 1, 0), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m = new THREE.Matrix4(), z = V3(0, 0, 1);
  let pool = [], centres = [];
  if (wood) {
    pool = wood.samples.filter((s) => s.n.y > -0.25 && s.p.y > soilAt(s.p.x, s.p.z) + 0.5 && s.R > 0.3 * k);
    const pick = (L, t) => L.curve.getPointAt(t);
    centres = [[pick(wood.B, 0.44), 3.6], [pick(wood.B, 0.68), 3.2], [pick(wood.A, 0.52), 3.4], [pick(wood.A, 0.76), 2.9], [V3(7.5 * hL / 20.5, soilAt(7, 5) + 1.4, 6 * hW / 12.5), 2.8], [V3(-8 * hL / 20.5, soilAt(-8, 5) + 1.6, 5 * hW / 12.5), 2.8], [pick(wood.B, 0.9), 2.0], [pick(wood.A, 0.93), 1.8]].map(([p, R]) => [p, R * k]);
  } else if (ctx.decor && ctx.decor.moss.length) { for (const s of ctx.decor.pts) if (s.n.y > -0.1) pool.push({ p: s.p, n: s.n, R: 1 }); centres = ctx.decor.moss;
  } else if (stones.length) { ctx.stonePts.forEach((s) => { if (s.n.y > 0.1) pool.push({ p: s.p, n: s.n, R: 1 }); }); centres = stones.slice(0, 4).map((s) => [V3(s.x, s.top - 0.4, s.z), 2.6 * k]); }
  if (!pool.length) { for (let i = 0; i < 500; i++) { const x = r.range(-0.8, 0.6) * hL, zz = r.range(-0.2, 0.7) * hW; pool.push({ p: V3(x, soilAt(x, zz), zz), n: up.clone(), R: 1 }); } centres = [[V3(-0.35 * hL, 0, 0.25 * hW), 3.4 * k], [V3(0.25 * hL, 0, 0.45 * hW), 2.8 * k], [V3(0, 0, -0.1 * hW), 3 * k]]; for (const c of centres) c[0].y = soilAt(c[0].x, c[0].z); }
  if (ctx.ties && ctx.ties.length && pool.length) centres = ctx.ties.map(([u, y, w], i) => [V3(u * hL, y, w * hW), (3.4 - 0.12 * i) * k]);
  // weight samples by closeness to the tied tufts; distance sets when a frond appears
  const cand = []; for (const s of pool) { let d = 9; for (const [c, R] of centres) d = Math.min(d, s.p.distanceTo(c) / R); if (d < 2.6) cand.push([s, d]); }
  const geo = mossFrond(9), inst = new THREE.InstancedMesh(geo, null, N), aI = instAttr(N, 4), nn = V3(), pos = V3();
  let i = 0, guard = 0; const all = [];
  while (i < N && guard++ < N * 60 && cand.length) {
    const [s, d] = cand[Math.floor(r() * cand.length)], bias = (Math.exp(-d * d * 0.42) + 1.6 * Math.exp(-d * d * 5.0)) * 0.55 * (0.4 + 0.6 * smooth(-0.2, 0.6, s.n.y)); if (r() > bias) continue;
    nn.copy(s.n).multiplyScalar(0.75).add(V3(r.gauss() * 0.75, 0.42 + r.gauss() * 0.45, r.gauss() * 0.75 + 0.12)).normalize();
    const L = (1.15 + 1.15 * r()) * k * (1.15 - 0.22 * Math.min(d, 2)) * (0.8 + 0.4 * s.n.y);
    q.setFromUnitVectors(up, nn); q2.setFromAxisAngle(up, r() * TAU); q.multiply(q2);
    pos.copy(s.p).addScaledVector(s.n, -0.05 + r() * 0.28); pos.x += r.gauss() * 0.15; pos.z += r.gauss() * 0.15;
    m.compose(pos, q, V3(L * r.range(0.8, 1.2), L, L));
    const o = { m: m.clone(), v: [d + (r() - 0.5) * 0.45, r(), clamp(0.5 + r.gauss() * 0.5 + 0.3 * fbm3(s.p.x * 0.35, s.p.y * 0.35, s.p.z * 0.35, 2)), r() * TAU] };
    o.tip = { p: pos.clone().addScaledVector(nn, L * 0.6), n: nn.clone(), g: 0 }; list.push(o.tip); all.push(o); i++;
  }
  // growth at which a frond appears: tied tufts first (a third of all fronds by 0.3), a full cushion at 1, a mane at 1.35
  const when = (u) => (u < 0.36 ? 0.02 + u * 0.70 : u < 0.88 ? 0.27 + (u - 0.36) * 1.27 : 0.93 + (u - 0.88) * 3.4);
  all.sort((p, q) => p.v[0] - q.v[0]).forEach((o, j) => { o.v[0] = o.tip.g = when(j / all.length); inst.setMatrixAt(j, o.m); aI.setXYZW(j, ...o.v); }); geo.setAttribute('aI', aI);
  { const id = instAttr(N, 1), sites = all.map((o, j) => { id.setX(j, j); const e = o.m.elements, X = V3(e[0], e[1], e[2]), Y = V3(e[4], e[5], e[6]), Z = V3(e[8], e[9], e[10]), n = Y.clone().multiplyScalar(0.25 / Y.lengthSq()).addScaledVector(Z, 1 / Z.lengthSq()).normalize().lerp(up, 0.42).normalize(); return { p: V3(e[12], e[13], e[14]).addScaledVector(Y, 0.5).addScaledVector(Z, 0.105), n, a: X, b: Y, c: Z, g: o.v[0], v: [o.v[1], o.v[2]] }; }); geo.setAttribute('aId', id); setSites(sites); }
  const N1 = { uNear: { value: new THREE.Vector4(1, 1e6, 2e6, 0) }, uBand: { value: new THREE.Vector4(0, 1, 0, 0) } }, mat = (near) => patch(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, alphaToCoverage: high }), 'moss' + near + high, { vl: 3, uniforms: near ? { ...SITES.u, ...N1 } : SITES.u,
    vk: near ? 'aqVertexFull(vAqW, normalize(vNormal), normalize(vViewPosition), vec3(1.), .20 * vNm * vK.z, gl_Position);' : 'aqSiteFull(smoothstep(.05, 1., vM.x));',      // a leaflet has one slope, so its light comes from the corners even close up
    vp: '#define AQ_SITE\n' + SITE_V + (near ? '#define AQ_SITE_NEAR\n' + NEAR_V + 'attribute vec3 aO; attribute vec3 aK; varying vec3 vK;' : '') + 'attribute float aT; attribute vec2 aU; attribute vec4 aI; varying vec4 vM; varying vec3 vMu;' + PLANT_V + PART_V, vn: near ? 'vNm = nearM((instanceMatrix * vec4(0., .5, 0., 1.)).xyz);' : '', vt: UPN(near ? 'mix(.42, .16, aK.z * vNm)' : '.42'),
    vb: 'sQ = vec2(clamp(position.x * 2. + .5, 0., 1.), position.y);' + (near ? 'vK = aK; transformed += aO * vNm;' : '') + /* glsl */`float mg = uAq[12].x, ms = smoothstep(aI.x - .03, aI.x + .14, mg) * (.73 + .37 * min(mg, 1.5)) * step(aI.y, .12 + uAq[13].x * 1.4); ms *= min(aqPart(instanceMatrix[3].xyz), aqPart((instanceMatrix * vec4(0., .7, 0., 1.)).xyz)); transformed *= ms;
      vM = vec4(aT, aI.y, aI.z, 0.); vMu = vec3(aU, length(position.xy - vec2(0., .5)));`,
    vw: 'w += aqSway(w, uAq[1].y + aI.w * .25) * aT * .55;',
    fp: (near ? 'varying vec3 vK; varying float vNm;' : '') + 'varying vec4 vM; varying vec3 vMu;' + PLANT_F,
    // close up every strand is a row of overlapping leaflets, from afar just a thin strand
    fc: (near ? /* glsl */`if (vK.z > .5) {                        // a leaflet: a smooth pointed outline, hollow, thin enough to let the light through
        float f = vK.x * vK.x - vK.y; diffuseColor.a = 1. - smoothstep(-1.1 * fwidth(f), 0., f); if (diffuseColor.a < ${high ? '.04' : '.5'}) discard; float x = abs(vMu.x), y = vMu.y; diffuseColor.rgb = vec3((.70 + .52 * y) * (1. - .16 * (1. - smoothstep(0., .18, x)) + .10 * x)); } else ` : '') + '{ float q = abs(vMu.x) / max(1. - vMu.y, .02), v = vMu.y * 8., far = smoothstep(.10, .40, fwidth(v)), f = fract(v - q * 1.05); float ed = mix(.20 + .80 * sqrt(max(1. - f, 0.)) * smoothstep(-.02, .12, f), .92, far); diffuseColor.a = 1. - smoothstep(ed - min(1.2 * fwidth(q), .3), ed + .001, q); if (diffuseColor.a < ' + (high ? '.04' : '.5') + ') discard; diffuseColor.rgb = vec3(mix(.62 + .55 * f * (1. - q * .3), 1., far)); } ' + (near ? `diffuseColor.rgb *= aqLeaf(${MOSS_C('vM')}, smoothstep(.05, 1., vM.x), vM.y); if (vK.z < .5) diffuseColor.rgb *= mix(vec3(1.), vec3(.92, .74, .60), vNm);` + GROW_FC : ''),
  });
  inst.material = mat(''); if (high) { const rn = makeRng(23); inst.userData.near = { geo: mossNear(geo, geo.userData.strands, () => rn()), mat: mat('N'), u: N1, lo: 55, hi: 110, cap: 420 }; }
  inst.frustumCulled = false; inst.renderOrder = 100; Object.assign(inst.userData, { type: 'plant', id: 'moss' });
  return { mesh: inst, tips: list, shown: (g) => { let a = 0, b = all.length; while (a < b) { const c = (a + b) >> 1; all[c].v[0] < g + 0.03 ? (a = c + 1) : (b = c); } return a; } };
}

// Shared vertex code of stem plants. Everything that moves a stem is a function of the height s and of numbers that all pieces of
// one stem have in common (base, lean, phase), so neighbouring pieces always meet end to end.
// The stalk is a ribbon that turns to the viewer and is shaded as a cylinder: round at any distance for two triangles a node.
// aU.x < -2 marks the stalk: position.x is the place across (-1..1), position.y along, in node steps from the whorl.
const STEM_FN = /* glsl */`
vec3 stemRest(float s){                                   // axis of the resting stem; at the surface it lies down and creeps along it
  vec3 p = vec3(aS0.x, aS0.y + s, aS0.z); p.xz += aS2.xy * s * s * .011; float wl = uAq[0].z - .35, dl = aS0.y + 3.4 + 1.8 * fract(aS0.x * 7.31 + aS0.z * 3.7), dry = step(wl, dl), over = max(p.y - max(wl, dl), 0.); p.y -= over * (1.02 + .40 * dry * smoothstep(0., 5., over)); p.y = max(p.y, aS0.y + min(s, .25 + .4 * fract(aS1.w * 3.1)));   // without water a stem stands a few cm and hangs over
  p.xz += normalize(aS2.xy + vec2(.001, .002)) * over * .92 + vec2(sin(over * .6 + aS1.w), cos(over * .5 + aS1.w)) * over * .12; p.xz = clamp(p.xz, -uAq[0].xy + .7, uAq[0].xy - .7); return p;
}
vec3 stemSway(vec3 p, float s){ return p + aqSway(p, uAq[1].y + aS1.w * .3) * pow(clamp(s / 14., 0., 1.6), 1.5) * 1.7; }
// a stem that stands between the macro lens and its subject steps back as a whole, never in pieces
float stemOut(float sH){
  float R = uAq[24].w; if (R < .01) return 1.; vec3 d = normalize(uAq[8].xyz - uAq[24].xyz); float s = clamp(uAq[24].y - aS0.y, 0., sH); vec3 q = stemRest(s) - uAq[24].xyz; float h = dot(q, d), x = abs(dot(q.xz, normalize(vec2(d.z, -d.x))));
  float front = smoothstep(-.25 * R, .35 * R, h) * smoothstep(-2.2 * R, -1.1 * R, aS0.y + sH - uAq[24].y - d.y * h); return smoothstep(.45, .92, 1. - front * (1. - smoothstep(.55 * R, 1.25 * R, x - .3)));
}
`;
const STEM_VP = (needles) => (needles ? '#define NEEDLES\n' : '') + '#define AQ_NODE\nattribute float aT; attribute vec2 aU; varying vec4 vS; varying float vSk; varying vec2 vSu; varying vec4 vSt;\n' + NODE_V;
// A whorl of needles has 84 corners, and all of them need the same bent stem, the same push of a passing shrimp, the same water in front. So that is
// found once: before the scene is drawn, a picture is painted in which every point is one node of one stem. Each corner then only looks it up.
// 128 nodes in a row. The picture has four sheets, so one point gives sixteen numbers at once and the work of a node is not repeated for every four of
// them; three blocks of rows, one under another, hold the rest. Whole-number format: it is allowed everywhere, keeps floats to the last bit and takes
// pairs of half floats where those are enough.
// Two such pictures take turns: a frame reads the one painted in the frame before. If corners had to wait for points of the same frame, the chip could
// not work on both at once and would stand idle (that cost more than all the arithmetic saved). A stem that lags 1/60 s behind is not seen.
const NODE_K = 3, HALVES = 'vec4 halves(uvec2 u){ return vec4(unpackHalf2x16(u.x), unpackHalf2x16(u.y)); }\n';
const NODES = { data: null, rt: null, two: null, mat: null, scene: null, cam: null, u: { tNode: { value: null }, tStem: { value: null }, uNh: { value: 1 } }, lit: { directionalLights: { value: [0, 1].map(() => ({ direction: new THREE.Vector3(0, 1, 0), color: new THREE.Color(0, 0, 0) })) }, hemisphereLights: { value: [{ direction: new THREE.Vector3(0, 1, 0), skyColor: new THREE.Color(), groundColor: new THREE.Color() }] }, ambientLightColor: { value: new THREE.Color(0, 0, 0) }, envMapIntensity: { value: 1 }, envMapRotation: { value: new THREE.Matrix3() } } };
const NODE_V = `attribute float aId; uniform highp usampler2DArray tNode; uniform highp sampler2D tStem; uniform int uNh; ivec2 nP; vec2 nQ = vec2(0.);
uvec4 node(int g, int l){ return texelFetch(tNode, ivec3(nP.x, nP.y + uNh * g, l), 0); }\n${HALVES}`;
// block 0: middle, size of the leaves, youth and stiffness if something pushes; lower and upper end of the piece of stalk, half width, youth; directions
// there and heights above the node. Block 1: ends of the longer pieces that mirrors use; middle at rest, share of light from all sides that a sideways leaf
// gets. Block 2, in halves: the whole light of an upright leaf (D, L, A, S, G of aqFull), light passed by water, inside, light scattered by water, openness,
// lamp, open to the lamp, sun, shade, shade on four sides of the whorl
const OUT4 = [0, 1, 2, 3].map((i) => `layout(location = ${i}) out highp uvec4 o${i};\n`).join('') + `uniform highp usampler2DArray tOld; uniform int uTurn;
// light changes slowly: each time one half of the rows is worked out, the other half is copied from the sheets of the frame before. Places change every time
bool rest(){ if (uTurn < 0 || ((int(gl_FragCoord.y) >> 2) & 1) == uTurn) return false; ivec2 q = ivec2(gl_FragCoord.xy); o0 = texelFetch(tOld, ivec3(q, 0), 0); o1 = texelFetch(tOld, ivec3(q, 1), 0); o2 = texelFetch(tOld, ivec3(q, 2), 0); o3 = texelFetch(tOld, ivec3(q, 3), 0); return true; }\n`;
const TURN = { tOld: { value: null }, uTurn: { value: -1 } };
function buildNodeMat(high) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, toneMapped: false, uniforms: { uAq: { value: AQ }, tAqL: { value: LG.tex }, tAqC: { value: texCaustic }, tAqN: { value: texNoise }, tAqD: { value: texSlope }, tAqS: { value: SHADE.tex }, ...TURN, uPu: PUSH.u.uPu, tStem: NODES.u.tStem, uNh: NODES.u.uNh, uW: { value: 0 }, uHalf: { value: high ? 1 : 4 }, ...NODES.lit, tEnvC: { value: ENVC.tex }, tEnvI: { value: ENVC.soft } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: OUT4 + 'uniform int uNh; uniform float uW, uHalf; uniform highp sampler2D tStem;\n' + AQ_DECL + '#define AQ_NOISE dot(p, vec3(7.131, 3.917, 5.373))\n' + AQ_LIGHT + 'vec4 aS0, aS1, aS2;\n' + PLANT_V + PART_V + PUSH_V(high) + STEM_FN + LIGHT_U + 'uniform float envMapIntensity; uniform mat3 envMapRotation; uniform samplerCube tEnvC, tEnvI;\n#define viewMatrix mat4(1.)\n' + FULL_FN + /* glsl */`
float STP, THICK, sH, sN, keepS;
vec3 end_(float s, float fx){ vec3 p = stemSway(stemRest(s), s); return p + aqPush(p, 1.) * fx; }
uint h2(float a, float b){ return packHalf2x16(vec2(a, b)); }
float young(float s){ return 1. - smoothstep(0., 3.2, sH - s); }
uvec4 tip(float s, float y){ return uvec4(floatBitsToUint(end_(s, smoothstep(.3, 5., s))), h2(THICK * mix(1.12, .50, smoothstep(0., 1., young(s))) * mix(1.12, .92, clamp(s / 20., 0., 1.)) * keepS, y)); }
vec3 way(float s){ return stemRest(s + .25) - stemRest(max(s - .25, 0.)); }
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy); int g = q.y / uNh, id = (q.y - g * uNh) * 128 + q.x; ivec2 t = ivec2(q.x * 3, q.y - g * uNh); aS0 = texelFetch(tStem, t, 0); aS1 = texelFetch(tStem, t + ivec2(1, 0), 0); aS2 = texelFetch(tStem, t + ivec2(2, 0), 0);
  bool W = float(id) < uW; STP = W ? NODE_STEPS.x : NODE_STEPS.y; THICK = W ? NODE_STEPS.z : NODE_STEPS.w; o0 = o1 = o2 = o3 = uvec4(0u);
  float sg = uAq[12].y; sH = aS0.w * (.10 + .84 * sg); sN = aS1.x; float sTip = sH - sN, sOn = step(0., sTip) * step(aS2.w, .42 + .62 * sg) * step(.004, sg); if (sOn < .5) return; keepS = stemOut(sH);
  float n = floor(sN / STP + .5), s0 = min((n - .57) * STP, sH), s1 = min((n + .57) * STP, sH);
  if (g == 1) {
    o0 = tip(min((n - uHalf - .07) * STP, sH), young(s0)); o1 = tip(min((n + uHalf + .07) * STP, sH), young(s1)); vec3 st = stemRest(sN); o2 = uvec4(floatBitsToUint(st), 0u);
    if (uAq[11].w > -.5) {      // light from all sides on a leaf that stands on edge, against that on a flat one
      vec3 w = vec3(.3, .6, .1); vec2 g = aqGrid(st); float in_ = aqInside(st); vec3 la = uAq[10].rgb * (uAq[1].x * aqLampAt(st) * mix(.35, 1., g.x)), a0 = la * mix(uAq[19].rgb, vec3(.305, .320, .305), .5) + uAq[9].rgb * .725, a1 = la * vec3(.305, .320, .305) + uAq[9].rgb, e = vec3(0.); float m = mix(.16, 1., g.y) * in_, q = envMapIntensity * mix(1., .12 * g.y, in_);
      e = textureLod(tEnvI, vec3(1., 0., 0.), 0.).rgb + textureLod(tEnvI, vec3(-1., 0., 0.), 0.).rgb + textureLod(tEnvI, vec3(0., 0., 1.), 0.).rgb + textureLod(tEnvI, vec3(0., 0., -1.), 0.).rgb;
      float d0 = dot((hemisphereLights[0].skyColor + hemisphereLights[0].groundColor) * .1592 + a0 * m * .26 + e * .25 * q, w), d1 = dot(hemisphereLights[0].skyColor * .3183 + a1 * m * .26 + textureLod(tEnvI, vec3(0., 1., 0.), 0.).rgb * q, w); o2.w = h2(dot(a0, w) / max(dot(a1, w), 1e-6), d0 / max(d1, 1e-6)); }
    return;
  }
  vec3 st = stemSway(stemRest(sN), sN); float sC = 1. - smoothstep(0., 3.2, sTip), sLf = step(aS1.z, .18 + uAq[13].x * 1.25 + (1. - smoothstep(0., 6., sTip)) * .5), sL = aS2.z * mix(1., .42, sC) * (.82 + .3 * min(sg, 1.2)) * sLf * keepS;
  if (g == 0) {
    float near = 0.; for (int i = 0; i < PUN; i++) { vec4 u = uPu[i]; if (u.w <= 0.) break; vec3 d = st - u.xyz; if (d.y > 0.) d.y *= .42; if (length(d) < u.w * 2.3 + aS2.z * 1.65 + .4) { near = 1.; break; } }
    o0 = uvec4(floatBitsToUint(st), h2(sL * aqPart(st), 0.) & 65535u | uint(sC * 511. + .5) << 16 | uint(near * smoothstep(.3, 5., sN) * 127. + .5) << 25); o1 = tip(s0, young(s0)); o2 = tip(s1, young(s1));
    vec3 a = way(s0), b = way(s1); o3 = uvec4(h2(a.x, a.y), h2(a.z, s0 - sN), h2(b.x, b.y), h2(b.z, s1 - sN)); return;
  }
  if (uAq[11].w < -.5 || rest()) return;
  float in_ = aqInside(st), la = aqLampAt(st), R = sL * .75; vec2 gr = aqGrid(st); vec3 N = vec3(0., 1., 0.), D, S, L, G, A, T, Z, sun = aqSunBeam(st); aqFull(st, N, normalize(uAq[8].xyz - st), .6, .04, in_, gr, la, W ? sun : vec3(0.), D, S, L, G, A);
  if (!W) D -= directionalLights[1].color * mix(1., .12 * gr.y, in_) * max(directionalLights[1].direction.y, 0.) * .31830989;
  aqWaterTS(st, T, Z); vec4 e = vec4(1.); if (W) e = vec4(aqShade(st + vec3(R, R * .15, 0.)), aqShade(st + vec3(-R, R * .15, 0.)), aqShade(st + vec3(0., R * .15, R)), aqShade(st + vec3(0., R * .15, -R)));
  o0 = uvec4(h2(D.r, D.g), h2(D.b, L.r), h2(L.g, L.b), h2(A.r, A.g)); o1 = uvec4(h2(A.b, S.r), h2(S.g, S.b), h2(G.r, G.g), h2(G.b, 0.)); o2 = uvec4(h2(T.r, T.g), h2(T.b, in_), h2(Z.r, Z.g), h2(Z.b, gr.y));
  o3 = uvec4(h2(la, gr.x), h2(uAq[14].w < .01 ? 0. : dot(sun, vec3(1.)) / max(dot(uAq[14].rgb, vec3(1.)), 1e-4), in_ > .5 ? aqShade(st) : 1.), h2(e.x, e.y), h2(e.z, e.w)); }`.replace(/NODE_STEPS/g, 'vec4(.46, .74, .060, .070)') });
}
// all nodes of the tank, three texels each
function setNodes(list, nW, high) {
  const rows = Math.max(1, Math.ceil(list.length / 128)), D = new Float32Array(128 * 3 * rows * 4); list.forEach((o, i) => { const q = (i >> 7) * 384 * 4 + (i & 127) * 12; D.set(o.a, q); D.set(o.b, q + 4); D.set(o.c, q + 8); });
  NODES.data?.dispose(); const t = NODES.data = new THREE.DataTexture(D, 384, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; NODES.u.tStem.value = t; NODES.u.uNh.value = rows; NODES.high = high;
  if (!NODES.mat || NODES.matHigh !== high) { NODES.mat?.dispose(); NODES.mat = buildNodeMat(high); NODES.matHigh = high; NODES.scene = new THREE.Scene(); const m = new THREE.Mesh(fullTri(), NODES.mat); m.frustumCulled = false; NODES.scene.add(m); NODES.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); }
  NODES.mat.uniforms.uW.value = nW; NODES.rows = rows; NODES.cut = true;
}
// The same for things that stand still: every frond of moss is one place with one slope. Its colour, light and water are found together and multiplied
// out for the old and the young end of the frond, so a corner of a strand blends two numbers instead of working through the whole light.
// block 0, in halves: six colours (what does not depend on caustics and shade, what depends on both, what on shade only, each old and young), the shine of
// the window and of the lamp, light passed by water, inside, light scattered by water, openness. Block 1: lamp, open to the lamp, sun, exposure; caustics
// and shade at eight places of the frond
const SITE_K = 2, SITES = { n: 0, rows: 0, data: null, mat: null, scene: null, u: { tNode: NODES.u.tNode, uSy: { value: 0 }, uSh: { value: 1 } } };
const SITE_V = `attribute float aId; uniform highp usampler2DArray tNode; uniform int uSy, uSh; vec2 sQ = vec2(0.); uvec4 site(int g, int l){ int i = int(aId + .5); return texelFetch(tNode, ivec3(i & 127, uSy + (i >> 7) + uSh * g, l), 0); }\n${HALVES}`;
function setSites(list) {                                   // list: { p, n, a, b, c, g, v } = middle, slope; across, along and forwards; growth at which it appears, (health, tint)
  const rows = Math.max(1, Math.ceil(list.length / 128)), D = new Float32Array(640 * rows * 4); list.forEach((o, i) => { D.set([o.p.x, o.p.y, o.p.z, o.v[0], o.n.x, o.n.y, o.n.z, o.v[1], ...o.a, o.g, ...o.b, 0, ...o.c, 0], (i >> 7) * 2560 + (i & 127) * 20); });
  SITES.data?.dispose(); const t = SITES.data = new THREE.DataTexture(D, 640, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; SITES.n = list.length; SITES.rows = rows; NODES.cut = true;
  if (!SITES.mat) {
    SITES.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, toneMapped: false, uniforms: { uAq: { value: AQ }, tAqL: { value: LG.tex }, tAqC: { value: texCaustic }, tAqN: { value: texNoise }, tAqD: { value: texSlope }, tAqS: { value: SHADE.tex }, ...TURN, tSite: { value: null }, uSy: SITES.u.uSy, uSh: SITES.u.uSh, uVP: { value: new THREE.Matrix4() }, ...NODES.lit, tEnvC: { value: ENVC.tex }, tEnvI: { value: ENVC.soft } },
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: OUT4 + 'uniform int uSy, uSh; uniform mat4 uVP; uniform highp sampler2D tSite;\n#undef texture2D\n#define texture2D(s, u) textureLod(s, u, 0.)\n' + AQ_DECL + '#define AQ_NOISE dot(p, vec3(7.131, 3.917, 5.373))\n#define vLa vec4(aqInside(p), aqGrid(p), 1.)\n' + AQ_LIGHT + PLANT_F + LIGHT_U + 'uniform float envMapIntensity; uniform mat3 envMapRotation; uniform samplerCube tEnvC, tEnvI;\n#define viewMatrix mat4(1.)\n' + FULL_FN + GROW_V + /* glsl */`
uint h2(float a, float b){ return packHalf2x16(vec2(a, b)); }
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy); q.y -= uSy; int g = q.y / uSh; ivec2 t = ivec2(q.x * 5, q.y - g * uSh); vec4 s0 = texelFetch(tSite, t, 0), s1 = texelFetch(tSite, t + ivec2(1, 0), 0), s2 = texelFetch(tSite, t + ivec2(2, 0), 0); vec3 p = s0.xyz; o0 = o1 = o2 = o3 = uvec4(0u);
  if (dot(s1.xyz, s1.xyz) < .5 || s2.w > uAq[12].x + .04 || rest()) return; vec2 gr = aqGrid(p); float la = aqLampAt(p); vec3 sun = aqSunBeam(p);
  if (g == 1) {
    vec4 c = uVP * vec4(p, 1.); o0.xy = uvec2(h2(la, gr.x), h2(uAq[14].w < .01 ? 0. : dot(sun, vec3(1.)) / max(dot(uAq[14].rgb, vec3(1.)), 1e-4), aqExpo((c.xy / max(c.w, 1e-3) * .5 + .5) * uAq[11].xy)));
    mat3 M = mat3(s2.xyz, texelFetch(tSite, t + ivec2(3, 0), 0).xyz, texelFetch(tSite, t + ivec2(4, 0), 0).xyz); uint h[8];
    for (int i = 0; i < 8; i++) { float y = .1 + .3 * float(i >> 1), x = (i & 1) == 0 ? -.25 : .25; vec3 a = p + M * vec3(x, y - .5, .42 * y * y - .105); h[i] = h2(dot(aqCaustic(a), vec3(.3333)), aqShade(a)); }
    o1 = uvec4(h[0], h[1], h[2], h[3]); o2 = uvec4(h[4], h[5], h[6], h[7]); return;
  }
  vec3 D, S, L, G, A, T, Z; float in_ = aqInside(p); aqWaterTS(p, T, Z); aqFull(p, s1.xyz, normalize(uAq[8].xyz - p), .75, .04, in_, gr, la, sun, D, S, L, G, A); vec3 m = vec3(0., s0.w, s1.w), C0 = aqGrow(aqLeaf(${MOSS_C('m')}, 0., m.y), p), C1 = aqGrow(aqLeaf(${MOSS_C('m')}, 1., m.y), p);
  vec3 P0 = C0 * D, P1 = C1 * D, Q0 = C0 * L, Q1 = C1 * L, R0 = C0 * A, R1 = C1 * A; o0 = uvec4(h2(P0.r, P0.g), h2(P0.b, P1.r), h2(P1.g, P1.b), h2(Q0.r, Q0.g)); o1 = uvec4(h2(Q0.b, Q1.r), h2(Q1.g, Q1.b), h2(R0.r, R0.g), h2(R0.b, R1.r)); o2 = uvec4(h2(R1.g, R1.b), h2(S.r, S.g), h2(S.b, G.r), h2(G.g, G.b));
  o3 = uvec4(h2(T.r, T.g), h2(T.b, in_), h2(Z.r, Z.g), h2(Z.b, gr.y)); }` });
    SITES.scene = new THREE.Scene(); const m = new THREE.Mesh(fullTri(), SITES.mat); m.frustumCulled = false; SITES.scene.add(m);
  } SITES.mat.uniforms.tSite.value = t;
}
// a picture of four sheets that are painted at once: three.js has no such target, so it is made by hand and handed over
function makeSheets(renderer, h) {
  const gl = renderer.getContext(), P = renderer.properties, A = gl.TEXTURE_2D_ARRAY, t = gl.createTexture(), fb = gl.createFramebuffer(), rt = new THREE.WebGLRenderTarget(128, h, { count: 4, depthBuffer: false, generateMipmaps: false }), tex = new THREE.DataArrayTexture(null, 1, 1, 1);
  renderer.state.bindTexture(A, t); gl.texStorage3D(A, 1, gl.RGBA32UI, 128, h, 4); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(A, k, v);
  renderer.state.bindFramebuffer(gl.FRAMEBUFFER, fb); for (let i = 0; i < 4; i++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t, 0, i); gl.drawBuffers([0, 1, 2, 3].map((i) => gl.COLOR_ATTACHMENT0 + i));
  renderer.setRenderTargetFramebuffer(rt, fb); P.get(tex).__webglTexture = t; tex.version = 0;
  return { h, rt, tex, alive: () => P === renderer.properties && P.get(tex).__webglTexture === t, dispose() { rt.dispose(); if (P.get(tex).__webglTexture === t) { P.remove(tex); gl.deleteTexture(t); gl.deleteFramebuffer(fb); } } };
}
// at the start of a frame. now: the picture has jumped and the old numbers are of no use
function paintNodes(renderer, camera, now, stems, moss) {
  const a = renderer.autoClear, Hn = NODES.data ? NODES.rows * NODE_K : 0, Hs = SITES.data ? SITES.rows * SITE_K : 0, H = Hn + Hs; if (!H) return;
  if (!NODES.two || NODES.two[0].h !== H || !NODES.two[0].alive()) { for (const q of NODES.two || []) q.dispose(); NODES.two = [makeSheets(renderer, H), makeSheets(renderer, H)]; NODES.cut = true; }
  const { two } = NODES, now_ = now || NODES.cut; two.reverse(); TURN.tOld.value = two[1].tex; TURN.uTurn.value = now_ ? -1 : TURN.uTurn.value === 1 ? 0 : 1; renderer.autoClear = false; const part = (y, h, scene) => { two[0].rt.viewport.set(0, y, 128, h); renderer.setRenderTarget(two[0].rt); renderer.render(scene, NODES.cam); };
  if (Hn && stems) part(0, Hn, NODES.scene); if (Hs && moss) { SITES.u.uSy.value = Hn; SITES.u.uSh.value = SITES.rows; SITES.mat.uniforms.uVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); part(Hn, Hs, SITES.scene); }
  renderer.autoClear = a; NODES.u.tNode.value = two[now_ ? 0 : 1].tex; NODES.cut = false;
}
const STEM_VB = /* glsl */`
#ifndef AQ_NLIT
bool isStalk = aU.x < -2.;
if (isStalk) {
  bool up = position.y > 0., lng = abs(position.y) > .8; uvec4 E = lng ? node(1, up ? 1 : 0) : node(0, up ? 2 : 1), F = node(0, 3); vec3 e = uintBitsToFloat(E.xyz); vec2 wc = unpackHalf2x16(E.w); vec4 f = halves(up ? F.zw : F.xy); if (lng) f.xyz = uintBitsToFloat(node(1, 1).xyz) - uintBitsToFloat(node(1, 0).xyz); f.xyz = normalize(cross(f.xyz, uAq[8].xyz - e.xyz) + vec3(1e-4, 0., 0.));
  float c = wc.y; transformed = e + f.xyz * position.x * wc.x;
  vS = vec4(aT, fract(nD.w * 7.3), c, clamp((nS.x + f.w) / 20., 0., 1.)); vSu = vec2(-3., f.w); vSt = vec4(f.xyz, position.x);
} else
#endif
{
  vec3 st = n0.xyz; float sL = n0.w, sC = n5.x;
#ifdef NEARM
  vec3 q = position + aO * vNm;
#else
  vec3 q = position;
#endif
  float rad = length(q.xz), n1 = fract(nS.z * 17.3) - .5, n2 = fract(nS.z * 91.7) - .5;
  q.y += rad * sC * .9 + (q.x * n1 + q.z * n2) * .55 - rad * .30 * (1. - sC) * (.5 + nS.z); q.xz *= 1. - .45 * sC; q.xz *= .82 + .36 * fract(nS.z * 37.1);        // all linear in rad: forks stay on their needles
  q = vec3(q.x * ncr - q.z * nsr, q.y, q.x * nsr + q.z * ncr) * sL;
  vSt = vec4(0.); nQ = q.xz / max(sL * .75, 1e-4);
#if defined(NEEDLES) && defined(NEARM)
  { vec3 sd = normalize(cross(q, uAq[8].xyz - st) + vec3(1e-4, 0., 0.)); q += sd * aU.y * mix(aK.x, aK.y, vNm) * sL; vSt = vec4(sd, aU.y); }
#elif defined(NEEDLES)
  if (aU.y != 0.) q += normalize(cross(q, uAq[8].xyz - st)) * aU.y * aU.x * sL;
#endif
  transformed = st + q; if (n5.y > 0.) transformed += aqPush(transformed, 1.) * n5.y; transformed.xz = clamp(transformed.xz, -uAq[0].xy + .12, uAq[0].xy - .12);
  vS = vec4(aT, fract(nD.w * 7.3) * .75 + nS.z * .25, sC, clamp(nS.x / 20., 0., 1.)); vSu = aU;
}
vSk = nD.w;
`;
function stemGeometry(base, nodes, ids) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', base.p); g.setAttribute('normal', base.n); g.setAttribute('aT', base.t); g.setAttribute('aU', base.u); if (base.i) g.setIndex(base.i);
  const n = nodes.length, a = instAttr(n, 4), b = instAttr(n, 4), c = instAttr(n, 4); nodes.forEach((o, i) => { a.setXYZW(i, ...o.a); b.setXYZW(i, ...o.b); c.setXYZW(i, ...o.c); });
  g.setAttribute('aS0', a); g.setAttribute('aS1', b); g.setAttribute('aS2', c); const d = instAttr(n, 1); ids.forEach((q, i) => d.setX(i, q)); g.setAttribute('aId', d); g.userData.only = ['aId']; g.addGroup(0, 12, 0); g.addGroup(12, base.i.length - 12, 1);      // the stalk has light of its own, leaves share that of their whorl
  g.instanceCount = n; g.boundingSphere = new THREE.Sphere(V3(), 1e4); return g;
}
const triBuf = () => { const p = [], n = [], t = [], u = []; return { p, n, t, tri(a, b, c, ta, tb, tc, nn = [0, 1, 0], uv = [-1, 0, -1, 0, -1, 0]) { p.push(...a, ...b, ...c); t.push(ta, tb, tc); u.push(...uv); n.push(...nn, ...nn, ...nn); }, done() {      // equal corners are stored and worked out once
  const P = [], N = [], T = [], U = [], I = [], m = new Map(); for (let i = 0; i < t.length; i++) { const v = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2], t[i], u[i * 2], u[i * 2 + 1]], k = v.map((x) => Math.fround(x)).join(); let j = m.get(k); if (j === undefined) { m.set(k, j = T.length); P.push(v[0], v[1], v[2]); N.push(v[3], v[4], v[5]); T.push(v[6]); U.push(v[7], v[8]); } I.push(j); }
  return { p: new THREE.Float32BufferAttribute(P, 3), n: new THREE.Float32BufferAttribute(N, 3), t: new THREE.Float32BufferAttribute(T, 1), u: new THREE.Float32BufferAttribute(U, 2), i: I }; } }; };
// one piece of stalk: half a step below the whorl to half a step above it, with a hair of overlap
function stalk(B, half) { const h = half + 0.07, u = [-3, 0, -3, 0, -3, 0], n = [0, 0.4, 1]; for (const x of [-1, 0]) { B.tri([x, -h, 0], [x + 1, -h, 0], [x + 1, h, 0], 0.12, 0.12, 0.12, n, u); B.tri([x, -h, 0], [x + 1, h, 0], [x, h, 0], 0.12, 0.12, 0.12, n, u); } }      // three columns: round light from the middle to the edges

function buildStems(ctx) {
  const { hL, hW, H, k, soilAt, high } = ctx, r = makeRng(ctx.seed + 9), ks = Math.min(1.15, k), lvl = H - 2;
  // whorls of forked needles (hornwort family). Shape for the mirrors: only every eighth whorl, its stalk reaches to the next one
  const shapeW = (half) => {
    const q = makeRng(ctx.seed + 9), W = triBuf(); stalk(W, half);
    const nd = high ? 13 : 9; for (let i = 0; i < nd; i++) {
      const a = i / nd * TAU + q.range(-0.14, 0.14), L = q.range(0.78, 1.12), c = Math.cos(a), s = Math.sin(a), w = 0.027, on = (f, e = 0) => { const d = L * f, k = o * f + e; return [c * d - s * k, up * f + Math.abs(e) * 0.4, s * d + c * k]; }, up = q.range(0.14, 0.34), o = q.range(-0.1, 0.1);
      // the needle is a line from the axis; aU.y widens it towards the viewer in the shader. The fork grows out of that line
      W.tri(on(0.02), on(0.02), on(1), 0.1, 0.1, 1, [0, 1, 0], [w, 1, w, -1, 1, 0]); W.tri(on(0.42), on(0.56), on(0.96, i % 2 ? 0.21 : -0.21), 0.45, 0.55, 1, [0, 1, 0], [0.42, 0, 0.56, 0, 1, 0]);
    }
    return W.done();
  };
  for (let i = 0; i < 9 * 4; i++) r();                     // keeps the planting as it was
  // small opposite leaves, each pair turned by 90 degrees (rotala family).
  // Each half of a leaf is one folded card; its outline and veins are cut in the fragment shader
  const shapeF = (half) => { const F = triBuf(); stalk(F, half);
    const M = high ? 3 : 2; for (const s of [-1, 1]) for (const e of [-1, 1]) for (let i = 0; i < M; i++) { const t0 = i / M, t1 = (i + 1) / M, y = (t) => 0.03 + 0.42 * t - 0.40 * t * t, q = (t, v) => [s * (0.02 + 1.05 * t), y(t) + v * 0.085 * (1 - 0.5 * t), e * v * 0.34], n = (t) => [s * (0.40 * t - 0.15), 1, e * -0.32], A = q(t0, 0), B = q(t1, 0), C = q(t1, 1), D = q(t0, 1), c = (t) => 0.2 + 0.65 * t; F.tri(A, B, C, c(t0), c(t1), c(t1) + 0.08, n((t0 + t1) / 2), [t0, 0, t1, 0, t1, 1]); F.tri(A, C, D, c(t0), c(t1) + 0.08, c(t0) + 0.08, n((t0 + t1) / 2), [t0, 0, t1, 1, t0, 1]); } return F.done(); };
  const spots = { W: [], F: [] }; let place = (key, n, x0, x1, z0, z1, h0, h1) => { for (let i = 0; i < n; i++) { let x, z, tr = 0; do { x = lerp(x0, x1, r()) * hL; z = lerp(z0, z1, r()) * hW; } while (spots[key].some((p) => Math.hypot(p.x - x, p.z - z) < 0.82 * k) && tr++ < 20); spots[key].push({ x, z, h: r.range(h0, h1) * lvl, i: i / n }); } }, m = high ? 1 : 0.55;
  const bush = ctx.bush || 'sides', P0 = place; if (bush === 'left') place = (q, n, a, b, ...o) => P0(q, n, -b, -a, ...o); else if (bush === 'back') place = (q, n, a, b, c, d, ...o) => P0(q, n, a > 0 ? -0.75 : a, a > 0 ? 0.92 : b, a > 0 ? -0.93 : c, a > 0 ? -0.62 : d, ...o);
  if (ctx.beds && ctx.beds.length) { const B = ctx.beds, nb = B.length; B.forEach(([u, w], b) => { const key = b % 2 ? 'F' : 'W', n = Math.max(3, Math.round((key === 'W' ? 40 : 72) * m / Math.max(3, nb / 2))), h0 = lerp(0.98, 0.34, smooth(-0.7, 0.75, w)); for (let i = 0; i < n; i++) { let x, z, tr = 0; do { const a = r() * TAU, q = Math.sqrt(r()) * (1.4 + 0.065 * n) * k; x = clamp(u * hL + Math.cos(a) * q * 1.3, -hL + 0.7, hL - 0.7); z = clamp(w * hW + Math.sin(a) * q, -hW + 0.7, hW - 0.7); } while (spots[key].some((p) => Math.hypot(p.x - x, p.z - z) < 0.72 * k) && tr++ < 16); spots[key].push({ x, z, h: h0 * r.range(0.78, 1.12) * lvl, i: i / n }); } }); } else { place('W', Math.round(27 * m), 0.40, 0.95, -0.94, -0.44, 0.78, 1.12); place('W', Math.round(7 * m), -0.98, -0.87, -0.28, 0.12, 0.45, 0.8); place('W', Math.round(8 * m), -0.64, -0.42, -0.95, -0.78, 0.7, 0.98);
  place('F', Math.round(48 * m), -0.50, 0.26, -0.95, -0.54, 0.50, 0.98); place('F', Math.round(22 * m), 0.66, 0.96, -0.34, 0.06, 0.24, 0.54); place('F', Math.round(9 * m), -0.97, -0.84, -0.1, 0.32, 0.2, 0.4); }
  const nodes = { W: [], F: [] }, pts = [];
  for (const key of ['W', 'F']) {
    const step = key === 'W' ? 0.46 : 0.74;
    for (const s of spots[key]) {
      const y = soilAt(s.x, s.z) - 0.4, lean = r() * TAU, lm = r.range(0.1, 0.75), ph = r() * TAU, sr = r(), rot = r() * TAU, hMax = s.h / 0.94, n = Math.ceil(hMax * 1.42 / step), sc = (key === 'W' ? r.range(1.3, 1.75) : r.range(1.35, 1.95)) * ks;
      for (let i = 1; i <= n; i++) nodes[key].push({ i, a: [s.x, y, s.z, hMax], b: [(i + (r() - 0.5) * 0.24) * step, key === 'W' ? r() * TAU : rot + i * PI / 2 + r.range(-0.2, 0.2), r(), ph], c: [Math.cos(lean) * lm - s.x / hL * 0.25, Math.sin(lean) * lm + 0.25, sc * r.range(0.88, 1.12), sr * 0.98] });
      pts.push({ x: s.x, z: s.z, y, h: hMax, r: sr, lx: Math.cos(lean) * lm - s.x / hL * 0.25, lz: Math.sin(lean) * lm + 0.25, reach: sc, w: key === 'W' ? 1.0 : 0.85 });
    }
  }
  // nodes are sorted by the growth at which they appear, so only the visible part of the list is drawn
  const need = (o) => Math.max((o.b[0] / o.a[3] - 0.10) / 0.84, (o.c[3] - 0.42) / 0.62), meshes = [], grow = [], all = []; let nW = 0;
  const mk = (key, shape, step, thick, deep, tip, tip2, trans) => {
    const N1 = { uNear: { value: new THREE.Vector4(1, 1e6, 2e6, 0) }, uBand: { value: new THREE.Vector4(0, 1, 0, 0) } }, matOf = (near, leaf = '') => patch(new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide, alphaToCoverage: high && key === 'F', ...(leaf ? { defines: { STANDARD: '', AQ_NLIT: '' } } : {}) }), 'stem' + key + near + leaf + high, { vl: near ? (key === 'W' ? 2 : 1) : key === 'W' ? 3 : 4,
      vk: `{ vec3 C = aqGrow(aqLeaf(${deep}, mix(${tip}, ${tip2}, smoothstep(.35, 1., fract(vSk * 13.7))), clamp(vS.x * .42 + vS.z * .62 + vS.w * .12 - .05, 0., 1.), vS.y), vAqW), N = normalize(vNormal), V = normalize(vViewPosition); float E = ${trans};
        if (vSu.x < -2.) { float x = clamp(vSt.w, -.98, .98); N = normalize(normalize((viewMatrix * vec4(vSt.xyz, 0.)).xyz) * x + V * sqrt(1. - x * x) + (viewMatrix * vec4(0., .55, 0., 0.)).xyz); E *= .45 + .75 * (1. - vSt.w * vSt.w); }${leaf ? ' aqNodeFull' : ' aqVertexFull'}(vAqW, N, V, C, E, gl_Position); }`,
      vp: PUSH_V(high) + STEM_VP(key === 'W') + (near ? '' : PLANT_F) + (near ? '#define NEARM\n' + NEAR_V + 'attribute vec3 aO; attribute vec3 aK;' + (key === 'F' ? 'attribute vec3 aM;' : '') : ''), uniforms: near ? { ...PUSH.u, ...NODES.u, ...N1 } : { ...PUSH.u, ...NODES.u }, vt: UPN(key === 'W' ? '.6' : '.38'), vb: STEM_VB, fp: (near ? 'varying float vNm;' : '') + 'varying vec4 vS; varying float vSk; varying vec2 vSu; varying vec4 vSt;' + (near && key === 'F' ? 'vec3 lfG;' : '') + PLANT_F,
      vn: 'nP = ivec2(int(aId + .5) & 127, int(aId + .5) >> 7); vec4 nS = texelFetch(tStem, ivec2(nP.x * 3 + 1, nP.y), 0), nD = texelFetch(tStem, ivec2(nP.x * 3 + 2, nP.y), 0), n0; uvec4 nB = node(0, 0); n0 = vec4(uintBitsToFloat(nB.xyz), unpackHalf2x16(nB.w).x); vec2 n5 = vec2(float(nB.w >> 16 & 511u) / 511., float(nB.w >> 25) / 127.); float ncr = cos(nS.y), nsr = sin(nS.y);\n' + (near ? 'vNm = nearM(uintBitsToFloat(node(1, 2).xyz));' + (key === 'F' ? ' objectNormal = normalize(mix(objectNormal, aM, vNm));' : '') : '') + 'objectNormal = vec3(objectNormal.x * ncr - objectNormal.z * nsr, objectNormal.y, objectNormal.x * nsr + objectNormal.z * ncr);',
      fc: (near ? `{ float sk = fract(vSk * 13.7); diffuseColor.rgb = aqLeaf(${deep}, mix(${tip}, ${tip2}, smoothstep(.35, 1., sk)), clamp(vS.x * .42 + vS.z * .62 + vS.w * .12 - .05, 0., 1.), vS.y); }` : 'diffuseColor.rgb = vec3(1.);') + `
      ${leaf ? 'if (false) {}' : `if (vSu.x < -2.) { float fw = fwidth(vSt.w), near = 1. - smoothstep(.12, .6, fw); float n = texture2D(tAqN, vec2(vSt.w * .05 + vSk * 9., vAqW.y * .10)).g, n2 = texture2D(tAqN, vec2(vSk * 5., vAqW.y * .035)).r, ring = exp(-pow(vSu.y / .045, 2.)); diffuseColor.rgb *= 1. + near * ((n - .5) * .55 + (n2 - .5) * .5 - ring * .30 + .18 * exp(-pow((vSu.y + .10) / .05, 2.))); }`}` + (key === 'W' && near ? `
      else { float x = clamp(vSu.y, -1., 1.); diffuseColor.rgb *= 1. + .10 - .34 * x * x + .22 * (texture2D(tAqN, vec2(clamp(vSu.x, 0., 1.) * .35 + vSk * 7., vS.y)).g - .5); }                                // a round needle` : key === 'W' ? `
      else { float near = 1. - smoothstep(.10, .5, fwidth(vSu.y)); diffuseColor.rgb *= 1. + near * (.20 - .44 * smoothstep(.15, 1., abs(vSu.y) / max(1. - vSu.x, .10))); }                                // a needle: lit ridge, darker flanks` : '') + (key === 'F' ? `if (vSu.x > -.5) { float ed = pow(max(sin(3.1416 * pow(vSu.x * .97 + .015, .78)), 0.), .72) * .88, fw = fwidth(vSu.y); diffuseColor.a = 1. - smoothstep(ed - min(1.2 * fw, .3), ed + .001, vSu.y); if (diffuseColor.a < ${high ? '.04' : '.5'}) discard;
        float near = 1. - smoothstep(.05, .2, fw), rib = 1. - smoothstep(.03, .10, vSu.y), vn = 1. - smoothstep(0., .35, abs(fract(vSu.x * 7. - vSu.y * .9) - .5) * 2.); diffuseColor.rgb *= 1. + near * (.32 * rib + .14 * vn - .16 * smoothstep(.55, 1., vSu.y / max(ed, .05)));${near ? ` float cl = texture2D(tAqN, vSu * vec2(.9, .5) + vS.y * 5.).g, q2 = vSu.x * 28. - vSu.y * 6., k2 = 1. - smoothstep(.12, .34, fwidth(q2)), t2 = fract(q2) - .5, t1 = fract(vSu.x * 7. - vSu.y * .9) - .5, v2 = (1. - smoothstep(0., .5, abs(t2) * 2.)) * k2;
          // relief of ribs, veins and cells: every slope by formula, so that no net of dots appears at the scale of a pixel
          float x1 = clamp(abs(t1) / .175, 0., 1.), x2 = clamp(abs(t2) * 4., 0., 1.), x3 = clamp((vSu.y - .03) / .07, 0., 1.), d1 = -6. * x1 * (1. - x1) / .175 * sign(t1) * .55, d2 = -24. * x2 * (1. - x2) * sign(t2) * .12 * k2, d3 = -6. * x3 * (1. - x3) / .07 * .9;
          vec2 sl = (texture2D(tAqD, vSu * vec2(.9, .5) + vS.y * 5.).xy - .502) * float(textureSize(tAqD, 0).x) * .333 * .5 * vec2(.9, .5); lfG = aqUvSlope(vAqW, vSu, vec2(d1 * 7. + d2 * 28., d1 * -.9 - d2 * 6. + d3) + sl) * (.020 * vNm); lfG *= min(1., 1.2 / (length(lfG) + 1e-6)); diffuseColor.rgb *= 1. + vNm * ((cl - .5) * .34 + v2 * .05); if (!gl_FrontFacing) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.06, 1.15) + .006, vNm);` : ''} }` : '') + (near ? GROW_FC : ''), fn: 'if (vSu.x < -2.) { float x = clamp(vSt.w, -.98, .98); vec3 sd = (viewMatrix * vec4(vSt.xyz, 0.)).xyz; normal = normalize(normalize(sd) * x + normalize(vViewPosition) * sqrt(1. - x * x) + (viewMatrix * vec4(0., .55, 0., 0.)).xyz); } else ' + (near && key === 'W' ? '{ float x = clamp(vSt.w, -.96, .96); vec3 sd = normalize((viewMatrix * vec4(vSt.xyz, 0.)).xyz), cy = normalize(sd * x + normalize(vViewPosition) * sqrt(1. - x * x)); normal = normalize(mix(normalize(vNormal), cy, .62 * vNm)); }' : near ? '{ normal = aqTilt(normalize(vNormal), lfG, 1.); }' : 'normal = normalize(vNormal);'),
      fe: `totalEmissiveRadiance += diffuseColor.rgb * uAq[10].rgb * uAq[1].x * aqLampAt(vAqW) * aqGrid(vAqW).r * (vSu.x < -2. ? ${trans} * (.45 + .75 * (1. - vSt.w * vSt.w)) : ${trans});`,
    });
    const mat = matOf(''), leafMat = matOf('', 'L'), det = high ? key === 'W' ? whorlNear(makeRng, ctx.seed + 9, 13, 0.5) : pairNear(3, 0.5) : null; let dg = null; if (det) { dg = new THREE.BufferGeometry(); for (const [k, v] of [['position', det.p], ['normal', det.n], ['aT', det.t], ['aU', det.u], ['aO', det.o], ['aK', det.k], ...(det.m ? [['aM', det.m]] : [])]) dg.setAttribute(k, v); dg.setIndex(det.idx); }
    const list = nodes[key].map((o) => [need(o), o]).sort((p, q) => p[0] - q[0]); for (const q of list) { q[1].id = all.length; all.push(q[1]); } if (key === 'W') nW = all.length;
    for (const third of [false, true]) {                    // the thinner copy is seen only by the mirrors
      const l = third ? list.filter(([, o]) => (high ? o.i % 2 === 1 : o.i % 8 === 4)) : list, mesh = new THREE.Mesh(stemGeometry(shape(third ? (high ? 1 : 4) : 0.5), l.map((q) => q[1]), l.map((q) => q[1].id)), [mat, leafMat]); mesh.frustumCulled = false; mesh.renderOrder = 101; mesh.userData = { type: 'plant', id: 'stems' }; if (dg && !third) mesh.userData.near = { geo: dg, mat: matOf('N'), u: N1, lo: 55, hi: 110, cap: 300 }; mesh.layers.set(third ? 1 : 0); meshes.push(mesh);
      const gs = l.map((q) => q[0]); grow.push((g) => { let a = 0, b = gs.length; while (a < b) { const m = (a + b) >> 1; gs[m] < g + 0.002 ? (a = m + 1) : (b = m); } mesh.geometry.instanceCount = a; });
    }
  };
  mk('W', shapeW, 0.46, 0.060, 'vec3(.012, .034, .010)', 'vec3(.105, .205, .045)', 'vec3(.165, .225, .050)', '.16'); mk('F', shapeF, 0.74, 0.070, 'vec3(.026, .050, .011)', 'vec3(.190, .235, .050)', 'vec3(.330, .240, .095)', '.36');
  setNodes(all, nW, high); return { meshes, pts, grow: (g) => grow.forEach((f) => f(g)) };
}

function buildAnubias(ctx) {
  const { wood, hL, hW, k, soilAt, groundAt, high } = ctx, r = makeRng(ctx.seed + 21), nu = 6, nv = 9, p = [], uv = [], idx = [], n = [];
  // leaf: petiole from the origin, then a broad glossy blade that arches over
  const arch = (t) => [0.98 + 1.5 * Math.sin(t * 1.12) / 1.12 * 0.98, 0.86 + 0.42 * t - 0.62 * t * t];     // distance from the rhizome, height
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const t = j / nv, a = i / nu * 2 - 1, w = 0.57 * Math.pow(Math.sin(PI * Math.pow(t * 0.985 + 0.010, 0.80)), 0.62), [d, y] = arch(t); p.push(d - 0.16 * Math.abs(a) * (1 - t) * (1 - t), y + Math.abs(a) * w * 0.26 - a * a * w * 0.12 + 0.02 * Math.sin(t * 19 + a * 2) * Math.abs(a), a * w); uv.push(a * 0.5 + 0.5, t); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const o = p.length / 3, ps = 5; for (let j = 0; j <= ps; j++) for (let i = 0; i <= 4; i++) { const t = j / ps, a = i / 4 * TAU, R = 0.042 - 0.012 * t, x = Math.pow(t, 1.35) * 1.0, y = 0.86 * Math.pow(t, 0.8); p.push(x + Math.cos(a) * R, y, Math.sin(a) * R); uv.push(0.5, -1); }
  for (let j = 0; j < ps; j++) for (let i = 0; i < 4; i++) { const a = o + j * 5 + i, b = a + 5; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const targets = [[-0.13, 0.30, 4.6, 12, 1.42], [0.34, 0.46, 2.2, 10, 1.12], [-0.52, 0.42, 1.8, 9, 1.0], [0.06, 0.12, 8.4, 7, 0.95]], leaves = [];
  targets.forEach(([u, w, y, cnt, sc], q) => {
    const c = V3(u * hL, 0, w * hW); let s = null; c.y = soilAt(c.x, c.z) + y * k * 0.8;
    if (ctx.decor && !wood) { s = ctx.decor.ledge(c, 9 * k * k); if (!s) for (let g = 0; g < 14 && ctx.decor.near(c.x, soilAt(c.x, c.z) + 0.6, c.z) < 1.1 * k; g++) { c.x = clamp(c.x + 1.9 * k * Math.cos(g * 2.4), -hL + 2, hL - 2); c.z = clamp(c.z + 1.2 * k * Math.sin(g * 2.4) + 0.3, -hW * 0.6, hW - 2); } }
    if (wood) { let b = 1e9; for (const o of wood.samples) if (o.n.y > 0.45) { const d = o.p.distanceToSquared(c); if (d < b) { b = d; s = o; } } }
    const p0 = s ? s.p.clone() : V3(c.x, groundAt(c.x, c.z), c.z), a0 = r() * TAU;
    for (let i = 0; i < cnt; i++) { const t = i / cnt, a = a0 + i * 2.4, tilt = lerp(0.42, -0.12, t) + r.gauss() * 0.16, rh = (i - cnt / 2) * 0.16; leaves.push({ p: p0.clone().add(V3(Math.cos(a0) * rh, 0.1, Math.sin(a0) * rh)), a, tilt, s: lerp(1.75, 1.05, t * t) * sc * k * r.range(0.88, 1.12), g: 0.02 + (i / cnt) * 1.15 * (q < 3 ? 0.85 : 1) + (q === 3 ? 0.35 : 0), t }); }
  });
  const inst = new THREE.InstancedMesh(g, null, leaves.length), aI = instAttr(leaves.length, 4), m = new THREE.Matrix4(), e = new THREE.Euler(), qn = new THREE.Quaternion(), tips = [];
  leaves.forEach((l, i) => { qn.setFromEuler(e.set(0, -l.a, -l.tilt, 'YXZ')); m.compose(l.p, qn, V3(l.s, l.s, l.s)); inst.setMatrixAt(i, m); aI.setXYZW(i, l.g, r(), l.t, r() * TAU); const v = V3(1.75, 1.02, 0).applyMatrix4(m); tips.push({ p: v, n: V3(0, 1, 0), g: l.g, s: l.s, m: m.clone() }); });
  g.setAttribute('aI', aI);
  inst.material = patch(new THREE.MeshStandardMaterial({ roughness: 0.4, side: THREE.DoubleSide, envMapIntensity: 1.6 }), 'anubias' + high, {
    uniforms: PUSH.u, vp: 'attribute vec4 aI; varying vec4 vL; varying vec2 vLu;' + PLANT_V + PART_V + PUSH_V(high), vb: 'float ag = uAq[12].w; float as = smoothstep(aI.x - .02, aI.x + .25, ag) * (.72 + .24 * min(ag, 1.5)) * step(aI.y, .2 + uAq[13].x * 1.3); as *= min(aqPart(instanceMatrix[3].xyz), aqPart((instanceMatrix * vec4(1.7, 1.05, 0., 1.)).xyz)); transformed *= as; vL = aI; vLu = uv;',
    vw: 'w += aqSway(w, uAq[1].y * .8 + aI.w * .3) * length(position.xy) * .07; w += aqPush(w, 1.) * smoothstep(.1, 1.7, length(position.xy)) * .8;', fp: 'varying vec4 vL; varying vec2 vLu; float anH;' + PLANT_F,
    fc: /* glsl */`{ float a = abs(vLu.x - .5) * 2., t = vLu.y; float pet = step(t, -.0001);
      float mid = 1. - smoothstep(.02, .075, a), vn = abs(fract(t * 8. - a * 1.9) - .5) * 2., v2 = abs(fract(t * 32. - a * 7.6) - .5) * 2.; float rib = max(mid, (1. - smoothstep(0., .22, vn)) * .5);
      float n = texture2D(tAqN, vLu * .6 + vL.y).r; anH = (rib * -.7 + (1. - smoothstep(0., .9, v2)) * -.05 + n * .4) * (1. - pet);
      vec3 c = aqLeaf(vec3(.022, .072, .015), vec3(.115, .235, .036), clamp(vL.z * vL.z * .9 + rib * .28 + (n - .5) * .3, 0., 1.), vL.y);
      c = mix(c, vec3(.13, .19, .05), pet); if (!gl_FrontFacing) c = c * 1.25 + vec3(.01, .02, .0); diffuseColor.rgb = c; }` + GROW_FC,
    fn: 'normal = aqBump(-vViewPosition, normal, anH, .035);',
    fe: 'totalEmissiveRadiance += diffuseColor.rgb * uAq[10].rgb * uAq[1].x * aqLampAt(vAqW) * aqGrid(vAqW).r * (gl_FrontFacing ? .05 : .5);',
  });
  inst.frustumCulled = false; inst.renderOrder = 99; inst.userData = { type: 'plant', id: 'anubias' };
  return { mesh: inst, tips };
}

// Amazon frogbit: round floating leaves in rosettes and long feathery roots
function buildFloats(ctx) {
  const { hL, hW, k, high } = ctx, r = makeRng(ctx.seed + 33), N = Math.round((high ? 40 : 24) * Math.min(1.7, hL * hW / 256)), ros = [];
  let guard = 0; while (ros.length < N && guard++ < 4000) { const x = r.range(-0.94, 0.94) * hL, z = r.range(-0.9, 0.9) * hW, d = Math.min(...ros.map((o) => Math.hypot(o.x - x, o.z - z)), 99); if (d > lerp(3.3, 1.7, guard / 4000) * k && Math.hypot(x - ctx.bub.x, z - ctx.bub.z) > 3.2 * k) ros.push({ x, z }); }
  ros.sort((a, b) => (a.x / hL * 0.8 + a.z / hW * 0.25 + (hash3(Math.round(a.x * 9), Math.round(a.z * 9), 1) - 0.5) * 1.3) - (b.x / hL * 0.8 + b.z / hW * 0.25 + (hash3(Math.round(b.x * 9), Math.round(b.z * 9), 1) - 0.5) * 1.3)).reverse();
  ros.forEach((o, i) => { o.root = 0; o.g = 0.03 + Math.pow(i / ros.length, 0.9) * 1.32; o.s = r.range(0.8, 1.25) * k; o.a = r() * TAU; o.ph = r() * TAU; });
  const seg = 12, p = [0, 0.02, 0], uv = [0, 0], idx = []; for (let ring = 1; ring <= 2; ring++) for (let i = 0; i <= seg; i++) { const a = -PI + 0.16 * ring / 2 + i / seg * (TAU - 0.32 * ring / 2), q = ring / 2, R = q * (1 + 0.06 * Math.cos(a * 2)); p.push(Math.cos(a) * R, 0.02 + 0.09 * Math.sin(q * PI) - 0.02 * q, Math.sin(a) * R * 0.94); uv.push(Math.cos(a) * q, Math.sin(a) * q); }
  for (let i = 0; i < seg; i++) idx.push(0, 2 + i, 1 + i); for (let ring = 0; ring < 1; ring++) for (let i = 0; i < seg; i++) { const a = 1 + ring * (seg + 1) + i, b = a + seg + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  { const n = p.length / 3; p.push(0, 0, -0.055, 0, 0, 0.055, -0.5, -0.02, 0.06, -0.5, -0.02, -0.06); uv.push(4, 0, 4, 0, 5, 1, 5, -1); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); }          // petiole: its far end (uv.x = 5) is moved to the middle of the rosette in the shader
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const L = []; for (const o of ros) { const n = 4 + Math.floor(r() * 4); for (let i = 0; i < n; i++) L.push({ o, a: o.a + i * 2.399, d: (0.35 + 0.95 * Math.sqrt((i + 0.6) / n)) * o.s, s: lerp(0.62, 1.0, r()) * o.s * (i === 0 ? 0.6 : 1), i: i / n }); }
  const leaves = new THREE.InstancedMesh(g, null, L.length), aI = instAttr(L.length, 4), aB = instAttr(L.length, 3), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  L.forEach((l, i) => { m.compose(V3(Math.cos(l.a) * l.d, 0.05 + 0.05 * r() + 0.10 * (1 - l.i), Math.sin(l.a) * l.d), q.setFromEuler(e.set(r.gauss() * 0.18, -l.a, 0.12 + r.gauss() * 0.14)), V3(l.s, l.s, l.s)); leaves.setMatrixAt(i, m); aI.setXYZW(i, l.o.g, r(), l.i, l.o.ph); aB.setXYZ(i, l.o.x, 0, l.o.z); });
  g.setAttribute('aI', aI); g.setAttribute('aB', aB);
  const drift = 'float fg = uAq[12].z, fs = smoothstep(aI.x - .02, aI.x + .2, fg) * (.62 + .30 * min(fg, 1.4)) * step(.003, fg);', mv = 'vec3 dr = vec3(sin(uAq[1].y * .11 + aI.w), sin(uAq[1].y * 1.1 + aI.w * 3.) * .04 * (1. + uAq[15].w), cos(uAq[1].y * .09 + aI.w * 1.7)) * vec3(.35, 1., .3); if (uAq[25].z > 0.) { vec2 fb = FB - uAq[25].xy; float fl = length(fb) + .01; dr.xz += fb / fl * max(uAq[25].z + 2.1 - fl, 0.); }';
  leaves.material = patch(new THREE.MeshStandardMaterial({ roughness: 0.42, side: THREE.DoubleSide }), 'floatleaf' + high, {
    uniforms: PUSH.u, vp: 'attribute vec4 aI; attribute vec3 aB; varying vec4 vL; varying vec2 vLu;' + PUSH_V(high), vb: drift + 'transformed *= fs * step(aI.y, .25 + uAq[13].x * 1.2); vL = aI; vLu = uv;', vw: mv.replace('FB', 'aB.xz') + 'if (uv.x > 4.5) { vec2 ax = normalize(instanceMatrix[3].xz + .001); w = mix(instanceMatrix[3].xyz, vec3(-ax.y * uv.y * .05, .0, ax.x * uv.y * .05), step(aI.y, .25 + uAq[13].x * 1.2)); } w = w * fs + aB + dr; w.y += uAq[0].z; { vec3 pu = aqPush(aB + vec3(dr.x, uAq[0].z, dr.z), 1.); w.xz += pu.xz * .8; }',
    fp: 'varying vec4 vL; varying vec2 vLu; float flH;' + PLANT_F,
    fc: /* glsl */`{ float a = atan(vLu.y, vLu.x), rr = length(vLu); float v = 1. - smoothstep(0., .22, abs(sin(a * 4.5)) * rr * 1.2 + .04); flH = v * rr;
      float n = texture2D(tAqN, vLu * .4 + vL.y).r; vec3 c = aqLeaf(vec3(.060, .145, .022), vec3(.205, .345, .060), clamp(.35 + (n - .4) * .8 + v * .25 - vL.z * .2, 0., 1.), vL.y); if (!gl_FrontFacing) c = c * .75 + vec3(.02, .03, .012); if (vLu.x > 2.) { c = aqLeaf(vec3(.09, .15, .04), vec3(.17, .24, .07), .6, vL.y); flH = 0.; } diffuseColor.rgb = c; }`,
    fn: 'if (vLu.x < 2.) normal = aqBump(-vViewPosition, normal, flH, .03);',
    fe: 'totalEmissiveRadiance += diffuseColor.rgb * uAq[10].rgb * uAq[1].x * (gl_FrontFacing ? .08 : .85);',
  });
  leaves.frustumCulled = false; leaves.userData = { type: 'plant', id: 'floats' };
  // roots: ribbons that face the viewer, hairs are drawn in the fragment shader
  const R = []; for (const o of ros) { const n = high ? 8 : 5; for (let i = 0; i < n; i++) R.push({ o, x: r.gauss() * 0.45 * o.s, z: r.gauss() * 0.45 * o.s, l: r.range(3.2, 8.5) * k * (0.7 + 0.5 * o.s), w: r.range(0.16, 0.30), s: r() * 40 }); for (const q of R.slice(-n)) o.root = Math.max(o.root, q.l); }
  const rp = [], ri = [], rs = 9; for (let i = 0; i <= rs; i++) for (const s of [-1, 1]) rp.push(s, i / rs, 0); for (let i = 0; i < rs; i++) { const a = i * 2; ri.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const rg = new THREE.InstancedBufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri); const r0 = instAttr(R.length, 4), r1 = instAttr(R.length, 4); R.forEach((o, i) => { r0.setXYZW(i, o.o.x + o.x, o.o.z + o.z, o.l, o.w); r1.setXYZW(i, o.o.g, o.s, r(), o.o.ph); }); rg.setAttribute('aR', r0); rg.setAttribute('aI', r1); rg.instanceCount = R.length;
  const roots = new THREE.Mesh(rg, aqShader({
    uniforms: PUSH.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vs: `attribute vec4 aR; attribute vec4 aI; varying vec3 vR; ${PLANT_V}${PUSH_V(high)}
      void main(){ ${drift} ${mv.replace('FB', 'aR.xy')} float t = position.y, len = aR.z * fs * (.35 + .75 * min(fg, 1.2)); vec3 w = vec3(aR.x, uAq[0].z - t * len, aR.y) + dr * vec3(1., 1., 1.);
      w += aqSway(w, uAq[1].y + aI.w) * t * t * 2.2; w.x += sin(t * 5. + aI.y) * .22 * t; w.z += cos(t * 4. + aI.y * 2.) * .2 * t; { vec3 pu = aqPush(vec3(aR.x, uAq[0].z, aR.y) + dr, 1.); w.xz += pu.xz * .8; } w += aqPush(w, -1.) * smoothstep(0., .35, t);
      vec3 rt = normalize(vec3(uAq[5].x, 0., uAq[7].x)); w += rt * position.x * aR.w * (1. - .55 * t) * step(.01, fs); vW = w; vUv = vec2(position.x, t * len); vR = vec3(aI.yz, t); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
    fs: `varying vec3 vR; void main(){ float x = vUv.x, core = 1. - smoothstep(.08, .26, abs(x)); float h = texture2D(tAqN, vec2(x * .035 + vR.x * .13, vUv.y * .42 - abs(x) * .10 + vR.x)).g;
      float hair = smoothstep(.50, .66, h) * (1. - smoothstep(.35, 1., abs(x))); float a = max(core * .85, hair * .62) * (1. - .55 * vR.z); if (a < .02) discard;
      vec3 L = uAq[10].rgb * uAq[1].x * aqLampAt(vW) * mix(.3, 1., aqGrid(vW).r) + uAq[9].rgb; vec3 c = mix(vec3(.20, .21, .10), vec3(.33, .24, .14), vR.z) * mix(.75, 1.25, core * vR.y + .3) * L * .8;
      gl_FragColor = vec4(aqWaterK(c, vW, 1.), a); ${OUT} }`,
  }));
  roots.frustumCulled = false; roots.renderOrder = 3; roots.userData = { type: 'plant', id: 'floats' };
  return { leaves, roots, ros };
}

// ============================================================ 5. glass box, water surface, bubbles, particles

const GT = 0.5;                                           // glass thickness, cm
const RIPPLE = /* glsl */`
vec2 aqRip(vec2 p){                                       // slope of the water surface
  float t = uAq[1].y; vec2 g = (texture2D(tAqN, p * .013 + vec2(t * .011, t * .008)).rg + texture2D(tAqN, p * .024 - vec2(t * .009, -t * .012)).gr - 1.) * (.13 + .4 * uAq[15].w);
  vec2 d = p - uAq[16].xy; float r = length(d) + .01; g += d / r * sin(r * 3. - t * 8.5) * exp(-r * .17) * .17 * uAq[16].z;
  for (int i = 0; i < 4; i++) { vec4 q = uAq[20 + i]; float a = t - q.z; if (q.w > 0. && a > 0. && a < 5.) { d = p - q.xy; r = length(d) + .01; float f = r - a * 10.; g += d / r * sin(f * 2.3) * exp(-f * f * .09) * exp(-a * 1.0) * q.w; } }
  return g * (1. - .75 * uAq[19].w);
}
`;

// small off-screen camera that sees the tank reflected in one plane
class Mirror {
  constructor(size) {
    this.rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: true, generateMipmaps: false });
    this.cam = new THREE.PerspectiveCamera(40, 1, 1, 600); this.cam.layers.set(1); this.mtx = new THREE.Matrix4(); this.centre = V3(); this.n = V3(); this.w = 1; this.h = 1;
    this.v = V3(); this.t = V3();
  }
  set(cx, cy, cz, nx, ny, nz, w, h) { this.centre.set(cx, cy, cz); this.n.set(nx, ny, nz); this.w = w; this.h = h; return this; }
  aim(eye) {                                              // false when the viewer is behind the mirror
    const d = this.v.copy(eye).sub(this.centre).dot(this.n); if (d < 0.4) return false;
    const c = this.cam; c.position.copy(eye).addScaledVector(this.n, -2 * d); c.up.set(0, Math.abs(this.n.y) > 0.5 ? 0 : 1, Math.abs(this.n.y) > 0.5 ? 1 : 0); c.lookAt(this.centre);
    const dist = c.position.distanceTo(this.centre), rad = Math.hypot(this.w, this.h) / 2; c.near = Math.max(0.5, d * 0.6); c.fov = Math.min(100, 2 * Math.atan(rad * 1.06 / dist) * 180 / PI); c.aspect = 1; c.updateProjectionMatrix(); c.updateMatrixWorld();
    this.mtx.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse); return true;
  }
  dispose() { this.rt.dispose(); }
}

// A side pane as a mirror. The mirrored eye looks straight through the pane and its frustum is cut to the piece of the pane
// that is on the screen, so one texel is about one pixel, whatever the angle.
class PaneMirror {
  constructor(w, h, samples, k = 1) {
    this.rt = new THREE.WebGLRenderTarget(64, 128, { type: THREE.HalfFloatType, depthBuffer: true, resolveDepthBuffer: false, generateMipmaps: false, samples }); this.k = k; this.big = [w, h]; this.rest = 0;
    this.cam = new THREE.PerspectiveCamera(40, 1, 1, 600); this.cam.layers.set(1); this.mtx = new THREE.Matrix4(); this.lim = new THREE.Vector4(0, 0, 1, 1); this.vp = new THREE.Matrix4(); this.sx = 1;
    this.a = []; this.b = [];
  }
  set(sx, hL, hW, H) { this.sx = sx; this.hL = hL; this.hW = hW; this.H = H; return this; }
  // what is left of the pane inside the camera's frustum: [z, y, clip x, y, w]
  cut(camera) {
    const e = this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, x = this.sx * this.hL; let P = this.a, Q = this.b; P.length = 0;
    for (const [z, y] of [[this.hW, 0], [-this.hW, 0], [-this.hW, this.H], [this.hW, this.H]]) P.push([z, y, e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[3] * x + e[7] * y + e[11] * z + e[15]]);
    for (let k = 0; k < 5; k++) {
      const f = (v) => (k === 0 ? v[4] - 0.5 : k === 1 ? v[4] + v[2] : k === 2 ? v[4] - v[2] : k === 3 ? v[4] + v[3] : v[4] - v[3]); Q.length = 0;
      for (let i = 0; i < P.length; i++) { const u = P[i], v = P[(i + 1) % P.length], fu = f(u), fv = f(v); if (fu >= 0) Q.push(u); if (fu >= 0 !== fv >= 0) { const t = fu / (fu - fv); Q.push(u.map((q, j) => q + (v[j] - q) * t)); } }
      [P, Q] = [Q, P]; if (P.length < 3) return null;
    }
    return P;
  }
  // is the pane in the frame, and is it only a strip there
  seen(camera, sw, sh) { if (this.hL - this.sx * camera.position.x < 0.4) return false; const P = this.cut(camera); if (!P) return false; let x0 = 1e9, x1 = -1e9; for (const q of P) { const X = q[2] / q[4]; x0 = Math.min(x0, X); x1 = Math.max(x1, X); } const w = (x1 - x0) * sw / 2; this.thin = w < sw * 0.07; return w >= 1.5; }
  // called just before the picture is painted: size, matrix and picture always belong together
  aim(camera, sw, sh) {                                   // false: not seen, nothing to draw
    const E = camera.position, d = this.hL - this.sx * E.x; if (d < 0.4) return false; const P = this.cut(camera); if (!P) return false;
    let z0 = 1e9, z1 = -1e9, y0 = 1e9, y1 = -1e9, x0 = 1e9, x1 = -1e9, v0 = 1e9, v1 = -1e9, den = 0;
    for (const q of P) { z0 = Math.min(z0, q[0]); z1 = Math.max(z1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); const X = q[2] / q[4], Y = q[3] / q[4]; x0 = Math.min(x0, X); x1 = Math.max(x1, X); v0 = Math.min(v0, Y); v1 = Math.max(v1, Y); den = Math.max(den, 1 / q[4]); }
    const wpx = (x1 - x0) * sw / 2, hpx = Math.max((v1 - v0) * sh / 2, 1); if (wpx < 1.5) return false;
    const pz = (z1 - z0) * 0.02 + 0.05, py = (y1 - y0) * 0.02 + 0.05; z0 -= pz; z1 += pz; y0 -= py; y1 += py;
    const step = (v, m) => Math.min(m, Math.max(48, Math.ceil(v * this.k / 16) * 16)), [mw, mh] = this.big, w = step(wpx * 1.5, mw), h = step(hpx * 1.04, mh);
    { const a = Math.min(mw, Math.ceil(w / 64) * 64), b = Math.min(mh, Math.ceil(h / 128) * 128), { width: A, height: B } = this.rt; if (w > A || h > B) { this.rt.setSize(Math.max(a, A), Math.max(b, B)); this.rest = 0; } else if (a * b < A * B * 0.6) { if (++this.rest > 40) { this.rt.setSize(a, b); this.rest = 0; } } else this.rest = 0; }      // the picture is only as big as the piece of the pane that is seen: empty corners cost memory traffic too
    const W = this.rt.width, H = this.rt.height; this.rt.viewport.set(0, 0, w, h); this.w = w; this.h = h;
    const c = this.cam, s = this.sx, near = Math.max(0.3, d * 0.985), q = near / d, r = [-s * (z0 - E.z), -s * (z1 - E.z)], l = Math.min(...r), R = Math.max(...r), b = y0 - E.y, t = y1 - E.y;
    c.position.set(s * 2 * this.hL - E.x, E.y, E.z); c.up.set(0, 1, 0); c.lookAt(c.position.x - s, E.y, E.z); c.near = near; c.updateMatrixWorld();
    c.projectionMatrix.makePerspective(l * q, R * q, t * q, b * q, near, c.far, c.coordinateSystem); c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const ku = w / W / (R - l), kv = h / H / (t - b); this.mtx.set(0, 0, -s * ku, (s * E.z - l) * ku, 0, kv, 0, (-E.y - b) * kv, 0, 0, 0, 0, 0, 0, 0, 1);
    this.lim.set(0.5 / W, 0.5 / H, (w - 0.5) / W, (h - 0.5) / H); return true;
  }
  dispose() { this.rt.dispose(); }
}

const quad = (a, b, c, d, o, uvs = [0, 0, 1, 0, 1, 1, 0, 1]) => { const i = o.p.length / 3; o.p.push(...a, ...b, ...c, ...d); o.uv.push(...uvs); o.i.push(i, i + 1, i + 2, i, i + 2, i + 3); };
const quadGeo = (o) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(o.uv, 2)); if (o.k) g.setAttribute('aK', new THREE.Float32BufferAttribute(o.k, 4)); g.setIndex(o.i); return g; };

const BG = { value: new THREE.Vector4(0, 0, 0, 0) }, BGS = { none: [0, 0, 0, 0], black: [0.004, 0.005, 0.006, 1], mat: [0.40, 0.42, 0.42, 1], blue: [0.012, 0.075, 0.15, 2], green: [0.020, 0.070, 0.035, 2] };
function buildGlass(ctx, shared) {
  const { hL, hW, H, L, W } = ctx, grp = new THREE.Group(), out = { grp };
  // --- inner faces of the back and side panes. They are opaque and show either the blurred room or a mirror image
  const paneFS = /* glsl */`
    varying vec3 vF; uniform sampler2D tMir, tRoom; uniform mat4 uMir; uniform vec4 uLim; uniform float uKind; uniform vec4 uBg;
    void main(){
      vec3 p = vW, rv = normalize(p - uAq[8].xyz); float wet = aqWet(p), lamp = uAq[1].x; vec2 scr = gl_FragCoord.xy / uAq[11].xy;
      vec3 room = uAq[4].rgb * .5 + vec3(.004);
      if (uAq[11].w > .5) room = texture2D(tRoom, mix(uAq[18].xy, scr, mix(.985, .90, wet))).rgb;
      else if (uKind < .5) { vec2 k = uAq[18].xy; room = (texture2D(tRoom, k + vec2(-.10, .04)).rgb + texture2D(tRoom, k + vec2(.10, .04)).rgb + texture2D(tRoom, k + vec2(-.05, -.05)).rgb + texture2D(tRoom, k + vec2(.05, .10)).rgb) * .25; }   // seen in a mirror: the same wall behind the film
      vec3 lampL = uAq[10].rgb * lamp * aqLampAt(p); vec3 col; float e; vec2 ac;
      if (uKind < .5) {                                    // back pane with a smoky film on the outside
                col = room * vec3(.40, .41, .405) + vF;
        if (uBg.w > .01) { float gy = clamp(p.y / uAq[0].w, 0., 1.); vec3 film = uBg.rgb * mix(1., uBg.w > 1.5 ? 2.6 : 1.25, gy * gy) * (lampL * (.30 + .55 * gy) + uAq[9].rgb + uAq[17].rgb * .10) + vF * mix(.08, .5, smoothstep(.02, .2, uBg.r + uBg.g + uBg.b)); col = mix(col, film, .995); }
        e = min(uAq[0].x - abs(p.x), min(p.y, uAq[0].w - p.y)); ac = p.xy;
      } else {
        vec3 mir = uAq[11].w > .5 ? texture2D(tMir, clamp((uMir * vec4(p, 1.)).xy, uLim.xy, uLim.zw)).rgb : uAq[3].rgb * lampL * .3;
        float c = abs(rv.x), f = clamp((.04 + .96 * pow(1. - c, 5.)) * 1.7, 0., .9);
        col = mix(room * vec3(.84, .93, .90), mir, mix(f, .93, wet)); col += lampL * .006;
        e = min(uAq[0].y - abs(p.z), min(p.y, uAq[0].w - p.y)); ac = p.zy + 50.;
      }
      float al = aqAlgae(ac, e) * wet; vec3 aL = vec3(.066, .084, .017) * (lampL * aqGrid(p).r * 1.1 + uAq[9].rgb); col = mix(col, aL, clamp(al * 1.05, 0., .94));
      float wl = p.y - uAq[0].z; col += (lampL * .5 + uAq[9].rgb * .4) * exp(-wl * wl * 60.) * .5 * step(.02, uAq[0].z);     // wet line
      gl_FragColor = vec4(aqWater(col, p), 1.); ${OUT}
    }`;
  const pane = (kind, mir, a, b, c, d) => {
    const o = { p: [], uv: [], i: [] }, n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 2.5), m_ = Math.ceil(H / 2.5) + 8, at_ = (i, j) => a.map((q, k) => q + (b[k] - q) * i / n + (d[k] - q) * j / m_); for (let j = 0; j < m_; j++) for (let i = 0; i < n; i++) quad(at_(i, j), at_(i + 1, j), at_(i + 1, j + 1), at_(i, j + 1), o, [0, j, 0, j, 0, j + 1, 0, j + 1]);      // a grid: light and water are found at its corners
    const m = new THREE.Mesh(quadGeo(o), aqShader({ vl: 1, fs: paneFS, vs: `varying vec3 vF; void main(){ vUv = uv; vec3 w = position;
      { float A = ${(m_ - 11).toFixed(1)}, l = clamp(uAq[0].z, .01, uAq[0].w), b = max(l - 6., 0.), j = uv.y; w.y = j <= A ? b * j / A : j <= A + 8. ? mix(b, l, (j - A) / 8.) : mix(l, uAq[0].w, (j - A - 8.) / 3.); }      // rows stand close under the water line, where a ray's way through water changes fastest
      vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); vF = aqFilm(w); }`, uniforms: { tMir: { value: mir ? mir.rt.texture : null }, uMir: { value: mir ? mir.mtx : new THREE.Matrix4() }, uLim: { value: mir ? mir.lim : new THREE.Vector4(0, 0, 1, 1) }, tRoom: shared.tRoom, uKind: { value: kind }, uBg: BG } }));
    m.userData = { type: 'glass' }; m.renderOrder = 800; grp.add(m); return m;
  };
  out.back = pane(0, null, [-hL, 0, -hW], [hL, 0, -hW], [hL, H, -hW], [-hL, H, -hW]); out.back.layers.enable(1);
  out.left = pane(1, shared.mirL, [-hL, 0, hW], [-hL, 0, -hW], [-hL, H, -hW], [-hL, H, hW]); out.right = pane(1, shared.mirR, [hL, 0, -hW], [hL, 0, hW], [hL, H, hW], [hL, H, -hW]);
  // --- floor glass, seen when there is no soil
  const fl = { p: [], uv: [], i: [] }; quad([-hL, 0.01, hW], [hL, 0.01, hW], [hL, 0.01, -hW], [-hL, 0.01, -hW], fl);
  out.floor = new THREE.Mesh(quadGeo(fl), aqShader({ vs: VS_PLAIN, fs: `void main(){ vec3 p = vW, L = uAq[10].rgb * uAq[1].x * aqLampAt(p) * aqGrid(p).r; vec3 c = vec3(.030, .036, .038) * (L * aqCaustic(p) + uAq[9].rgb * 1.5 + uAq[17].rgb * .25);
    float e = min(uAq[0].x - abs(p.x), uAq[0].y - abs(p.z)); c += (L * .10 + uAq[17].rgb * .08) * (1. - smoothstep(0., .5, e)) * vec3(.6, 1., .9); { vec3 rv = normalize(p - uAq[8].xyz); float f = .04 + .5 * pow(1. - abs(rv.y), 5.); c += uAq[17].rgb * f * vec3(.75, .62, .52) * (1. - aqWet(p) * .8) * (.6 + .7 * smoothstep(.3, -.9, p.x / uAq[0].x)); } gl_FragColor = vec4(aqWater(c, p), 1.); ${OUT} }` }));
  out.floor.userData = { type: 'glass' }; out.floor.renderOrder = 790; out.floor.layers.enable(1); grp.add(out.floor);

  // --- cut edges of the glass: they pipe light and look like bright green-blue bars. aK = (across, along cm, brightness, kind)
  const E = { p: [], uv: [], i: [], k: [] }, T = GT, X = hL + T, Z = hW + T;
  const edge = (a, b, c, d, len, k = 0) => { quad(a, b, c, d, E); E.k.push(0, 0, len, k, 1, 0, len, k, 1, 1, len, k, 0, 1, len, k); };
  edge([hL, 0, Z], [X, 0, Z], [X, H, Z], [hL, H, Z], H); edge([-X, 0, Z], [-hL, 0, Z], [-hL, H, Z], [-X, H, Z], H, 1);        // ends of the side panes behind the front glass
  edge([X, 0, Z], [X, 0, hW], [X, H, hW], [X, H, Z], H, 2); edge([-X, 0, hW], [-X, 0, Z], [-X, H, Z], [-X, H, hW], H, 2);       // ends of the front pane
  edge([X, 0, -hW], [X, 0, -Z], [X, H, -Z], [X, H, -hW], H, 2); edge([-X, 0, -Z], [-X, 0, -hW], [-X, H, -hW], [-X, H, -Z], H, 2);
  const hz = (y) => { edge([-X, y, Z], [-X, y, hW], [X, y, hW], [X, y, Z], L, 3); edge([-X, y, -hW], [-X, y, -Z], [X, y, -Z], [X, y, -hW], L, 3); edge([-hL, y, hW], [-hL, y, -hW], [-X, y, -hW], [-X, y, hW], W, 3); edge([X, y, hW], [X, y, -hW], [hL, y, -hW], [hL, y, hW], W, 3); };
  hz(H);
  edge([-X, -T, Z], [-X, 0, Z], [X, 0, Z], [X, -T, Z], L, 4);                                                                 // floor pane, front
  edge([X, -T, Z], [X, 0, Z], [X, 0, -Z], [X, -T, -Z], W, 4); edge([-X, -T, -Z], [-X, 0, -Z], [-X, 0, Z], [-X, -T, Z], W, 4);
  out.edges = new THREE.Mesh(quadGeo(E), aqShader({
    side: THREE.DoubleSide,
    vs: 'attribute vec4 aK; varying vec4 vK; void main(){ vUv = uv; vK = aK; vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); ' + KEEP_NEAR + ' }',
    fs: /* glsl */`varying vec4 vK; void main(){
      vec3 p = vW; float a = vK.x, s = vK.w > 2.5 ? p.x + p.z * 1.3 : p.y, lamp = uAq[1].x;
      float n = texture2D(tAqN, vec2(a * .035 + p.x * .01, s * .006)).g, n2 = texture2D(tAqN, vec2(a * .12, s * .021 + .3)).r;
      float guide = exp(-(uAq[0].w - p.y) * .035), prof = .28 + .9 * exp(-pow((a - .18) * 9., 2.)) + .75 * exp(-pow((a - .82) * 11., 2.)) + .5 * exp(-pow((a - (.35 + .3 * n)) * 16., 2.));
      vec3 tint = mix(vec3(.045, .125, .100), vec3(.40, .60, .52), clamp(prof * .50 + (n - .5) * .7, 0., 1.));
      vec3 L = uAq[10].rgb * lamp * (vK.w > 2.5 && vK.w < 3.5 ? .85 : .16 + .55 * guide) + uAq[17].rgb * .62 + uAq[14].rgb * uAq[14].w * .4 + vec3(.004, .005, .006);
      gl_FragColor = vec4(tint * L * prof * (.7 + .6 * n2), 1.); ${OUT} }`,
  })); out.edges.userData = { type: 'glass' }; grp.add(out.edges);

  // --- black silicone in the corners, with a hand-smoothed, slightly uneven border
  const SG = new Geo(), sil = (x, z, sx, sz) => { const n = 40, p = [], idx = []; for (let i = 0; i <= n; i++) { const y = H * i / n, w = 0.34 + 0.07 * vnoise3(y * 0.35, x, z); p.push(x, y, z, x + sx * w, y, z, x + sx * w * 0.45, y, z + sz * w * 0.45, x, y, z + sz * w); } for (let i = 0; i < n; i++) for (const [a, b] of [[1, 2], [2, 3], [3, 0], [0, 1]]) { const u = i * 4 + a, v = i * 4 + b; idx.push(u, v, u + 4, v, v + 4, u + 4); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) SG.add(sil(sx * hL, sz * hW, -sx, -sz), 0x0b0c0e, 0.42);
  for (const sz of [-1, 1]) SG.add(new THREE.BoxGeometry(L, 0.3, 0.3), 0x0b0c0e, 0.42, 0, at(0, 0.1, sz * (hW - 0.12), PI / 4)); for (const sx of [-1, 1]) SG.add(new THREE.BoxGeometry(0.3, 0.3, W), 0x0b0c0e, 0.42, 0, at(sx * (hL - 0.12), 0.1, 0, 0, 0, PI / 4));
  for (const sx of [-1, 1]) SG.add(new THREE.BoxGeometry(0.05, H, 0.06), 0x060708, 0.5, 0, at(sx * hL, H / 2, hW + T + 0.01));
  out.silicone = new THREE.Mesh(SG.build(), shared.rubber); out.silicone.userData = { type: 'glass' }; grp.add(out.silicone);
  const M = new Geo().add(rbox(L + 2 * T + 0.7, 0.6, W + 2 * T + 0.7, 0.18), 0x111214, 0.95, 0, at(0, -T - 0.3, 0));           // foam mat
  out.mat = new THREE.Mesh(M.build(), shared.rubber); grp.add(out.mat);

  // --- front pane: reflections of the room, algae, water line, smears. One premultiplied layer
  const F = { p: [], uv: [], i: [] }; quad([-hL, 0, hW + 0.02], [hL, 0, hW + 0.02], [hL, H, hW + 0.02], [-hL, H, hW + 0.02], F);
  out.front = new THREE.Mesh(quadGeo(F), aqShader({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: { tScr: { value: shared.scrTex }, ...(ctx.land ? { uL: { value: new THREE.Vector4() } } : {}) }, vs: VS_PLAIN,
    fs: /* glsl */`uniform sampler2D tScr; ${ctx.land ? DEW : ''}void main(){      // most of the pane is just clean glass: each part is worked out only where it shows
      vec3 p = vW, col = vec3(0.); float H = uAq[0].w, lv = uAq[0].z, dy = p.y - lv, a = 0., n = texture2D(tAqN, p.xy * vec2(.018, .011) + .2).r; vec3 L = uAq[10].rgb * uAq[1].x * aqLampAt(p);
      if (uAq[8].w > .004) { float e = min(uAq[0].x - abs(p.x), min(p.y, H - p.y)), scr = texture2D(tScr, vUv).r, al = aqAlgae(p.xy + 17., e) * aqWet(p) * (1. - scr) * smoothstep(.35, .9, p.y) * smoothstep(.36, .52, uAq[0].x - abs(p.x)); a = clamp(al * .72, 0., .80); col = mix(vec3(.105, .120, .026), vec3(.060, .058, .020), texture2D(tAqN, p.xy * .035 + .7).r) * (L * .55 + uAq[9].rgb * 1.4 + uAq[17].rgb * .10) * a; }
      // water line: bright meniscus with a dark line under it, dull when a protein film sits there
      vec2 px = dFdx(p.xy), py = dFdy(p.xy); if (lv >= .05 && abs(dy) < 1.) {
        float m = exp(-pow((dy - .10) * 7., 2.)), md = exp(-pow((dy + .16) * 6., 2.));
        col += (L * .17 + uAq[17].rgb * .07) * m * (.45 + 1.1 * textureGrad(tAqN, vec2(p.x * .012, .3), vec2(px.x * .012, 0.), vec2(py.x * .012, 0.)).r); a = max(a, md * .45); col += vec3(.30, .29, .24) * (L * .5 + uAq[17].rgb * .1) * uAq[19].w * exp(-pow((dy + .1) * 3.2, 2.)) * .5 * (.6 + .8 * textureGrad(tAqN, p.xy * .13, px * .13, py * .13).g); }
      // the room in the glass: a soft window, upper left, and dust that catches light
      vec3 rv = normalize(p - uAq[8].xyz); vec2 w = vec2(p.x + rv.x * 26. + p.y * .12, p.y - rv.y * 20.), c0 = vec2(-uAq[0].x * .62, H * .62), q = abs(w - c0) - vec2(5.2, 11.);
      if (q.x < 2.2 && q.y < 3.) { float win = (1. - smoothstep(-1.6, 2.2, q.x)) * (1. - smoothstep(-2.5, 3., q.y)); win *= 1. - .55 * (1. - smoothstep(.2, 1., abs(w.x - c0.x + .3))); win *= 1. - .5 * (1. - smoothstep(.2, 1., abs(w.y - c0.y - 3.)));
        col += uAq[17].rgb * win * .105 * (.8 + .4 * textureGrad(tAqN, p.xy * .02, px * .02, py * .02).r); }
      col += uAq[17].rgb * .010 + uAq[14].rgb * uAq[14].w * .02; col += (uAq[17].rgb * .02 + L * .004) * smoothstep(.62, .85, n);
      float ex = AQ_SCREEN ? aqExpo(gl_FragCoord.xy) : 1.; if (AQ_SCREEN) col = aqCurve(max(col, 0.) * ex);${ctx.land ? `
      vec4 dw = aqDew(p.xy - rv.xy * (.10 / rv.z), px, py); if (dw.a > 0.) { col += (1. - a) * dw.a * (AQ_SCREEN ? aqCurve(dw.rgb * ex) : dw.rgb); a = 1. - (1. - a) * (1. - dw.a); }      // drops on the inside, under the shine of the pane` : ''}
      gl_FragColor = vec4(col, a); }`,
  })); out.front.renderOrder = 20; out.front.userData = { type: 'glass' }; grp.add(out.front);
  return out;
}

function buildLidLamp(ctx, shared) {
  const { hL, hW, H, L, W } = ctx, grp = new THREE.Group(), lid = new THREE.Group(), lamp = new THREE.Group(); grp.add(lid, lamp);
  // cover glass on four clips
  const y = H + 0.28, X = hL - 0.2, Z = hW - 0.2, o = { p: [], uv: [], i: [], k: [] }, e = (a, b, c, d, k) => { quad(a, b, c, d, o); o.k.push(0, 0, 1, k, 1, 0, 1, k, 1, 1, 1, k, 0, 1, 1, k); };
  e([-X, y, Z], [X, y, Z], [X, y + 0.3, Z], [-X, y + 0.3, Z], 1); e([-X, y + 0.3, Z], [X, y + 0.3, Z], [X, y + 0.3, -Z], [-X, y + 0.3, -Z], 0);
  const glass = new THREE.Mesh(quadGeo(o), aqShader({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, vs: 'attribute vec4 aK; varying vec4 vK; void main(){ vUv = uv; vK = aK; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fs: `varying vec4 vK; void main(){ vec3 p = vW, L = uAq[10].rgb * uAq[1].x; float n = texture2D(tAqN, vec2(p.x * .02, p.z * .02 + vK.y * .1)).r;
      if (vK.w > .5) gl_FragColor = vec4(vec3(.35, .66, .57) * (L * (.35 + .5 * n) * (1. - .5 * pow(abs(p.x / uAq[0].x), 2.)) + uAq[17].rgb * .16), .92);
      else { vec3 rv = normalize(p - uAq[8].xyz); float f = .05 + .7 * pow(1. - abs(rv.y), 4.); float bar = 1. - smoothstep(1.2, 3.8, abs(p.z + rv.z / max(-rv.y, .05) * -3.)); gl_FragColor = vec4(uAq[17].rgb * .35 + L * .9 * bar + L * .05 * smoothstep(.5, .8, n), f * .75); }
      ${OUT} }`,
  })); glass.renderOrder = 22; lid.add(glass);
  const clip = new Geo(); for (const sx of [-1, 1]) for (const z of [-hW * 0.62, hW * 0.62]) { clip.add(rbox(1.0, 0.16, 1.7, 0.07), 0x1a1c1f, 0.35, 0, at(sx * hL, H + 0.2, z)); clip.add(rbox(0.16, 1.1, 1.7, 0.07), 0x1a1c1f, 0.35, 0, at(sx * (hL + GT + 0.1), H - 0.25, z)); }
  lid.add(new THREE.Mesh(clip.build(), shared.kit));
  const proxy = new THREE.Mesh(new THREE.BoxGeometry(L, 0.8, W), new THREE.MeshBasicMaterial({ visible: false })); proxy.position.y = H + 0.4; proxy.userData = { type: 'lid' }; lid.add(proxy);
  // slim LED bar on two wire legs
  const bl = L * 0.88, by = H + 4.0, A = new Geo(), al = 0x8e9196;
  A.add(rbox(bl, 0.85, 5.4, 0.28, 3), al, 0.38, 0.92, at(0, by, 0)); for (let i = 0; i < 9; i++) A.add(new THREE.BoxGeometry(bl - 0.8, 0.09, 0.12), 0x3c3f43, 0.5, 0.8, at(0, by + 0.44, -2.1 + i * 0.52));
  for (const sx of [-1, 1]) { A.add(rbox(0.5, 1.0, 5.55, 0.2), 0x17181a, 0.45, 0, at(sx * bl / 2, by, 0)); for (const z of [-2.1, 2.1]) A.add(tube([V3(sx * (bl / 2 - 0.2), by - 0.3, z), V3(sx * (hL - 0.4), by - 0.9, z), V3(sx * (hL + 0.32), H + 1.4, z), V3(sx * (hL + 0.34), H + 0.1, z)], 0.13, 6, 14), al, 0.3, 0.95); A.add(rbox(0.75, 0.5, 5.0, 0.18), 0x141518, 0.5, 0, at(sx * (hL + 0.3), H + 0.25, 0)); }
  A.add(tube([V3(bl / 2 - 1, by + 0.2, -2.6), V3(bl / 2 + 0.6, by + 0.4, -4.5), V3(bl / 2 + 0.2, by - 4, -hW - 2.2), V3(bl / 2 - 0.6, H * 0.4, -hW - 2.6), V3(bl / 2 + 1, -2, -hW - 3)], 0.2, 6, 30), 0x101113, 0.55, 0);
  const body = new THREE.Mesh(A.build(), shared.kit); body.userData = { type: 'lid' }; lamp.add(body);
  const D = { p: [], uv: [], i: [] }, dx = bl / 2 - 0.6; quad([-dx, by - 0.44, -2.1], [dx, by - 0.44, -2.1], [dx, by - 0.44, 2.1], [-dx, by - 0.44, 2.1], D);
  const diff = new THREE.Mesh(quadGeo(D), aqShader({ vs: VS_PLAIN, side: THREE.DoubleSide, fs: `void main(){ vec2 g = vec2(vUv.x * ${Math.round(bl / 1.5)}., vUv.y * 3.); vec2 q = fract(g) - .5; float d = exp(-dot(q, q) * 14.); float w = mod(floor(g.x) + floor(g.y), 3.); vec3 c = mix(vec3(1.05, 1., .93), vec3(1., .97, .85), step(w, .5)); gl_FragColor = vec4(uAq[10].rgb * uAq[1].x * c * (3.5 + 9. * d) + uAq[17].rgb * .1 + .01, 1.); ${OUT} }` })); lamp.add(diff);
  // glow: light scattered by the air and the lens
  const gw = L * 0.95, gh = H * 0.85;
  const glow = new THREE.Mesh(new THREE.CircleGeometry(1, 24).scale(gw * 0.99, gh * 0.99, 1).translate(0, by, 3.2), aqShader({      // round: the corners of a sheet would be empty
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, vs: VS_PLAIN,
    fs: `void main(){ vec2 q = (vUv * 2. - 1.) * .99; float x = max(abs(q.x) - .42, 0.) * 1.7, y = q.y * 1.0; float r = length(vec2(x, y)); float g = exp(-r * 4.2) * .20 + exp(-r * 15.) * .38; g *= (1. - smoothstep(.45, .98, length(q))) * mix(1., .6, smoothstep(-.03, .10, q.y));
      vec3 c = uAq[10].rgb * uAq[1].x * g; gl_FragColor = vec4(c * .55, 1.); }`,
  })); glow.renderOrder = 30; lamp.add(glow);
  return { grp, lid, lamp, y: by };
}

function buildWater(ctx, shared) {
  const { hL, hW, H, L, W, high, k } = ctx, grp = new THREE.Group(), out = { grp }, r = makeRng(ctx.seed + 61);
  // --- surface. From below it is a rippling mirror with bright glints, from above a clear sheet with reflections
  const sg = new THREE.PlaneGeometry(L, W, 36, 22); sg.rotateX(-PI / 2);
  out.surface = new THREE.Mesh(sg, aqShader({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { tMir: { value: shared.mirT.rt.texture }, uMir: { value: shared.mirT.mtx } },
    vs: `${RIPPLE} void main(){ vec3 w = position; w.y = uAq[0].z; vec2 g = aqRip(w.xz); w.y += (g.x + g.y) * .28; float e = min(uAq[0].x - abs(w.x), uAq[0].y - abs(w.z)); w.y += .14 * exp(-e * 3.); vW = w; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
    fs: /* glsl */`uniform sampler2D tMir; uniform mat4 uMir; ${RIPPLE}
      vec3 sky(vec3 p, vec3 d, float sf){ // what is above the water: lamp bar, then the dim room
        vec3 lampC = uAq[10].rgb * uAq[1].x; float yl = uAq[0].w + 3.55; vec3 h = p + d * ((yl - p.y) / max(d.y, .02)); vec2 q = abs(h.xz - vec2(0., uAq[4].w)) - vec2(uAq[0].x * .84, 2.1); float m = (1. - smoothstep(-.5 * sf, .8 * sf, q.x)) * (1. - smoothstep(-.5 * sf, .8 * sf, q.y));
        return lampC * (m * 7. + .10 * exp(-max(q.y, 0.) * .3)) + uAq[17].rgb * (.10 + .18 * smoothstep(.2, -.8, d.x)) + uAq[14].rgb * uAq[14].w * .1; }
      void main(){
        vec3 p = vW, rd = normalize(p - uAq[8].xyz); vec2 g = aqRip(p.xz); float below = step(uAq[8].y, uAq[0].z); vec3 lampC = uAq[10].rgb * uAq[1].x; vec3 col; float a = 1.;
        float fn = texture2D(tAqN, p.xz * .028 + uAq[1].y * .0006).r, fn2 = texture2D(tAqN, p.xz * .11).g, film = uAq[19].w * smoothstep(1.05 - uAq[19].w * .75, 1.25 - uAq[19].w * .75, fn + .3 + fn2 * .2);
        if (below > .5) {
          vec3 N = normalize(vec3(g.x, -1., g.y)); vec3 w = normalize(vec3(rd.x / 1.33, rd.y / 1.33, -sqrt(max(1. - (rd.x * rd.x + rd.y * rd.y) / 1.77, .01))));   // bent by the front glass
          vec4 q = uMir * vec4(p, 1.); vec3 mir = texture2D(tMir, clamp(q.xy / q.w + g * vec2(.16, .10), .002, .998)).rgb;
          vec3 t = refract(w, N, 1.33); float c = abs(dot(w, N)), F = dot(t, t) < .01 ? 1. : clamp(.02 + .98 * pow(1. - sqrt(max(1. - 1.77 * (1. - c * c), 0.)), 5.), 0., 1.);
          col = mix(dot(t, t) < .01 ? vec3(0.) : sky(p, t, 1.), mir * .96, F); col += lampC * .05 * pow(clamp(g.x * 2.2 + g.y * 1.6 + .25, 0., 1.), 3.);
          col = mix(col, vec3(.30, .29, .23) * (lampC * .22 + uAq[17].rgb * .15), film * .55);
          col = aqWater(col, p);
        } else {
          vec3 N = normalize(vec3(-g.x, 1., -g.y)); float c = clamp(dot(-rd, N), 0., 1.), F = .02 + .98 * pow(1. - c, 5.); vec3 R = reflect(rd, N); R.y = abs(R.y); vec3 s = sky(p, R, 5.); { float t = (uAq[0].y + p.z) / max(-R.z, .02); vec3 q = p + R * t; s = mix(s, aqFilm(q) * .8 + uAq[17].rgb * .10, step(0., -R.z) * (1. - smoothstep(uAq[0].w - 5., uAq[0].w + 9., q.y))); } vec3 h = normalize(normalize(vec3(0., uAq[0].w + 3.6, uAq[4].w) - p) - rd);
          col = s * F + lampC * pow(max(dot(N, h), 0.), 380.) * .8; a = clamp(F + .03, 0., 1.) * (1. - .72 * smoothstep(.006, .06, uAq[2].w + uAq[3].w * .6)); col = min(col, vec3(3.)); col *= a / max(clamp(F + .03, 0., 1.), .02);   // clouded water shines through its surface
          // protein film: greasy, matte patches with faint interference colours and trapped bubbles
          vec3 irid = .5 + .5 * cos(6.283 * (fn * 1.7 + c * 1.9) + vec3(0., 2.1, 4.2)); float cr = texture2D(tAqN, p.xz * .034 + (texture2D(tAqN, p.xz * .09).rg - .5) * .05).b; float plate = smoothstep(.84, .97, cr);                      // the film cracks into plates
          vec3 fc = mix(vec3(.40, .39, .33), irid * vec3(.55, .5, .45), .12) * (lampC * (.20 + .16 * fn2) + uAq[17].rgb * .30) * (1. - .30 * plate);
          float bb = smoothstep(.965, .985, texture2D(tAqN, p.xz * .23).a) * step(.2, film); col = mix(col, fc + bb * lampC * .25, film * .72); a = max(a, film * (.40 + .14 * fn2 - .20 * plate)); col /= max(a, .02); col = mix(col, col * a, 0.); }
        gl_FragColor = vec4(col, a); ${OUT} }`,
  })); out.surface.frustumCulled = false; out.surface.userData = { type: 'surface' }; grp.add(out.surface);

  // --- light shafts: two sheets with drifting streaks
  const S = { p: [], uv: [], i: [] }; for (const z of [-0.35, 0.32]) quad([-hL + 0.05, 0.05, z * hW], [hL - 0.05, 0.05, z * hW], [hL - 0.05, 1, z * hW], [-hL + 0.05, 1, z * hW], S);
  out.shafts = new THREE.Mesh(quadGeo(S), aqShader({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vs: 'void main(){ vec3 w = position; w.y = mix(.05, uAq[0].z, uv.y); vW = w; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
    fs: `void main(){ float d = uAq[0].z - vW.y, x = vW.x * (1. - d * .006) - d * .10 + vW.z * .7, t = uAq[1].y; float a = texture2D(tAqN, vec2(x * .021 + t * .0035, t * .004 + vW.z)).r, b = texture2D(tAqN, vec2(x * .057 - t * .005, .4 + vW.z)).r;
      float s = smoothstep(.50, .80, a * .6 + b * .5) * exp(-d * .055) * smoothstep(0., 3., d) * (1. - smoothstep(.72, 1., abs(vW.x) / uAq[0].x)); float k = (.010 + max(uAq[2].w - .0026, 0.) * 4.5 + uAq[3].w * 3.2) * uAq[1].z;
      vec3 c = aqSunBeam(vW) * .035; if (s > 1e-4) c += uAq[10].rgb * uAq[1].x * mix(vec3(.92, 1., .94), uAq[3].rgb * 1.4, .6) * s * k * aqGrid(vW).r; gl_FragColor = vec4(c * (AQ_SCREEN ? uAq[11].z : .55), 1.); }`,
  })); out.shafts.frustumCulled = false; out.shafts.renderOrder = 4; grp.add(out.shafts);

  // --- suspended particles: always a few, many after filling or stirring
  const n = high ? 1300 : 600, pp = new Float32Array(n * 3), pa = new Float32Array(n * 4); for (let i = 0; i < n; i++) { pp.set([r(), r(), r()], i * 3); pa.set([r(), r(), r(), r()], i * 4); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3)); pg.setAttribute('aP', new THREE.BufferAttribute(pa, 4));
  out.particles = new THREE.Points(pg, aqShader({
    transparent: true, depthWrite: false, uniforms: { tDot: { value: shared.dot }, uPx: shared.uPx },
    // a speck is one place, so its light is found once and not for each of its points
    vs: '#define AQ_NOISE dot(p, vec3(7.131, 3.917, 5.373))\n' + AQ_LIGHT + `attribute vec4 aP; varying float vA; varying vec3 vC; uniform float uPx; void main(){ float t = uAq[1].y, dust = uAq[3].w * 26. + uAq[13].z * .05; float on = step(aP.x, .13 + dust);
      vec3 q = position; q.x = fract(q.x + t * (aP.y - .5) * .012 + sin(t * .3 + aP.z * 6.) * .012); q.y = fract(q.y - t * (.0025 + aP.w * .008) + sin(t * .21 + aP.w * 6.) * .01); q.z = fract(q.z + t * (aP.z - .5) * .01);
      vec3 w = vec3((q.x * 2. - 1.) * (uAq[0].x - .3), q.y * (uAq[0].z - .3) + .15, (q.z * 2. - 1.) * (uAq[0].y - .3)); vec2 d = w.xz - uAq[16].xy; float r2 = dot(d, d); w.xz += d / (r2 + 6.) * 5. * uAq[16].z;
      vW = w; vUv = vec2(0.); vec4 m = viewMatrix * vec4(w, 1.); float s = (.045 + .10 * aP.y * aP.y) * (1. + dust * .4); gl_PointSize = max(s * uPx / -m.z, 1.1) * on; vA = on * min(1., s * uPx / -m.z / 1.1) * (.35 + .5 * aP.w) * smoothstep(0., .05, q.y) * step(.5, uAq[0].z); gl_Position = projectionMatrix * m; vC = vec3(0.); if (on < .5) { gl_Position = vec4(0., 0., 9., 1.); return; }
      vec3 L = uAq[10].rgb * uAq[1].x * aqLampAt(vW) * aqGrid(vW).r * 1.25 + uAq[9].rgb * .8 + uAq[4].rgb + aqSunBeam(vW) * 1.5; vC = aqWaterK(mix(vec3(.62, .70, .62), vec3(.42, .34, .24), clamp(uAq[3].w * 12., 0., 1.)) * L, vW, 1.); }`,
    fs: `uniform sampler2D tDot; varying float vA; varying vec3 vC; void main(){ gl_FragColor = vec4(vC, texture2D(tDot, gl_PointCoord).a * vA); ${OUT} }`,
  })); out.particles.frustumCulled = false; out.particles.renderOrder = 5; grp.add(out.particles);

  // --- bubbles: a column over the filter, foam where it breaks, pearls on leaves when plants are happy
  const col = high ? 84 : 44, foam = high ? 26 : 12, pearls = ctx.pearls || [], np = Math.min(pearls.length, high ? 140 : 60), nb = col + foam + np, bg = new THREE.InstancedBufferGeometry(), sq = new THREE.PlaneGeometry(2, 2);
  bg.setAttribute('position', sq.attributes.position); bg.setIndex(sq.index); const b0 = instAttr(nb, 4), b1 = instAttr(nb, 4);
  for (let i = 0; i < nb; i++) { if (i < col) { b0.setXYZW(i, r.gauss() * 0.22, r(), r.gauss() * 0.22, (0.09 + 0.17 * Math.pow(r(), 1.8)) * Math.sqrt(k)); b1.setXYZW(i, 0, r.range(0.85, 1.25), r() * TAU, r()); } else if (i < col + foam) { const a = r() * TAU, d = 0.4 + Math.pow(r(), 0.7) * 2.6; b0.setXYZW(i, Math.cos(a) * d, r(), Math.sin(a) * d, r.range(0.09, 0.2)); b1.setXYZW(i, 1, r.range(0.4, 1.2), r() * TAU, r()); } else { const q = pearls[Math.floor((i - col - foam) / np * pearls.length)]; b0.setXYZW(i, q.p.x, q.p.y, q.p.z, r.range(0.028, 0.062)); b1.setXYZW(i, 2, q.g, q.kind, r()); } }
  bg.setAttribute('aB', b0); bg.setAttribute('aK', b1); bg.instanceCount = nb;
  out.bubbles = new THREE.Mesh(bg, aqShader({
    transparent: true, depthWrite: false,
    vs: `attribute vec4 aB; attribute vec4 aK; varying vec3 vN; void main(){ float t = uAq[1].y, s = aB.w, on = 1.; vec3 c; float y0 = uAq[16].w, rise = max(uAq[0].z - y0, .1);
      if (aK.x < .5) { float ph = fract(aB.y + t * aK.y * 17. / max(rise, 6.)); float h = ph * rise; on = step(aK.w, uAq[16].z) * step(y0, uAq[0].z); float wob = min(h * .12, 1.); s *= .8 + .35 * ph; c = vec3(uAq[16].x + aB.x * (.6 + h * .09) + sin(h * 1.1 + aK.z + t * 2.) * .28 * wob, y0 + h, uAq[16].y + aB.z * (.6 + h * .09) + cos(h * .9 + aK.z * 2.) * .28 * wob); s *= 1. - smoothstep(.985, 1., ph); }
      else if (aK.x < 1.5) { float life = fract(aB.y + t * aK.y * .35); on = step(aK.w, uAq[16].z * 1.1); c = vec3(uAq[16].x + aB.x * (.7 + life * .8), uAq[0].z + .04, uAq[16].y + aB.z * (.7 + life * .8)); s *= smoothstep(0., .08, life) * (1. - smoothstep(.93, .96, life)); }
      else { float g = aK.z < .5 ? uAq[12].x : uAq[12].w; on = step(aK.y + .25, g) * step(aK.w, (uAq[13].x - .55) * 2.) * step(.3, uAq[1].x) * step(aB.y, uAq[0].z - .3); float grow = fract(t * .02 + aK.w * 7.); s *= .45 + .75 * grow; c = aB.xyz; }
      c.xz = clamp(c.xz, -uAq[0].xy + .3, uAq[0].xy - .3); vec3 rt = vec3(uAq[5].x, uAq[6].x, uAq[7].x), up = vec3(uAq[5].y, uAq[6].y, uAq[7].y); vec3 w = c + (rt * position.x + up * position.y * (aK.x < .5 ? .84 : (aK.x < 1.5 ? .72 : 1.))) * s * on; vW = w; vUv = position.xy; vN = vec3(0.); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
    fs: `varying vec3 vN; void main(){ float r2 = dot(vUv, vUv); if (r2 > 1.) discard; float c = sqrt(1. - r2); vec3 N = vec3(uAq[5].x, uAq[6].x, uAq[7].x) * vUv.x + vec3(uAq[5].y, uAq[6].y, uAq[7].y) * vUv.y + vec3(uAq[5].z, uAq[6].z, uAq[7].z) * c; float rim = pow(1. - c, 1.6); vec3 L = uAq[10].rgb * uAq[1].x * aqLampAt(vW) + uAq[9].rgb * .7 + uAq[4].rgb;
      float ring = smoothstep(.30, .55, 1. - c) * (1. - smoothstep(.80, 1., 1. - c)), top = smoothstep(.1, .95, N.y) , bot = smoothstep(.35, .95, -N.y) * smoothstep(.2, .7, c); float sp = pow(max(dot(N, normalize(vec3(-.15, .85, .5))), 0.), 70.);
      vec3 col = L * (vec3(.80, .92, .90) * (ring * .75 * (.35 + top) + bot * .55) + sp * 2.2); float a = clamp(rim * .5 + ring * .35 + bot * .4 + sp + .05, 0., .95); gl_FragColor = vec4(aqWaterK(col, vW, .4), a); ${OUT} }`,
  })); out.bubbles.frustumCulled = false; out.bubbles.renderOrder = 6; grp.add(out.bubbles);
  return out;
}

// ============================================================ 6. equipment, debris

// clear plastic and glass tubes: only the outline and highlights are visible
function clearMaterial(tint = 'vec3(.80,.90,.88)', base = 0.05) {
  return aqShader({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vs: 'varying vec3 vN; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }',
    fs: `varying vec3 vN; void main(){ vec3 N = normalize(vN), V = normalize(uAq[8].xyz - vW); float c = abs(dot(N, V)), rim = pow(1. - c, 2.4), inn = aqInside(vW); vec3 L = uAq[10].rgb * uAq[1].x * mix(.12, aqLampAt(vW), inn) + uAq[9].rgb * .8 + uAq[17].rgb * .12;
      vec3 q = N * (dot(N, V) < 0. ? -1. : 1.); float sp = pow(max(dot(q, normalize(vec3(-.45, .55, .7))), 0.), 40.) + .5 * pow(max(dot(q, normalize(vec3(.6, .4, .7))), 0.), 60.);
      vec3 col = ${tint} * L * (rim * .8 + ${base.toFixed(3)}) + L * sp * .7; float a = clamp(rim * .75 + sp * .6 + ${base.toFixed(3)}, 0., .9); gl_FragColor = vec4(aqWaterK(col / max(a, .05) * .8, vW, 1.), a); ${OUT} }`,
  });
}

// suction cup that holds things on a pane; normal along +z before mtx
const cup = (G, m) => { G.add(new THREE.SphereGeometry(0.85, 16, 5, 0, TAU, 0, PI * 0.35), 0x1a1c1e, 0.35, 0, m.clone().multiply(at(0, 0, -0.45, PI / 2))); G.add(cyl(0.22, 0.26, 0.8, 10), 0x1a1c1e, 0.4, 0, m.clone().multiply(at(0, 0, 0.6, PI / 2))); };

foamMaterial.u = { uClog: { value: 0 } };
function foamMaterial() {                                   // open-cell foam: dark pits, soft edge, browner as it clogs
  return patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'foam', {
    vp: 'varying vec3 vLp; uniform float uClog;', vb: 'vLp = position;', fp: 'varying vec3 vLp; uniform float uClog; uniform sampler2D tFoam, tFoamN; vec2 fmU; vec2 fmS;', uniforms: Object.assign(foamMaterial.u, txs({ tFoam: 'foam_c', tFoamN: 'foam_n' })),
    fc: /* glsl */`{ float a = atan(vLp.z, vLp.x) / 6.2832; fmU = vec2(a * 7., vLp.y * .46); vec2 dx = dFdx(fmU), dy = dFdy(fmU); if (abs(dx.x) > .5) dx.x -= sign(dx.x) * 7.; if (abs(dy.x) > .5) dy.x -= sign(dy.x) * 7.;
      vec3 t = textureGrad(tFoam, fmU, dx, dy).rgb, nn = textureGrad(tFoamN, fmU, dx, dy).xyz * 2. - 1.; fmS = -nn.xy / max(nn.z, .3); float n3 = texture2D(tAqN, vec2(a * 2.4, vLp.y * .05)).r;
      vec3 c = t * 2.1; c = mix(c, vec3(.125, .082, .042) * (.25 + 3.2 * t.g), uClog * smoothstep(.75 - uClog * .6, 1.05 - uClog * .5, n3 + .25)); diffuseColor.rgb = c; }`,
    fn: '{ float a = atan(vLp.z, vLp.x); vec3 tg = vec3(-sin(a), 0., cos(a)); normal = aqTilt(normal, tg * fmS.x + vec3(0., fmS.y, 0.), 1.4); }',
  });
}

function buildFilter(ctx, shared) {
  const { hL, hW, H, k, soilAt } = ctx, out = {};
  { // sponge filter in the back left corner: weighted foot, foam body, short lift tube, air line over the rim
    const g = new THREE.Group(), x = -0.80 * hL, z = -0.52 * hW, y = soilAt(x, z) - 0.25, r = 2.35 * k, h = 5.4 * k, tubeTop = Math.min(y + h + 6.2 * k, H * 0.62);
    const prof = []; for (let i = 0; i <= 26; i++) { const t = i / 26, e = Math.min(1, Math.min(t, 1 - t) * 9), rib = 0.955 + 0.045 * Math.cos(t * TAU * 6); prof.push(new THREE.Vector2(r * (0.72 + 0.28 * Math.sqrt(e)) * rib, 0.7 * k + t * h)); } prof.unshift(new THREE.Vector2(0.4, 0.7 * k)); prof.push(new THREE.Vector2(0.4, 0.7 * k + h));
    const foam = new THREE.Mesh(new THREE.LatheGeometry(prof, 36), foamMaterial()); foam.userData = { type: 'filter' }; g.add(foam);
    const G = new Geo(); G.add(cyl(r * 0.92, r * 1.02, 0.7 * k, 32), 0x101113, 0.5, 0, at(0, 0.35 * k, 0)); G.add(cyl(0.75 * k, 0.95 * k, 0.8 * k, 20), 0x141517, 0.45, 0, at(0, h + 1.0 * k, 0)); G.add(new THREE.TorusGeometry(0.62 * k, 0.09 * k, 8, 24), 0x15171a, 0.4, 0, at(0, tubeTop - y, 0, PI / 2)); g.add(new THREE.Mesh(G.build(), shared.kit));
    const lift = tubeTop - y - (h + 1.2 * k), C = shared.clear; g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.6 * k, 0.6 * k, lift, 20, 1, true).translate(0, h + 1.2 * k + lift / 2, 0), C));
    g.add(new THREE.Mesh(tube([V3(0.5 * k, h + 1.1 * k, 0), V3(1.0 * k, h + 2.2 * k, -0.4), V3(0.9 * k, H * 0.55 - y, -hW * 0.40), V3(0.2 * k, H - 1.5 - y, -hW - z + 0.45), V3(0, H + 0.75 - y, -hW - z - 0.1), V3(-0.2, H - 0.8 - y, -hW - z - 0.9), V3(-1, H * 0.35 - y, -hW - z - 1.2), V3(-3, -y - 1, -hW - z - 1.5)], 0.24, 8, 60), C));
    g.position.set(x, y, z); const px = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.15, r * 1.15, tubeTop - y, 10), new THREE.MeshBasicMaterial({ visible: false })); px.position.y = (tubeTop - y) / 2; px.userData = { type: 'filter' }; g.add(px);
    const line = [V3(0.5 * k, h + 1.1 * k, 0), V3(1.0 * k, h + 2.2 * k, -0.4), V3(0.9 * k, H * 0.55 - y, -hW * 0.40), V3(0.2 * k, H - 1.5 - y, -hW - z + 0.45), V3(0, H + 0.75 - y, -hW - z - 0.1)].map((p) => p.add(g.position));
    out.sponge = { solids: [cylinderY(x, z, y, y + 0.7 * k + h, r), cylinderY(x, z, y + h, tubeTop + 0.1, 0.72 * k), ...pipe(line, 0.24)], grp: g, bub: [x, z, tubeTop], perch: { x, z, r, y: y + 0.7 * k + h, tube: 0.62 * k, top: tubeTop }, box: [x, z, r, y, y + h] };
  }
  { // internal box filter on the back pane, outlet near the surface
    const g = new THREE.Group(), w = 4.6 * k, h = 11.5 * k, d = 3.4 * k, x = -0.80 * hL, z = -hW + d / 2 + 0.75, y = H - 3.4 - h / 2, G = new Geo();
    G.add(rbox(w, h * 0.62, d, 0.55 * k, 3), 0x15171a, 0.42, 0, at(0, -h * 0.19, 0)); G.add(rbox(w * 0.97, h * 0.37, d * 0.97, 0.5 * k, 3), 0x1d2023, 0.36, 0, at(0, h * 0.315, 0));
    for (let i = 0; i < 9; i++) G.add(rbox(w * 0.78, 0.17 * k, 0.12, 0.05), 0x050506, 0.8, 0, at(0, -h * 0.42 + i * 0.62 * k, d / 2)); for (let i = 0; i < 5; i++) G.add(rbox(0.12, 0.17 * k, d * 0.7, 0.05), 0x050506, 0.8, 0, at(w / 2, -h * 0.4 + i * 0.62 * k, 0));
    G.add(cyl(0.55 * k, 0.65 * k, 1.7 * k, 16), 0x22252a, 0.35, 0, at(w * 0.22, h * 0.40, d / 2 + 0.5 * k, PI / 2 - 0.25)); G.add(cyl(0.40 * k, 0.40 * k, 1.75 * k, 14), 0x030303, 0.9, 0, at(w * 0.22, h * 0.40 + 0.01, d / 2 + 0.52 * k, PI / 2 - 0.25)); G.add(cyl(0.45 * k, 0.5 * k, 0.5 * k, 18), 0x2b2f34, 0.3, 0, at(-w * 0.2, h * 0.5, 0));
    for (const s of [-1, 1]) cup(G, at(s * w * 0.28, h * 0.30, -d / 2 - 0.35)); G.add(tube([V3(-w * 0.3, h * 0.48, -0.6), V3(-w * 0.3, H + 0.4 - y, -d / 2 - 0.2), V3(-w * 0.35, H - 1 - y, -d / 2 - 1.8), V3(-w * 0.5, -y, -d / 2 - 2.2)], 0.2, 6, 30), 0x0e0f10, 0.5);
    const m = new THREE.Mesh(G.build(), shared.kit); m.userData = { type: 'filter' }; g.add(m); g.position.set(x, y, z); out.internal = { solids: [roundBox(x, y, z, w / 2, h / 2, d / 2, 0.5 * k), capsule(V3(x + w * 0.22, y + h * 0.40, z + d / 2), V3(x + w * 0.22, y + h * 0.40 + 0.2, z + d / 2 + 1.2 * k), 0.62 * k)], grp: g, bub: [x + w * 0.22 + 0.4, z + d / 2 + 2.2 * k, H - 4.6], perch: null, box: [x, z, w * 0.6, y - h / 2, y + h / 2] };
  }
  return out;
}

// automatic feeder on the front left corner of the cover: a motor box and a clear drum with food that turns over once a day
function buildFeeder(ctx, shared) {
  const { hL, hW, H } = ctx, grp = new THREE.Group(), y = H + 3.75, x0 = -hL + 1.1, z = hW * 0.52, r = 2.45, len = 3.7, G = new Geo(), dx = x0 + 3.9 + len / 2;
  G.add(rbox(3.7, 5.2, 5.0, 0.55, 3), 0xe9e7e1, 0.42, 0, at(x0 + 1.85, y - 0.35, z)); G.add(rbox(3.0, 1.7, 0.18, 0.12), 0x20262a, 0.25, 0, at(x0 + 1.85, y + 0.95, z + 2.5)); for (const s of [-1, 0, 1]) G.add(cyl(0.27, 0.27, 0.22, 16), s ? 0xc9c6bf : 0xb7352c, 0.4, 0, at(x0 + 1.85 + s * 0.85, y - 0.75, z + 2.52, PI / 2));
  G.add(cyl(1.0, 1.0, 0.7, 24), 0x34393d, 0.5, 0, at(x0 + 3.9, y, z, 0, 0, PI / 2)); for (const s of [-1, 1]) G.add(rbox(0.5, 1.2, 4.2, 0.15), 0x34393d, 0.5, 0, at(x0 + 1.85 + s * 1.2, H + 0.75, z)); G.add(cyl(1.15, 0.85, 2.2, 24, true), 0x34393d, 0.5, 0, at(dx, H + 0.55, z)); G.add(new THREE.TorusGeometry(1.15, 0.12, 8, 28), 0x34393d, 0.5, 0, at(dx, H + 1.65, z, PI / 2));
  const body = new THREE.Mesh(G.build(), shared.kit); body.userData = { type: 'feeder' }; grp.add(body);
  const drum = new THREE.Group(); drum.position.set(dx, y, z); grp.add(drum); const shell = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 34, 1, true).rotateZ(PI / 2), shared.clear); shell.renderOrder = 24; drum.add(shell);
  const D = new Geo(); for (const s of [-1, 1]) { D.add(new THREE.TorusGeometry(r, 0.14, 8, 40), s < 0 ? 0x34393d : 0xdad7d0, 0.45, 0, at(s * len / 2, 0, 0, 0, PI / 2)); } D.add(cyl(r, r, 0.14, 34), 0xdad7d0, 0.5, 0, at(len / 2, 0, 0, 0, 0, PI / 2)); D.add(rbox(1.9, 0.16, 1.1, 0.06), 0x34393d, 0.4, 0, at(0, r + 0.02, 0)); for (let i = 0; i < 5; i++) D.add(rbox(0.05, 0.5, 0.06, 0.02), 0x8c8a84, 0.6, 0, at(len / 2 + 0.08, 1.3, -0.8 + i * 0.4)); drum.add(new THREE.Mesh(D.build(), shared.kit));
  // food: a heap that stays at the bottom while the drum turns
  const food = new THREE.Group(); food.position.set(dx, y, z); grp.add(food); const F = new Geo(), q = makeRng(5); for (let i = 0; i < 210; i++) { const a = q.range(-1, 1) * 1.02, rr = Math.sqrt(q.range(0.16, 1)) * (r - 0.28), yy = -Math.cos(a) * rr, zz = Math.sin(a) * rr; if (yy > -0.95 + 0.25 * q()) continue; F.add(cyl(0.17, 0.17, 0.13, 7), ['#7c4a26', '#94602f', '#5f3a22', '#a8743c', '#6d7a35'][Math.floor(q() * 5)], 0.9, 0, at(q.range(-1, 1) * (len / 2 - 0.25), yy, zz, q() * 6, q() * 6, 0)); } food.add(new THREE.Mesh(F.build(), shared.kit));
  const uOn = { value: 0 }, led = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16), aqShader({ vs: VS_PLAIN, uniforms: { uOn }, fs: `uniform float uOn; void main(){ gl_FragColor = vec4(mix(vec3(.02, .03, .02), vec3(.25, 1.9, .45), uOn), 1.); ${OUT} }` })); led.position.set(x0 + 2.8, y + 0.95, z + 2.61); grp.add(led);
  const B = new Geo(); B.add(rbox(9.4, 7.0, 6.6, 0.18), 0xb78a55, 0.95, 0, at(x0 + 3.9, H + 4.1, z)); B.add(rbox(5.2, 3.4, 0.05, 0.02), 0x2f6b4a, 0.8, 0, at(x0 + 3.6, H + 4.2, z + 3.32)); B.add(rbox(3.6, 0.5, 0.06, 0.02), 0xf0e2b8, 0.8, 0, at(x0 + 3.6, H + 4.7, z + 3.34)); const box = new THREE.Mesh(B.build(), shared.kit); box.userData = { type: 'feeder' }; grp.add(box);
  const px = new THREE.Mesh(new THREE.BoxGeometry(8.6, 6.4, 6), new THREE.MeshBasicMaterial({ visible: false })); px.position.set(x0 + 4, y - 0.2, z); px.userData = { type: 'feeder' }; grp.add(px); let spin = null;
  return { grp, spout: { x: dx, z, y: H + 0.6 }, set(s) { food.scale.y = 1; food.position.y = y - (1 - clamp(s.fill ?? 1)) * 1.15; food.visible = (s.fill ?? 1) > 0.02; uOn.value = s.on && !s.dead ? 1 : 0; box.visible = !!s.box; drum.visible = food.visible = !s.box && food.visible; }, turn() { spin = 0; },
    tick(dt) { if (spin == null) return; spin += dt / 2.1; const k = Math.min(1, spin), e = k * k * (3 - 2 * k); drum.rotation.x = e * TAU; food.rotation.x = 0.55 * Math.sin(k * PI) + 0.06 * Math.sin(k * 40) * (1 - k); if (k >= 1) { spin = null; drum.rotation.x = food.rotation.x = 0; } } };
}

// a houseplant in the back corner: a clip on the rim, leaves and stems in the air, roots in the water.
// Leaves come in one order (uLf = how many are out), roots are cut at any length (uRt, cm), both without rebuilding.
const VINE_N = 60;
function vineLeafGeo() {                                    // node at the origin, a short stalk, a heart that hangs with its face to the room
  // half of the outline: from the notch round the lobe to the widest place, then down to the tip; the blade is stretched between it and the midrib
  const nu = 5, nv = 13, p = [], uv = [], idx = [], L = 6.6, a = 0.62, ca = Math.cos(a), sa = Math.sin(a), y0 = 1.7, z0 = 2.7, bez = (t, q) => { const m = 1 - t; return [0, 1].map((k) => m * m * m * q[0][k] + 3 * m * m * t * q[1][k] + 3 * m * t * t * q[2][k] + t * t * t * q[3][k]); };
  const Q1 = [[0, 0], [0.55, -1.75], [2.75, -1.75], [2.75, 0.95]], Q2 = [[2.75, 0.95], [2.75, 3.1], [1.05, 4.7], [0, L]];
  for (let j = 0; j <= nv; j++) { const s = j / nv, [ox, oy] = s < 0.42 ? bez(s / 0.42, Q1) : bez((s - 0.42) / 0.58, Q2), my = L * Math.pow(s, 1.25); for (let i = -nu; i <= nu; i++) { const u = i / nu, au = Math.abs(u), x = ox * u, y = lerp(my, oy, Math.pow(au, 1.35)), h = 0.34 * Math.sqrt(Math.abs(x)) * Math.abs(x) * 0.42 - 0.030 * y * y + 0.09 * Math.sin(y * 1.5 + u * 3) * au; p.push(x, y0 - y * ca + h * sa, z0 + y * sa + h * ca); uv.push(u * 0.98, clamp(y / L, 0, 1)); } }
  const n = 2 * nu + 1; for (let j = 0; j < nv; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i; idx.push(q, q + n, q + 1, q + 1, q + n, q + n + 1); }
  const st = tube([V3(0, 0, 0), V3(0, 1.1, 0.8), V3(0, 1.75, 1.8), V3(0, y0 + 0.02, z0)], 0.13, 5, 8), P = st.attributes.position, o = p.length / 3; for (let i = 0; i < P.count; i++) { p.push(P.getX(i), P.getY(i), P.getZ(i)); uv.push(5, 0); } for (let i = 0; i < st.index.count; i++) idx.push(o + st.index.getX(i)); st.dispose();
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function vineLeafMat(U) {
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.40, side: THREE.DoubleSide }), 'vineleaf', { uniforms: U,
    vp: 'attribute vec4 aI; varying vec3 vK; varying vec2 vLu; uniform float uLf, uHp;', vn: '',
    vb: 'float yg = clamp((uLf - aI.x) / 4., 0., 1.), op = smoothstep(0., .9, uLf - aI.x); transformed *= op * mix(.42, 1., yg); if (uv.x < 2.) { transformed.x *= mix(.35, 1., smoothstep(0., .45, yg)); transformed.y -= (1. - uHp) * uv.y * uv.y * 1.6; transformed.z -= (1. - uHp) * uv.y * 1.4; } vK = vec3(yg, aI.y, aI.z); vLu = uv;',
    vw: 'w += vec3(sin(uAq[1].y * .5 + aI.y * 40.), 0., cos(uAq[1].y * .43 + aI.y * 23.)) * .045;',
    fp: 'varying vec3 vK; varying vec2 vLu; uniform float uHp; float vlH;',
    fc: /* glsl */`{ float au = abs(vLu.x), v = vLu.y; vec2 q = vec2(vLu.x * 1.3, v * 2.2) + vK.y * 17.; float n = texture2D(tAqN, q * vec2(.16, .10)).r, n2 = texture2D(tAqN, q * vec2(.52, .24) + .4).g;
      float side = abs(fract((v + au * .42) * 6.5) - .5) * 2.; vlH = (1. - smoothstep(.0, .10, au)) * .9 + smoothstep(.72, 1., side) * .35 * (1. - au);
      vec3 deep = mix(vec3(.030, .098, .020), vec3(.052, .135, .026), vK.y), lime = vec3(.330, .420, .080); float mar = smoothstep(.62, .74, n * .72 + n2 * .40 + vK.z * .16) * .70; vec3 c = mix(deep, lime, mar); c = mix(c, vec3(.150, .240, .055), vlH * .30);
      c = mix(vec3(.225, .355, .070), c, smoothstep(.1, .85, vK.x)); float ill = clamp(1. - uHp * 1.25, 0., 1.), s = smoothstep(vK.y * .7, vK.y * .7 + .4, ill * 1.2); c = mix(c, vec3(.42, .36, .07), s * .85);
      if (vLu.x > 2.) { c = vec3(.17, .25, .07); vlH = 0.; } else if (!gl_FrontFacing) c = c * .72 + vec3(.035, .05, .02); diffuseColor.rgb = c; }`,
    fn: 'if (vLu.x < 2.) normal = aqBump(-vViewPosition, normal, vlH, .035);',
    fe: 'totalEmissiveRadiance += diffuseColor.rgb * (uAq[17].rgb * .10 + uAq[10].rgb * uAq[1].x * .05);',
  });
}
function buildVine(ctx, shared, solid, pos, up) {
  const { hL, hW, H, high, soilAt } = ctx, sx = pos === 'flow' ? -1 : 1, grp = new THREE.Group(), r = makeRng(ctx.seed + 171), bx = sx * hL * (sx < 0 ? 0.56 : 0.80), bz = -hW + 2.3, U = { uLf: { value: 0 }, uHp: { value: 1 }, uRt: { value: 0 } }, k = clamp(ctx.k, 0.75, 1.1), S = 0.74 * k;
  // clip on the rim: a hook, a ring that holds the stem, a cut-out in the cover glass
  const G = new Geo(), dk = 0x202427; G.add(rbox(3.4, 0.55, 2.6, 0.2), dk, 0.45, 0, at(bx, H + 0.85, -hW + 0.5)); G.add(rbox(3.4, 3.2, 0.4, 0.15), dk, 0.45, 0, at(bx, H - 0.6, -hW - GT - 0.28)); G.add(rbox(3.0, 2.4, 0.35, 0.15), dk, 0.45, 0, at(bx, H - 0.4, -hW + 0.32)); G.add(new THREE.TorusGeometry(1.45, 0.24, 10, 34), dk, 0.45, 0, at(bx, H + 0.85, bz + 0.2, PI / 2)); G.add(new THREE.TorusGeometry(1.25, 0.16, 8, 30), dk, 0.45, 0, at(bx, H - 1.3, bz + 0.1, PI / 2)); for (let i = 0; i < 3; i++) G.add(rbox(0.22, 2.2, 0.22, 0.08), dk, 0.45, 0, at(bx + Math.cos(i * 2.1 + 0.5) * 1.32, H - 0.25, bz + 0.15 + Math.sin(i * 2.1 + 0.5) * 1.32)); grp.add(new THREE.Mesh(G.build(), shared.kit));
  // stems: a bush over the corner, one strand along the back, one over the side
  const B = V3(bx, H + 0.6, bz + 0.1), hang = Math.max(6, H * 0.8), sl = sx * (hL + 2.6), strands = up
    ? [[B, V3(bx - sx * 1.0, H + 6, bz - 0.6), V3(bx - sx * 2.0, H + 14, -hW - 1.4), V3(bx - sx * 0.5, H + 24, -hW - 2.6), V3(bx - sx * 4, H + 33, -hW - 2.4), V3(bx - sx * 13, H + 38, -hW - 1.6)], [B, V3(bx + sx * 1.2, H + 5, bz), V3(bx + sx * 3.0, H + 11, -hW - 0.8), V3(bx + sx * 5.5, H + 20, -hW - 2.2), V3(bx + sx * 7, H + 30, -hW - 2.6), V3(bx + sx * 10, H + 37, -hW - 2.0)]]
    : [[B, V3(bx - sx * 1.8, H + 4.4, bz - 0.5), V3(bx - sx * 7, H + 7.4, -hW - 0.4), V3(bx - sx * 14, H + 6.9, -hW - 1.0), V3(bx - sx * 21, H + 7.7, -hW - 0.7), V3(bx - sx * Math.min(31, hL * 1.45), H + 6.2, -hW - 0.2)], [B, V3(bx + sx * 1.6, H + 3.6, bz + 0.2), V3(sl - sx * 0.4, H + 2.6, bz + 1.4), V3(sl + sx * 0.4, H - hang * 0.30, bz + 2.4), V3(sl + sx * 1.0, H - hang * 0.66, bz + 2.0), V3(sl + sx * 0.4, H - hang, bz + 3.2)]];
  strands.push([B, V3(bx - sx * 0.3, H + 3.4, bz - 0.2), V3(bx + sx * 0.5, H + 7.4, bz + 0.1), V3(bx - sx * 0.6, H + 11.2, bz - 0.3)]);
  const crown = 9, order = [], stems = strands.map((pts, s) => { const c = new THREE.CatmullRomCurve3(pts), len = c.getLength(), g = tube(pts, 0.20, 6, 70), m = new THREE.Mesh(g, shared.vstem ||= new THREE.MeshStandardMaterial({ color: '#6f8a42', roughness: 0.6 })); grp.add(m); return { c, len, g, m, seg: 70, at: [] }; });
  for (let i = 0; i < crown; i++) { const st = stems[2], t = 0.22 + 0.78 * Math.pow((i + 0.5) / crown, 0.8), alt = i % 2 ? 1 : -1; order.push({ p: st.c.getPointAt(t), st, t, yaw: sx * alt * (0.55 + 0.5 * r()), pitch: r.range(-0.3, 0.1), roll: alt * r.range(0.05, 0.3), s: S * r.range(0.86, 1.10) }); }
  { const per = Math.ceil((VINE_N - crown) / 2); for (let i = 0; i < VINE_N - crown; i++) { const s = i % 2, st = stems[s], t = 0.09 + 0.91 * ((i >> 1) + 0.6) / per, p = st.c.getPointAt(Math.min(t, 1)), tg = st.c.getTangentAt(Math.min(t, 1)), alt = (i >> 1) % 2 ? 1 : -1, side = s === 1 && !up; order.push({ p, st, t, yaw: side ? sx * (PI / 2 - 0.75) + alt * r.range(0.4, 0.9) : alt * r.range(0.4, 1.0) + tg.x * 0.25, pitch: r.range(-0.4, 0.3), roll: alt * r.range(0, 0.42), s: S * r.range(0.68, 1.12) * (1 - 0.18 * t) }); } }
  const lg = vineLeafGeo(), aI = instAttr(VINE_N, 4), leaves = new THREE.InstancedMesh(lg, vineLeafMat(U), VINE_N), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); order.forEach((o, i) => { m.compose(o.p, q.setFromEuler(e.set(o.pitch, o.yaw, o.roll || 0, 'YXZ')), V3(o.s, o.s, o.s)); leaves.setMatrixAt(i, m); aI.setXYZW(i, i, r(), r(), 0); }); lg.setAttribute('aI', aI); leaves.frustumCulled = false; leaves.userData = { type: 'vine' }; grp.add(leaves);
  // roots: each is walked down centimetre by centimetre, lies down on the ground and goes round wood and stones
  const P = [], N = [], A = [], I = [], mains = [], nr = high ? 30 : 16, top = H - 1.0, n1 = V3(), Lx = 46, ring = (p, t, rad, s, f, rs, first) => { const a = Math.abs(t.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0), u = V3().crossVectors(t, a).normalize(), v = V3().crossVectors(t, u), o = P.length / 3; for (let j = 0; j < rs; j++) { const w = j / rs * TAU, x = u.x * Math.cos(w) + v.x * Math.sin(w), y = u.y * Math.cos(w) + v.y * Math.sin(w), z = u.z * Math.cos(w) + v.z * Math.sin(w); P.push(p.x + x * rad, p.y + y * rad, p.z + z * rad); N.push(x, y, z); A.push(s, f, rad, r()); } if (!first) for (let j = 0; j < rs; j++) { const b = o - rs + j, c = o - rs + (j + 1) % rs, d = o + j, g = o + (j + 1) % rs; I.push(b, d, c, c, d, g); } };
  for (let i = 0; i < nr; i++) {
    const a = r() * TAU, f = i < 6 ? r.range(0.88, 1) : Math.pow(r.range(0.28, 1), 0.8), p = V3(bx + Math.cos(a) * r.range(0.2, 1.0), top, bz + 0.1 + Math.sin(a) * r.range(0.2, 0.9)), dir = V3(Math.cos(a) * r.range(0.05, 0.42), -1, Math.sin(a) * r.range(0.02, 0.30) + 0.10).normalize(), rad = i < 6 ? r.range(0.10, 0.14) : r.range(0.04, 0.085), head = a, w1 = r() * 9, pts = [p.clone()], len = Math.round(Lx * f); let floor = false;
    for (let s = 1; s <= len; s++) { dir.x += 0.15 * Math.sin(s * 0.42 + w1) + 0.10 * Math.sin(s * 0.97 + w1 * 2.3) + r.gauss() * 0.06; dir.z += 0.14 * Math.cos(s * 0.36 + w1 * 1.7) + 0.09 * Math.sin(s * 0.83 + w1) + r.gauss() * 0.06; if (!floor) dir.y -= 0.22; else { dir.x += Math.cos(head) * 0.12; dir.z += Math.sin(head) * 0.12 + 0.03; } dir.normalize(); p.add(dir); p.x = clamp(p.x, -hL + 0.45, hL - 0.45); p.z = clamp(p.z, -hW + 0.45, hW - 0.8); if (solid) for (let c = 0; c < 2; c++) { const d = solid(p.x, p.y, p.z, n1); if (d < 0.35) p.addScaledVector(n1, 0.35 - d); } const g = soilAt(p.x, p.z) + 0.22; floor = p.y <= g + 0.05; if (p.y < g) { p.y = g; dir.y = Math.max(dir.y, 0); } pts.push(p.clone()); }
    pts.forEach((c, s) => { const t = V3().subVectors(pts[Math.min(s + 1, len)], pts[Math.max(s - 1, 0)]).normalize(); ring(c, t, rad * (1 - 0.35 * s / Lx), s, f, 5, s === 0); }); if (i < 6) mains.push({ pts, f, rad });
    for (let s = 3 + Math.floor(r() * 3); s < len; s += high ? r.range(0.8, 2.0) : 3) { const j = Math.floor(s), o = pts[j], b = r() * TAU, l = r.range(1.0, 3.2) * (1 - 0.4 * s / Lx), d = V3(Math.cos(b), -0.35 + 0.3 * r.gauss(), Math.sin(b)).normalize(), c = o.clone(); for (let h = 0; h <= 4; h++) { ring(c, d, 0.028, j + h * 1.6, f, 3, h === 0); d.y -= 0.12; d.x += r.gauss() * 0.12; d.z += r.gauss() * 0.12; d.normalize(); c.addScaledVector(d, l / 4); c.x = clamp(c.x, -hL + 0.2, hL - 0.2); c.z = clamp(c.z, -hW + 0.2, hW - 0.3); c.y = Math.max(c.y, soilAt(c.x, c.z) + 0.06); } }
  }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); rg.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); rg.setAttribute('aS', new THREE.Float32BufferAttribute(A, 4)); rg.setIndex(I);
  const roots = new THREE.Mesh(rg, patch(new THREE.MeshStandardMaterial({ roughness: 0.8 }), 'vineroot' + high, { uniforms: { ...U, ...PUSH.u }, vp: 'attribute vec4 aS; varying vec2 vS; uniform float uRt; ' + PLANT_V + PUSH_V(high),
    vb: 'float rl = max(uRt, .8) * aS.y, rk = smoothstep(rl, rl - min(3., rl * .5), aS.x); transformed -= normal * aS.z * (1. - rk); vS = vec2(clamp((rl - aS.x) / 24., 0., 1.), aS.w);',
    vw: 'float hs = clamp(aS.x * .05, 0., 1.) * smoothstep(uAq[0].z + .5, uAq[0].z - 2., w.y); w += (aqSway(w, uAq[1].y) * 1.1 + aqPush(w, -1.) * .8) * hs;',
    fp: 'varying vec2 vS;', fc: 'if (vS.x <= 0.) discard; { float n = texture2D(tAqN, vAqW.xy * .22 + vAqW.z * .1).r; vec3 c = mix(vec3(.62, .56, .42), vec3(.30, .205, .115), smoothstep(.05, .7, vS.x + (n - .4) * .5)); c = mix(c, vec3(.17, .19, .06), clamp(uAq[8].w * 1.2 + uAq[13].y * .25, 0., .6) * smoothstep(.4, .8, n + vS.x * .3)); diffuseColor.rgb = c * (.8 + .35 * vS.y); }' }));
  roots.frustumCulled = false; roots.userData = { type: 'vine' }; grp.add(roots);
  const crownP = new THREE.Mesh(new THREE.BoxGeometry(11, 9, 8), new THREE.MeshBasicMaterial({ visible: false })), rootP = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 5), new THREE.MeshBasicMaterial({ visible: false })); crownP.position.set(bx, H + 5.4, bz + 1); crownP.userData = rootP.userData = { type: 'vine' }; grp.add(crownP, rootP);
  let sk = -1, capsules = [];
  return { grp, base: V3(bx, H, bz), order, cur: { lf: null, rt: null, hp: 1 }, key: pos + (up ? 1 : 0), draw(lf, rt, hp) { U.uLf.value = lf; U.uRt.value = rt; U.uHp.value = hp; for (const st of stems) { let t = 0, prev = null; for (let i = 0; i < order.length; i++) { const o = order[i]; if (o.st !== st) continue; if (i < lf) { t = o.t; prev = i; continue; } const from = prev ?? (i <= crown + 1 && lf > crown - 1 ? i - 2 : null); if (from != null) t = lerp(t, o.t, clamp((lf - from) / Math.max(1, i - from))); break; } st.g.setDrawRange(0, Math.floor(clamp(t) * st.seg) * 6 * 6); } leaves.count = Math.min(VINE_N, Math.ceil(lf) + 1); roots.visible = rt > 0.3; const h = Math.max(1, Math.min(rt, H - 3)); rootP.scale.y = h; rootP.position.set(bx, H - 1.5 - h / 2, bz + 0.6); },
    solids(rt) { const q = Math.round(rt / 3); if (q === sk) return capsules; sk = q; capsules = []; for (const o of mains) { const n = Math.min(o.pts.length - 1, Math.floor(rt * o.f) - 1); for (let i = 0; i + 4 <= n; i += 4) { const q = capsule(o.pts[i], o.pts[i + 4], o.rad + 0.03); q.vine = 1; capsules.push(q); } } return capsules; },
    seats(rt, r2) { const out = []; for (const o of mains) { const n = Math.floor(rt * o.f) - 2; for (let i = 4; i < n; i += 2.6) { const a = o.pts[Math.floor(i)], b = o.pts[Math.floor(i) + 1], t = V3().subVectors(b, a).normalize(), w = r2() * TAU, u = V3(Math.cos(w), 0.25, Math.sin(w)); u.addScaledVector(t, -u.dot(t)).normalize(); out.push({ p: a.clone().addScaledVector(u, o.rad + 0.04), n: u }); } } return out; } };
}
function buildJar(ctx, shared) {                            // a cutting in a glass of water on the chest, two weeks before it moves
  const grp = new THREE.Group(), U = { uLf: { value: 9 }, uHp: { value: 1 } }, h = 9, G = new Geo(); grp.add(new THREE.Mesh(new THREE.CylinderGeometry(3.0, 2.7, h, 32, 1, true).translate(0, h / 2, 0), shared.hose)); G.add(cyl(2.7, 2.7, 0.5, 30), 0xbfcac6, 0.15, 0, at(0, 0.25, 0)); G.add(new THREE.TorusGeometry(3.0, 0.12, 8, 40), 0xd5dedb, 0.15, 0, at(0, h, 0, PI / 2)); G.add(cyl(2.72, 2.66, 0.08, 30), 0x9fb4ac, 0.05, 0, at(0, h * 0.62, 0)); G.add(tube([V3(0.8, 0.8, 0.3), V3(0.2, 5, 0.1), V3(-0.4, 10, 0), V3(-1.2, 15, 0.4), V3(-0.4, 19, 0.6)], 0.2, 6, 24), 0x6f8a42, 0.6); const r = makeRng(6); for (let i = 0; i < 5; i++) G.add(tube([V3(0.7, 1.4 + i * 0.4, 0.2), V3(0.7 + r.gauss() * 0.7, 1.0, r.gauss() * 0.7), V3(0.7 + r.gauss() * 1.1, 0.6, r.gauss() * 1.1)], 0.07, 5, 8), 0xe6dcc0, 0.8); grp.add(new THREE.Mesh(G.build(), shared.kit));
  const lg = vineLeafGeo(), aI = instAttr(4, 4), L = new THREE.InstancedMesh(lg, vineLeafMat(U), 4), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); [[-0.3, 10, 0.9], [-1.0, 13.6, -0.9], [-0.9, 16.4, 0.4], [-0.4, 18.8, -0.3]].forEach(([x, y, yaw], i) => { const s = 0.8 - i * 0.06; m.compose(V3(x, y, 0.2), q.setFromEuler(e.set(0.05, yaw, 0, 'YXZ')), V3(s, s, s)); L.setMatrixAt(i, m); aI.setXYZW(i, i, r(), r(), 0); }); lg.setAttribute('aI', aI); L.frustumCulled = false; grp.add(L); const px = new THREE.Mesh(new THREE.BoxGeometry(9, 22, 9), new THREE.MeshBasicMaterial({ visible: false })); px.position.y = 11; px.userData = { type: 'vine' }; grp.add(px); return { grp }; }

function buildHeater(ctx, shared) {                          // small glass heater on the right pane
  const { hL, hW, H, k, soilAt } = ctx, g = new THREE.Group(), len = clamp(H * 0.42, 8, 15), r = 0.82 * Math.max(0.85, k), G = new Geo();
  G.add(cyl(r * 1.18, r * 1.18, 1.5, 22), 0x131416, 0.4, 0, at(0, len / 2 + 0.75, 0)); G.add(cyl(r * 0.8, r * 1.1, 0.7, 22), 0x1d1f22, 0.4, 0, at(0, len / 2 + 1.8, 0)); for (let i = 0; i < 14; i++) G.add(rbox(0.1, 0.55, 0.14, 0.04, 1), 0x2a2d31, 0.4, 0, at(Math.cos(i / 14 * TAU) * r * 0.98, len / 2 + 1.75, Math.sin(i / 14 * TAU) * r * 0.98, 0, -i / 14 * TAU));
  G.add(tube([V3(0, len / 2 + 2, 0), V3(0, len / 2 + 5, -0.3), V3(1.2, H + 0.6 - 0, 0), V3(2.6, H - 1, 0.3), V3(3.6, 0, 1)].map((p, i) => { if (i > 1) p.y -= H * 0.42; return p; }), 0.19, 6, 40), 0x0f1011, 0.5);
  G.add(cyl(0.34, 0.34, len * 0.62, 12), 0xbdb5a2, 0.75, 0, at(0, -len * 0.10, 0)); for (let i = 0; i < 22; i++) G.add(new THREE.TorusGeometry(0.37, 0.035, 4, 11), 0x8d8f92, 0.35, 0.9, at(0, -len * 0.39 + i * len * 0.0275, 0, PI / 2 + 0.06));
  G.add(rbox(0.7, len * 0.86, 0.06, 0.03), 0xc9c2ae, 0.8, 0, at(0, 0, -0.42)); G.add(rbox(0.5, 1.4, 0.3, 0.06), 0xa9824c, 0.4, 0.7, at(0, len * 0.33, 0)); G.add(cyl(r * 0.96, r * 0.7, 0.35, 20), 0x1b1c1e, 0.5, 0, at(0, -len / 2 + 0.1, 0));
  const body = new THREE.Mesh(G.build(), shared.kit); g.add(body); const glass = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 26, 1, true), shared.clear); g.add(glass); const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 22, 8, 0, TAU, PI / 2, PI / 2).translate(0, -len / 2, 0), shared.clear); g.add(cap);
  const C = new Geo(); for (const y of [-len * 0.34, len * 0.34]) { C.add(new THREE.TorusGeometry(r + 0.05, 0.13, 8, 26), 0x17191b, 0.4, 0, at(0, y, 0, PI / 2)); cup(C, at(r + 0.55, y, 0, 0, -PI / 2)); } g.add(new THREE.Mesh(C.build(), shared.kit));
  const uOn = { value: 0 }, led = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.32, 4, 10), aqShader({ vs: VS_PLAIN, uniforms: { uOn }, fs: `uniform float uOn; void main(){ gl_FragColor = vec4(aqWater(mix(vec3(.05, .02, .01), vec3(2.6, .72, .10), uOn), vW), 1.); ${OUT} }` })); led.position.set(-0.1, len * 0.42, 0.46); g.add(led);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), aqShader({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vs: 'void main(){ vUv = uv; vec4 c = viewMatrix * modelMatrix * vec4(0., 0., 0., 1.); c.xy += position.xy; vW = vec3(0.); gl_Position = projectionMatrix * c; }', uniforms: { uOn }, fs: 'uniform float uOn; void main(){ float r = length(vUv - .5) * 2.; gl_FragColor = vec4(vec3(1., .36, .07) * uOn * (exp(-r * 6.) * .55) * (1. - smoothstep(.7, 1., r)), 1.); }' })); halo.position.copy(led.position).add(V3(0, 0, 0.6)); halo.renderOrder = 7; g.add(halo);
  g.position.set(hL - r - 1.15, Math.max(soilAt(hL * 0.9, -hW * 0.12) + len / 2 + 2.2, H * 0.46), -hW * 0.12); g.rotation.x = 0.05;
  const px = new THREE.Mesh(new THREE.BoxGeometry(r * 3, len + 4, r * 3), new THREE.MeshBasicMaterial({ visible: false })); px.userData = { type: 'heater' }; g.add(px);
  g.updateMatrixWorld(); const L2 = (x, y, z) => V3(x, y, z).applyMatrix4(g.matrixWorld), wire = [V3(0, len / 2 + 2, 0), V3(0, len / 2 + 5, -0.3), V3(1.2, H * 0.58 + 0.6, 0)].map((p) => p.applyMatrix4(g.matrixWorld));
  return { grp: g, uOn, x: g.position.x, z: g.position.z, r, solids: [capsule(L2(0, -len / 2, 0), L2(0, len / 2 + 1.6, 0), r, r * 1.16), ...pipe(wire, 0.19), ...[-1, 1].map((q) => capsule(L2(r, q * len * 0.34, 0), L2(r + 1.1, q * len * 0.34, 0), 0.3, 0.8))] };
}

function buildThermometer(ctx) {                             // liquid-crystal strip on the outside of the front pane
  const { hL, hW, H } = ctx, w = 1.0, h = Math.min(7.2, H * 0.27), u = { value: 23 }, g = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Mesh(g, aqShader({
    vs: VS_PLAIN, uniforms: { uT: u }, transparent: true,
    fs: `uniform float uT; float seg(vec2 p, vec2 a, vec2 b){ return step(a.x, p.x) * step(p.x, b.x) * step(a.y, p.y) * step(p.y, b.y); }
      float digit(vec2 p, float d){ // seven segments in 0..1
        d = floor(d + .5); float s = 0.; bool a = d != 1. && d != 4., b = d != 5. && d != 6., c = d != 2., dd = d != 1. && d != 4. && d != 7., e = d == 0. || d == 2. || d == 6. || d == 8., f = d != 1. && d != 2. && d != 3. && d != 7., g = d != 0. && d != 1. && d != 7.;
        if (a) s += seg(p, vec2(.1, .86), vec2(.9, 1.)); if (b) s += seg(p, vec2(.74, .5), vec2(.92, .96)); if (c) s += seg(p, vec2(.74, .04), vec2(.92, .5)); if (dd) s += seg(p, vec2(.1, 0.), vec2(.9, .14)); if (e) s += seg(p, vec2(.08, .04), vec2(.26, .5)); if (f) s += seg(p, vec2(.08, .5), vec2(.26, .96)); if (g) s += seg(p, vec2(.1, .43), vec2(.9, .57)); return min(s, 1.); }
      void main(){ vec2 p = vUv; float n = 9., i = floor(p.y * n), v = 16. + i * 2., f = fract(p.y * n); float hit = exp(-pow((uT - v) / 1.15, 2.)), near = clamp((uT - v) / 2., -1., 1.);
        vec3 lc = near > .25 ? vec3(.10, .16, .42) : near < -.25 ? vec3(.36, .16, .05) : vec3(.05, .42, .16); vec3 c = mix(vec3(.018, .018, .020), lc, hit); vec2 q = vec2((p.x - .22) / .56, (f - .2) / .6); float d = 0.; if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) d = q.x < .47 ? digit(vec2(q.x / .44, q.y), floor(v / 10.)) : digit(vec2((q.x - .56) / .44, q.y), mod(v, 10.));
        c = mix(c, vec3(.5) * (.25 + hit), d * .85); c += .05 * step(.93, f); vec2 b = abs(p - .5) * 2.; float a = 1. - smoothstep(.96, 1., max(b.x, b.y));
        vec3 L = uAq[17].rgb * .5 + uAq[10].rgb * uAq[1].x * .30 + .02; gl_FragColor = vec4(c * L + uAq[17].rgb * .012, a); ${OUT} }`,
  })); m.position.set(hL * 0.90, H * 0.60, hW + GT + 0.03); m.renderOrder = 21; m.userData = { type: 'thermometer' };
  return { mesh: m, u, solids: [roundBox(m.position.x, m.position.y, m.position.z, w / 2, h / 2, 0.05, 0.02)] };
}

// brown flocs that gather in hollows, and snail eggs
function buildDebris(ctx) {
  const { hL, hW, H, high, groundAt, soilAt, wood } = ctx, r = makeRng(ctx.seed + 91), N = high ? 420 : 220, g = new THREE.OctahedronGeometry(1, 0), P = g.attributes.position; g.setAttribute('normal', P.clone());
  for (let i = 0; i < P.count; i++) { const h = 0.5 + 0.9 * hash3(Math.round(P.getX(i) * 40), Math.round(P.getY(i) * 40), Math.round(P.getZ(i) * 40)); P.setXYZ(i, P.getX(i) * h, P.getY(i) * h, P.getZ(i) * h); }
  const inst = new THREE.InstancedMesh(g, null, N), aI = instAttr(N, 2), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < N; i++) { let x, z, t = 0; do { x = r.range(-0.97, 0.97) * hL; z = r.range(-0.97, 0.99) * hW; } while (fbm3(x * 0.16, z * 0.16, 4, 3) < 0.02 && t++ < 6); const s = r.range(0.07, 0.24); m.compose(V3(x, groundAt(x, z) + s * 0.12, z), q.setFromEuler(e.set(r.gauss() * 0.4, r() * 6, r.gauss() * 0.4)), V3(s * r.range(0.8, 1.9), s * 0.38, s)); inst.setMatrixAt(i, m); aI.setXY(i, r(), r()); }
  g.setAttribute('aI', aI); inst.material = patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'mulm', { vl: 3, uniforms: CLEAN.u, vp: 'attribute vec2 aI; varying float vR; uniform sampler2D tCln; ' + PLANT_V, vb: 'transformed *= smoothstep(aI.x * .9 + .03, aI.x * .9 + .13, uAq[13].z * (1. - texture2D(tCln, instanceMatrix[3].xz / (2. * uAq[0].xy) + .5).r)); vR = aI.y;', vw: 'w += aqSway(w, uAq[1].y) * .05;', fp: 'varying float vR;', vt: UPN('.6'), fc: 'diffuseColor.rgb = mix(vec3(.075, .048, .024), vec3(.165, .115, .062), vR);' });
  inst.frustumCulled = false;
  // ramshorn clutches: clear jelly with pale dots on the glass; nerite eggs: white grains on wood
  const eg = new THREE.IcosahedronGeometry(1, 0), E = high ? 90 : 50, eggs = (eg.setAttribute('normal', eg.attributes.position.clone()), new THREE.InstancedMesh(eg, null, E)), eI = instAttr(E, 2); let n = 0;
  for (let c = 0; c < 5 && n < E; c++) { const x = r.range(-0.8, 0.8) * hL, y = r.range(0.35, 0.8) * (H - 2); for (let i = 0; i < 13 && n < E; i++) { const a = i * 2.4, d = 0.085 * Math.sqrt(i); m.compose(V3(x + Math.cos(a) * d * 1.3, y + Math.sin(a) * d, hW - 0.05), q.identity(), V3(0.052, 0.052, 0.03)); eggs.setMatrixAt(n, m); eI.setXY(n, c / 5 * 0.9, 0); n++; } }
  while (n < E && wood) { const s = wood.samples[Math.floor(r() * wood.samples.length)]; if (s.p.y < soilAt(s.p.x, s.p.z) + 0.5) { if (r() < 0.02) break; continue; } q.setFromUnitVectors(V3(0, 0, 1), s.n); m.compose(s.p.clone().addScaledVector(s.n, 0.02), q, V3(0.075, 0.055, 0.03)); eggs.setMatrixAt(n, m); eI.setXY(n, r() * 0.9, 1); n++; }
  eggs.count = n; eg.setAttribute('aI', eI); eggs.material = patch(new THREE.MeshStandardMaterial({ roughness: 0.35 }), 'eggs', { vp: 'attribute vec2 aI; varying float vK; uniform float uE;', vb: 'transformed *= smoothstep(aI.x, aI.x + .1, uE); vK = aI.y;', fp: 'varying float vK;', fc: 'diffuseColor.rgb = mix(vec3(.26, .19, .085), vec3(.62, .60, .52), vK);', uniforms: buildDebris.u }); eggs.frustumCulled = false;
  return { mulm: inst, eggs };
}
buildDebris.u = { uE: { value: 0 } };

// ============================================================ 6b. distance to solid things, for creatures
// Fitted to the real meshes: wood is a set of tubes with the measured radius around the axis, a stone is a radius
// for every direction from its centre, the rest are capsules and boxes. No raycasts: a few microseconds per call.

class Solids {
  constructor() { this.cells = new Map(); this.static = []; this.gear = []; this.litter = []; this.live = []; this.skipLitter = false; this.version = 0; this.g = [0, 0, 0]; this.fn = (x, y, z, out) => this.dist(x, y, z, out); Object.defineProperty(this.fn, 'version', { get: () => this.version }); }
  // things that stand still are sorted into cells of space: a cell keeps those that can be the nearest for some point of it (found at the first visit)
  cell(i, j, k, key) {
    const C = 2.5, x = (i + 0.5) * C, y = (j + 0.5) * C, z = (k + 0.5) * C, all = [], out = []; let low = 1e3; for (const L of [this.static, this.gear, this.litter]) for (const s of L) { const d = s.f(x, y, z, null); all.push(d); if (d < low) low = d; }
    let n = 0; const top = Math.max(low, 0) * 1.6 + C * 0.8661 * 2.6 + 1; for (const L of [this.static, this.gear, this.litter]) for (const s of L) if (all[n++] <= top) out.push(s); if (this.cells.size > 30000) this.cells.clear(); this.cells.set(key, out); return out;
  }
  dist(x, y, z, out) {
    let best = 1e3, hit = null; const { static: A, gear: G, live: V, litter: D } = this;
    if (this.k0 !== A || this.k1 !== G || this.k2 !== D || this.n0 !== A.length || this.n1 !== G.length || this.n2 !== D.length || this.kv !== this.version) { this.cells.clear(); this.k0 = A; this.k1 = G; this.k2 = D; this.n0 = A.length; this.n1 = G.length; this.n2 = D.length; this.kv = this.version; }
    if (this.skipLitter || !(Math.abs(x) < 140 && Math.abs(y) < 140 && Math.abs(z) < 140)) { for (let n = 0; n < 3; n++) { if (n === 2 && this.skipLitter) break; const L = n === 0 ? A : n === 1 ? G : D; for (let j = 0; j < L.length; j++) { const s = L[j], bx = x - s.x, by = y - s.y, bz = z - s.z; if (Math.sqrt(bx * bx + by * by + bz * bz) - s.r > best) continue; const d = s.f(x, y, z, null); if (d < best) { best = d; hit = s; } } } } else {
      const i = Math.floor(x / 2.5), j = Math.floor(y / 2.5), k = Math.floor(z / 2.5), key = ((i + 64) << 16) | ((j + 64) << 8) | (k + 64), L = this.cells.get(key) || this.cell(i, j, k, key);
      for (let n = 0; n < L.length; n++) { const s = L[n], bx = x - s.x, by = y - s.y, bz = z - s.z, q = best + s.r; if (q < 0 || bx * bx + by * by + bz * bz > q * q) continue; const d = s.f(x, y, z, null); if (d < best) { best = d; hit = s; } } }
    for (let j = 0; j < V.length; j++) { const s = V[j], bx = x - s.x, by = y - s.y, bz = z - s.z; if (Math.sqrt(bx * bx + by * by + bz * bz) - s.r > best) continue; const d = s.f(x, y, z, null); if (d < best) { best = d; hit = s; } }
    if (out) { if (hit) { hit.f(x, y, z, this.g); out.set(this.g[0], this.g[1], this.g[2]); const l = out.length(); l > 1e-6 ? out.multiplyScalar(1 / l) : out.set(0, 1, 0); } else out.set(0, 1, 0); }
    return best;
  }
}
function capsule(a, b, ra, rb = ra) {                       // tapering rod
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l2 = dx * dx + dy * dy + dz * dz || 1e-6;
  return { rod: true, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, r: Math.sqrt(l2) / 2 + Math.max(ra, rb), f(x, y, z, g) { const t = clamp(((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / l2), px = x - a.x - dx * t, py = y - a.y - dy * t, pz = z - a.z - dz * t; if (g) { g[0] = px; g[1] = py; g[2] = pz; } return Math.sqrt(px * px + py * py + pz * pz) - ra - (rb - ra) * t; } };
}
function numericNormal(f, x, y, z, g) { const e = 0.04; g[0] = f(x + e, y, z) - f(x - e, y, z); g[1] = f(x, y + e, z) - f(x, y - e, z); g[2] = f(x, y, z + e) - f(x, y, z - e); }
function roundBox(cx, cy, cz, hx, hy, hz, rad = 0.4) {
  const core = (x, y, z) => { const a = Math.abs(x - cx) - hx + rad, b = Math.abs(y - cy) - hy + rad, c = Math.abs(z - cz) - hz + rad, u = Math.max(a, 0), v = Math.max(b, 0), w = Math.max(c, 0); return Math.sqrt(u * u + v * v + w * w) + Math.min(Math.max(a, b, c), 0) - rad; };
  return { x: cx, y: cy, z: cz, r: Math.hypot(hx, hy, hz), f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}
function cylinderY(cx, cz, y0, y1, R) {                     // upright, rounded edge
  const m = (y0 + y1) / 2, h = (y1 - y0) / 2, e = Math.min(0.4, R * 0.4), core = (x, y, z) => { const a = Math.hypot(x - cx, z - cz) - R + e, b = Math.abs(y - m) - h + e; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - e; };
  return { x: cx, y: m, z: cz, r: Math.hypot(R, h), f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}
function limbSolid(L) {                                     // one branch: nearest piece of the axis, then the measured radius on that side
  const step = Math.max(1, Math.round(0.9 / (L.len / (L.hull.length - 1)))), H = L.hull.filter((_, i) => i % step === 0 || i === L.hull.length - 1), n = H.length - 1, box = new THREE.Box3(), mean = H.map((h) => h.rad.reduce((s, q) => s + q, 0) / h.rad.length), sp = new THREE.Sphere();
  for (const h of H) box.expandByPoint(h.c); box.getBoundingSphere(sp); const C = new Float32Array((n + 1) * 3); H.forEach((h, i) => C.set([h.c.x, h.c.y, h.c.z], i * 3));
  const at_ = (h, x, y, z) => { const u = x * h.n.x + y * h.n.y + z * h.n.z, v = x * h.b.x + y * h.b.y + z * h.b.z, a = ((Math.atan2(v, u) / TAU + 1) % 1) * h.ang, i = Math.floor(a) % h.ang, f = a - Math.floor(a); return h.rad[i] * (1 - f) + h.rad[(i + 1) % h.ang] * f; };
  // cells of 1.25 cm around the branch, each with the pieces that can be the nearest there
  const Q = 1.25, x0 = Math.floor(box.min.x - 5), y0 = Math.floor(box.min.y - 5), z0 = Math.floor(box.min.z - 5), nx = Math.ceil((box.max.x + 5 - x0) / Q), ny = Math.ceil((box.max.y + 5 - y0) / Q), nz = Math.ceil((box.max.z + 5 - z0) / Q), cells = new Array(nx * ny * nz), D = new Float64Array(n);
  const part = (x, y, z) => {
    const i = Math.floor((x - x0) / Q), j = Math.floor((y - y0) / Q), k = Math.floor((z - z0) / Q); if (!(i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz)) return null; const c = (k * ny + j) * nx + i; if (cells[c]) return cells[c];
    x = x0 + (i + 0.5) * Q; y = y0 + (j + 0.5) * Q; z = z0 + (k + 0.5) * Q; let low = 1e9; for (let i = 0; i < n; i++) { const q = i * 3, ax = C[q], ay = C[q + 1], az = C[q + 2], dx = C[q + 3] - ax, dy = C[q + 4] - ay, dz = C[q + 5] - az, t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz || 1e-6)), px = x - ax - dx * t, py = y - ay - dy * t, pz = z - az - dz * t; low = Math.min(low, D[i] = Math.sqrt(px * px + py * py + pz * pz) - mean[i] - (mean[i + 1] - mean[i]) * t); }
    const out = []; for (let i = 0; i < n; i++) if (D[i] <= low + Q * 0.8661 * 2.5 + 0.1) out.push(i); return cells[c] = out;
  };
  return { x: sp.center.x, y: sp.center.y, z: sp.center.z, r: sp.radius + Math.max(...mean) * 1.35, f(x, y, z, g) {
    let bd = 1e9, bi = 0, bt = 0; const N = part(x, y, z), m = N ? N.length : n; for (let w = 0; w < m; w++) { const i = N ? N[w] : w, q = i * 3, ax = C[q], ay = C[q + 1], az = C[q + 2], dx = C[q + 3] - ax, dy = C[q + 4] - ay, dz = C[q + 5] - az, t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz || 1e-6)), px = x - ax - dx * t, py = y - ay - dy * t, pz = z - az - dz * t, d = Math.sqrt(px * px + py * py + pz * pz) - mean[i] - (mean[i + 1] - mean[i]) * t; if (d < bd) { bd = d; bi = i; bt = t; } }
    const q = bi * 3, px = x - lerp(C[q], C[q + 3], bt), py = y - lerp(C[q + 1], C[q + 4], bt), pz = z - lerp(C[q + 2], C[q + 5], bt); if (g) { g[0] = px; g[1] = py; g[2] = pz; }
    return bd > 3 ? bd : Math.sqrt(px * px + py * py + pz * pz) - lerp(at_(H[bi], px, py, pz), at_(H[bi + 1], px, py, pz), bt); } };
}
function stoneSolid({ local, m }) {                         // radius by direction, 40 x 20
  const NU = 40, NV = 20, sum = new Float32Array(NU * NV), cnt = new Float32Array(NU * NV), R = new Float32Array(NU * NV), pos = V3(), q = new THREE.Quaternion(), s = V3(), inv = new THREE.Quaternion(), p = V3(); m.decompose(pos, q, s); inv.copy(q).invert(); let max = 0;
  const uv = (x, y, z, l) => [((Math.atan2(z, x) / TAU + 1) % 1) * NU, (Math.asin(clamp(y / l, -1, 1)) / PI + 0.5) * (NV - 1)];
  for (let i = 0; i < local.length; i += 3) { const l = Math.hypot(local[i], local[i + 1], local[i + 2]), [u, v] = uv(local[i], local[i + 1], local[i + 2], l), k = (Math.round(v)) * NU + Math.floor(u) % NU; sum[k] += l; cnt[k]++; max = Math.max(max, l); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { let a = 0, w = 0; for (let r = 0; r < 12 && w < 1; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const jj = j + dj; if (jj < 0 || jj >= NV) continue; const k = jj * NU + ((i + di) % NU + NU) % NU; a += sum[k]; w += cnt[k]; } R[j * NU + i] = a / Math.max(w, 1); }
  // the distance along the ray from the centre is too long on steep sides: corrected with the slope of the radius
  const SL = new Float32Array(NU * NV); for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const k = j * NU + i, el = (j / (NV - 1) - 0.5) * PI, du = (R[j * NU + (i + 1) % NU] - R[j * NU + (i + NU - 1) % NU]) / (2 * TAU / NU * Math.max(0.35, Math.cos(el)) * R[k]), lo = Math.max(0, j - 1), hi = Math.min(NV - 1, j + 1), dv = (R[hi * NU + i] - R[lo * NU + i]) / ((hi - lo) * PI / (NV - 1) * R[k]); SL[k] = 1 / Math.sqrt(1 + Math.min(2, du * du + dv * dv)); }
  const look = (T, u, v) => { const i = Math.floor(u - 0.5 + NU) % NU, a = (u - 0.5 + NU) % 1, j = Math.min(NV - 2, Math.floor(v)), b = v - j, i2 = (i + 1) % NU; return lerp(lerp(T[j * NU + i], T[j * NU + i2], a), lerp(T[(j + 1) * NU + i], T[(j + 1) * NU + i2], a), b); };
  const core = (x, y, z) => { p.set(x - pos.x, y - pos.y, z - pos.z).applyQuaternion(inv); const l = p.length() || 1e-4, u = ((Math.atan2(p.z, p.x) / TAU + 1) % 1) * NU, v = (Math.asin(clamp(p.y / l, -1, 1)) / PI + 0.5) * (NV - 1); return (l - look(R, u, v)) * look(SL, u, v); };
  return { x: pos.x, y: pos.y, z: pos.z, r: max, f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}
function caveSolid(c) {                                     // a vault that is open in front: fish may hide in it
  const P = c.mesh.position, a = c.mesh.rotation.y, cs = Math.cos(a), sn = Math.sin(a), { R, D, th } = c;
  const core = (x, y, z) => { const wx = x - P.x, wz = z - P.z, lx = wx * cs - wz * sn, lz = wx * sn + wz * cs, ly = y - P.y, t = clamp(0.5 - lz / D), r = Math.hypot(lx, ly), rr = R * (1 - 0.16 * t * t) - th / 2;
    const s = Math.abs(r - rr) - th / 2, e = Math.abs(lz) - D / 2, shell = Math.hypot(Math.max(s, 0), Math.max(e, 0)) + Math.min(Math.max(s, e), 0), b0 = r - rr, b1 = Math.abs(lz + D / 2 + 0.15) - 0.22, back = Math.hypot(Math.max(b0, 0), Math.max(b1, 0)) + Math.min(Math.max(b0, b1), 0); return Math.min(shell, back); };
  return { x: P.x, y: P.y + R * 0.4, z: P.z, r: Math.hypot(R, D / 2) + 0.6, f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}
const pipe = (pts, r) => { const c = new THREE.CatmullRomCurve3(pts), n = 12, out = []; for (let i = 0; i < n; i++) out.push(capsule(c.getPointAt(i / n), c.getPointAt((i + 1) / n), r)); return out; };

// a dry leaf on the floor: a curled sheet, stored as the grid of its own mesh
function leafSheet({ P, nu, nv, cx, cz, c, s, L, wide }) {
  const T = 0.11, N = nu + 1; let y0 = 1e9, y1 = -1e9; for (let i = 1; i < P.length; i += 3) { y0 = Math.min(y0, P[i]); y1 = Math.max(y1, P[i]); }
  const core = (x, y, z) => { const dx = x - cx, dz = z - cz, across = dx * c + dz * s, along = -dx * s + dz * c, v = clamp(along / L + 0.5), w = Math.max(wide(v), 0.02), a = clamp(across / w, -1, 1), g = (a * 0.5 + 0.5) * nu, h = v * nv, i = Math.min(nu - 1, Math.floor(g)), j = Math.min(nv - 1, Math.floor(h)), fu = g - i, fv = h - j, k = (j * N + i) * 3;
    const q = (o) => lerp(lerp(P[k + o], P[k + 3 + o], fu), lerp(P[k + N * 3 + o], P[k + N * 3 + 3 + o], fu), fv), e = x - q(0), f = y - q(1), m = z - q(2); return Math.sqrt(e * e + f * f + m * m) - T; };
  return { x: cx, y: (y0 + y1) / 2, z: cz, r: Math.hypot(L / 2, (y1 - y0) / 2) + 0.4, f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}

// ============================================================ 6c. distance to plants, for fish
// soft(x, y, z, outNormal?) → cm to the nearest stem, anubias leaf or floating root, at most 5. The envelope of a stem is
// its stalk with the inner half of the leaves: the outer halves give way (see pushers). Moss is not included.
class SoftField {
  constructor() { this.shapes = []; this.cells = new Map(); this.version = 0; this.g = [0, 0, 0]; this.C = 2.6; this.fn = (x, y, z, out) => this.dist(x, y, z, out); Object.defineProperty(this.fn, 'version', { get: () => this.version }); }
  set(shapes) { this.shapes = shapes; this.cells.clear(); this.version++; }
  // shapes that can be the nearest one for some point of the cell; found when the cell is visited first
  cell(i, j, k) {
    const C = this.C, x = (i + 0.5) * C, y = (j + 0.5) * C, z = (k + 0.5) * C, h = C * 0.8661, near = []; let low = 5 + h;
    for (const s of this.shapes) { const b = Math.hypot(x - s.x, y - s.y, z - s.z) - s.r; if (b > low + 2 * h) continue; const d = s.f(x, y, z, null); if (d < low) low = d; near.push(d, s); }
    const out = []; for (let n = 0; n < near.length; n += 2) if (near[n] <= low + 2 * h + 0.05) out.push(near[n + 1]); this.cells.set(((i + 64) << 16) | ((j + 64) << 8) | (k + 64), out); return out;
  }
  dist(x, y, z, out) {
    const C = this.C, i = Math.floor(x / C), j = Math.floor(y / C), k = Math.floor(z / C), L = this.cells.get(((i + 64) << 16) | ((j + 64) << 8) | (k + 64)) || this.cell(i, j, k); let best = 5, hit = null;
    for (let n = 0; n < L.length; n++) { const s = L[n]; if (s.rod) { const bx = x - s.x, by = y - s.y, bz = z - s.z, q = best + s.r; if (q < 0 || bx * bx + by * by + bz * bz > q * q) continue; } const d = s.f(x, y, z, null); if (d < best) { best = d; hit = s; } }
    if (out) { if (hit) { hit.f(x, y, z, this.g); out.set(this.g[0], this.g[1], this.g[2]); const l = out.length(); l > 1e-6 ? out.multiplyScalar(1 / l) : out.set(1, 0, 0); } else out.set(0, 1, 0); }
    return best;
  }
}
// flat ellipsoid: centre, unit axes and half sizes
function plate(c, X, Y, Z, a, b, d) {
  const core = (x, y, z) => { const dx = x - c.x, dy = y - c.y, dz = z - c.z, u = (dx * X.x + dy * X.y + dz * X.z) / a, v = (dx * Y.x + dy * Y.y + dz * Y.z) / b, w = (dx * Z.x + dy * Z.y + dz * Z.z) / d, k0 = Math.sqrt(u * u + v * v + w * w), k1 = Math.sqrt(u * u / (a * a) + v * v / (b * b) + w * w / (d * d)); return k0 < 1e-4 ? -Math.min(a, b, d) : k0 * (k0 - 1) / k1; };
  return { x: c.x, y: c.y, z: c.z, r: Math.max(a, b, d), f(x, y, z, g) { if (g) numericNormal(core, x, y, z, g); return core(x, y, z); } };
}
function plantShapes(T, ctx, p, level) {
  const out = [], { hL, hW } = ctx, top = level - 0.35;
  if (p.stems > 0.01) for (const s of T.stems.pts) {      // same curve as in the vertex shader
    if (s.r > 0.42 + 0.62 * p.stems) continue; const H = s.h * (0.10 + 0.84 * p.stems), n = Math.max(1, Math.ceil(H / 2.4)), l = Math.hypot(s.lx, s.lz) || 1, R = s.reach * (0.82 + 0.3 * Math.min(p.stems, 1.2)) * 0.42 * (0.5 + 0.5 * p.health), at_ = (t) => { let x = s.x + s.lx * t * t * 0.011, y = s.y + t, z = s.z + s.lz * t * t * 0.011; const o = Math.max(y - top, 0); y -= o * 1.02; x += s.lx / l * o * 0.92; z += s.lz / l * o * 0.92; return V3(clamp(x, -hL + 0.7, hL - 0.7), y, clamp(z, -hW + 0.7, hW - 0.7)); };
    let a = at_(0); for (let i = 1; i <= n; i++) { const b = at_(H * i / n); out.push(capsule(a, b, i === 1 ? R * 0.7 : R, i === n ? R * 0.5 : R)); a = b; }
  }
  if (p.anubias > 0.01) for (const t of T.anubias.tips) { const as = smooth(t.g - 0.02, t.g + 0.25, p.anubias) * (0.72 + 0.24 * Math.min(p.anubias, 1.5)); if (as < 0.15) continue; const e = t.m.elements, X = V3(e[0], e[1], e[2]).normalize(), Y = V3(e[4], e[5], e[6]).normalize(), Z = V3(e[8], e[9], e[10]).normalize(), k = t.s * as, w = (x, y) => V3(x * as, y * as, 0).applyMatrix4(t.m); out.push(plate(w(1.62, 0.97), X, Y, Z, 0.80 * k, 0.15 * k + 0.05, 0.56 * k), capsule(w(0, 0), w(0.95, 0.84), 0.06 * k)); }
  if (p.floats > 0.01 && level > 3) for (const o of T.floats.ros) { const fs = smooth(o.g - 0.02, o.g + 0.2, p.floats) * (0.62 + 0.30 * Math.min(p.floats, 1.4)); if (fs < 0.2) continue; const len = o.root * fs * (0.35 + 0.75 * Math.min(p.floats, 1.2)) * 0.8; out.push(capsule(V3(o.x, level - 0.1, o.z), V3(o.x, level - Math.max(len, 0.5), o.z), 0.55 * o.s * fs, 0.30 * o.s * fs)); }
  return out;
}

// ---------- animals push leaves aside. pushers: x, y, z, radius (0 = free place), written by creatures.js on every tick
const PUSH = { max: 24, in: new Float32Array(4 * 24), now: new Float32Array(4 * 24), u: { uPu: { value: null } } }; PUSH.u.uPu.value = PUSH.now;
function gatherPushers(n, siphon) {                         // moves the used places to the front; the bell of the siphon comes first
  const o = PUSH.now, a = PUSH.in; let k = 0; const add = (x, y, z, r) => { if (k < n && r > 0) { const i = k++ * 4; o[i] = x; o[i + 1] = y; o[i + 2] = z; o[i + 3] = r; } };
  if (siphon.active) { const q = siphon.S; add(q.x, q.y + 1.6, q.z, siphon.BR + 0.4); add(q.x, q.y + 6.5, q.z, siphon.BR + 0.4); add(q.x, q.y + 11, q.z, 1.1); }
  for (let i = 0; i < a.length; i += 4) add(a[i], a[i + 1], a[i + 2], a[i + 3]); if (k < PUSH.max) o[k * 4 + 3] = 0; return k;
}

// ============================================================ 7. room: wall, floor, chest and the four places

const ROOM = { ch: { x0: -48, x1: 48 }, zw: -18, fy: -72, win: 0 };      // chest span, wall z, floor y, 1 = window in the back wall
const uRoom = { value: new THREE.Vector4(-18, -72, 0, 0) };             // wall z, floor y, window in the back wall, room pass flag
const uChest = { value: new THREE.Vector4(-48, 48, 20, -17) };          // x0, x1, front z, back z
const ROOM_GL = /* glsl */`
uniform vec4 uRoom, uChest;
// direct light from the window; the shape of the window is projected along the light
float winMask(vec2 h, vec4 r, float s){ vec2 a = smoothstep(r.xy - s, r.xy + s, h) * (1. - smoothstep(r.zw - s, r.zw + s, h)); float mx = mix(r.x, r.z, .5); return a.x * a.y * (1. - .9 * (1. - smoothstep(s * .3, s * 1.1 + 2., abs(h.x - mx)))) * (1. - .75 * (1. - smoothstep(s * .3, s * 1.0 + 1.6, abs(h.y - mix(r.y, r.w, .70))))); }
vec3 roomDirect(vec3 p, vec3 n){
  if (uRoom.z > .5) { vec3 s = uAq[15].xyz; float t = (uRoom.x - 9. - p.z) / min(s.z, -.05); vec3 h = p + s * t; return uAq[14].rgb * uAq[14].w * winMask(h.xy, vec4(-62., 8., 12., 96.), 1. + t * .02) * max(dot(n, s), 0.) * 1.5 * step(uRoom.x + .5, p.z); }
  vec3 s = normalize(vec3(-.80, .30, .46)); float t = (p.x + 118.) / .80; vec3 h = p + s * t; float m = winMask(h.zy, vec4(-8., 12., 82., 112.), 1.6 + t * .030);
  return uAq[17].rgb * m * max(dot(n, s), 0.) * 2.1;
}
vec3 roomAmb(vec3 p, vec3 n){                             // sky light from the left, bounce from the floor
  float side = uRoom.z > .5 ? .75 + .25 * n.z : .62 + .38 * smoothstep(90., -60., p.x); return uAq[17].rgb * side * (.50 + .28 * n.y + .22 * max(-n.x, 0.) + .20 * max(n.z, 0.)); }
vec3 lampSpill(vec3 p, vec3 n){                           // light that leaves the tank and the lamp
  vec3 s = vec3(0.); float ly = uAq[0].w + 3.6; for (int i = 0; i < 3; i++) { vec3 d = vec3((float(i) - 1.) * uAq[0].x * .75, ly, 0.) - p; float r2 = dot(d, d); s += max(dot(n, d) / sqrt(r2), 0.) / (r2 + 60.) * (.22 + .78 * smoothstep(-14., 10., ly - p.y)) ; }
  vec3 q = abs(p - vec3(0., uAq[0].w * .5, 0.)) - vec3(uAq[0].x + .5, uAq[0].w * .5, uAq[0].y + .5); float d = length(max(q, 0.));
  return uAq[10].rgb * uAq[1].x * (s * 62. * vec3(1., .98, .92) + vec3(.10, .15, .14) * exp(-d * .085)); }
uniform sampler2D tWal, tWalN, tPla, tPlaN;
vec3 walnut(vec3 p, vec3 n){
  vec2 q = abs(n.y) > .6 ? p.xz * vec2(1., 1.) + vec2(3., 71.) : abs(n.z) > .6 ? p.xy + vec2(0., 23.) : p.zy + vec2(60., 11.); vec2 u = q.yx * vec2(1. / 34., 1. / 62.);   // grain runs along the board
  vec3 c = texture2D(tWal, u).rgb * .72 + texture2D(tWal, u * vec2(.43, .37) + .31).rgb * .28; float b = texture2D(tAqN, q * .006).r; return c * (.95 + .50 * b) * vec3(1.02, .93, .86); }
vec3 walnutN(vec3 p, vec3 n){ vec2 q = abs(n.y) > .6 ? p.xz + vec2(3., 71.) : abs(n.z) > .6 ? p.xy + vec2(0., 23.) : p.zy + vec2(60., 11.); vec3 t = texture2D(tWalN, q.yx * vec2(1. / 34., 1. / 62.)).xyz * 2. - 1.; vec2 g = t.yx * .9; return normalize(n + (abs(n.y) > .6 ? vec3(g.x, 0., g.y) : abs(n.z) > .6 ? vec3(g, 0.) : vec3(0., g.y, g.x))); }
`;
const roomShader = (fs, opt = {}) => aqShader({ vs: 'varying vec3 vN; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }', fs: 'varying vec3 vN;\n' + ROOM_GL + fs, ...opt, uniforms: { uRoom, uChest, ...txs({ tWal: 'walnut_c', tWalN: 'walnut_n', tPla: 'plaster_c', tPlaN: 'plaster_n' }), ...(opt.uniforms || {}) } });

function chestMaterial(fade) {                              // fade: the sharp copy melts into the blurred room towards the wall
  const lit = fade ? /* glsl */`uniform sampler2D tTl; vec4 tlA, tlB;
    void tLight(vec3 p, vec3 n){ vec2 u = vec2((p.x - uChest.x) / (uChest.y - uChest.x), n.y > .5 ? (p.z - uChest.w) / (uChest.z - uChest.w) : (p.y - uRoom.y) / (${(-GT - 0.6).toFixed(3)} - uRoom.y)); u = clamp(u, vec2(.0079, .0157), vec2(.9921, .9843)) * vec2(.5, .5); if (n.y <= .5) u.y += .5; tlA = textureLod(tTl, u, 0.); tlB = textureLod(tTl, u + vec2(.5, 0.), 0.); }
    vec3 tDirect(vec3 n){ if (abs(n.x) > .6) return roomDirect(vW, n); return uRoom.z > .5 ? uAq[14].rgb * (uAq[14].w * tlB.x * max(dot(n, uAq[15].xyz), 0.)) : uAq[17].rgb * (tlB.x * max(dot(n, vec3(-.82444, .30916, .47405)), 0.)); }
    vec3 tSpill(vec3 n){ if (abs(n.x) > .6) return lampSpill(vW, n); return uAq[10].rgb * uAq[1].x * (max(dot(n, tlA.xyz), 0.) * vec3(1., .98, .92) + vec3(.10, .15, .14) * tlA.w); }
    ` : 'void tLight(vec3 p, vec3 n){} vec3 tDirect(vec3 n){ return roomDirect(vW, n); } vec3 tSpill(vec3 n){ return lampSpill(vW, n); }\n';
  return roomShader(lit + /* glsl */`void main(){
    vec3 p = vW, n0 = normalize(vN), n = n0, rd = normalize(p - uAq[8].xyz); vec3 c = walnut(p, n0); n = walnutN(p, n0); tLight(p, n0); float f = texture2D(tAqN, p.xz * vec2(.02, .5) + p.y * .4).g;
    if (n.z > .6) { // two drawers: shadow gaps
      float y = p.y + 1.1, mid = (uChest.x + uChest.y) * .5; float g = min(min(abs(y + 3.4), abs(y + 27.)), min(min(abs(p.x - mid), abs(p.x - uChest.x - 2.6)), abs(uChest.y - 2.6 - p.x))); float in_ = step(-49., y) * step(y, -3.3); g = min(g, abs(y + 49.)); c *= mix(1., .10, (1. - smoothstep(.10, .26, g)) * step(-49.2, y) * step(y, -3.2) * step(uChest.x + 2.3, p.x) * step(p.x, uChest.y - 2.3)); }
    vec3 q = abs(p - vec3(0., 0., 0.)) - vec3(uAq[0].x + .9, 0., uAq[0].y + .9); float d = length(max(vec2(q.x, q.z), 0.)); float ao = n.y > .5 ? mix(.12, 1., smoothstep(-.1, 2.6, d) * .6 + .4 * smoothstep(0., 9., d)) : 1.; ao *= n.z > .6 ? mix(.5, 1., smoothstep(-.6, -4., p.y + 1.1)) : 1.;
    vec3 L = roomAmb(p, n) * ao + tDirect(n) * (n.y > .5 ? mix(.35, 1., smoothstep(0., 3., d)) : 1.); L += tSpill(n) * ao * (n.y > .5 ? .55 : .5) * (n.z > .5 ? .7 : 1.);
    if (n.y > .5 && p.z > uAq[0].y) { float dz = p.z - uAq[0].y; L += uAq[10].rgb * uAq[1].x * vec3(.16, .20, .175) * exp(-dz * .13) * (1. - smoothstep(uAq[0].x * .8, uAq[0].x * 1.35, abs(p.x))) * smoothstep(0., 2., dz) * step(.05, uAq[0].z); }
    vec3 col = c * L; float fr = .035 + .5 * pow(1. - abs(dot(rd, n)), 5.); vec3 R = reflect(rd, n);                     // satin finish mirrors the glowing tank
    if (n.y > .5) { float t = (uAq[0].y + .5 - p.z) / min(R.z, -.02); vec3 h = p + R * t; float rough = .5 + .10 * h.y; float m = (1. - smoothstep(uAq[0].x - 1. - rough, uAq[0].x + rough, abs(h.x))) * (1. - smoothstep(uAq[0].z * .75, uAq[0].z + rough * 2., h.y)) * step(0., t);
      col += uAq[10].rgb * uAq[1].x * mix(vec3(.10, .11, .085), vec3(.12, .20, .16), smoothstep(2., 14., h.y)) * m * fr * 2.2 * (.7 + .5 * f); col += uAq[17].rgb * fr * .55 * (.7 + .5 * f); }
    else col += uAq[17].rgb * fr * .3;
    float a = 1.; ${fade ? 'if (n.y > .5) a = smoothstep(uChest.w + .5, -uAq[0].y - .2, p.z);' : ''} gl_FragColor = vec4(col, a); ${OUT} }`, fade ? { transparent: true, uniforms: { tTl: { value: null } } } : {});
}
// The sharp table fills a third of the frame, and the wide soft light on it never changes its shape, only its strength. So where it falls is worked out
// once for each tank and place and kept as a small picture: left half the pull of the lamps and the glow of the tank, right half the window;
// lower half the top of the table, upper half its front
function tableLight(ctx) {
  const N = 64, D = new Uint16Array(N * 2 * N * 4), half = THREE.DataUtils.toHalfFloat, [x0, x1, zf, zb] = uChest.value.toArray(), [zw, fy, win] = uRoom.value.toArray(), yt = -GT - 0.6, { hL, hW, H } = ctx, sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mask = (hx, hy, r, s) => { const bar = (x, m, k) => 1 - sm(s * 0.3, s * k[0] + k[1], Math.abs(x - m)); return sm(r[0] - s, r[0] + s, hx) * sm(r[1] - s, r[1] + s, hy) * (1 - sm(r[2] - s, r[2] + s, hx)) * (1 - sm(r[3] - s, r[3] + s, hy)) * (1 - 0.9 * bar(hx, lerp(r[0], r[2], 0.5), [1.1, 2])) * (1 - 0.75 * bar(hy, lerp(r[1], r[3], 0.7), [1, 1.6])); };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const top = j < N / 2, v = ((top ? j : j - N / 2) + 0.5) / (N / 2), x = lerp(x0, x1, (i + 0.5) / N), y = top ? yt : lerp(fy, yt, v), z = top ? lerp(zb, zf, v) : zf, d = [0, 0, 0], ly = H + 3.6;
    for (let k = -1; k < 2; k++) { const a = k * hL * 0.75 - x, b = ly - y, c = -z, r2 = a * a + b * b + c * c, w = 62 * (0.22 + 0.78 * sm(-14, 10, b)) / Math.sqrt(r2) / (r2 + 60); d[0] += a * w; d[1] += b * w; d[2] += c * w; }
    const q = [Math.max(Math.abs(x) - hL - 0.5, 0), Math.max(Math.abs(y - H / 2) - H / 2, 0), Math.max(Math.abs(z) - hW - 0.5, 0)], glow = Math.exp(-Math.hypot(...q) * 0.085); let m;
    if (win > 0.5) { const s = [AQ[60], AQ[61], AQ[62]], t = (zw - 9 - z) / Math.min(s[2], -0.05); m = mask(x + s[0] * t, y + s[1] * t, [-62, 8, 12, 96], 1 + t * 0.02) * 1.5 * (z >= zw + 0.5 ? 1 : 0); } else { const t = (x + 118) / 0.8; m = mask(z + 0.47405 * t, y + 0.30916 * t, [-8, 12, 82, 112], 1.6 + t * 0.03) * 2.1; }
    const o = (j * N * 2 + i) * 4, u = o + N * 4; D[o] = half(d[0]); D[o + 1] = half(d[1]); D[o + 2] = half(d[2]); D[o + 3] = half(glow); D[u] = half(m); D[u + 3] = half(1);
  }
  const t = new THREE.DataTexture(D, N * 2, N, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

function chestGeometry(x0, x1, z0, z1, fy) {
  const G = new Geo(), w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, y1 = -GT - 0.6, h = Math.min(52, y1 - fy - 14);
  G.add(rbox(w, 2.2, d, 0.35, 3), 0xffffff, 0.5, 0, at(cx, y1 - 1.1, cz)); G.add(rbox(w - 1.6, h - 2, d - 1.6, 0.3, 2), 0xffffff, 0.5, 0, at(cx, y1 - 1.1 - h / 2, cz));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) G.add(cyl(2.1, 1.2, y1 - h - fy, 14), 0xffffff, 0.5, 0, at(cx + sx * (w / 2 - 6), (y1 - h + fy) / 2, cz + sz * (d / 2 - 5)));
  return G.build(0);
}

// a plain phone leaning on the front glass while the size is being chosen: everyone knows how big it is
function buildPhone(scene) {
  let grp = null; const W0 = 7.2, H0 = 14.8, D0 = 0.8;
  const make = () => {
    grp = new THREE.Group(); const rr = (w, h, r) => { const s = new THREE.Shape(), x = w / 2, y = h / 2; s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y); s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y); return s; };
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(rr(W0 - 0.16, H0 - 0.16, 1.15), { depth: D0 - 0.16, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2, curveSegments: 10 }), new THREE.MeshStandardMaterial({ color: 0x34383c, roughness: 0.45, metalness: 0.5 })); body.position.z = -D0 + 0.08;
    const c = document.createElement('canvas'); c.width = 360; c.height = 740; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 740); gr.addColorStop(0, '#173a44'); gr.addColorStop(0.6, '#1f5b5c'); gr.addColorStop(1, '#2d7a68'); g.fillStyle = gr; g.fillRect(0, 0, 360, 740);
    g.strokeStyle = g.fillStyle = '#f4f1e8'; g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(84, 60); g.lineTo(84, 680); g.moveTo(60, 88); g.lineTo(84, 58); g.lineTo(108, 88); g.moveTo(60, 652); g.lineTo(84, 682); g.lineTo(108, 652); g.stroke(); g.textAlign = 'center'; g.font = '800 176px "Sofia Sans Condensed", "Arial Narrow", sans-serif'; g.fillText('15', 226, 390); g.font = '700 104px "Sofia Sans Condensed", "Arial Narrow", sans-serif'; g.fillText('см', 226, 488);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; const sg = new THREE.ShapeGeometry(rr(W0 - 0.5, H0 - 0.5, 0.95), 10), P = sg.attributes.position, uv = []; for (let i = 0; i < P.count; i++) uv.push(P.getX(i) / (W0 - 0.5) + 0.5, P.getY(i) / (H0 - 0.5) + 0.5); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const scr = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map, color: 0x9a9a9a })); scr.position.z = 0.17;
    const s = document.createElement('canvas'); s.width = s.height = 64; const q = s.getContext('2d'), rg = q.createRadialGradient(32, 32, 2, 32, 32, 31); rg.addColorStop(0, 'rgba(0,0,0,.75)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = rg; q.fillRect(0, 0, 64, 64); const sh = new THREE.Mesh(new THREE.PlaneGeometry(11, 5.4).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(s), transparent: true, depthWrite: false })); sh.position.set(0, 0.03, -0.4); sh.renderOrder = 2;
    const lean = new THREE.Group(); lean.add(body, scr); for (const o of [body, scr]) o.position.y = H0 / 2; lean.rotation.x = -0.17; grp.add(lean, sh); for (const o of [body, scr, sh]) o.raycast = () => {}; scene.add(grp);
  };
  return { show(on, ctx) { if (!on) { if (grp) grp.visible = false; return; } if (!grp) make(); grp.visible = true; grp.position.set(-ctx.hL + 6.2, -1.1, ctx.hW + 3.5); grp.rotation.y = 0.05; } };
}
function buildRoom(roomScene, shared) {
  const S = roomScene, all = new THREE.Group(), place = new THREE.Group(); S.add(all, place);
  const wallMat = roomShader(/* glsl */`void main(){
    vec3 p = vW, n = normalize(vN); vec2 q = abs(n.z) > .5 ? p.xy : p.zy;
    float a = texture2D(tAqN, q * .0065).r, b = texture2D(tAqN, q * vec2(.021, .026) + .3).g, c = texture2D(tAqN, q * .07).g, dx = texture2D(tAqN, (q + vec2(.5, 0.)) * vec2(.021, .026) + .3).g - b, dx2 = texture2D(tAqN, (q + vec2(.25, 0.)) * .07).g - c;
    float night = uAq[9].w; vec2 pq = q / 46.; vec3 pn = texture2D(tPlaN, pq).xyz * 2. - 1.; float pv = texture2D(tPla, pq).r; vec3 nn = normalize(n + (abs(n.z) > .5 ? vec3(pn.xy, 0.) : vec3(0., pn.y, pn.x)) * .55); vec3 alb = mix(vec3(.775, .418, .262), vec3(.70, .365, .228), a) * (.30 + .86 * pv); dx *= .25; dx2 *= .25; alb = mix(alb, vec3(.225, .150, .188), night * .85);
    vec3 L = roomAmb(p, nn) + roomDirect(p, nn) * (1. + (dx * .50 + dx2 * .22)); L *= 1. + (dx * .20 + dx2 * .1); L += lampSpill(p, nn);
    L *= 1. - .30 * smoothstep(30., 130., length(p.xy - vec2(-8., 26.)));
    vec3 q3 = p; float cs = (1. - smoothstep(0., 12., -1.1 - p.y)) * step(uChest.x, p.x) * step(p.x, uChest.y); if (p.y < -1.1) L *= mix(1., .35, step(uChest.x, p.x) * step(p.x, uChest.y)); else L *= mix(1., .82, exp(-(p.y + 1.1) * .22) * step(uChest.x - 2., p.x) * step(p.x, uChest.y + 2.));
    gl_FragColor = vec4(alb * L, 1.); }`, { side: THREE.DoubleSide });
  const floorMat = roomShader(/* glsl */`void main(){
    vec3 p = vW, n = vec3(0., 1., 0.); float pw = 11.5, row = floor(p.z / pw), off = fract(sin(row * 12.98) * 437.5) * 90., col_ = floor((p.x + off) / 92.); float id = fract(sin(row * 78.2 + col_ * 37.7) * 4375.5); vec2 q = vec2(p.x + id * 300., p.z + id * 71.);
    float f = texture2D(tAqN, q * vec2(.007, .10)).g, w = texture2D(tAqN, q * vec2(.004, .02)).r, f2 = texture2D(tAqN, q * vec2(.016, .4)).g; vec3 c = mix(vec3(.17, .098, .052), vec3(.36, .225, .125), clamp(f * .5 + w * .55 + (id - .5) * .35, 0., 1.)); c *= 1. - .35 * smoothstep(.62, .8, f2);
    float gz = abs(fract(p.z / pw) - .5) * 2., gx = abs(fract((p.x + off) / 92.) - .5) * 2.; c *= 1. - .75 * smoothstep(.982, .998, gz) - .6 * smoothstep(.9975, .9995, gx) * .9; c = mix(c, c * vec3(.5, .38, .62), uAq[9].w * .5);
    vec3 L = roomAmb(p, n) * 1.05 + roomDirect(p, n) + lampSpill(p, n) * .6; float under = smoothstep(uChest.x - 12., uChest.x + 6., p.x) * (1. - smoothstep(uChest.y - 6., uChest.y + 12., p.x)) * (1. - smoothstep(uChest.z - 6., uChest.z + 10., p.z)); L *= mix(1., .22, under);
    vec3 rd = normalize(p - uAq[8].xyz); float fr = .03 + .4 * pow(1. - abs(rd.y), 5.); gl_FragColor = vec4(c * L + uAq[17].rgb * fr * .5, 1.); }`);
  const chestMat = chestMaterial(false), trim = shared.kitRoom;
  const setPlace = (name, ctx) => {
    for (const o of [...all.children, ...place.children]) { o.geometry.dispose(); o.parent.remove(o); } outMat && outMat.dispose(); outMat = null;
    const zw = -ctx.hW - 5.5, fy = name === 'radiator' ? -48 : -72, x0 = name === 'printer' ? -ctx.hL - 26 : -48, x1 = name === 'printer' ? ctx.hL + 50 : name === 'radiator' ? ctx.hL + 7 : Math.max(48, ctx.hL + 33), zf = ctx.hW + 7.5;
    ROOM.zw = zw; ROOM.fy = fy; uRoom.value.set(zw, fy, name === 'window' ? 1 : 0, 0); uChest.value.set(x0, x1, zf, zw + 1);
    const shape = new THREE.Shape([[-260, fy], [260, fy], [260, 200], [-260, 200]].map((q) => new THREE.Vector2(...q)));
    if (name === 'window') shape.holes.push(new THREE.Path([[-64, 5], [-64, 98], [14, 98], [14, 5]].map((q) => new THREE.Vector2(...q))));
    const wall = new THREE.Mesh(new THREE.ShapeGeometry(shape), wallMat); wall.position.z = zw; all.add(wall);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(520, 300).rotateX(-PI / 2), floorMat); floor.position.set(0, fy, zw + 150); all.add(floor);
    all.add(new THREE.Mesh(chestGeometry(x0, x1, zw + 1, zf, fy), chestMat));
    const G = new Geo(), white = 0xd9d6cf; G.add(rbox(500, 7, 1.6, 0.4), white, 0.55, 0, at(0, fy + 3.5, zw + 0.8));
    const kn = name === 'printer' ? 0.5 : 0.5; for (const s of [-1, 1]) for (const y of [-13, -36]) if (y - 4 > fy + 10) G.add(new THREE.SphereGeometry(1.0, 16, 10), 0xa9824c, 0.32, 0.9, at(lerp(x0, x1, 0.5 + s * 0.25), y, zf + 0.7));
    if (name === 'chest') { shelfParts(G, zw, Math.max(30, ctx.hL + 12)); wallParts(G, zw, Math.min(-37, -ctx.hL - 15)); cornerParts(G, zw, fy, x1 + 27); lampAt(x1 + 56, zw + 17, fy, zw); } if (ctx.land && name !== 'printer') careParts(G, ctx, zw); if (name === 'window') windowParts(G, zw); if (name === 'radiator') radiatorParts(G, x1 + 3, zw, fy); if (name === 'printer') printerParts(G, ctx.hL + 27, zw + 21, -1.1);
    place.add(new THREE.Mesh(G.build(0), trim));
    if (name === 'window') { outMat = outsideMaterial(shared); const o = new THREE.Mesh(new THREE.PlaneGeometry(80, 95), outMat); o.position.set(-25, 51.5, zw - 10.5); place.add(o); }
    return { x0, x1, zf, zw, fy };
  };
  let outMat = null;
  // торшер за растением: вечером правый угол комнаты тёплый, а не чёрный
  const shadeMat = roomShader(/* glsl */`void main(){ float n = clamp(max(uAq[9].w, 1.1 - 1.3 * uAq[17].w), 0., 1.), y = vUv.y; vec3 day = vec3(.62, .55, .45) * (roomAmb(vW, vec3(0., 0., 1.)) + roomDirect(vW, vec3(0., 0., 1.)) * .5); vec3 lit = vec3(1.55, .84, .36) * (1.15 - .55 * abs(y - .42)); gl_FragColor = vec4(mix(day, lit, n), 1.); }`, { side: THREE.DoubleSide });
  const haloMat = roomShader(/* glsl */`void main(){ vec2 q = (vUv - .5) * 2.; float d = length(q * vec2(1., .92)), a = pow(max(1. - d, 0.), 2.2) * clamp(max(uAq[9].w, 1.1 - 1.3 * uAq[17].w), 0., 1.); gl_FragColor = vec4(vec3(.50, .235, .085) * a, a); }`, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const lampAt = (x, z, fy, zw) => { const s = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 13, 19, 36, 1, true), shadeMat); s.position.set(x, 46, z); place.add(s); const h = new THREE.Mesh(new THREE.PlaneGeometry(170, 150), haloMat); h.position.set(x - 4, 44, zw + 0.4); h.renderOrder = 5; place.add(h); };
  return { setPlace, group: all };
}

// a small shelf over the chest: books, a jar of food, a pothos that hangs down
function shelfParts(G, zw, cx) {
  const r = makeRng(12), y = 50, z = zw + 7.5, w = 50, book = (x, h, d, t, c, lean = 0) => { G.add(rbox(t, h, d, 0.35), c, 0.75, 0, at(x, y + 1.1 + h / 2, z - 6.4 + d / 2 + 0.6, 0, 0, lean)); G.add(rbox(t * 0.78, h - 0.7, d - 0.3, 0.1), 0xe9e2d2, 0.9, 0, at(x, y + 1.15 + h / 2, z - 6.7 + d / 2 + 0.6, 0, 0, lean)); for (const q of [0.22, 0.8]) G.add(rbox(t * 1.02, 0.35, 0.2, 0.05), 0xd8c08a, 0.5, 0.3, at(x - Math.sin(lean) * (q - 0.5) * h, y + 1.1 + h * q, z - 6.4 + d + 0.6, 0, 0, lean)); };
  G.add(rbox(w, 2.0, 14, 0.4), 0x6d4a2f, 0.55, 0, at(cx, y, z)); for (const s of [-1, 1]) { G.add(rbox(1.2, 9, 1.4, 0.3), 0x26221f, 0.4, 0.8, at(cx + s * (w / 2 - 6), y - 4.6, zw + 1)); G.add(rbox(1.2, 1.2, 11, 0.3), 0x26221f, 0.4, 0.8, at(cx + s * (w / 2 - 6), y - 1.6, zw + 6)); }
  let x = cx - w / 2 + 4; for (const [h, t, c] of [[21, 3.2, 0x2d5a63], [18.5, 2.4, 0xb5492f], [22.5, 3.8, 0xe2d3ae], [19.5, 2.0, 0x39452f], [20.5, 3.0, 0x7a2f35], [17, 2.6, 0xc99a3c]]) { book(x + t / 2, h, 11 + r() * 2, t, c, h === 17 ? 0.16 : 0); x += t + 0.25 + (h === 20.5 ? 1.6 : 0); }
  { const jx = cx + 0.5; G.add(cyl(3.0, 3.0, 7.2, 28), 0xc9572e, 0.35, 0, at(jx, y + 4.6, z)); G.add(cyl(3.25, 3.25, 1.7, 28), 0xf1ede4, 0.45, 0, at(jx, y + 9.0, z)); G.add(cyl(3.03, 3.03, 3.4, 28, true), 0xf3e9d2, 0.6, 0, at(jx, y + 4.4, z)); }
  const px = cx + w / 2 - 10, pot = [[0, 0], [4.0, 0], [5.4, 8.6], [5.9, 9.2], [5.9, 10.2], [5.2, 10.2], [4.9, 8.8], [0, 8.6]].map((q) => new THREE.Vector2(...q)); G.add(new THREE.LatheGeometry(pot, 30), 0xe4ded2, 0.55, 0, at(px, y + 1, z)); G.add(cyl(4.9, 4.9, 0.4, 24), 0x2b1f17, 1, 0, at(px, y + 10.0, z));
  const heart = (() => { const s = new THREE.Shape(); s.moveTo(0, 0); s.bezierCurveTo(1.5, -0.9, 3.0, 0.5, 2.2, 2.4); s.bezierCurveTo(1.7, 3.7, 0.6, 4.6, 0, 5.6); s.bezierCurveTo(-0.6, 4.6, -1.7, 3.7, -2.2, 2.4); s.bezierCurveTo(-3.0, 0.5, -1.5, -0.9, 0, 0); return () => { const g = new THREE.ShapeGeometry(s, 7), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const X = P.getX(i), Y = P.getY(i); P.setZ(i, -0.10 * X * X * 0.35 + 0.22 * Math.abs(X) - 0.03 * Y * Y); } g.computeVertexNormals(); return g; }; })(), greens = [0x3f7a2e, 0x55923a, 0x2f6427, 0x6fa646, 0x86b85a];
  const leaf = (p, a, dn, s) => { const m = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(dn, a, 0, 'YXZ')), V3(s, s, s)), c = greens[Math.floor(r() * greens.length)]; G.add(heart(), c, 0.42, 0, m); G.add(heart().scale(-1, 1, 1), c, 0.42, 0, m); };
  for (let i = 0; i < 20; i++) { const a = r() * TAU, q = r.range(1.5, 7), p = V3(px + Math.cos(a) * q * 1.1, y + 11.5 + r() * 6 - q * 0.35, z + Math.sin(a) * q * 0.75 + 1); G.add(tube([V3(px, y + 10, z), V3((px + p.x) / 2, y + 14.5, (z + p.z) / 2), p.clone()], 0.14, 5, 8), 0x7d9a4c, 0.6); leaf(p, Math.atan2(p.x - px, p.z - z + 2), 2.1 + r() * 0.5, r.range(0.8, 1.15)); }
  for (const [dx, len, sw] of [[-4.5, 19, -1.6], [2.5, 27, 2.4], [5.8, 14, 3.4]]) { const pts = [V3(px + dx * 0.4, y + 10, z + 2), V3(px + dx * 0.9, y + 8.5, z + 7.2)]; for (let i = 1; i <= 6; i++) pts.push(V3(px + dx + sw * Math.sin(i * 0.9) + r() * 0.8, y + 6 - len * i / 6, z + 7.6 - 0.35 * i + r() * 0.6)); const c = new THREE.CatmullRomCurve3(pts); G.add(tube(pts, 0.17, 5, 40), 0x7d9a4c, 0.6); const n = Math.round(len / 2.4); for (let i = 1; i <= n; i++) { const p = c.getPointAt(0.12 + 0.88 * i / n), s = i % 2 ? 1 : -1; p.x += s * 0.5; leaf(p, s * r.range(0.5, 1.0), 2.55 + r() * 0.4, lerp(1.05, 0.5, i / n) * r.range(0.9, 1.1)); } }
}

// left of the tank: two framed herbarium sheets
function wallParts(G, zw, cx) {
  const blade = (x, y, a, l, w, c) => { const s = new THREE.Shape(); s.moveTo(0, 0); s.bezierCurveTo(w, l * 0.25, w * 0.8, l * 0.7, 0, l); s.bezierCurveTo(-w * 0.8, l * 0.7, -w, l * 0.25, 0, 0); G.add(new THREE.ShapeGeometry(s, 8), c, 0.9, 0, at(x, y, zw + 1.85, 0, 0, a)); };
  const frame = (x, y, w, h, wood) => { G.add(rbox(w, h, 1.6, 0.35), wood, 0.5, 0, at(x, y, zw + 0.5)); G.add(rbox(w - 2.4, h - 2.4, 0.5, 0.05), 0xe9dfc8, 0.9, 0, at(x, y, zw + 1.35)); };
  frame(cx - 6, 47, 21, 29, 0x3b2719); G.add(tube([V3(cx - 7, 36.5, zw + 1.75), V3(cx - 6.2, 46, zw + 1.75), V3(cx - 4.8, 57, zw + 1.75)], 0.18, 5, 12), 0x4a5a2c, 0.9); for (let i = 0; i < 9; i++) { const t = i / 9, sd = i % 2 ? 1 : -1; blade(cx - 6.9 + t * 1.8, 38.5 + t * 17, -sd * (1.15 - 0.4 * t), 7.2 * (1 - 0.45 * t), 1.5 * (1 - 0.4 * t), [0x47632e, 0x5c7a3a, 0x38522a][i % 3]); } blade(cx - 4.9, 56, -0.1, 3.6, 0.8, 0x5c7a3a);
  frame(cx + 10.5, 36, 12.5, 16, 0x8a6236); for (let i = 0; i < 7; i++) blade(cx + 10.5, 31.5, (i - 3) * 0.30, 8.6 - Math.abs(i - 3) * 1.0, 0.95, [0x7a3b34, 0x8f5a3c, 0x5d6a34][i % 3]);
}
// a tall floor plant right of the chest, in front of the standing lamp
function cornerParts(G, zw, fy, x) {
  const r = makeRng(31), z = zw + 20, greens = [0x568f48, 0x6aa556, 0x467d3c, 0x82b566], top = fy + 27;
  G.add(new THREE.LatheGeometry([[0, 0], [9, 0], [11.5, 2], [13.2, 22], [13.6, 26], [12.4, 26.6], [12, 24.5], [0, 24]].map((q) => new THREE.Vector2(...q)), 36), 0xb8a48c, 0.8, 0, at(x, fy, z)); G.add(cyl(12, 12, 0.6, 28), 0x2a1e16, 1, 0, at(x, fy + 24.6, z));
  G.add(cyl(1.3, 1.3, 124, 12), 0x2b2622, 0.4, 0.8, at(x + 29, fy + 62, zw + 17)); G.add(cyl(11, 12, 2, 32), 0x2b2622, 0.4, 0.8, at(x + 29, fy + 1, zw + 17));
  const blade = () => { const p = [], n = 54; for (let i = 0; i <= n; i++) { const a = -Math.PI + i / n * Math.PI * 2, b = Math.abs(a), cut = b > 0.5 && b < 2.5 ? Math.pow(Math.max(0, Math.sin(b * 8.2)), 5) * 0.42 : 0, q = (9.6 + 2.2 * Math.cos(a) - (b > 2.75 ? (b - 2.75) * 9 : 0)) * (1 - cut); p.push(new THREE.Vector2(q * Math.sin(a), q * Math.cos(a) * 1.12 + 7)); } const g = new THREE.ShapeGeometry(new THREE.Shape(p), 1), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const X = P.getX(i), Y = P.getY(i); P.setZ(i, 0.16 * Math.abs(X) - 0.012 * Y * Y); } g.computeVertexNormals(); return g; };
  for (let i = 0; i < 17; i++) { const t = i / 16, a = i * 2.4 + 0.6, h = lerp(26, 112, Math.pow(t, 0.8)) + r() * 8, q = lerp(26, 9, t) + r() * 7, e = V3(x + Math.cos(a) * q, top + h, z + 4 + Math.sin(a) * q * 0.45), s = lerp(1.15, 0.8, t) * (0.85 + 0.3 * r()); G.add(tube([V3(x + Math.cos(a) * 3, top - 3, z), V3(x + Math.cos(a) * q * 0.35, top + h * 0.62, z + 2), e.clone()], 0.55, 6, 14), 0x4e6a35, 0.7); const m = new THREE.Matrix4().compose(e, new THREE.Quaternion().setFromEuler(new THREE.Euler(2.15 + r() * 0.45, Math.cos(a) * 0.75, -Math.cos(a) * 0.55, 'YXZ')), V3(s, s, s)), c = greens[i % 4]; G.add(blade(), c, 0.9, 0, m); G.add(blade().scale(-1, 1, 1), c, 0.9, 0, m); }
}
// beside the big world: a glass mister on the left, a stoneware vase with dry branches behind on the right
function careParts(G, ctx, zw) {
  const mx = -ctx.hL - 8.6, mz = -1.5, y = -1.1, lathe = (a) => new THREE.LatheGeometry(a.map((q) => new THREE.Vector2(...q)), 28);
  G.add(lathe([[0, 0], [4.0, 0], [4.4, 0.6], [4.5, 6.2], [3.7, 8.6], [1.7, 10.2], [1.5, 11.2]]), 0x3f6f5e, 0.12, 0, at(mx, y, mz)); G.add(cyl(1.9, 1.9, 1.8, 22), 0xb58a45, 0.3, 0.9, at(mx, y + 12, mz)); G.add(cyl(0.7, 0.7, 2.6, 14), 0xb58a45, 0.3, 0.9, at(mx, y + 14, mz)); G.add(cyl(1.3, 1.3, 0.7, 18), 0xb58a45, 0.3, 0.9, at(mx, y + 15.6, mz)); G.add(cyl(0.55, 0.42, 4.4, 12), 0xb58a45, 0.3, 0.9, at(mx + 2.4, y + 12.7, mz + 0.4, 0, 0, PI / 2 - 0.12));
  const vx = ctx.hL + 21, vz = zw + 9; G.add(lathe([[0, 0], [4.2, 0], [6.6, 4.5], [6.9, 9], [5.2, 14.5], [2.6, 17.5], [2.5, 20], [3.3, 21]]), 0xb9a78c, 0.75, 0, at(vx, y, vz)); const r = makeRng(77);
  for (let i = 0; i < 7; i++) { const a = -0.75 + i * 0.25, h = 26 + r() * 15, sw = 9 * a + (r() - 0.5) * 4, p = [V3(vx, y + 18, vz), V3(vx + sw * 0.35, y + 20 + h * 0.4, vz + 1), V3(vx + sw, y + 20 + h, vz + 2 * r())]; G.add(tube(p, 0.22, 5, 12), 0x6a4a30, 0.9); const c = new THREE.CatmullRomCurve3(p); for (let k = 0; k < 7; k++) { const q = c.getPointAt(0.5 + 0.5 * k / 6), s = k % 2 ? 1 : -1; G.add(new THREE.SphereGeometry(1.0, 8, 6), [0xc9a25e, 0xd8bd86, 0xb5854a][(i + k) % 3], 0.95, 0, at(q.x + s * 0.8, q.y + 0.4, q.z, 0, 0, -s * 0.6, 0.55, 1.35, 0.55)); } }
}

function windowParts(G, zw) {                               // PVC window in a deep reveal, two leaves
  const w = 0xe2e2de, X0 = -64, X1 = 14, Y0 = 5, Y1 = 98, z = zw - 9, fr = 5.2, b = (x0, y0, x1, y1, zz, d, r = 0.5) => G.add(rbox(x1 - x0, y1 - y0, d, r), w, 0.35, 0, at((x0 + x1) / 2, (y0 + y1) / 2, zz));
  G.add(new THREE.BoxGeometry(0.4, Y1 - Y0, 10), w, 0.8, 0, at(X0 + 0.1, (Y0 + Y1) / 2, zw - 5)); G.add(new THREE.BoxGeometry(0.4, Y1 - Y0, 10), w, 0.8, 0, at(X1 - 0.1, (Y0 + Y1) / 2, zw - 5)); G.add(new THREE.BoxGeometry(X1 - X0, 0.4, 10), w, 0.8, 0, at((X0 + X1) / 2, Y1 - 0.1, zw - 5));
  G.add(rbox(X1 - X0 + 6, 2.4, 13.5, 0.7, 3), w, 0.3, 0, at((X0 + X1) / 2, Y0 - 0.6, zw - 4.2));
  b(X0, Y0, X0 + fr, Y1, z, 4); b(X1 - fr, Y0, X1, Y1, z, 4); b(X0, Y0, X1, Y0 + fr, z, 4); b(X0, Y1 - fr, X1, Y1, z, 4); const xm = (X0 + X1) / 2; b(xm - 3.4, Y0, xm + 3.4, Y1, z, 4);
  b(xm + 3.2, Y0 + 4, xm + 7, Y1 - 4, z + 1.6, 3); b(X1 - 8.6, Y0 + 4, X1 - 4.6, Y1 - 4, z + 1.6, 3); b(xm + 3.2, Y0 + 4, X1 - 4.6, Y0 + 8, z + 1.6, 3); b(xm + 3.2, Y1 - 8, X1 - 4.6, Y1 - 4, z + 1.6, 3); G.add(rbox(1.6, 9, 1.2, 0.5), 0xd8d8d6, 0.3, 0, at(xm + 5.2, 48, z + 3.6)); G.add(rbox(1.5, 1.6, 2.6, 0.5), 0xd8d8d6, 0.3, 0, at(xm + 5.2, 51.5, z + 3.2));
}
function outsideMaterial() {                                // blurred street: pale winter or green summer, window lights by night; frost grows from the corners
  return roomShader(/* glsl */`void main(){
    vec2 u = vUv; float day = uAq[17].w, winter = uRoom.w; vec3 sky = mix(vec3(.62, .74, .92), vec3(.90, .90, .88), smoothstep(.75, .25, u.y)); float n = texture2D(tAqN, u * vec2(.35, .22)).r, n2 = texture2D(tAqN, u * vec2(1.1, .5) + .3).r;
    float tree = smoothstep(.40, .62, n * .7 + n2 * .4 - (u.y - .42) * .9), ground = 1. - smoothstep(.17, .24, u.y + (n - .5) * .08), house = smoothstep(.455, .465, u.x) * (1. - smoothstep(.93, .94, u.x)) * (1. - smoothstep(.60, .61, u.y)); 
    vec3 c = mix(sky, mix(vec3(.55, .58, .60), vec3(.66, .62, .56), .5), house * .75); vec2 wq = fract(vec2(u.x * 14., u.y * 11.)) - .5; float win = (1. - smoothstep(.16, .30, abs(wq.x))) * (1. - smoothstep(.2, .34, abs(wq.y))) * house * step(.24, u.y); c *= 1. - .35 * win;
    c = mix(c, mix(vec3(.16, .30, .08), vec3(.52, .53, .54), winter), tree * mix(.85, .5, winter)); c = mix(c, mix(vec3(.22, .34, .12), vec3(.92, .94, .97), winter), ground);
    vec3 nightC = mix(vec3(.010, .012, .032), vec3(.030, .024, .040), smoothstep(.7, .1, u.y)) * (1. - .5 * house); float lit = step(.62, fract(sin(dot(floor(vec2(u.x * 14., u.y * 11.)), vec2(12.98, 78.2))) * 43758.5)); nightC += win * lit * mix(vec3(.75, .40, .14), vec3(.55, .50, .42), lit * fract(u.x * 7.3)) * .55; nightC += ground * winter * vec3(.03, .035, .055);
    vec3 col = c * uAq[17].rgb * 2.0 * (.25 + .75 * day) + uAq[14].rgb * uAq[14].w * .35 * smoothstep(.9, .2, distance(u, vec2(.25, .75))) + nightC * (1. - day);
    // frost ferns: a fine ridged pattern that is dense at the edges of each leaf and thins out towards the middle
    float hx = fract(u.x * 2.) - .5, ex = .5 - abs(hx); float e = min(ex * .9, min(u.y * 1.25, (1. - u.y) * 1.8 + .06)); vec2 fu = vec2(u.x * 80., u.y * 95.) / 40.; vec2 wq2 = fu + (texture2D(tAqN, fu * .5).rg - .5) * .35;
    float fern = texture2D(tAqN, wq2 * vec2(1.5, 1.1)).b * .6 + texture2D(tAqN, wq2 * vec2(3.4, 4.1) + .2).b * .4, fine = texture2D(tAqN, fu * 6.).g; float cover = 1. - smoothstep(.02, .36, e + (texture2D(tAqN, fu * .7 + .4).r - .5) * .22); float frost = winter * clamp(cover * (.55 + .75 * smoothstep(.3, .9, fern)) + smoothstep(.75, .98, fern) * smoothstep(.0, .5, cover + .12) * .5, 0., 1.);
    col = mix(col, uAq[17].rgb * mix(vec3(1.9, 2.05, 2.2), vec3(.26, .29, .36), uAq[9].w) * (.75 + .35 * fern + .2 * fine), frost * .88); gl_FragColor = vec4(col, 1.); }`);
}
function radiatorParts(G, x0, zw, fy) {                     // cast-iron sections under many coats of paint
  const c = 0xd6cdbb, y0 = fy + 10, h = 57, z = zw + 11;
  for (let i = 0; i < 6; i++) { const x = x0 + 5 + i * 9.6; for (const s of [-1, 1]) { G.add(new THREE.CapsuleGeometry(3.0, h - 9, 6, 14), c, 0.38, 0, at(x, y0 + h / 2, z + s * 3.6, 0, 0, 0, 1.18, 1, 0.95)); } G.add(rbox(6.4, h - 14, 5, 1.6, 3), c, 0.42, 0, at(x, y0 + h / 2, z)); for (const y of [y0 + 3.4, y0 + h - 3.4]) { G.add(new THREE.SphereGeometry(4.1, 16, 12), c, 0.38, 0, at(x, y, z, 0, 0, 0, 1.0, 0.9, 1.7)); G.add(cyl(3.0, 3.0, 9.7, 16), c, 0.4, 0, at(x, y, z, 0, 0, PI / 2)); } }
  G.add(tube([V3(x0 - 1, y0 + h - 3.4, z), V3(x0 + 2, y0 + h - 3.4, z)], 1.7, 12, 4), c, 0.4); G.add(tube([V3(x0 + 62, y0 + h - 3.4, z), V3(x0 + 68, y0 + h - 3.4, z), V3(x0 + 71, y0 + h - 1, z - 2), V3(x0 + 71.5, y0 + h + 12, z - 3), V3(x0 + 71.5, 180, z - 3)], 1.4, 12, 40), c, 0.4);
  G.add(tube([V3(x0 + 62, y0 + 3.4, z), V3(x0 + 73, y0 + 3.4, z), V3(x0 + 76, y0 + 5, z - 2), V3(x0 + 76.5, y0 + 20, z - 3), V3(x0 + 76.5, 180, z - 3)], 1.4, 12, 40), c, 0.4); G.add(cyl(2.1, 2.1, 3.4, 8), 0x9a7b4a, 0.35, 0.8, at(x0 + 65, y0 + h - 3.4, z, 0, 0, PI / 2)); G.add(rbox(1.2, 0.8, 5, 0.3), 0x9c2f24, 0.5, 0, at(x0 + 65, y0 + h - 0.6, z + 1.5));
}
function printerParts(G, cx, cz, y) {                       // open-frame desktop printer: extrusions, gantry, bed, spool
  const al = 0x55585d, m = 0.42, ex = (w, h, d, x, yy, z) => G.add(rbox(w, h, d, 0.15), al, m, 0.6, at(cx + x, y + yy, cz + z)), bk = 0x141517;
  for (const s of [-1, 1]) { ex(2, 4, 34, s * 15, 3.4, 0); ex(2, 46, 4, s * 17.2, 27, -4); G.add(cyl(0.4, 0.4, 42, 10), 0xb9bcc0, 0.25, 1, at(cx + s * 14.9, y + 26, cz - 4)); G.add(rbox(4.2, 3.6, 4.2, 0.3), bk, 0.5, 0, at(cx + s * 14.8, y + 5.6, cz - 4)); for (const zz of [-14, 14]) G.add(cyl(1.3, 1.6, 1.6, 14), 0x1b1c1e, 0.8, 0, at(cx + s * 15, y + 0.8, cz + zz)); }
  ex(32, 4, 2, 0, 3.4, 16); ex(32, 4, 2, 0, 3.4, -16); ex(36.4, 2, 4, 0, 51, -4); ex(37, 2.2, 2, 0, 25, -1.6);
  G.add(rbox(4, 30, 0.8, 0.2), 0x9fa3a8, 0.4, 0.8, at(cx, y + 5.2, cz, PI / 2)); G.add(rbox(23.5, 0.5, 23.5, 0.2), 0x2c2d2f, 0.6, 0.2, at(cx, y + 7.0, cz + 1)); G.add(rbox(22.8, 0.25, 22.8, 0.1), 0x4a3f2b, 0.55, 0.3, at(cx, y + 7.4, cz + 1)); for (const sx of [-1, 1]) for (const sz of [-1, 1]) G.add(cyl(1.5, 1.5, 0.8, 20), 0x8d6d3c, 0.4, 0.6, at(cx + sx * 10, y + 4.7, cz + 1 + sz * 10));
  G.add(rbox(4.6, 6.2, 4.6, 0.5, 3), 0x1b1d20, 0.45, 0, at(cx - 3.4, y + 25.6, cz + 1.4)); G.add(new THREE.CylinderGeometry(1.7, 1.7, 0.6, 24), 0x0a0a0b, 0.5, 0, at(cx - 3.4, y + 25.8, cz + 3.8, PI / 2)); G.add(cyl(0.7, 0.18, 1.6, 12), 0xb08a4a, 0.3, 0.9, at(cx - 3.4, y + 21.6, cz + 1.4)); G.add(rbox(2.0, 1.2, 2.2, 0.2), 0x8d8f92, 0.35, 0.8, at(cx - 3.4, y + 22.7, cz + 1.4));
  const pts = []; for (let i = 0; i <= 26; i++) { const t = i / 26; pts.push(new THREE.Vector2(3.0 + 1.0 * Math.sin(t * 3.4 + 0.3) + 0.05 * (i % 2), t * 13)); } G.add(new THREE.LatheGeometry(pts, 30), 0xb9b2a4, 0.7, 0, at(cx - 3, y + 7.5, cz + 1.2));
  G.add(new THREE.TorusGeometry(7.2, 1.9, 12, 40), 0xb7afa0, 0.6, 0, at(cx + 4, y + 60.5, cz - 4)); for (const s of [-1, 1]) G.add(new THREE.RingGeometry(2.6, 10, 40), 0x4c4f54, 0.45, 0, at(cx + 4, y + 60.5, cz - 4 + s * 3.0, 0, s < 0 ? PI : 0)); ex(2, 11, 4, 4, 56, -4);
  G.add(tube([V3(cx + 4, y + 67, cz - 4), V3(cx - 1, y + 62, cz + 2), V3(cx - 5, y + 44, cz + 5), V3(cx - 3.6, y + 28.6, cz + 1.4)], 0.16, 6, 30), 0xd8d6cf, 0.4); G.add(tube([V3(cx - 3.4, y + 28.5, cz + 0.2), V3(cx - 9, y + 41, cz - 1), V3(cx - 17, y + 30, cz - 8), V3(cx - 15, y + 5, cz - 12)], 0.42, 7, 30), 0x101113, 0.7);
  G.add(rbox(9.5, 6.5, 2.6, 0.5, 3), 0x1a1c1f, 0.5, 0, at(cx + 11, y + 4.4, cz + 18.5, -0.5)); G.add(rbox(5.6, 3.6, 0.2, 0.08), 0x27474c, 0.2, 0, at(cx + 10, y + 4.9, cz + 19.7, -0.5)); G.add(cyl(1.0, 1.0, 0.9, 20), 0x303338, 0.4, 0, at(cx + 14, y + 4.7, cz + 19.8, PI / 2 - 0.5));
}

// depth-aware blur. uR: texel x, texel y, focus distance, largest radius in px; uN: near, far, half depth of the sharp zone, smallest radius
// Directions of a golden-angle spiral, ready numbers instead of a sine and a cosine for every look-up. Loops over it go outwards and stop where the
// remaining rings can add nothing: the result is the same to the last bit, and sharp places cost a few look-ups instead of fifty.
const SPIRAL = `const vec2 SPI[56] = vec2[56](${Array.from({ length: 56 }, (_, i) => `vec2(${Math.cos(i * 2.39996).toFixed(6)}, ${Math.sin(i * 2.39996).toFixed(6)})`).join(', ')});\n`;
const DISC = `const vec3 DSC[56] = vec3[56](${Array.from({ length: 56 }, (_, i) => `vec3(${Math.cos(i * 2.39996).toFixed(6)}, ${Math.sin(i * 2.39996).toFixed(6)}, ${Math.sqrt(i / 55).toFixed(6)})`).join(', ')});\n`;      // the same spiral with its radii
const COC = /* glsl */`uniform sampler2D tC, tD; uniform vec4 uR, uN;
  float dist(vec2 u){ float z = texture2D(tD, u).r; return uN.x * uN.y / (uN.y - z * (uN.y - uN.x)); }
  float cocAt(float d){ return clamp(max(abs(d - uR.z) - uN.z, 0.) / d * uR.w * 4.2, uN.w, uR.w); }
  float coc(vec2 u){ return cocAt(dist(u)); }`;
const fullTri = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)); return g; };
class DepthBlur {
  constructor() {
    this.u = { tC: { value: null }, tD: { value: null }, uR: { value: new THREE.Vector4(1, 1, 60, 8) }, uN: { value: new THREE.Vector4(1, 900, 0, 1.6) } }; this.tri = fullTri(); this.scene = new THREE.Scene(); this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: this.u, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 vUv; ${SPIRAL}${COC} void main(){ float c0 = coc(vUv); vec3 s = min(texture2D(tC, vUv).rgb, 4.); float w = 1.;
          for (int i = 1; i < 34; i++) { float r = sqrt(float(i) / 33.) * uR.w; if (r - 1. >= c0 + 2.) break; vec2 u = vUv + SPI[i] * r * uR.xy; float c = coc(u), k = smoothstep(r - 1., r + 1., min(max(c, 0.), c0 + 2.)); vec3 q = min(texture2D(tC, u).rgb, 4.); k *= 1. + min(dot(q, vec3(.33)), 2.) * .8; s += q * k; w += k; }
          gl_FragColor = vec4(s / w, 1.); }` });
    this.mesh = new THREE.Mesh(this.tri, this.mat); this.mesh.frustumCulled = false; this.scene.add(this.mesh);
  }
  run(renderer, src, dst, cam, focus, radius, zone, least) { const u = this.u; u.tC.value = src.texture; u.tD.value = src.depthTexture; u.uR.value.set(1 / dst.width, 1 / dst.height, focus, radius); u.uN.value.set(cam.near, cam.far, zone, least); renderer.setRenderTarget(dst); renderer.render(this.scene, this.cam); renderer.setRenderTarget(null); }
  dispose() { this.mat.dispose(); this.tri.dispose(); }
}
const halfTarget = (depth, samples = 0) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: false, samples, depthBuffer: depth, depthTexture: depth ? new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) : null });

// the sharp picture of the lens: 4 + 2 bytes a sample where the device can do it (11-bit floats and a short depth), half of the usual. rich: the bank has a dozen clear sheets one over another (glass, haze, water), and each takes its bit, so the lift is larger there
function lensTarget(renderer, samples, rich) {
  const gl = renderer.getContext(), can = gl.getExtension('EXT_color_buffer_float') && (!samples || [...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES) || [])].some((n) => n >= samples)), t = halfTarget(true, samples);
  let cuts = false; if (can) {
    // does the chip cut the rest off or round it? Cutting takes half a step from every point, and again with each clear layer (glass, haze) laid over it. The grain that hides the steps (AQ_FINE) is lifted by as much
    try { const q = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F', depthBuffer: false, generateMipmaps: false }), sc = new THREE.Scene(), m = new THREE.Mesh(fullTri(), new THREE.ShaderMaterial({ depthTest: false, uniforms: { v: { value: 1 + 0.75 / 64 } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'uniform float v; void main(){ gl_FragColor = vec4(v); }' })), px = new Float32Array(4); m.frustumCulled = false; sc.add(m);
      renderer.setRenderTarget(q); renderer.render(sc, new THREE.Camera()); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); renderer.setRenderTarget(null); cuts = !(px[0] > 1.01); q.dispose(); m.geometry.dispose(); m.material.dispose(); } catch { cuts = true; }
  } if (can) { t.texture.format = THREE.RGBFormat; t.texture.internalFormat = 'R11F_G11F_B10F'; t.half = !cuts ? 0.625 : rich ? 0.3 : 0.4; } else t.half = 0.625; t.depthTexture.type = THREE.UnsignedShortType; return t;
}

// the room is drawn small, blurred and used as a backdrop
class RoomLayer {
  constructor(shared, blur) {
    this.blur = blur; this.a = halfTarget(true); this.b = halfTarget(false); shared.tRoom.value = this.b.texture;
    // on the screen it covers most of the frame, so exposure and film curve are put on the small picture once and not on every point again
    this.g = halfTarget(false); this.key = ''; const vs = 'void main(){ vUv = uv; vW = vec3(0.); gl_Position = vec4(position.xy, 1., 1.); }';
    this.back = new THREE.Mesh(blur.tri, aqShader({ depthWrite: false, vs, uniforms: { tRoom: shared.tRoom, tG: { value: this.g.texture } }, fs: `uniform sampler2D tRoom, tG; void main(){ gl_FragColor = vec4(AQ_SCREEN ? aqGrain(texture2D(tG, vUv).rgb, gl_FragCoord.xy) : texture2D(tRoom, vUv).rgb * (AQ_LENS ? AQ_FINE : vec3(1.)), 1.); }` }));
    this.gs = new THREE.Scene(); { const m = new THREE.Mesh(blur.tri, aqShader({ depthTest: false, depthWrite: false, vs, uniforms: { tRoom: shared.tRoom }, fs: 'uniform sampler2D tRoom; void main(){ gl_FragColor = vec4(aqCurve(max(texture2D(tRoom, vUv).rgb, 0.) * aqExpo(vUv * uAq[11].xy)), 1.); }' })); m.frustumCulled = false; this.gs.add(m); } this.back.frustumCulled = false; this.back.renderOrder = 900;   // lies on the far plane and is drawn after all solid things: only free pixels are filled
  }
  size(w, h) { this.a.setSize(w, h); this.b.setSize(w, h); this.g.setSize(w, h); this.key = ''; }
  grade(renderer) { const k = [AQ[44], AQ[45], AQ[46], AQ[72], AQ[73], AQ[74]].map((v) => v.toFixed(4)).join(); if (k === this.key) return; this.key = k; renderer.setRenderTarget(this.g); renderer.render(this.gs, this.blur.cam); renderer.setRenderTarget(null); }
  run(renderer, scene, cam, focus) { renderer.setRenderTarget(this.a); renderer.render(scene, cam); this.blur.run(renderer, this.a, this.b, cam, focus, this.a.height * 0.016, 0, 1.6); this.key = ''; }
  dispose() { this.a.depthTexture.dispose(); this.a.dispose(); this.b.dispose(); this.g.dispose(); this.gs.children[0].material.dispose(); this.back.material.dispose(); }
}

// Direct views: drawn with smoothing beside the canvas and folded straight into it. The canvas itself keeps one sample a pixel and no depth, so the lens,
// which is smooth already, does not pay for smoothing a second time. (invalidateFramebuffer looks like a gift here and is the opposite: it costs
// a quarter of the frame on Apple chips.)
class Screen {
  constructor(samples) { this.n = samples; this.rt = new THREE.WebGLRenderTarget(4, 4, { samples, depthBuffer: true, resolveDepthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.ok = null; this.sc = null; }
  draw(renderer, scene, camera, w, h) {
    const { rt } = this, gl = renderer.getContext(), st = renderer.state; if (rt.width !== w || rt.height !== h) rt.setSize(w, h); renderer.setRenderTarget(rt);
    if (this.ok !== false) {
      if (this.ok === null) while (gl.getError());
      rt.samples = 0; try { renderer.render(scene, camera); } finally { rt.samples = this.n; }      // three.js would fold it into a texture first
      st.bindFramebuffer(gl.READ_FRAMEBUFFER, renderer.properties.get(rt).__webglMultisampledFramebuffer); st.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); st.bindFramebuffer(gl.READ_FRAMEBUFFER, null); renderer.setRenderTarget(null);
      if (this.ok === null) this.ok = !gl.getError(); if (this.ok) return; renderer.setRenderTarget(rt);
    }
    // a browser that does not fold into the canvas: by way of a texture
    renderer.render(scene, camera); renderer.setRenderTarget(null); if (!this.sc) { this.sc = new THREE.Scene(); const m = new THREE.Mesh(fullTri(), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: rt.texture } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'uniform sampler2D t; void main(){ gl_FragColor = texelFetch(t, ivec2(gl_FragCoord.xy), 0); }' })); m.frustumCulled = false; this.sc.add(m); } renderer.render(this.sc, camera);
  }
  dispose() { this.rt.dispose(); if (this.sc) disposeTree(this.sc); }
}

// macro lens: the tank is drawn once into an HDR target, then a sharp and a blurred copy are mixed by depth in one full-screen pass.
// The blurred copy is made at under half size: shrink (sparks are averaged away and clamped, alpha = blur radius), then gather a disc.
class MacroLens {
  constructor(renderer, blur, samples, rich) {
    this.rich = rich; this.blur = blur; this.hdr = lensTarget(renderer, samples, rich); this.half = this.hdr.half || 0; this.pre = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false, count: 2 }); this.pre.textures[1].minFilter = this.pre.textures[1].magFilter = THREE.NearestFilter; this.low = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false, count: 3 }); [, this.nearT, this.backT] = this.low.textures;      // a pass costs a phone about a millisecond however small it is, so three pictures are made in one
    const uR = { value: new THREE.Vector4() }, uN = { value: new THREE.Vector4() }, vertexShader = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', pass = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms, vertexShader, fragmentShader: 'varying vec2 vUv;\n' + fragmentShader });
    this.u = { tC: { value: this.hdr.texture }, tD: { value: this.hdr.depthTexture }, uR, uN }; this.uP = { value: new THREE.Vector2() };
    this.shrink = pass({ ...this.u, uP: this.uP }, `layout(location = 0) out highp vec4 oC; layout(location = 1) out highp vec4 oD; ${COC} uniform vec2 uP; void main(){ float d = dist(vUv), e = cocAt(d) * .95, n = step(d, uR.z - uN.z); oD = vec4(n * smoothstep(.2, 1.3, e), e, n, 1.); vec3 s = vec3(0.); float w = 0., cs = 0.; for (int i = 0; i < 16; i++) { vec2 u = vUv + (vec2(float(i % 4), float(i / 4)) - 1.5) * .25 * uP; vec3 q = min(texture2D(tC, u).rgb, 2.6); float c = coc(u), k = (.06 + c) / (1. + 1.2 * dot(q, vec3(.2126, .7152, .0722))); s += q * k; cs += c * k; w += k; } oC = vec4(s / w, cs / w); }`); this.shrink.glslVersion = THREE.GLSL3;      // beside the small picture goes a small map: is the place in front of the focus, and how wide it spreads. Fifty look-ups in it are far cheaper than in the full one
    // low: everything blurred. Things in front of the focus spill over what is sharp behind them. near: their own blur and how much of the disc they
    // cover; back: what is seen around them, for the inside of the edge
    this.gather = pass({ ...this.u, tP: { value: this.pre.texture }, tPd: { value: this.pre.textures[1] } }, `layout(location = 0) out highp vec4 oLow; layout(location = 1) out highp vec4 oNear; layout(location = 2) out highp vec4 oBack; uniform sampler2D tP; uniform highp sampler2D tPd; ${DISC}uniform vec4 uR, uN; void main(){
      // one spiral serves both: what lies behind the focus or spreads over it (b), and what stands in front with a soft edge (s, s2)
      vec4 o = texture2D(tP, vUv); vec3 b = o.rgb, s = vec3(0.), s2 = b * (1. - textureLod(tPd, vUv, 0.).b + 1e-4); float v = 1., w = 0., cw = 0., w2 = 1. - textureLod(tPd, vUv, 0.).b + 1e-4, lim = o.a + 2.;
      { vec3 h = textureLod(tPd, vUv, 0.).rgb; float k = h.x * smoothstep(-1.2, 1.2, h.y); s = b * k; w = k; cw = h.y * k; }
      int N = uR.w < 3.5 ? 22 : 56; float z = sqrt(55. / float(N - 1));      // a disc of a few points is full with fewer look-ups
      for (int i = 1; i < N; i++) { vec3 e = DSC[i]; e.z *= z; float r = e.z * uR.w; vec2 u = vUv + e.xy * r * uR.xy; vec3 h = textureLod(tPd, u, 0.).rgb; vec4 q = textureLod(tP, u, 0.);
        float k = smoothstep(r - 1.5, r + 1.5, min(q.a, lim)); b += q.rgb * k; v += k; k = (1. - h.z) * (1. - .7 * e.z) + 1e-4 * h.z; s2 += q.rgb * k; w2 += k; k = h.x * smoothstep(r - 1.2, r + 1.2, h.y); s += q.rgb * k; w += k; cw += h.y * k; }
      oLow = vec4(b / v, 1.);
      oBack = vec4(s2 / w2, 1.); float c = cw / max(w, 1e-4), n = max(1., float(N) * pow(min(c / max(uR.w, .01), 1.), 2.)); oNear = vec4(s / max(w, 1e-4), clamp(w / n, 0., 1.)); }`); this.gather.glslVersion = THREE.GLSL3;
    this.mat = aqShader({ depthTest: false, depthWrite: false, uniforms: { ...this.u, tB: { value: this.low.texture }, tNr: { value: this.nearT }, tBk: { value: this.backT } }, vs: 'void main(){ vUv = uv; vW = vec3(0.); gl_Position = vec4(position.xy, 0., 1.); }',
      fs: `uniform sampler2D tB, tNr, tBk; ${COC} void main(){ float d = dist(vUv), c = cocAt(d), nr = step(d, uR.z - uN.z), t = smoothstep(.22, 1.4, c); vec3 s = min(texture2D(tC, vUv).rgb, 12.), b = vec3(0.);
        vec4 f = textureLod(tNr, vUv, 0.); vec3 fs = f.rgb * f.a * 2.; float wa = f.a * 2.; for (int i = 0; i < 8; i++) { float a = float(i) * .7854 + .4; vec4 q = textureLod(tNr, vUv + vec2(cos(a), sin(a)) * (1.2 + 1.1 * float(i & 1)) * uR.xy, 0.); fs += q.rgb * q.a; wa += q.a; }
        if (t > 0. || wa > 0.) { b = textureLod(tB, vUv, 0.).rgb * 2.; float r = min(1.2 + c * .22, 3.2); for (int i = 0; i < 8; i++) { float a = float(i) * .7854 + .39; b += textureLod(tB, vUv + vec2(cos(a), sin(a)) * r * (.55 + .45 * float(i & 1)) * uR.xy, 0.).rgb; } }
        vec3 base = mix(s, mix(b / 10., textureLod(tBk, vUv, 0.).rgb, nr), t);
        if (wa > 0.) {
          float cov = clamp(wa / 10., 0., 1.); vec3 nc = mix(fs / max(wa, 1e-4), b / 10., nr * smoothstep(.80, .98, cov)); base = mix(base, nc, cov); }
        gl_FragColor = vec4(base, 1.); ${OUT} }` });
    this.scene = new THREE.Scene(); this.mesh = new THREE.Mesh(blur.tri, this.mat); this.mesh.frustumCulled = false; this.scene.add(this.mesh); this.work = new THREE.Scene(); this.wm = new THREE.Mesh(blur.tri, this.shrink); this.wm.frustumCulled = false; this.work.add(this.wm);
  }
  size(w, h) { if (this.hdr.width !== w || this.hdr.height !== h) { this.hdr.setSize(w, h); const k = Math.min(0.5, 480 / Math.max(w, h)), a = Math.max(2, Math.round(w * k)), b = Math.max(2, Math.round(h * k)); this.pre.setSize(a, b); this.low.setSize(a, b); this.uP.value.set(1 / a, 1 / b); } }
  finish(renderer, cam, focus, amount, zone) {
    const { u, low, wm } = this; u.uR.value.set(1 / low.width, 1 / low.height, focus, Math.max(0.01, low.height * 0.042 * amount)); u.uN.value.set(cam.near, cam.far, zone, 0);
    wm.material = this.shrink; renderer.setRenderTarget(this.pre); renderer.render(this.work, this.blur.cam); wm.material = this.gather; renderer.setRenderTarget(low); renderer.render(this.work, this.blur.cam); renderer.setRenderTarget(null);
  }
  dispose() { this.hdr.depthTexture.dispose(); this.hdr.dispose(); this.pre.dispose(); this.low.dispose(); for (const m of [this.mat, this.shrink, this.gather]) m.dispose(); }
}

// ============================================================ 8. preparation bucket and shrimp bag

const BK = { r0: 11.2, r1: 13.9, h: 26 };                   // 12-litre bucket: bottom and top radius, height
const bkR = (y) => lerp(BK.r0, BK.r1, y / BK.h);
function bucketLevel(l) { let v = 0, y = 0; while (v < l * 1000 && y < BK.h) { v += PI * bkR(y) ** 2 * 0.1; y += 0.1; } return y; }

function buildBucket(shared) {
  const grp = new THREE.Group(), uB = { value: new THREE.Vector4(0, 0, 0, 0) }, uS = { value: new THREE.Vector4(0, 0, 0, 0) }, uSc = { value: new THREE.Color('#d9ccb4') };   // uS: turn of the whirl, its depth, soil on the bottom, stirred-up soil      // water height, cloudiness, litres, unused
  // litre marks as a texture: digits are drawn once on an opaque canvas and used as a mask
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 1024; const c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 256, 1024); c.fillStyle = '#fff'; c.font = '500 40px "Helvetica Neue", Arial, sans-serif'; c.textBaseline = 'middle';
  for (let l = 1; l <= 12; l++) { const y = 1024 * (1 - bucketLevel(l) / BK.h); c.fillRect(20, y - 1.5, l % 2 ? 46 : 84, 3); if (l % 2 === 0) c.fillText(String(l), 122, y + 2); c.fillRect(20, 1024 * (1 - bucketLevel(l - 0.5) / BK.h) - 1, 24, 2); } c.font = '400 26px "Helvetica Neue", Arial, sans-serif'; c.fillText('L', 122, 1024 * (1 - bucketLevel(12) / BK.h) - 40);
  const marks = new THREE.CanvasTexture(cv); marks.anisotropy = 4;
  const light = /* glsl */`uniform vec4 uB, uS; uniform vec3 uSc; uniform sampler2D tM; vec3 bkL(vec3 p, vec3 n){ float w = max(dot(n, normalize(vec3(-.75, .45, .5))) * .6 + .4, 0.); return uAq[17].rgb * (.40 + 1.05 * w) + uAq[10].rgb * uAq[1].x * .10 * max(.3 - n.z, 0.) + vec3(.008, .008, .014) * uAq[9].w; }
    float murk(vec2 q, float t){ float a = atan(q.y, q.x), r = length(q); a += uS.x * (1.25 - r * .05); vec2 u = vec2(cos(a + 3. / (r * .3 + 1.) + t * .12), sin(a + 3. / (r * .3 + 1.) + t * .12)) * r; return texture2D(tAqN, u * .021 + t * .002).r * .65 + texture2D(tAqN, u * .055 - t * .003).g * .45; }`;
  const mk = (geo, fs, opt = {}) => { const m = new THREE.Mesh(geo, roomShader(light + fs, { ...opt, uniforms: { uB, uS, uSc, tM: { value: marks } } })); grp.add(m); return m; };
  const prof = [[0, 0], [BK.r0 - 0.6, 0], [BK.r0, 0.5]]; for (let i = 1; i <= 20; i++) prof.push([bkR(i / 20 * BK.h), 0.5 + (BK.h - 0.5) * i / 20]);
  const lathe = (a, n = 72) => new THREE.LatheGeometry(a.map((q) => new THREE.Vector2(...q)), n);
  // outer wall: milky plastic, water shows through as a cooler, darker body with a soft edge
  mk(lathe([...prof, [BK.r1 + 0.9, BK.h - 0.1], [BK.r1 + 1.0, BK.h + 0.3], [BK.r1 + 0.2, BK.h + 0.5], [BK.r1 - 0.25, BK.h + 0.3]]), /* glsl */`void main(){
    vec3 n = normalize(vN), rd = normalize(vW - uAq[8].xyz); if (dot(n, rd) > 0.) n = -n; float y = vUv.y; vec3 lp = vW - vec3(modelPos()); float h = lp.y; vec3 L = bkL(vW, n);
    float c = abs(dot(n, rd)); vec3 alb = vec3(.80, .80, .775); float wet = 1. - smoothstep(-.35, .35, h - uB.x); wet *= step(.01, uB.x) * step(h, ${BK.h.toFixed(1)} - .2);
    float mk_ = murk(lp.xz + lp.y * .3, uAq[1].y); vec3 water = mix(vec3(.60, .70, .73), mix(vec3(.70, .70, .62), vec3(.80, .80, .74), mk_), uB.y); alb *= mix(vec3(1.), water * mix(.80, 1.0, smoothstep(0., uB.x + .1, h)), wet * .85); alb *= 1. - .16 * exp(-pow((h - uB.x) * 2.6, 2.)) * step(.01, uB.x);
    alb *= mix(.80, 1., smoothstep(0., 3., h)); float an = atan(lp.x, lp.z); vec2 mu = vec2((an + .62) / .52, h / ${BK.h.toFixed(1)}); float mm = mu.x > 0. && mu.x < 1. ? texture2D(tM, mu).r : 0.; alb = mix(alb, vec3(.10, .16, .26), mm * .82);
    float ribs = smoothstep(.0, .25, abs(h - 22.4)) ; alb *= .86 + .14 * ribs; vec3 col = alb * L; vec3 H2 = normalize(normalize(vec3(-.75, .5, .6)) - rd); col += uAq[17].rgb * (.55 * pow(max(dot(n, H2), 0.), 26.) + .35 * pow(1. - c, 4.));
    gl_FragColor = vec4(col, 1.); ${OUT} }`.replace('modelPos()', 'uMp'), {}).userData = { type: 'bucket' };
  // inner wall and floor above the water, then the water surface
  mk(lathe([[BK.r0 - 0.4, 0.4], [BK.r1 - 0.3, BK.h + 0.2]]), `void main(){ vec3 lp = vW - uMp, n = -normalize(vN); if (dot(n, vW - uAq[8].xyz) > 0.) n = -n; float d = (${BK.h.toFixed(1)} - lp.y) / ${BK.h.toFixed(1)}; vec3 c = vec3(.76, .76, .73) * bkL(vW, n) * mix(1.05, .52, d); c *= 1. - .25 * exp(-pow((lp.y - uB.x) * 1.6, 2.)); gl_FragColor = vec4(c, 1.); ${OUT} }`, { side: THREE.BackSide });
  mk(new THREE.CircleGeometry(BK.r0 - 0.4, 60).rotateX(-PI / 2).translate(0, 0.42, 0), `void main(){ gl_FragColor = vec4(vec3(.72, .72, .69) * bkL(vW, vec3(0., 1., 0.)) * .5, 1.); ${OUT} }`);
  const surf = mk(new THREE.CircleGeometry(1, 72).rotateX(-PI / 2), /* glsl */`${RIPPLE} void main(){
    vec3 lp = vW - uMp; float t = uAq[1].y, r = length(lp.xz); vec3 rd = normalize(vW - uAq[8].xyz); float n1 = texture2D(tAqN, lp.xz * .03 + t * .01).r, n2 = texture2D(tAqN, lp.xz * .05 - t * .012).g; vec3 N = normalize(vec3((n1 - .5) * .22, 1., (n2 - .5) * .22));
    float m = murk(lp.xz, t), dep = uB.x; vec2 sq = lp.xz; { float sa = uS.x * .16 * (1. - r * .03); sq = mat2(cos(sa), -sin(sa), sin(sa), cos(sa)) * sq; } float sg = texture2D(tAqN, sq * .42).g, sg2 = texture2D(tAqN, sq * 1.7 + .3).b, sl = texture2D(tAqN, sq * .06 + uS.x * .01).r; vec3 soilC = uSc * (.55 + .75 * sg2) * (.8 + .5 * sg) * mix(.75, 1.15, sl); vec3 bot = mix(vec3(.70, .71, .68), soilC, uS.z * smoothstep(-.02, .04, uS.z - .04)) * bkL(vW, vec3(0., 1., 0.)) * mix(.62, 1.05, uS.z) * exp(-vec3(.030, .010, .009) * dep * mix(1., .45, uS.z)); N = normalize(N + vec3(lp.x, 0., lp.z) / max(r, .5) * uS.y * .5 * smoothstep(9., 1., r)); float rim = 1. - smoothstep(0., 3.2, bkR_ - r); bot *= 1. - .22 * rim;
    vec3 mk1 = mix(mix(vec3(.46, .45, .37), vec3(.80, .79, .70), smoothstep(.35, .75, m)), uSc * mix(.62, 1.02, smoothstep(.3, .75, m)), uS.z) * bkL(vW, vec3(0., 1., 0.)) * .72; vec3 col = mix(bot, mk1, clamp(uB.y * (.45 + .9 * smoothstep(.30, .72, m)), 0., 1.) * (1. - exp(-dep * .35)));
    float F = .02 + .98 * pow(1. - max(dot(-rd, N), 0.), 5.); vec3 R = reflect(rd, N); float w = winMask(vec2(R.x / max(R.y, .1), R.z / max(R.y, .1)), vec4(-1.9, -1.0, -.5, .5), .12); col = mix(col, uAq[17].rgb * (.7 + 5. * w), clamp(F * 1.4, 0., 1.)); col += uAq[17].rgb * w * .16; col += uAq[17].rgb * .5 * exp(-pow((bkR_ - r) * 5., 2.));
    gl_FragColor = vec4(col, 1.); ${OUT} }`.replace(/bkR_/g, '(length(uAxis) + 0.)'), {});
  // the shaders above need the bucket position and the water radius
  const uMp = { value: grp.position }, uAxis = { value: new THREE.Vector2(BK.r0, 0) };
  for (const o of grp.children) { o.material.uniforms.uMp = uMp; o.material.uniforms.uAxis = uAxis; o.material.fragmentShader = 'uniform vec3 uMp; uniform vec2 uAxis;\n' + o.material.fragmentShader; }
  // wire handle resting on the rim, with a plastic grip
  const G = new Geo(), hp = []; for (let i = 0; i <= 14; i++) { const a = i / 14 * PI; hp.push(V3(-Math.cos(a) * (BK.r1 + 0.7), BK.h - 1.6 + Math.sin(a) * 1.2 + (i === 0 || i === 14 ? 0 : 0.4), Math.sin(a) * (BK.r1 + 1.9))); } G.add(tube(hp, 0.17, 7, 50), 0xa9acb0, 0.3, 0.9); const g0 = hp.slice(5, 10).map((p) => p.clone()); G.add(tube(g0, 0.62, 12, 20), 0xd9d9d6, 0.45); for (const s of [-1, 1]) G.add(cyl(0.9, 0.9, 0.7, 16), 0xd9d9d6, 0.45, 0, at(s * (BK.r1 + 0.6), BK.h - 1.6, 0, 0, 0, PI / 2));
  grp.add(new THREE.Mesh(G.build(), shared.kit));
  // floor around the bucket with its contact shadow (sharp patch over the blurred room)
  const fl = mk(new THREE.PlaneGeometry(150, 110).rotateX(-PI / 2).translate(0, 0.02, 0), `void main(){ gl_FragColor = vec4(1.); }`, { transparent: true, depthWrite: false }); fl.renderOrder = -900; fl.material.uniforms.uMp = uMp; fl.material.fragmentShader = 'uniform vec3 uMp;\n' + fl.material.fragmentShader;
  fl.material.fragmentShader = fl.material.fragmentShader.replace('void main(){ gl_FragColor = vec4(1.); }', /* glsl */`void main(){
    vec3 p = vW, n = vec3(0., 1., 0.); float pw = 11.5, row = floor(p.z / pw), off = fract(sin(row * 12.98) * 437.5) * 90., col_ = floor((p.x + off) / 92.); float id = fract(sin(row * 78.2 + col_ * 37.7) * 4375.5); vec2 q = vec2(p.x + id * 300., p.z + id * 71.);
    float f = texture2D(tAqN, q * vec2(.007, .10)).g, w = texture2D(tAqN, q * vec2(.004, .02)).r, f2 = texture2D(tAqN, q * vec2(.016, .4)).g; vec3 c = mix(vec3(.17, .098, .052), vec3(.36, .225, .125), clamp(f * .5 + w * .55 + (id - .5) * .35, 0., 1.)); c *= 1. - .35 * smoothstep(.62, .8, f2);
    float gz = abs(fract(p.z / pw) - .5) * 2., gx = abs(fract((p.x + off) / 92.) - .5) * 2.; c *= 1. - .75 * smoothstep(.982, .998, gz) - .5 * smoothstep(.9975, .9995, gx); c = mix(c, c * vec3(.5, .38, .62), uAq[9].w * .5);
    vec3 L = roomAmb(p, n) * 1.05 + roomDirect(p, n) + lampSpill(p, n) * .6; vec2 lp = p.xz - uMp.xz; float d = length(lp) - ${BK.r0.toFixed(1)}; float d2 = length(lp - vec2(7., -5.)) - 9.; L *= mix(.16, 1., smoothstep(-.6, 7., d)) * mix(.62, 1., smoothstep(0., 16., d2)); vec3 rd = normalize(p - uAq[8].xyz); float fr = .03 + .4 * pow(1. - abs(rd.y), 5.);
    vec2 e = abs(lp) / vec2(75., 55.); float a = (1. - smoothstep(.45, .95, length(e))); gl_FragColor = vec4(c * L + uAq[17].rgb * fr * .5, a); ${OUT} }`);
  // steam over warm water
  const sp = new THREE.Mesh(new THREE.PlaneGeometry(22, 26), aqShader({ transparent: true, depthWrite: false, vs: 'uniform vec3 uMp2; void main(){ vUv = uv; vec4 c = viewMatrix * modelMatrix * vec4(0., 0., 0., 1.); c.xy += position.xy; vW = vec3(0.); gl_Position = projectionMatrix * c; }', fs: `void main(){ float t = uAq[1].y; vec2 u = vUv; float n = texture2D(tAqN, vec2(u.x * .5 + sin(u.y * 5. + t * .5) * .03, u.y * .42 - t * .055)).r * .6 + texture2D(tAqN, vec2(u.x * .9 - t * .01, u.y * .7 - t * .09)).g * .5; float m = smoothstep(.50, .85, n) * (1. - smoothstep(.15, .5, abs(u.x - .5))) * smoothstep(0., .15, u.y) * (1. - smoothstep(.3, 1., u.y)); gl_FragColor = vec4(uAq[17].rgb * 1.6 + .02, m * .34); ${OUT} }` })); sp.position.y = BK.h + 8; sp.renderOrder = 12; grp.add(sp);
  grp.visible = false;
  return { grp, steam: sp, swirl(turn, depth, soil, colour) { uS.value.set(turn, depth, soil, 0); if (colour) uSc.value.set(colour); const p = surf.geometry.attributes.position; p.setY(0, -depth * 1.6); p.needsUpdate = true; }, set(litres, cloudy, steam) { const y = Math.max(0.45, bucketLevel(litres)); uB.value.set(litres > 0.02 ? y : 0, cloudy, litres, 0); surf.visible = litres > 0.02; surf.position.y = y; const r = bkR(y) - 0.35; surf.scale.set(r, 1, r); uAxis.value.x = r; sp.visible = steam; }, dispose() { marks.dispose(); } };
}

// tiny shrimp for the bag only; the real ones belong to creatures.js
function bagShrimp() {
  const pts = [], n = 9; for (let i = 0; i <= n; i++) { const t = i / n; pts.push(V3(lerp(-0.5, 0.52, t), 0.16 * Math.sin(t * 2.6) - 0.10 * t * t, 0)); }
  const G = new Geo(), sh = 0x8c1c14; G.add(tube(pts, (t) => 0.115 * Math.pow(Math.sin(PI * clamp(1 - t * 0.93 - 0.03)), 0.55) * (1 - 0.35 * t) + 0.004, 7, 14), sh, 0.4);
  for (const s of [-1, 1]) { G.add(tube([V3(-0.48, 0.03, s * 0.03), V3(-0.75, 0.13, s * 0.14), V3(-1.05, 0.10, s * 0.32)], 0.006, 3, 6), 0xa34a3a, 0.5); G.add(new THREE.SphereGeometry(0.028, 6, 5), 0x080606, 0.3, 0, at(-0.44, 0.07, s * 0.06)); for (let i = 0; i < 4; i++) G.add(tube([V3(-0.28 + i * 0.1, -0.04, s * 0.04), V3(-0.32 + i * 0.11, -0.14, s * 0.12), V3(-0.27 + i * 0.12, -0.25, s * 0.13)], 0.009, 3, 4), 0xa8453a, 0.5); G.add(new THREE.SphereGeometry(0.09, 7, 4), sh, 0.4, 0, at(0.56, -0.02, s * 0.05, 0, s * 0.4, -0.5, 1.2, 0.25, 0.6)); }
  return G.build();
}

// Shrimp on their way into the tank, in three stages.
// home: a knotted bag on the chest beside the tank. float: the closed bag on the water, where no wood reaches it.
// drip: an open glass jar beside the tank and a thin air tube with a loose knot that lets single drops through.
function buildBag(ctx, shared, solids) {
  const { hL, hW, H, k } = ctx, grp = new THREE.Group(), bag = new THREE.Group(), jar = new THREE.Group(), kk = clamp(k, 0.75, 1), R = 4.4 * kk, D = 12 * kk, uG = { value: new THREE.Vector4(0.7, 0, 0, 0) }, r = makeRng(ctx.seed + 3), floorY = -GT - 0.6;   // uG: fill (share of D), jar water height, age of the last ring, side of the tank
  grp.add(bag, jar); grp.visible = false; grp.userData = { type: 'bag' };
  const LIGHT = /* glsl */`uniform vec4 uG; vec3 lit(vec3 p){ float inn = aqInside(p) * step(p.y, uAq[0].w); vec3 o = roomAmb(p, vec3(0., 1., 0.)) * 1.25 + roomDirect(p, vec3(-.6, .4, .69)) * .6 + lampSpill(p, normalize(vec3(-uG.w, .6, .2))) * 1.5; return mix(o, uAq[10].rgb * uAq[1].x * aqLampAt(p) * mix(.5, 1., aqGrid(p).r) + uAq[9].rgb + uAq[17].rgb * .15, inn); }\n`;

  // ---- plastic bag: a creased pillow, tied at the neck. Local y: 0 bottom, D shoulders, above it the gathered neck
  { const nu = 48, nv = 36, p = [], idx = [], uv = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const v = j / nv, a = i / nu * TAU, y = v * D * 1.45, t = y / D; let q = t < 0.12 ? R * Math.sqrt(Math.max(0.02, t / 0.12)) * 0.93 : t < 0.9 ? R * (0.93 + 0.10 * Math.sin((t - 0.12) / 0.78 * PI)) : t < 1.15 ? lerp(R * 0.93, 0.7, smooth(0.9, 1.15, t)) : lerp(0.7, 2.1, smooth(1.15, 1.45, t)); q *= 1 + vnoise3(Math.cos(a) * 3, t * 5, Math.sin(a) * 3) * 0.12 + vnoise3(Math.cos(a) * 7, t * 3, Math.sin(a) * 7) * 0.06 + (t > 0.85 ? 0.22 * Math.sin(a * 11 + t * 3) * smooth(0.85, 1.12, t) : 0); p.push(Math.cos(a) * q * 1.06, y, Math.sin(a) * q * 0.92); uv.push(i / nu, t); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const film = new THREE.Mesh(g, roomShader(LIGHT + /* glsl */`void main(){ vec3 V = normalize(uAq[8].xyz - vW), N = normalize(vN); float h = texture2D(tAqN, vUv * vec2(1., .55)).b * .9 + texture2D(tAqN, vUv * vec2(3., 1.1) + .2).r * .8; N = aqBump(vW, N, h, .55 * smoothstep(.02, .16, vUv.y)); if (dot(N, V) < 0.) N = -N; float c = dot(N, V), rim = pow(1. - c, 2.), in_ = 1. - smoothstep(-.04, .04, vUv.y - uG.x);
      vec3 L = lit(vW), R = reflect(-V, N); float sp = pow(max(R.y, 0.), 22.) * 1.5 + .7 * pow(max(dot(R, normalize(vec3(-.8, .3, .5))), 0.), 40.), line = exp(-pow((vUv.y - uG.x) * 70., 2.));
      vec3 col = L * (vec3(.76, .84, .82) * (rim * .55 + .025) + sp * .42 + line * .22) + L * vec3(.035, .045, .042) * in_; float a = clamp(rim * .5 + sp * .5 + .06 + in_ * .07 + line * .3, 0., .9); gl_FragColor = vec4(aqWaterK(col / max(a, .06) * .55, vW, .6), a); ${OUT} }`, { transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uG } })); film.renderOrder = 11; bag.add(film);
    const G = new Geo(); G.add(new THREE.TorusGeometry(0.85, 0.17, 8, 24), 0xb9864a, 0.6, 0, at(0, D * 1.15, 0, PI / 2, 0, 0, 1.12, 0.86, 1.6)); bag.add(new THREE.Mesh(G.build(), shared.kit)); }
  const top = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-PI / 2), roomShader(LIGHT + `void main(){ vec3 L = lit(vW); float n = texture2D(tAqN, vW.xz * .05 + uAq[1].y * .012).r; gl_FragColor = vec4(L * vec3(.58, .68, .66) * (.35 + n), .42 + .3 * smoothstep(.5, .7, n)); ${OUT} }`, { transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uG } })); top.renderOrder = 10; bag.add(top);

  // ---- open jar. Its water works as a lens: the room behind is seen upside down and mirrored
  const JR = 5.4, JH = 12.5, side = () => uG.value.w || 1, uJ = { value: new THREE.Vector4(0, 0, 1, 0) };   // centre on the screen, half width there
  const wallG = (rad, y0, y1, seg = 56) => new THREE.CylinderGeometry(rad, rad, y1 - y0, seg, 1, true).translate(0, (y0 + y1) / 2, 0);
  const jarFS = `uniform sampler2D tRoom; uniform vec4 uJ; vec3 behind(vec2 off){ vec2 s = gl_FragCoord.xy / uAq[11].xy; return uAq[11].w > .5 ? texture2D(tRoom, clamp(s + off, .002, .998)).rgb : uAq[4].rgb; }\n`, jarU = { uG, uJ, tRoom: shared.tRoom }, mk = (g, fs, o = {}, order = 0) => { const m = new THREE.Mesh(g, roomShader(LIGHT + jarFS + fs, { ...o, uniforms: jarU })); m.renderOrder = order; jar.add(m); return m; };
  const body = mk(wallG(JR - 0.3, 0, 1), /* glsl */`void main(){ vec2 s = gl_FragCoord.xy / uAq[11].xy; float x = clamp((s.x - uJ.x) / uJ.z, -1., 1.), y = vUv.y; vec3 b = behind(vec2(-(s.x - uJ.x) * 1.75, (.5 - y) * uJ.z * .9)); vec3 L = lit(vW);
    float tank = smoothstep(.15, .95, x * uG.w); vec3 c = b * vec3(.80, .86, .84) + uAq[10].rgb * uAq[1].x * vec3(.10, .16, .135) * tank + L * .035; c *= .62 + .38 * smoothstep(1., .72, abs(x)); c += L * .10 * exp(-pow((x + uG.w * .55) * 5., 2.)); c *= .82 + .25 * y; gl_FragColor = vec4(c, 1.); ${OUT} }`, { side: THREE.BackSide });
  mk(new THREE.CylinderGeometry(JR - 0.1, JR - 0.35, 0.75, 56), /* glsl */`void main(){ vec3 n = normalize(vN); vec3 L = lit(vW); float a = atan(vW.z, vW.x), k = texture2D(tAqN, vec2(a * .4, vW.y * .3)).g; float up = smoothstep(.6, .9, normalize(vN).y); gl_FragColor = vec4(behind(vec2(0., .10 * up)) * vec3(.62, .70, .67) * mix(.8, .7, up) + L * (.06 + .20 * smoothstep(.5, .75, k)) * vec3(.84, 1., .95), 1.); ${OUT} }`);
  const jarTop = mk(new THREE.CircleGeometry(1, 64).rotateX(-PI / 2), /* glsl */`void main(){ vec3 L = lit(vW), rd = normalize(vW - uAq[8].xyz); vec2 q = vUv * 2. - 1.; float r = length(q), t = uG.z, f = r * ${(JR - 0.3).toFixed(2)} - t * 9.; float ring = sin(f * 3.4) * exp(-f * f * .5) * exp(-t * 2.4) * step(0., t); float n = texture2D(tAqN, vW.xz * .04 + uAq[1].y * .01).r - .5;
    float F = .03 + .97 * pow(1. - abs(rd.y), 4.), rim = smoothstep(.93, 1., r); vec3 c = behind(vec2(n * .03 + ring * .02, .12 + ring * .03)) * 1.05 + L * (.06 + .30 * max(ring + n * .5, 0.) + .35 * rim); gl_FragColor = vec4(c, clamp(F * .8 + .22 + rim * .5 + abs(ring) * .4, 0., .92)); ${OUT} }`, { transparent: true, depthWrite: false, side: THREE.DoubleSide }, 10);
  const glassFS = /* glsl */`void main(){ vec3 V = normalize(uAq[8].xyz - vW), N = normalize(vN); bool back = dot(N, V) < 0.; if (back) N = -N; float c = dot(N, V), rim = pow(1. - c, 3.5), y = vUv.y; vec3 L = lit(vW); vec3 h = normalize(vec3(N.x, 0., N.z)); vec3 rt = normalize(vec3(uAq[5].x, 0., uAq[7].x)); float x = dot(h, rt);
    float w1 = smoothstep(.10, .02, abs(x + .60)) * smoothstep(.12, .2, y) * (1. - smoothstep(.80, .90, y)) * (.65 + .35 * step(.03, abs(y - .52))), w2 = smoothstep(.03, .0, abs(x - .80)) * smoothstep(.2, .4, y) * (1. - smoothstep(.7, .9, y)), lip = smoothstep(.965, .985, y);
    vec3 tint = vec3(.72, .86, .80); vec3 col = L * (tint * rim * 1.1 + (back ? .25 : 1.) * (w1 * .30 + w2 * .55) + lip * .55 * tint) + uAq[10].rgb * uAq[1].x * vec3(.10, .15, .13) * smoothstep(.55, 1., -x * -uG.w) * rim * 2.; float a = clamp(rim * .85 + (back ? .2 : 1.) * (w1 * .26 + w2 * .5) + lip * .6 + .03, 0., .95); gl_FragColor = vec4(col / max(a, .08) * .75, a); ${OUT} }`;
  mk(wallG(JR, 0, JH, 64), glassFS, { transparent: true, depthWrite: false, side: THREE.DoubleSide }, 12);
  mk(new THREE.TorusGeometry(JR - 0.12, 0.17, 8, 64).rotateX(PI / 2).translate(0, JH, 0), `void main(){ vec3 V = normalize(uAq[8].xyz - vW), N = normalize(vN); float c = max(dot(N, V), 0.); vec3 L = lit(vW); gl_FragColor = vec4(behind(vec2(0., -.03)) * .55 + L * vec3(.75, .9, .84) * (.10 + .55 * pow(1. - c, 2.) + .9 * pow(max(dot(reflect(-V, N), normalize(vec3(-.5, .75, .4))), 0.), 18.)), 1.); ${OUT} }`, {}, 13);
  // contact shadow, and the light that the water gathers on the wood
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), roomShader(LIGHT + /* glsl */`void main(){ vec2 q = (vUv * 2. - 1.) * 2.; float d = length(q), sh = 1. - smoothstep(.70, 1.55, length(q - vec2(uG.w * .16, .05))); vec3 g = uAq[10].rgb * uAq[1].x * vec3(.20, .15, .09) + uAq[17].rgb * vec3(.35, .22, .13); vec3 cc = min(texture2D(tAqC, q * .16 + uAq[1].y * .003).rgb, texture2D(tAqC, q.yx * .13 - uAq[1].y * .004).rgb) * 4.; float ca = dot(cc, vec3(.4)) * smoothstep(.85, 1.15, d) * (1. - smoothstep(1.1, 1.9, d)) * smoothstep(-.3, 1.1, q.x * uG.w); float a = sh * .72 * smoothstep(0., .2, sh); gl_FragColor = vec4(g * ca * .55 / max(max(a, ca * .3), .05) * .5, max(a, ca * .3)); ${OUT} }`, { transparent: true, depthWrite: false, uniforms: { uG } })); decal.renderOrder = -900; grp.add(decal);

  // ---- air tube from the tank over the rim, with a loose overhand knot that throttles it
  const lines = {}, line = (sd, ax, az) => { const key = `${sd}`; if (lines[key]) return lines[key]; const g = new THREE.Group(), kx = lerp(sd * (hL + 1.8), ax, 0.42), ky = floorY + 21.5, z0 = az * 0.6, kn = (x, y, z = 0) => V3(kx + x * sd, ky + y, lerp(z0, az, 0.5) + z), pts = [V3(sd * (hL - 1.5), H * 0.45, z0), V3(sd * (hL - 1.0), H - 2.5, z0), V3(sd * (hL - 0.6), H + 0.6, z0), V3(sd * (hL + 0.7), H + 1.0, z0), V3(sd * (hL + 1.5), H - 1.5, z0), V3(sd * (hL + 2.0), Math.max(ky + 4.5, H * 0.74), lerp(z0, az, 0.25)), kn(-0.4, 1.7), kn(0.7, 0.4, 0.28), kn(1.15, -0.9, 0.1), kn(0.1, -1.5, -0.3), kn(-0.85, -0.6, -0.1), kn(-0.2, 0.45, 0.32), kn(0.75, -0.35, -0.32), kn(0.7, -2.3), V3(ax - sd * 0.5, floorY + 16.8, az), V3(ax, floorY + 14.6, az)];
    const m = new THREE.Mesh(tube(pts, 0.2, 9, 150), shared.hose); m.renderOrder = 14; g.add(m); const w = new THREE.Mesh(tube(pts, 0.1, 5, 110), shared.drop); w.renderOrder = 9; g.add(w); const G = new Geo(); G.add(rbox(0.9, 0.5, 1.1, 0.15), 0x1a1c1e, 0.45, 0, at(sd * (hL + 0.15), H + 0.35, z0)); G.add(rbox(0.22, 1.5, 1.1, 0.08), 0x1a1c1e, 0.45, 0, at(sd * (hL + GT + 0.2), H - 0.3, z0)); g.add(new THREE.Mesh(G.build(), shared.kit)); g.visible = false; grp.add(g); return (lines[key] = g); };
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 12, 10), shared.drop, 4); drops.frustumCulled = false; drops.renderOrder = 15; grp.add(drops);

  // ---- the shrimp: most sit on the bottom, a few swim
  const NS = 24, shr = new THREE.InstancedMesh(bagShrimp(), kitMaterial(), NS), st = []; for (let i = 0; i < NS; i++) st.push({ a: i * 2.4 + r() * 0.5, d: Math.sqrt((i % 12 + 0.7) / 12) * 0.86, y: i % 4 === 1 ? r.range(0.35, 0.85) : 0, s: r.range(0.8, 1.3), sp: r.range(-0.3, 0.3), ph: r() * TAU }); shr.frustumCulled = false; grp.add(shr);

  // ---- where things stand
  const spotF = { x: 0, z: 0, s: 1 }; let spotKey = '';
  function findWater(lvl, depth, key) {                     // the free water with most room round the bag; a small bonus for the front and the middle
    if (key === spotKey) return; spotKey = key; let best = -1e9; const live = solids.live; solids.live = [];
    for (let i = 0; i <= 26; i++) for (let j = 0; j <= 14; j++) { const x = lerp(-hL + 3, hL - 3, i / 26), z = lerp(-hW + 3, hW - 3, j / 14); let c = Math.min(hL - Math.abs(x), hW - Math.abs(z)) - 0.5; for (let q = 0; q <= 5; q++) c = Math.min(c, solids.dist(x, lvl + 1.5 - q / 5 * (depth + 1.7), z)); const v = Math.min(c, R * 1.12 + 0.5) + 0.35 * z / hW - 0.25 * Math.abs(x / hL - 0.1); if (v > best) { best = v; spotF.x = x; spotF.z = z; spotF.s = clamp((c - 0.35) / (R * 1.12), 0.5, 1); } }
    solids.live = live;
  }
  const solid = { x: 0, y: 0, z: 0, r: 1, R: 1, y0: 0, y1: 1, f(x, y, z, g) { const yy = clamp(y, this.y0, this.y1), a = x - this.x, b = y - yy, c = z - this.z; if (g) { g[0] = a; g[1] = b; g[2] = c; } return Math.sqrt(a * a + b * b + c * c) - this.R; } };
  let S = { stage: 'float', level: 0.7, shrimp: 9, rate: 3 }, cat = 'none', place = 'chest', drip = 0, hit = 9, cx = 0, cy = 0, cz = 0; const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = V3(), sv = V3();
  const fill = () => S.level * 0.86 * D, water = () => 0.8 + clamp(S.level) * (JH - 2.6);
  function stand() {                                        // free side of the chest: the cat keeps his
    const cs = place === 'radiator' || place === 'printer' ? -1 : 1, busy = cat === 'near' || cat === 'sleep', sd = busy && place !== 'radiator' ? (place === 'printer' ? cs : -cs) : cs; uG.value.w = sd; const front = busy && (place === 'radiator' || place === 'printer');
    return front ? [-0.5 * hL, hW + 4.6, sd] : [sd * (hL + (S.stage === 'drip' ? 7.6 : 6.6)), 1.5, sd];
  }
  return {
    grp, get stage() { return S.stage; }, solid, get inTank() { return grp.visible && S.stage === 'float'; }, dripping: () => grp.visible && S.stage === 'drip',
    set(b, c, p) { const stage = b.stage || (b.dripping ? 'drip' : b.floating ? 'float' : 'home'); if (stage !== S.stage) spotKey = ''; S = { stage, level: clamp(b.level ?? 0.5), shrimp: clamp(b.shrimp ?? 9, 0, NS), rate: clamp(b.rate ?? 3, 0, 10) }; cat = c; place = p; bag.visible = stage !== 'drip'; jar.visible = drops.visible = stage === 'drip'; decal.visible = stage !== 'float'; shr.count = Math.round(S.shrimp); shr.visible = shr.count > 0; },
    tick(t, lvl, dt, camera) {
      for (const key in lines) lines[key].visible = false; let y0, rad, h, sq = 1;
      if (S.stage === 'drip') {
        const [x, z, sd] = stand(); jar.position.set(x, floorY, z); line(sd, x, z).visible = true; const w = water(); body.scale.y = w - 0.7; body.position.y = 0.7; jarTop.position.y = w; jarTop.scale.set(JR - 0.3, 1, JR - 0.3); decal.position.set(x, floorY + 0.03, z); decal.scale.set(JR * 4, 1, JR * 4); uG.value.y = w; cx = x; cy = floorY + 0.75; cz = z; y0 = 0.32; rad = JR - 1.0; h = w - 0.8;
        // single drops: they swell at the end of the tube and let go
        const tip = floorY + 14.5, fall = tip - floorY - w, T = Math.sqrt(2 * fall / 981), rate = S.rate; const was = drip; drip += dt * rate; if (rate > 0 && Math.floor(drip - T * rate) !== Math.floor(was - (T - dt) * rate - dt * rate)) hit = 0; hit += dt; uG.value.z = hit;
        for (let i = 0; i < 4; i++) { let y = tip, s = 0; if (i === 0) { const f = rate > 0 ? drip % 1 : 0.6; s = 0.25 + 0.75 * f; y = tip - 0.12 * s; } else if (rate > 0) { const age = (drip % 1 + i - 1) / rate, d = 0.5 * 981 * age * age; s = d < fall ? 1 : 0; y = tip - 0.15 - d; } m.compose(pv.set(x, y, z), q.identity(), sv.set(s, s * (i ? 1.15 : 1), s)); drops.setMatrixAt(i, m); } drops.instanceMatrix.needsUpdate = true;
        if (camera) { pv.set(x, floorY + w * 0.5, z).project(camera); uJ.value.x = pv.x * 0.5 + 0.5; uJ.value.y = pv.y * 0.5 + 0.5; const d = sv.set(x, floorY + w * 0.5, z).distanceTo(camera.position); uJ.value.z = JR * camera.projectionMatrix.elements[0] / d * 0.5; }
      } else {
        const wl = fill(); uG.value.x = S.level * 0.86; top.position.y = wl; top.visible = S.level > 0.03;
        if (S.stage === 'float') { findWater(lvl, wl, [ctx.id, solids.version, Math.round(lvl), Math.round(wl)].join()); sq = spotF.s; const y = Math.max(0.3, lvl - wl * 0.93) + Math.sin(t * 0.9) * 0.12; bag.position.set(spotF.x + Math.sin(t * 0.23) * 0.2, y, spotF.z); bag.rotation.set(Math.sin(t * 0.5) * 0.02, 0.3 + Math.sin(t * 0.13) * 0.08, Math.sin(t * 0.61) * 0.02); bag.scale.set(sq, 1, sq); const RR = R * 1.06 * sq; Object.assign(solid, { x: bag.position.x, z: bag.position.z, R: RR, y0: y + RR * 0.95, y1: Math.max(y + RR, lvl + 2), y: y + wl * 0.5, r: RR + wl }); }
        else { const [x, z] = stand(); bag.position.set(x, floorY - 0.25, z); bag.rotation.set(0, 0.5, 0.02); bag.scale.set(1.10, 0.96, 1.08); sq = 1.08; decal.position.set(x, floorY + 0.03, z); decal.scale.set(R * 3.7, 1, R * 3.7); }
        top.scale.set(R * 0.97 * 1.04, 1, R * 0.97 * 0.90); cx = bag.position.x; cy = bag.position.y; cz = bag.position.z; y0 = 0.5; rad = R * 0.72 * sq; h = Math.max(0.3, wl - 0.9);
      }
      for (let i = 0; i < shr.count; i++) { const o = st[i], a = o.a + t * o.sp * (o.y ? 0.5 : 0.12), up = o.y && h > 1.6, yy = up ? y0 + h * o.y + Math.sin(t * 0.7 + o.ph) * 0.35 : y0 + 0.05 * (i % 3), d = o.d * rad; m.compose(pv.set(cx + Math.cos(a) * d, cy + yy, cz + Math.sin(a) * d), q.setFromEuler(e.set(0, -a + (o.sp > 0 ? PI / 2 : -PI / 2) + (up ? 0 : Math.sin(o.ph + t * 0.1) * 1.2), up ? Math.sin(t * 1.3 + o.ph) * 0.22 : 0)), sv.setScalar(o.s)); shr.setMatrixAt(i, m); } shr.instanceMatrix.needsUpdate = true;
    },
    frame() { const s = uG.value.w || 1; if (S.stage === 'float') return { t: V3(bag.position.x, bag.position.y + D * 0.60, bag.position.z), yaw: 0.06, pitch: 0.07, w: 21, h: 21, d: 3, fov: 32 }; const [x, z] = stand(); return S.stage === 'drip' ? { t: V3(x - s * 2.4, floorY + 12.2, z), yaw: s * 0.10, pitch: 0.13, w: 23, h: 29, d: JR, fov: 32 } : { t: V3(x - s * 2.2, floorY + 8.4, z), yaw: s * 0.10, pitch: 0.12, w: 21, h: 22, d: R, fov: 32 }; },
  };
}

// ============================================================ 8b. tools in the player's hand: test vial, siphon

// Glass test vial in front of the picture: one shaded card with its own refraction of the blurred tank behind it.
class Vial {
  constructor(shared, tri) {
    const v4 = () => new THREE.Vector4(-9, 9, 0, 0), u = this.u = { tBg: { value: shared.tRoom.value }, uC: { value: new THREE.Color(0.8, 0.85, 0.84) }, uV: { value: new THREE.Vector4(3.4, 0, 0, 1) }, uD: { value: [v4(), v4(), v4(), v4()] }, uDC: { value: [0, 1, 2, 3].map(() => new THREE.Color(1, 1, 1)) }, uP: { value: new THREE.Vector4(9, 0, 0, 0) }, uPC: { value: new THREE.Color(1, 1, 1) }, uS: { value: new THREE.Vector4() } };
    this.mat = aqShader({ transparent: true, depthTest: false, depthWrite: false, uniforms: u,
      vs: 'uniform vec4 uS; void main(){ vUv = vec2(position.x * 2.7, position.y * 5. + 4.); vW = vec3(0.); gl_Position = vec4(uS.xy + position.xy * uS.zw, 0., 1.); }',
      fs: /* glsl */`uniform sampler2D tBg; uniform vec3 uC, uDC[4], uPC; uniform vec4 uV, uD[4], uP, uS;   // uV: liquid height, tilt of the vial, slope of the surface, opacity. uD: height of a falling drop, seconds since it hit, seed. uP: dropper tip height, size of the hanging drop
        float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
        vec3 light(){ return uAq[17].rgb * 1.55 + uAq[10].rgb * uAq[1].x * .42 + .035; }
        vec3 bg(vec2 o){ vec2 s = gl_FragCoord.xy / uAq[11].xy; return mix(texture2D(tBg, clamp(s + o, .003, .997)).rgb, light() * .60, .30); }   // the tank, plus a pale card behind the vial so that the colour can be read
        void over(inout vec4 o, vec3 c, float a){ o = vec4(mix(o.rgb, c, a), o.a + (1. - o.a) * a); }
        void main(){
          vec2 q = vUv, piv = vec2(0., 2.4); float cs = cos(uV.y), sn = sin(uV.y); vec2 p = mat2(cs, -sn, sn, cs) * (q - piv) + piv; float t = uAq[1].y, px = fwidth(q.x) * 1.1, R = 1.16, r = .985, el = .17, H = 5.35; vec3 L = light(); vec4 o = vec4(0.); vec2 hw = uS.zw * .5 * vec2(1. / 2.7, 1. / 5.);
          float dOut = box(p - vec2(0., H * .5), vec2(R, H * .5), .26), body = 1. - smoothstep(-px, px, dOut), dIn = box(p - vec2(0., H * .5 + .33), vec2(r, H * .5 - .02), .30), bore = 1. - smoothstep(-px, px, dIn);
          float x = clamp(p.x / R, -1., 1.), xi = clamp(p.x / r, -1., 1.), c = sqrt(1. - x * x), ci = sqrt(1. - xi * xi);
          o = vec4(vec3(.004, .005, .006), .34 * (1. - smoothstep(-.4, 1.1, dOut)));                                           // soft shade keeps it apart from the tank
          // wall of the glass: the picture behind is squeezed towards the rims, which go dark, then bright
          vec3 g = bg(vec2(-x * abs(x) * hw.x * 1.1, 0.)) * vec3(.86, .93, .90); g *= mix(1., .30, smoothstep(.80, .93, abs(x))); g += L * vec3(.52, .68, .62) * smoothstep(.93, .985, abs(x)) * .55; g *= .90 + .10 * c; over(o, g, body);
          { float b = smoothstep(.40, .10, p.y); vec3 f = bg(vec2(x * hw.x * .8, hw.y * (.5 - p.y) * 1.6)) * vec3(.74, .86, .81); f += L * (.42 * exp(-pow((p.y - .07 - .05 * c) * 16., 2.)) + .22 * exp(-pow((p.y - .30 + .07 * c) * 13., 2.))) * vec3(.85, 1., .94) * (.35 + .65 * c); f *= mix(1., .45, smoothstep(.80, .95, abs(x))); over(o, f, b * body); }   // heavy bottom
          // liquid: colour deepens with the chord of the light through the round vial
          float top = uV.x + xi * uV.z + el * ci, low = uV.x + xi * uV.z - el * ci, liq = bore * (1. - smoothstep(-px, px, p.y - top)) * step(.36, uV.x); vec3 dye = clamp(uC, .012, .99); float chord = mix(.35, 1.45, ci); vec3 T = pow(dye, vec3(chord)); float dep = uV.x - p.y;
          for (int i = 0; i < 4; i++) { float a = uD[i].y; if (a < 3.2) { float sd = uD[i].z, sink = 2.9 * (1. - exp(-a * 1.5)), w = .10 + .42 * a, wob = sin(dep * 2.1 + sd + a * 2.) * (.06 + .14 * a); vec2 k = vec2((p.x - wob) / w, 0.); float n = texture2D(tAqN, vec2(p.x * .16 + sd, p.y * .11 + a * .05) + (texture2D(tAqN, p * .07 + sd).rg - .5) * .16).r, col = exp(-k.x * k.x) * smoothstep(sink + .25, sink - .45, dep) * smoothstep(-.1, .1, dep); vec2 h = vec2(abs(p.x - wob) - w * .75, dep - sink); float ring = exp(-dot(h, h) / (.030 + .09 * a)); float m = (col * smoothstep(.30, .62, n) * 1.1 + ring * .55) * exp(-a * 1.35) * smoothstep(0., .05, a); T *= pow(clamp(uDC[i], .012, .99), vec3(m * 2.6)); } }
          vec3 lb = bg(vec2(-xi * hw.x * 1.9, 0.)) * .55 + L * .34; lb *= mix(1., .55, smoothstep(.72, .98, abs(xi))); lb += L * .42 * exp(-pow((xi - .36) * 4.6, 2.)) * smoothstep(.4, 1.2, p.y); vec3 lq = lb * T * 1.12; lq += L * .022 * uC;
          float sr = length(vec2(xi, (p.y - uV.x - xi * uV.z) / el)), surf = 1. - smoothstep(1. - px / el, 1. + px / el, sr); over(o, lq, liq);
          vec3 sc = (bg(vec2(0., hw.y * 1.2)) * .7 + L * .22) * pow(dye, vec3(.45)); for (int i = 0; i < 4; i++) { float a = uD[i].y; if (a < 1.4) sc += L * .5 * max(sin((sr - a * 2.4) * 16.), 0.) * exp(-pow((sr - a * 2.4) * 3., 2.)) * exp(-a * 3.); } over(o, sc, surf * step(.36, uV.x) * bore);
          float lip = exp(-pow((sr - 1.) * el / (px * 1.3 + .018), 2.)) * bore; over(o, L * .85 * mix(vec3(1.), dye, .35), lip * (p.y < uV.x + xi * uV.z ? .75 : .30)); over(o, vec3(.01), exp(-pow((p.y - low + .055) / (px + .022), 2.)) * liq * .30 * ci);   // meniscus: a bright edge and its shadow
          // drops on their way down
          for (int i = 0; i < 4; i++) { vec2 k = (p - vec2(0., uD[i].x)) / vec2(.165, .20); k.x *= 1. + .30 * max(k.y, 0.); float d = length(k), a = (1. - smoothstep(1. - 6. * px, 1. + 2. * px, d)) * step(uV.x, uD[i].x) * step(uD[i].x, 8.); vec3 dc = pow(clamp(uDC[i], .012, .99), vec3(1. - .5 * min(d, 1.))) * (bg(-k * hw * .5) * .5 + L * .45); dc += L * .9 * smoothstep(.42, .12, length(k - vec2(-.35, .42))) + L * .25 * smoothstep(.5, 1., d) * step(k.y, 0.); over(o, dc, a); }
          // highlights on the glass: window left, lamp right; rolled rim
          float hl = smoothstep(.085, .035, abs(x + .60)) * smoothstep(.55, 1., p.y) * (1. - smoothstep(4.6, 5., p.y)) * (1. - .55 * smoothstep(.03, .0, abs(p.y - 3.1))), hr = smoothstep(.028, .006, abs(x - .72)) * smoothstep(.8, 1.8, p.y) * (1. - smoothstep(4., 4.9, p.y)); o.rgb += L * (.40 * hl + .30 * hr) * body;
          { float rr = length(vec2(p.x / R, (p.y - H + .02) / .19)), rim = exp(-pow((rr - .96) * .19 / (px * 1.1 + .026), 2.)) * step(abs(p.x), R + px); over(o, L * vec3(.62, .78, .72) * (.55 + .55 * step(p.y, H)), rim * .9); }
          // dropper: soft white plastic nozzle; it does not tilt with the vial
          { float y = q.y - uP.x, w = y < 1. ? mix(.115, .30, smoothstep(0., 1., y)) : y < 1.22 ? .62 : .98, d = abs(q.x) - w, a = (1. - smoothstep(-px, px, d)) * step(0., y) * uP.w; float nx = clamp(q.x / w, -1., 1.); vec3 b = vec3(.80, .80, .77) * L * (.52 + .45 * sqrt(1. - nx * nx) - .22 * nx); b *= mix(1., .82, smoothstep(.12, .0, abs(y - 1.0))) ; b += L * .35 * smoothstep(.16, .04, abs(nx + .5)) * step(.05, y); b = mix(b, b * mix(vec3(1.), clamp(uPC, .02, 1.), .5), step(1.22, y) * .75); over(o, b, a);
            vec2 k = (q - vec2(0., uP.x - .15 * uP.y)) / (vec2(.165, .21) * max(uP.y, .01)); k.x *= 1. + .35 * max(k.y, 0.); float dd = length(k); vec3 dc = pow(clamp(uPC, .012, .99), vec3(1. - .5 * min(dd, 1.))) * L * .8 + L * .8 * smoothstep(.45, .1, length(k - vec2(-.35, .3))); over(o, dc, (1. - smoothstep(.9, 1.05, dd)) * step(.05, uP.y) * uP.w); }
          if (o.a < .003) discard; gl_FragColor = vec4(o.rgb, o.a * uV.w); ${OUT} }` });
    this.scene = new THREE.Scene(); const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); m.frustumCulled = false; this.scene.add(m); this.mesh = m;
    this.show = 0; this.fill = 3.4; this.shake = 0; this.surf = 0; this.sv = 0; this.time = 0; this.next = 0; this.drops = [0, 1, 2, 3].map(() => ({ t: 9 })); this.pen = 9; this.set({ colour: '#dfe8e6', fill: 0.6 }, true);
  }
  set(v, now) { this.goal = v; (this.want ||= new THREE.Color()).set(v.colour || '#dfe8e6'); if (now) { this.u.uC.value.copy(this.want); this.fill = 0.36 + clamp(v.fill ?? 0.6) * 4.1; } }
  // one drop: it swells for 0.14 s, falls for 0.17 s, then spreads in the liquid
  dropIn(colour) { const i = this.next; this.next = (i + 1) % 4; this.drops[i].t = 0; this.drops[i].seed = (this.drops[i].seed || i * 2.1) + 1.7; this.u.uDC.value[i].set(colour || '#d9a02b'); this.u.uPC.value.copy(this.u.uDC.value[i]); this.pen = 0; }
  tick(dt, show, free, viewW, viewH) {
    this.time += dt; this.show = damp(this.show, show ? 1 : 0, 9, dt); this.mesh.visible = this.show > 0.01; if (!this.mesh.visible && !show) return; const u = this.u, g = this.goal; u.uC.value.lerp(this.want, 1 - Math.exp(-2.4 * dt)); this.fill = damp(this.fill, 0.36 + clamp(g.fill ?? 0.6) * 4.1, 4, dt);
    this.shake = damp(this.shake, g.shake ? 1 : 0, g.shake ? 9 : 5, dt); const w = this.time * 12.5, tilt = 0.22 * Math.sin(w) * this.shake, goal = -Math.tan(tilt) * 1.15; for (let i = 0, h = Math.min(dt, 0.06) / 4; i < 4; i++) { this.sv += ((goal - this.surf) * 1500 - this.sv * 34) * h; this.surf = clamp(this.surf + this.sv * h, -0.5, 0.5); }   // the liquid stays level, a little late
     u.uV.value.set(this.fill, tilt, this.surf, this.show);
    this.pen += dt; const out = smooth(0.9, 1.5, this.pen), inn = smooth(0, 0.07, this.pen); let tip = 6.35, hang = 0;
    this.drops.forEach((d, i) => { d.t += dt; const f = (d.t - 0.14) / 0.17, y0 = tip - 0.2; if (d.t < 0.14) hang = Math.max(hang, 0.3 + 0.7 * d.t / 0.14); u.uD.value[i].set(f >= 0 && f < 1 ? lerp(y0, this.fill, f * f) : -9, f >= 1 ? (d.t - 0.31) * (1 + this.shake * 2) : 9, d.seed || 0, 0); });
    u.uP.value.set(tip + (1 - inn) * 0.5 + out * 3, hang, 0, inn * (1 - out)); const sy = free.h * 1.16, sx = sy * (2.7 / 5) * viewH / viewW; u.uS.value.set(free.x * 2 - 1, free.y * 2 - 1 + sy * 0.27 - free.h * 0.13 - (1 - this.show) * 0.25, sx, sy);
  }
  dispose() { this.mat.dispose(); this.mesh.geometry.dispose(); }
}

// Siphon: clear bell on a rigid tube, hose over the right rim. The shape of the hose is computed in the vertex shader from a few points.
const HOSE_V = /* glsl */`uniform vec3 uH[7];
vec3 cub(vec3 a, vec3 b, vec3 c, vec3 d, float t){ float s = 1. - t; return a * s * s * s + b * 3. * s * s * t + c * 3. * s * t * t + d * t * t * t; }
vec3 hoseAt(float t){ return t < .7 ? cub(uH[0], uH[1], uH[2], uH[3], t / .7) : cub(uH[3], uH[4], uH[5], uH[6], (t - .7) / .3); }
`;
const CLEAN = { w: 82, h: 50, data: new Uint8Array(82 * 50), u: { tCln: { value: null } } };       // where the siphon has cleaned the soil
CLEAN.tex = new THREE.DataTexture(CLEAN.data, CLEAN.w, CLEAN.h, THREE.RedFormat); CLEAN.tex.minFilter = CLEAN.tex.magFilter = THREE.LinearFilter; CLEAN.tex.unpackAlignment = 1; CLEAN.tex.needsUpdate = true; CLEAN.u.tCln.value = CLEAN.tex;

function buildSiphon(shared) {
  const BR = 1.55, BH = 12, grp = new THREE.Group(), bell = new THREE.Group(), uH = { value: Array.from({ length: 7 }, () => V3()) }, uK = { value: new THREE.Vector4() }, inv = new THREE.Matrix4(); grp.add(bell); grp.visible = false;         // uK: suction, dirt, ground height
  const bm = clearMaterial('mix(vec3(.80,.90,.88), vec3(.30,.19,.10), uK.y * uK.x * .8)', 0.05); bm.uniforms.uK = uK; bm.fragmentShader = bm.fragmentShader.replace('varying vec3 vN;', 'varying vec3 vN; uniform vec4 uK;').replace('gl_FragColor = vec4(aqWaterK(', 'a = clamp(a + uK.x * uK.y * .16, 0., .95); gl_FragColor = vec4(aqWaterK(');
  bell.add(new THREE.Mesh(new THREE.LatheGeometry([[BR, 0], [BR + 0.05, 0.08], [BR, 0.2], [BR * 0.97, 7.6], [BR * 0.80, 9.2], [0.66, 10.8], [0.6, BH]].map((q) => new THREE.Vector2(...q)), 28), bm));
  const G = new Geo(); G.add(cyl(0.74, 0.74, 1.3, 18), 0x2d4e5e, 0.42, 0, at(0, BH - 0.1, 0)); G.add(new THREE.TorusGeometry(0.76, 0.07, 6, 20), 0x22404e, 0.4, 0, at(0, BH - 0.7, 0, PI / 2)); bell.add(new THREE.Mesh(G.build(), shared.kit));
  const hm = clearMaterial('vec3(.74,.84,.82)', 0.13); Object.assign(hm.uniforms, { uH }); hm.vertexShader = hm.vertexShader.replace(/void main\(\)\{[\s\S]*$/, `${HOSE_V} void main(){ vUv = uv; float t = position.y; vec3 c = hoseAt(t), d = normalize(hoseAt(min(t + .012, 1.)) - hoseAt(max(t - .012, 0.))), a = normalize(cross(d, vec3(.12, .05, 1.))), b = cross(a, d); vec3 n = a * position.x + b * position.z; vec3 w = c + n * .56; vW = w; vN = n; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`);
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12, 46, true).translate(0, 0.5, 0), hm); hose.frustumCulled = false; hose.renderOrder = 14; grp.add(hose);
  // brown flocs torn off the bottom and carried away; heavier grains only dance in the bell
  const N = 130, fg = new THREE.InstancedBufferGeometry(), pl = new THREE.PlaneGeometry(2, 2), aF = instAttr(N, 4), r = makeRng(15); fg.setAttribute('position', pl.attributes.position); fg.setIndex(pl.index); for (let i = 0; i < N; i++) aF.setXYZW(i, r(), r(), r(), r()); fg.setAttribute('aF', aF); fg.instanceCount = N;
  const floc = new THREE.Mesh(fg, aqShader({ transparent: true, depthWrite: false, uniforms: { uH, uK, uInv: { value: inv } },
    vs: `attribute vec4 aF; varying vec4 vF; uniform vec4 uK; uniform mat4 uInv; ${HOSE_V} void main(){ float grain = step(aF.w, .30), t = uAq[1].y, ph = fract(aF.x + t * mix(.42 + .25 * aF.y, 1.1 + .5 * aF.y, grain)); vec3 w; float a = aF.y * 40., s;
      if (grain > .5) { float h = (1.2 + 3.2 * aF.z) * 4. * ph * (1. - ph); w = (uInv * vec4(cos(a + t) * 1.1 * sqrt(aF.x), h + .1, sin(a + t) * 1.1 * sqrt(aF.x), 1.)).xyz; s = .085 + .05 * aF.x; }
      else { s = .09 + .20 * aF.z * aF.z; if (ph < .12) { float k = ph / .12; w = (uInv * vec4(cos(a) * mix(2.3, 1.1, k), .12 + .5 * k * k, sin(a) * mix(2.3, 1.1, k), 1.)).xyz; } else if (ph < .5) { float k = (ph - .12) / .38; float rr = 1.1 * sqrt(aF.x) * (1. - .75 * smoothstep(.65, 1., k)); w = (uInv * vec4(cos(a + k * 5.) * rr, .6 + k * 11., sin(a + k * 5.) * rr, 1.)).xyz; } else w = hoseAt((ph - .5) / .5 * .97) + vec3(cos(a), sin(a * 1.3), sin(a)) * .3 * aF.x; }
      s *= uK.x * mix(.75 + .25 * uK.y, .8, grain) * step(aF.x, sqrt(uK.y) * 1.1 + grain) * smoothstep(0., .04, ph); vec3 rt = vec3(uAq[5].x, uAq[6].x, uAq[7].x), up = vec3(uAq[5].y, uAq[6].y, uAq[7].y); vW = w; vUv = position.xy; vF = vec4(aF.xyz, grain); gl_Position = projectionMatrix * viewMatrix * vec4(w + (rt * position.x + up * position.y) * s, 1.); }`,
    fs: `varying vec4 vF; void main(){ float d = length(vUv) + (texture2D(tAqN, vUv * .22 + vF.xy * 7.).g - .5) * .8; float a = mix((1. - smoothstep(.35, 1., d)) * .85, 1. - smoothstep(.75, .85, d), vF.w); if (a < .02) discard; vec3 L = mix(uAq[17].rgb * .5 + uAq[10].rgb * uAq[1].x * .25, uAq[10].rgb * uAq[1].x * aqLampAt(vW) + uAq[9].rgb, aqInside(vW)); vec3 c = mix(mix(vec3(.13, .080, .038), vec3(.27, .185, .10), vF.y), uAq[19].rgb * 2.2, vF.w) * L; gl_FragColor = vec4(aqWaterK(c, vW, 1.), a); ${OUT} }` })); floc.frustumCulled = false; floc.renderOrder = 13; grp.add(floc);
  const S = { on: false, x: 0, y: 40, z: 0, tx: 0, tz: 0, down: 0, suck: 0, want: false, dirt: 0, touched: false, stamp: -9 }, solid = capsule(V3(), V3(0, 1, 0), BR); let ctx = null, time = 0, dirty = false, fade = false, mulmAt = 0;
  const cell = (x, z) => [(x / ctx.hL * 0.5 + 0.5) * CLEAN.w, (z / ctx.hW * 0.5 + 0.5) * CLEAN.h];
  const scrub = (dt) => {                                  // wipes the mask under the bell; returns how much dirt was still there
    const [cx, cy] = cell(S.x, S.z), rx = (BR + 0.5) / (2 * ctx.hL) * CLEAN.w, ry = (BR + 0.5) / (2 * ctx.hW) * CLEAN.h; let left = 0, n = 0; for (let j = Math.max(0, Math.floor(cy - ry)); j <= Math.min(CLEAN.h - 1, cy + ry); j++) for (let i = Math.max(0, Math.floor(cx - rx)); i <= Math.min(CLEAN.w - 1, cx + rx); i++) { const q = ((i + 0.5 - cx) / rx) ** 2 + ((j + 0.5 - cy) / ry) ** 2; if (q > 1) continue; const k = j * CLEAN.w + i; left += 255 - CLEAN.data[k]; n++; CLEAN.data[k] = Math.min(255, CLEAN.data[k] + 255 * dt * 4 * (1 - q * 0.6)); } dirty = true; return n ? left / n / 255 : 0;
  };
  return {
    grp, S, solid, BR, reset(c) { ctx = c; CLEAN.data.fill(0); CLEAN.tex.needsUpdate = true; S.on = false; S.y = c.H + 6; S.x = S.tx = 0.3 * c.hL; S.z = S.tz = 0.35 * c.hW; S.touched = false; },
    hide() { S.y = ctx.H + 6; grp.visible = false; S.touched = false; },
    moveTo(x, z, suck) { S.tx = x; S.tz = z; S.want = suck; S.touched = true; S.stamp = time; },
    mulmChanged(v) { if (Math.abs(v - mulmAt) > 0.004) { fade = true; mulmAt = v; } },
    get active() { return grp.visible; }, clean: () => CLEAN.data.reduce((a, b) => a + b, 0) / 255 / CLEAN.data.length,
    tick(dt, on, level, mulm, solids) {
      time += dt; S.on = on; const gone = !on && S.y > ctx.H + 5.5; grp.visible = !gone; if (gone) { S.touched = false; S.x = S.tx; S.z = S.tz; }
      if (fade && !(on && S.want)) { let any = 0; const k = Math.exp(-dt * 0.8); for (let i = 0; i < CLEAN.data.length; i++) any += (CLEAN.data[i] = Math.floor(CLEAN.data[i] * k)); dirty = true; if (!any) fade = false; }
      if (dirty) { CLEAN.tex.needsUpdate = true; dirty = false; } if (gone) { S.suck = 0; return; }
      const near = Math.hypot(S.tx - S.x, S.tz - S.z); S.x = damp(S.x, S.tx, 14, dt); S.z = damp(S.z, S.tz, 14, dt); const g = ctx.soilAt(S.x, S.z), yT = !on ? ctx.H + 6 : S.touched ? g + (S.want ? -0.35 : 0.9) + Math.min(near, 4) * 0.35 : Math.max(level - 6, 3); S.y = damp(S.y, yT, on ? 11 : 13, dt); if (on) S.y = Math.max(S.y, g - 0.4);
      const sucking = on && S.want && S.y < g + 1.2; S.suck = damp(S.suck, sucking ? 1 : 0, 7, dt); const left = sucking ? scrub(dt) : 0; S.dirt = damp(S.dirt, sucking ? clamp(left * 3 * (0.15 + mulm * 1.3), 0.05, 1) : 0, sucking && left * 2 > S.dirt ? 9 : 1.1, dt); uK.value.set(S.suck, S.dirt, g, 0);
      const lean = clamp((ctx.hL - S.x) / (2 * ctx.hL), 0, 1) * 0.16; bell.position.set(S.x, S.y, S.z); bell.rotation.set(-0.03, 0, -lean + (sucking ? 0.012 * Math.sin(time * 9) : 0)); bell.updateMatrixWorld(true); inv.copy(bell.matrixWorld);
      const h = uH.value, H = ctx.H, zr = clamp(S.z * 0.5, -ctx.hW * 0.6, ctx.hW * 0.6), up = V3u.set(0, 1, 0).transformDirection(bell.matrixWorld); h[0].set(0, BH, 0).applyMatrix4(bell.matrixWorld); h[3].set(ctx.hL + 0.3, H + 1.5, zr); const gap = h[0].distanceTo(h[3]); h[1].copy(h[0]).addScaledVector(up, Math.max(5, gap * 0.45)); h[2].copy(h[3]); h[2].x -= Math.max(4, gap * 0.30); h[2].y += Math.max(3, gap * 0.16); h[4].copy(h[3]).multiplyScalar(2).sub(h[2]).lerp(h[3], 0.35); h[5].set(ctx.hL + 7, H * 0.35, zr + 3); h[6].set(ctx.hL + 9, -26, zr + 5);
      const a = solid; Object.assign(a, capsule(V3(S.x, S.y + BR, S.z), h[0].clone(), BR)); void solids;
    },
  };
}
const V3u = V3();

// ============================================================ 9. short animations
// Props are made on first use and kept, so repeating an effect allocates nothing on the GPU.

function buildEffects(api) {                                // api: ctx(), group, shared, W (live world values), ripple(x, z, amp), shake(a)
  const { group, shared, W } = api, jobs = [], props = {};
  const run = (dur, step, end) => new Promise((res) => jobs.push({ t: 0, dur, step, end, res }));
  const tick = (dt) => { for (let i = jobs.length - 1; i >= 0; i--) { const j = jobs[i]; j.t = Math.min(j.t + dt, j.dur); j.step(j.t / j.dur, j.t, dt); if (j.t >= j.dur) { jobs.splice(i, 1); j.end && j.end(); j.res(); } } };
  const prop = (k, make) => { if (!props[k]) { props[k] = make(); group.add(props[k]); } props[k].visible = true; return props[k]; };
  const hide = (o) => { o.visible = false; };
  const inOut = (t, a = 0.18) => smooth(0, a, t) * (1 - smooth(1 - a, 1, t));
  const level = () => AQ[2];
  // 1 l: 1.2 s, 5 l: 2 s, 26 l: 4.5 s
  const waterTime = (l) => (l < 5 ? lerp(1.2, 2, clamp((l - 1) / 4)) : Math.min(7, 2 + (l - 5) * 2.5 / 21));
  // level of the water while it is poured in or taken out. With onProgress the page leads tank.water by k itself: its numbers only
  // correct where the level will end. Without it the first new tank.water is taken as the final level
  function waterMove(litres, dir, onProgress) {
    const c = api.ctx(), lv0 = W.level, area = c.L * c.W / 1000, full = c.H - 2; let lv1 = dir > 0 ? Math.min(full, lv0 + litres / area) : Math.max(Math.min(3, lv0), lv0 - litres / area), told = 0, low = lv0; W.pouring = true; W.levelTo = null;
    return (k, end) => {
      if (W.levelTo != null) { if (!onProgress || end) lv1 = W.levelTo; else if (told > 0.08) lv1 = clamp(lv0 + (W.levelTo - lv0) / told, 0, full); if (onProgress) W.levelTo = null; W.told = true; }
      let lv = lerp(lv0, lv1, k); lv = dir > 0 ? Math.max(lv, low) : Math.min(lv, low); low = lv; W.level = lv; if (onProgress && k !== told) { told = k; try { onProgress(k); } catch (e) { console.error('onProgress:', e); } }
      if (end) { W.pouring = false; if (W.levelTo != null) W.levelTarget = W.levelTo; else { W.levelTarget = W.level; W.levelHold = !W.told; } W.told = false; W.levelTo = null; } return lv;
    };
  }

  const stream = () => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 14, 12, true).translate(0, -0.5, 0), aqShader({
    transparent: true, depthWrite: false, uniforms: { uK: { value: 1 } }, vs: 'varying vec3 vN; uniform float uK; void main(){ vUv = uv; vec3 q = position; float t = uAq[1].y, h = -q.y; q.xz *= (1. - .35 * h) * (1. + .16 * sin(h * 22. - t * 26. + position.x * 2.)) * uK; vec4 w = modelMatrix * vec4(q, 1.); vW = w.xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }',
    fs: `varying vec3 vN; void main(){ vec3 V = normalize(uAq[8].xyz - vW), N = normalize(vN); float c = abs(dot(N, V)), n = texture2D(tAqN, vec2(vUv.x * .6, vUv.y * .25 + uAq[1].y * .9)).g; vec3 L = uAq[10].rgb * uAq[1].x * .8 + uAq[17].rgb * .8; float a = .22 + .5 * pow(1. - c, 1.5) + .4 * smoothstep(.5, .75, n); gl_FragColor = vec4(L * vec3(.75, .88, .88) * (.35 + .9 * smoothstep(.45, .8, n) + .6 * pow(1. - c, 2.)), min(a, .85)); ${OUT} }` }));
  const hose = (pts, r = 0.55) => new THREE.Mesh(tube(pts, r, 12, 50), shared.hose);

  const fx = {
    feeder({ grams = 0.1 } = {}) { const f = api.feeder(); if (!f) return Promise.resolve(); f.turn(); return grams > 0 ? fx.feed({ grams, at: f.spout }) : Promise.resolve(); },
    feed({ grams = 0.1, x: px, y: py, at = null } = {}) {               // x, y: optional client point; pellets fall on the water above it. Calls may overlap
      const c = api.ctx(), POOL = 72, g = prop('feed', () => { const G = new Geo(); G.add(cyl(0.16, 0.16, 0.13, 10), 0x5a3a20, 0.9); const m = new THREE.InstancedMesh(G.build(), shared.kit, POOL); m.frustumCulled = false; m.userData.next = 0; const o = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < POOL; i++) m.setMatrixAt(i, o); m.userData.jobs = 0; return m; }), aimed = !!at || (px != null && py != null), p = at || (aimed ? api.waterPoint(px, py) : null), n = clamp(Math.round((aimed ? 2 : 4) + grams * (aimed ? 26 : 40)), aimed ? 2 : 4, 14), r = makeRng(77 + g.userData.next * 13), it = [], first = g.userData.next; g.userData.next = (first + n) % POOL; g.userData.jobs++;
      for (let i = 0; i < n; i++) { const x = p ? clamp(p.x + r.gauss() * 0.9, -c.hL + 1, c.hL - 1) : (0.05 + 0.28 * (r() - 0.5)) * c.hL, z = p ? clamp(p.z + r.gauss() * 0.7, -c.hW + 1, c.hW - 1) : (0.42 + 0.3 * (r() - 0.5)) * c.hW; it.push({ x, z, d: (at ? 1.0 : 0.16) + r() * (aimed ? 0.25 : 0.9), v: r.range(4.2, 6), a: r() * 9, dx: r.gauss() * (aimed ? 0.7 : 1.2), dz: r.gauss() * (aimed ? 0.5 : 0.8), hit: false }); }
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), P = V3(), Q = V3(), top = at ? at.y : c.H + (aimed ? 4 : 9), lid = at ? () => {} : api.lidOff(), theirs = api.feedAt(p ? p.x : 0.05 * c.hL, p ? p.z : 0.42 * c.hW, grams);   // under water the crumbs belong to the creatures: fish snatch them, shrimp gather there
      return run(theirs ? 1.5 : aimed ? 4.6 : 5.2, (k, t) => { for (let i = 0; i < n; i++) { const o = it[i], tt = Math.max(0, t - o.d), lv = level(), fall = 0.5 * 420 * tt * tt; let y = top - fall, x = o.x, z = o.z, s = tt > 0 ? 1 : 0; if (y < lv) { const th = Math.sqrt((top - lv) * 2 / 420), u = tt - th; if (!o.hit) { o.hit = true; api.ripple(x, z, 0.18); } if (theirs) s = 0; y = lv - Math.max(0, u - 0.35) * o.v; x += o.dx * smooth(0, 3, u) + Math.sin(u * 3 + o.a) * 0.18; z += o.dz * smooth(0, 3, u); const gy = Math.max(c.groundAt(x, z) + 0.07, 0), s0 = api.solid(x, y, z); if (y < gy) y = gy; else if (s0 < 0.1 && o.rest == null && y < lv - 0.6) o.rest = y; if (o.rest != null) y = Math.max(y, o.rest); } s *= 1 - smooth(0.93, 1, k); m.compose(P.set(x, y, z), q.setFromEuler(e.set(o.a + t * 1.4 * (y > c.groundAt(x, z) + 0.1 && o.rest == null), o.a, 0)), Q.set(s, s, s)); g.setMatrixAt((first + i) % POOL, m); } g.instanceMatrix.needsUpdate = true; }, () => { lid(); if (--g.userData.jobs <= 0) hide(g); });
    },
    // pour and siphon: onProgress(k) on every tick, k = share of the water that has moved. The promise ends when the
    // stream has stopped and the cover is back. The whole thing, the cat's leaving included, takes waterTime(litres) seconds
    async pour({ litres = 5, onProgress } = {}) {
      const t0 = api.time(); await api.catGone(); const T = Math.max(0.85, waterTime(litres) - (api.time() - t0)), c = api.ctx(), x = 0.46 * c.hL, z = 0.18 * c.hW, h = prop('hose' + c.id, () => hose([V3(x + 0.2, c.H - 0.6, z), V3(x + 0.1, c.H + 2.5, z), V3(x + 1.8, c.H + 6.2, z + 0.5), V3(x + 7, c.H + 7, z + 1.5), V3(x + 17, c.H + 3, z + 4), V3(x + 27, c.H - 14, z + 9)], 0.62)), s = prop('stream', stream), lid = api.lidOff(), move = waterMove(litres, 1, onProgress), on = Math.min(0.22, T * 0.2), off = T - 0.30; let last = -1, open = true;
      return run(T, (_, t) => {
        const k = clamp((t - on) / (off - on)), f = smooth(on - 0.14, on + 0.06, t) * (1 - smooth(off - 0.06, off + 0.12, t)), lv = move(k), y0 = c.H - 0.6, y1 = Math.max(lv, c.groundAt(x, z)); s.position.set(x + 0.2, y0, z); s.scale.set(0.5, Math.max(0.05, y0 - y1), 0.5); s.material.uniforms.uK.value = f; s.visible = f > 0.02 && y0 > y1 + 0.2;
        W.plume = { x: x + 0.2, z, y: Math.max(0.3, lv - 9), k: f * smooth(1, 6, lv) }; if (f > 0.4 && t - last > 0.3) { last = t; api.ripple(x, z, 0.45 * f); } const g = smooth(0, on, t) * (1 - smooth(off, off + 0.24, t)); h.position.y = (1 - g) * 9; h.visible = g > 0.02; W.stir = Math.max(W.stir, 0.25 * f); if (open && t >= off + 0.06) { open = false; lid(); }
      }, () => { hide(h); hide(s); W.plume = null; if (open) lid(); move(1, true); }).then(api.lidBack);
    },
    async siphon({ litres = 5, onProgress } = {}) {           // the siphon tool moved by itself in a zigzag
      const t0 = api.time(); await api.catGone(); const T = Math.max(1.0, waterTime(litres) - (api.time() - t0)), c = api.ctx(), lid = api.lidOff(), move = waterMove(litres, -1, onProgress), on = 0.30, off = T - 0.42, wide = clamp(0.22 + 0.09 * T, 0.25, 0.62); W.autoSiphon = true; let open = true;
      return run(T, (_, t) => { const k = clamp((t - on) / (off - on)), x = lerp(-wide, wide, 0.5 - 0.5 * Math.cos(k * PI)) * c.hL, z = (0.50 + 0.26 * Math.sin(k * (off - on) * 2.6)) * c.hW, p = api.siphonFree(x, z); W.autoSiphon = t < off; api.siphon().moveTo(p.x, p.z, t > on - 0.05 && t < off - 0.02); move(k); if (open && t >= T - 0.20) { open = false; lid(); } }, () => { W.autoSiphon = false; if (open) lid(); move(1, true); }).then(api.lidBack);
    },
    drip({ rate = 2 } = {}) {
      const c = api.ctx(), x = -0.25 * c.hL, z = 0.55 * c.hW, h = prop('dripline' + c.id, () => { const g = new THREE.Group(); g.add(new THREE.Mesh(tube([V3(x, c.H - 0.9, z), V3(x, c.H + 0.6, z), V3(x + 0.1, c.H + 1.6, z + 1.2), V3(x, c.H + 0.6, c.hW + 1.4), V3(x - 0.6, c.H - 8, c.hW + 1.6), V3(x - 3, -4, c.hW + 4)], 0.25, 8, 40), shared.hose)); const d = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), shared.drop); d.position.set(x, 0, z); g.add(d); g.userData.d = d; return g; }), d = h.userData.d; let n = -1;
      return run(4, (k, t) => { const ph = (t * rate) % 1, i = Math.floor(t * rate), y0 = c.H - 1.05, f = Math.max(0, (ph - 0.4) / 0.6), y = lerp(y0, level(), f * f); d.position.y = y; d.scale.setScalar(ph < 0.4 ? 0.3 + ph * 1.7 : 1); if (i !== n) { n = i; if (i > 0) api.ripple(x, z, 0.22); } }, () => hide(h));
    },
    net(p = {}) {
      const c = api.ctx(), g = prop('net', () => { const g = new THREE.Group(), G = new Geo(); G.add(tube([V3(0, 0, -3.2), V3(-3.6, 0, -2.6), V3(-4.2, 0, 0), V3(-3.6, 0, 2.6), V3(0, 0, 3.2), V3(3.2, 0, 2.2), V3(3.8, 0, 0), V3(3.2, 0, -2.2), V3(0, 0, -3.2)], 0.12, 7, 60), 0x9da1a5, 0.3, 0.9); G.add(tube([V3(3.8, 0, 0), V3(9, 5, 0.4), V3(20, 17, 1.5)], 0.16, 7, 20), 0x9da1a5, 0.3, 0.9); g.add(new THREE.Mesh(G.build(), shared.kit)); const q = [], id = [], nu = 30, nv = 12; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const t = j / nv, a = i / nu * TAU, r = Math.sqrt(1 - t * t * 0.98); q.push(-0.2 + Math.cos(a) * 4 * r - t * 1.2, -t * 5.2, Math.sin(a) * 2.95 * r); } for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; id.push(a, b, a + 1, b, b + 1, a + 1); } const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(q, 3)); ng.setAttribute('uv', new THREE.Float32BufferAttribute(q.length / 3 * 2 ? new Array(q.length / 3 * 2).fill(0) : [], 2)); ng.setIndex(id); ng.computeVertexNormals(); g.add(new THREE.Mesh(ng, aqShader({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vs: 'varying vec3 vP; void main(){ vP = position; vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fs: `varying vec3 vP; void main(){ vec2 q = vec2(atan(vP.z, vP.x) * 14., vP.y * 6.); vec2 f = abs(fract(q) - .5) * 2., w = fwidth(q) * 1.4; float l = max(smoothstep(1. - .22 - w.x, 1., f.x), smoothstep(1. - .22 - w.y, 1., f.y)); float a = mix(l * .55 + .10, .34, smoothstep(.3, .9, max(w.x, w.y))); vec3 L = uAq[10].rgb * uAq[1].x * .7 + uAq[17].rgb * .5; gl_FragColor = vec4(aqWaterK(vec3(.10, .34, .22) * L, vW, .5), a); ${OUT} }` }))); return g; }), lid = api.lidOff(), rel = p.release; let hit = false;
      return run(p.dur || 3.4, (k) => { const f = inOut(k, 0.3), x = lerp(rel ? 0.35 : -0.3, rel ? 0.3 : 0.35, smooth(0.25, 0.75, k)) * c.hL; g.position.set(x, lerp(c.H + 14, level() - (rel ? 1.5 : 8), f), 0.25 * c.hW); g.rotation.z = rel ? lerp(0, 1.15, smooth(0.35, 0.6, k)) : 0.25 * Math.sin(k * 6); if (f > 0.75 && !hit) { hit = true; api.startle(V3(x, level() - 4, 0.25 * c.hW), rel ? 5 : 10); api.ripple(x, 0.25 * c.hW, 0.7); } }, () => { hide(g); lid(); });
    },
    release(p = {}) { return fx.net({ ...p, release: true, dur: 3.6 }); },
    scrape() {
      const c = api.ctx(), g = prop('magnet', () => { const G = new Geo(); G.add(rbox(3.6, 5.2, 1.5, 0.6, 3), 0x17191c, 0.45, 0, at(0, 0, c.hW + GT + 0.85)); G.add(rbox(2.4, 3.4, 0.5, 0.24, 2), 0x35383d, 0.35, 0, at(0, 0, c.hW + GT + 1.7)); G.add(rbox(3.2, 4.8, 1.0, 0.4, 3), 0x101214, 0.8, 0, at(0, 0, c.hW - 0.6)); return new THREE.Mesh(G.build(), shared.kit); }), d = shared.scrData, w = 96, h = 80; d.fill(0); let px = null, py = 0;
      return run(6.2, (k) => { const u = smooth(0.05, 0.95, k), s = u * 5, row = Math.floor(s), f = smooth(0.08, 0.92, s - row), x = (row % 2 ? 1 - f * 2 : f * 2 - 1) * (c.hL - 2.4), y = clamp(level() - 2.6 - (row + smooth(0.8, 1, s - row)) * (level() - 6) / 5, 5, c.H); g.position.set(x, lerp(c.H + 8, y, smooth(0, 0.05, k) * (1 - smooth(0.96, 1, k))), 0); if (k > 0.05 && k < 0.95) { const n = px == null ? 1 : 6; for (let q = 1; q <= n; q++) { const X = lerp(px ?? x, x, q / n), Y = lerp(px == null ? y : py, y, q / n), cx = (X / c.hL * 0.5 + 0.5) * w, cy = Y / c.H * h, rx = 2.3 / (2 * c.hL) * w, ry = 3.0 / c.H * h; for (let j = Math.max(0, Math.floor(cy - ry)); j < Math.min(h, cy + ry); j++) for (let i = Math.max(0, Math.floor(cx - rx)); i < Math.min(w, cx + rx); i++) d[j * w + i] = 255; } shared.scrTex.needsUpdate = true; px = x; py = y; } }, () => { hide(g); W.scraped = true; });
    },
    catJump() { api.shake(1); api.startle(null); for (let i = 0; i < 4; i++) api.ripple((i - 1.5) * 7, (i % 2 ? 3 : -4), 0.9 - i * 0.12); W.stir = Math.max(W.stir, 0.5); return run(1.6, () => {}); },
    splash() {
      const c = api.ctx(), n = 26, g = prop('splash', () => { const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 8, 6), shared.drop, n); m.frustumCulled = false; return m; }), r = makeRng(5), x = 0.1 * c.hL, z = 0.2 * c.hW, it = Array.from({ length: n }, () => ({ a: r() * TAU, v: r.range(8, 26), u: r.range(30, 78), s: r.range(0.4, 1.2) })), m = new THREE.Matrix4(), q = new THREE.Quaternion(); api.ripple(x, z, 1.1); api.ripple(x + 1, z, 0.7);
      return run(0.9, (k, t) => { it.forEach((o, i) => { const y = level() + o.u * t - 240 * t * t, s = y > level() ? o.s : 0; m.compose(V3(x + Math.cos(o.a) * o.v * t, y, z + Math.sin(o.a) * o.v * t), q, V3(s, s, s)); g.setMatrixAt(i, m); }); g.instanceMatrix.needsUpdate = true; }, () => hide(g));
    },
    blackout({ on = true } = {}) { const a = W.dark, b = on ? 1 : 0; return run(1.1, (k) => { W.dark = lerp(a, b, smooth(0, 1, k)); }); },
    lampFlicker() { return run(1.5, (k, t) => { W.flick = k >= 1 ? 1 : clamp(0.25 + 0.75 * (vnoise3(t * 17, 1, 2) > -0.1) * (0.8 + 0.2 * vnoise3(t * 40, 3, 1)) + smooth(0.75, 1, k)); }, () => { W.flick = 1; }); },
    dropIn({ colour } = {}) { api.vial().dropIn(colour); return run(0.43, () => {}); },                                // one drop from the dropper into the vial of the 'test' view
    drop({ colour = '#d98b2b' } = {}) {                      // the whole little story over any view: vial, drop, colour
      const v = api.vial(); W.vialShow = true; v.set({ colour: '#e4ebe9', fill: 0.62 }, true); let done = false; return run(3.6, (k, t) => { if (!done && t > 0.55) { done = true; v.dropIn(colour); v.set({ colour, fill: 0.62 }); } if (k > 0.93) W.vialShow = false; }, () => { W.vialShow = false; });
    },
  };
  // while any of these runs the cat is kept off the cover
  const WET = new Set(['pour', 'siphon', 'scrape', 'release', 'net', 'feed', 'drip', 'splash']);
  return { makeStream: stream, makeMagnet: (c) => { const G = new Geo(); G.add(rbox(3.6, 5.2, 1.5, 0.6, 3), 0x17191c, 0.45, 0, at(0, 0, c.hW + GT + 0.85)); G.add(rbox(2.4, 3.4, 0.5, 0.24, 2), 0x35383d, 0.35, 0, at(0, 0, c.hW + GT + 1.7)); G.add(rbox(3.2, 4.8, 1.0, 0.4, 3), 0x101214, 0.8, 0, at(0, 0, c.hW - 0.6)); return new THREE.Mesh(G.build(), shared.kit); }, run: (name, p) => { if (!Object.hasOwn(fx, name)) return Promise.resolve(); if (!WET.has(name)) return Promise.resolve(fx[name](p || {})); const free = api.work(); return Promise.resolve(fx[name](p || {})).finally(free); }, tick, busy: () => jobs.length > 0, clear() { for (const j of jobs.splice(0)) { j.end && j.end(); j.res(); } for (const k in props) { disposeTree(props[k]); group.remove(props[k]); delete props[k]; } } };
}
function disposeTree(o) { o.traverse((m) => { if (m.geometry) m.geometry.dispose(); for (const mt of [].concat(m.material || [])) if (!mt.userData.shared) mt.dispose(); if (m.isInstancedMesh) m.dispose(); }); }

// ============================================================ 10. scene

const noCreatures = () => ({ update() {}, tick() {}, pickables: () => [], focusPoint: () => null, dispose() {} });

const DEFAULT_STATE = { land: null,
  tank: { L: 41, H: 34, W: 25, water: 0, lid: true, soil: 'none', soilDepth: 4 }, hard: { wood: false, stone: 'none', cave: false, leaves: 0, items: [], slope: 'back', bush: 'sides', leafEat: 0, bg: 'none' }, finds: {},
  gear: { filter: 'none', filterOn: false, clog: 0, heater: false, heaterOn: false, lamp: true, lampOn: true, thermometer: false }, plants: { moss: 0, stems: 0, floats: 0, anubias: 0, health: 1 },
  water: { milky: 0, green: 0, tannin: 0, dust: 0, film: 0, temp: 23 }, growth: { algae: 0, biofilm: 0, mulm: 0, snailEggs: 0 }, scale: false, place: 'chest', time: { hour: 13, daylight: 1, winter: true },
  shrimp: [], snails: [], fish: [], exuvia: 0, food: 0, stress: 0, cat: 'none', mating: { on: false, female: null }, hunted: [], siphon: { on: false }, vial: { on: false, fill: 0, colour: '#dfe8e6', drops: 0, shake: false }, bucket: { visible: false, litres: 0, cloudy: 0, steam: false }, bag: { visible: false, stage: null, level: 0.7, shrimp: 9, rate: 3, floating: true, dripping: false },
};

// ---- fewer commands for the chip
// three.js tells every program the camera, the lamp and the numbers of the water one by one each time it takes that program up, and hangs the same few
// textures on other hooks for each of them: some 450 commands a frame that say nothing new. Here all numbers of a pass travel in one piece, behind the 27
// of uAq, once for each program, and a texture keeps its hook. Every command costs a phone time twice: in the page and in the browser's drawing process.
// (One block of memory for all programs would take fewer commands still, but the chips of Apple read it 3 % slower.)
const FRAME_U = 'uniform vec4 uAq[43];\n#define viewMatrix mat4(uAq[27], uAq[28], uAq[29], uAq[30])\n#define projectionMatrix mat4(uAq[31], uAq[32], uAq[33], uAq[34])\n#define cameraPosition uAq[35].xyz\n';
// Most things stand still, yet three.js puts their place, turn and size together into a matrix every frame, and then multiplies it with the parent's. Here
// that is done only for what has moved
function lazyMatrices() {
  const P = THREE.Object3D.prototype, add = P.add; if (P.aqLazy || globalThis.AQ_PLAIN) return; P.aqLazy = true;
  P.updateMatrix = function () {
    const p = this.position, q = this.quaternion, s = this.scale; let k = this.aqAt;
    if (k === undefined) k = this.aqAt = new Float64Array(10); else if (k[0] === p.x && k[1] === p.y && k[2] === p.z && k[3] === q._x && k[4] === q._y && k[5] === q._z && k[6] === q._w && k[7] === s.x && k[8] === s.y && k[9] === s.z) return;
    k[0] = p.x; k[1] = p.y; k[2] = p.z; k[3] = q._x; k[4] = q._y; k[5] = q._z; k[6] = q._w; k[7] = s.x; k[8] = s.y; k[9] = s.z; this.matrix.compose(p, q, s); this.matrixWorldNeedsUpdate = true;
  };
  P.add = function (...l) { for (const o of l) if (o?.isObject3D) o.matrixWorldNeedsUpdate = true; return add.apply(this, l); };      // a new parent
}
function leanCommands(renderer) {
  const gl = renderer.getContext(); if (globalThis.AQ_PLAIN) return;
  const src = gl.shaderSource;
  gl.shaderSource = function (sh, t) {
    if (/uniform vec4 uAq\[27\];/.test(t) && /^uniform mat4 viewMatrix;$/m.test(t)) {
      let first = true; t = t.replace(/^uniform (?:mat4 viewMatrix|mat4 projectionMatrix|vec3 cameraPosition);$/gm, () => { const r = first ? FRAME_U : ''; first = false; return r; }).replace(/uniform vec4 uAq\[27\];/g, '');
      if (/#define viewMatrix mat4\(1\.\)/.test(t)) t = t.replace('#define viewMatrix mat4(1.)', '#undef viewMatrix\n#define viewMatrix mat4(1.)');      // stems and moss in pictures: they have lamps of their own, too
      else {
        const a = t; t = t.replace(/uniform DirectionalLight directionalLights\[\s*\d+\s*\];/g, 'DirectionalLight aqDir(int i){ return DirectionalLight(i == 0 ? uAq[36].xyz : uAq[38].xyz, i == 0 ? uAq[37].xyz : uAq[39].xyz); }'); if (t !== a) t = t.replace(/\bdirectionalLights\s*\[\s*0\s*\]/g, 'DirectionalLight(uAq[36].xyz, uAq[37].xyz)').replace(/\bdirectionalLights\s*\[\s*1\s*\]/g, 'DirectionalLight(uAq[38].xyz, uAq[39].xyz)').replace(/\bdirectionalLights\s*\[\s*(\w+)\s*\]/g, 'aqDir($1)');
        const b = t; t = t.replace(/uniform HemisphereLight hemisphereLights\[\s*\d+\s*\];/g, ''); if (t !== b) t = t.replace(/\bhemisphereLights\s*\[\s*\w+\s*\]/g, 'HemisphereLight(uAq[40].xyz, uAq[41].xyz, uAq[42].xyz)');
      }
    }
    return src.call(gl, sh, t);
  };
  // the numbers of a pass: camera and lamps behind those of the water. mark changes when any of them did
  const N = AQ.length, last = new Float32Array(N).fill(NaN), v = new THREE.Vector3(), w = new THREE.Vector3(), lights = new WeakMap(), rowMark = new Int32Array(43); let stale = true, mark = 0;
  const put = (o, q, c, k) => { AQ[o] = q.x; AQ[o + 1] = q.y; AQ[o + 2] = q.z; if (c) { AQ[o + 4] = c.r * k; AQ[o + 5] = c.g * k; AQ[o + 6] = c.b * k; } };
  const fill = (scene, camera) => {
    stale = false; AQ.set(camera.matrixWorldInverse.elements, 108); AQ.set(camera.projectionMatrix.elements, 124); const e = camera.matrixWorld.elements; AQ[140] = e[12]; AQ[141] = e[13]; AQ[142] = e[14];
    let l = lights.get(scene); if (!l) { l = []; scene.traverse((o) => { if (o.isLight) l.push(o); }); lights.set(scene, l); }
    let n = 0; mask = 0; for (let j = 0; j < l.length; j++) { const o = l[j]; if (!o.visible || !o.layers.test(camera.layers)) continue; mask |= 1 << j; v.setFromMatrixPosition(o.matrixWorld); if (o.isDirectionalLight) { if (n < 2) put(144 + 8 * n++, v.sub(w.setFromMatrixPosition(o.target.matrixWorld)).transformDirection(camera.matrixWorldInverse), o.color, o.intensity); } else if (o.isHemisphereLight) { put(160, v.transformDirection(camera.matrixWorldInverse), o.color, o.intensity); const g = o.groundColor, k = o.intensity; AQ[168] = g.r * k; AQ[169] = g.g * k; AQ[170] = g.b * k; } }
    let any = false; for (let i = 0; i < N; i++) if (AQ[i] !== last[i]) { last[i] = AQ[i]; rowMark[i >> 2] = mark + 1; any = true; } if (any) mark++;
  };

  // a texture keeps its hook: the one that waited longest is given away when a new texture comes. Hook 15 is where three.js itself works on textures
  const top = Math.min(32, gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)), hooks = []; for (let i = 0; i < top; i++) if (i !== 15) hooks.push({ i, t: null, u: 0 }); const hookOf = new WeakMap(), none = {}, done = new WeakSet(); let clock = 0, slot = 0, relay = null, seen = 0, newest = null;
  const hook = (t) => { let h = hookOf.get(t); if (!h || h.t !== t) { h = hooks[0]; for (const q of hooks) if (q.u < h.u) h = q; h.t = t; hookOf.set(t, h); } h.u = ++clock; return h.i; };
  const SAMPLERS = new Set([0x8b5e, 0x8b5f, 0x8b60, 0x8b62, 0x8dc1, 0x8dc4, 0x8dc5, 0x8dca, 0x8dcb, 0x8dcc, 0x8dcf, 0x8dd2, 0x8dd3, 0x8dd4, 0x8dd7]);
  const settle = () => { const P = renderer.info.programs; if (P.length === seen && P[P.length - 1] === newest) return; seen = P.length; newest = P[seen - 1]; for (const p of P) { if (done.has(p)) continue; done.add(p); for (const u of p.getUniforms().seq) { if (u.id === 'uAq') {      // only the rows that changed since this program saw them: those of the water, then those of camera and lamps
      let seen = -1; const at = [u.addr], send = (g, lo, hi) => { while (lo <= hi && rowMark[lo] <= seen) lo++; while (hi >= lo && rowMark[hi] <= seen) hi--; if (lo <= hi) g.uniform4fv(at[lo] ||= g.getUniformLocation(p.program, 'uAq[' + lo + ']'), AQ, lo * 4, (hi - lo + 1) * 4); };
      u.setValue = (g) => { if (seen === mark) return; if (seen < 0) g.uniform4fv(u.addr, AQ); else { send(g, 0, 26); send(g, 27, 42); } seen = mark; }; continue; } if (!SAMPLERS.has(u.type)) continue; const set = u.setValue, empty = (none[u.type] ||= {}); u.setValue = (g, t, textures) => { relay ||= { ...textures, allocateTextureUnit: () => slot }; slot = hook(t || empty); set.call(u, g, t, relay); }; } } };

  // ---- a short way to draw
  // For each object three.js looks up its program, goes through forty questions whether anything about it changed, and then gives the commands. Almost
  // always nothing did. So what it found out the first time is kept with the object, and as long as the same things are still in place, the commands are
  // given straight away. Whatever does not fit (a new material, a replaced buffer, another set of lights) goes the long way and is found out again
  const state = renderer.state, info = renderer.info, TRI = gl.TRIANGLES, bindVAO = gl.bindVertexArray; let vao = null, theirs = null, ours = false, short = false, epoch = 0, mask = 0, lastM = null, lastP = null, lastC = null, props = renderer.properties; const bump = () => { epoch++; };
  gl.bindVertexArray = (v) => { vao = v; if (!ours) theirs = v; bindVAO.call(gl, v); }; const hold = (v) => { if (vao === v) return; ours = true; gl.bindVertexArray(v); ours = false; };      // three.js must find what it left renderer.domElement.addEventListener('webglcontextrestored', bump);
  const giveBack = (end) => { if (!short) return; short = false; lastM = lastP = null; hold(theirs); if (!end) state.useProgram(null); };
  const learn = (scene, geometry, material, object, group) => {
    if (group !== null) (object.aqParts ||= [])[group.materialIndex] = null; else object.aqDraw = null; if (!object.isMesh && !object.isPoints || object.isSkinnedMesh || object.isBatchedMesh || object.morphTexture || material.wireframe || geometry.morphAttributes.position || geometry.morphAttributes.normal || (material.transparent && material.side === THREE.DoubleSide && material.forceSinglePass === false)) return;
    if (!material.isShaderMaterial && (!material.isMeshStandardMaterial || material.isMeshPhysicalMaterial)) return; const pr = props.get(material), prog = pr.currentProgram; if (!prog || !pr.uniformsList || !relay) return; const U = prog.getUniforms(), A = prog.getAttributes(), names = [], attrs = [], ix = geometry.index; let mixed = null;
    if (ix && !(ix.array instanceof Uint32Array || ix.array instanceof Uint16Array)) return; for (const n in A) { const q = geometry.attributes[n]; if (!q) { if (n === 'instanceMatrix' || n === 'instanceColor') continue; } names.push(n); attrs.push(q); if (q?.isInterleavedBufferAttribute) { (mixed ||= []).push(q, q.data); } }
    geometry.addEventListener('dispose', bump); material.addEventListener('dispose', bump); object.addEventListener('dispose', bump);
    const r = { epoch, mask, scene, geometry, material, version: material.version, pr, prog, names, attrs, mixed, ix, iv: ix ? ix.version : 0, im: object.instanceMatrix, ic: object.instanceColor, vao, list: pr.uniformsList, u: pr.uniforms, mv: U.map.modelViewMatrix, mn: U.map.normalMatrix, mm: U.map.modelMatrix, or: U.map.isOrthographic, mw: U.map.viewMatrix, mp: U.map.projectionMatrix, cp: U.map.cameraPosition, std: !!material.isMeshStandardMaterial, map: material.map, nmap: material.normalMap, mode: object.isPoints ? gl.POINTS : TRI, type: ix ? (ix.array instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT) : 0, size: ix ? ix.array.BYTES_PER_ELEMENT : 0, env: scene.environment, fog: scene.fog }; if (group !== null) object.aqParts[group.materialIndex] = r; else object.aqDraw = r;
  };
  const fits = (r, scene, geometry, material, object) => {
    if (r.epoch !== epoch || r.mask !== mask || r.scene !== scene || r.geometry !== geometry || r.material !== material || r.version !== material.version || r.im !== object.instanceMatrix || r.ic !== object.instanceColor || r.env !== scene.environment || r.fog !== scene.fog || r.ix !== geometry.index || (r.ix && r.iv !== r.ix.version) || r.pr.currentProgram !== r.prog || (r.std ? r.map !== material.map || r.nmap !== material.normalMap : material.uniformsNeedUpdate)) return false;
    const a = geometry.attributes, { names, attrs } = r; for (let i = 0; i < names.length; i++) if (a[names[i]] !== attrs[i]) return false; const m = r.mixed; if (m !== null) for (let i = 0; i < m.length; i += 2) if (m[i].data !== m[i + 1]) return false; return true;
  };
  const quick = (r, camera, scene, geometry, material, object, group) => {
    const { u, list, ix } = r; short = true; if (state.useProgram(r.prog.program)) lastP = null;
    if (lastP !== r.prog || lastM !== material || lastC !== camera) {
      if (r.std) { u.diffuse.value.copy(material.color); u.opacity.value = material.opacity; u.roughness.value = material.roughness; u.metalness.value = material.metalness; u.emissive.value.copy(material.emissive).multiplyScalar(material.emissiveIntensity); if (material.envMap === null && scene.environment !== null) u.envMapIntensity.value = scene.environmentIntensity; }
      for (let i = 0; i < list.length; i++) { const q = list[i]; q.setValue(gl, u[q.id].value, relay); } if (r.or) r.or.setValue(gl, camera.isOrthographicCamera === true); if (r.mw) r.mw.setValue(gl, camera.matrixWorldInverse); if (r.mp) r.mp.setValue(gl, camera.projectionMatrix); if (r.cp) r.cp.setValue(gl, v.setFromMatrixPosition(camera.matrixWorld)); lastP = r.prog; lastM = material; lastC = camera;
    }
    if (r.mv) r.mv.setValue(gl, object.modelViewMatrix); if (r.mn) r.mn.setValue(gl, object.normalMatrix); if (r.mm) r.mm.setValue(gl, object.matrixWorld);
    state.setMaterial(material, r.mode === TRI && object.matrixWorld.determinant() < 0); hold(r.vao);
    const d = geometry.drawRange; let from = Math.max(d.start, 0), n = Math.min(d.start + d.count, ix ? ix.count : geometry.attributes.position.count); if (group !== null) { from = Math.max(from, group.start); n = Math.min(n, group.start + group.count); } n -= from; if (n < 0 || n === Infinity) return;
    if (object.isInstancedMesh || geometry.isInstancedBufferGeometry) { const k = object.isInstancedMesh ? object.count : Math.min(geometry.instanceCount, geometry._maxInstanceCount ?? Infinity); if (k === 0) return; if (ix) gl.drawElementsInstanced(r.mode, n, r.type, from * r.size, k); else gl.drawArraysInstanced(r.mode, from, n, k); info.update(n, r.mode, k); } else { if (ix) gl.drawElements(r.mode, n, r.type, from * r.size); else gl.drawArrays(r.mode, from, n); info.update(n, r.mode, 1); }
  };

  const render = renderer.render, direct = renderer.renderBufferDirect;
  renderer.render = function (scene, camera) { stale = true; if (hooks.length > 20) settle(); lastM = lastP = null; render.call(renderer, scene, camera); giveBack(true); stale = true; };
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (stale) fill(scene, camera); const r = group === null ? object.aqDraw : object.aqParts?.[group.materialIndex]; if (r && scene && fits(r, scene, geometry, material, object)) { quick(r, camera, scene, geometry, material, object, group); return; }
    giveBack(); direct.call(renderer, camera, scene, geometry, material, object, group); if (scene && hooks.length > 20) learn(scene, geometry, material, object, group);
  };
}

export function createScene(canvas, opts = {}) {
  const high = opts.quality !== 'low', calm = !!opts.reducedMotion, seed = opts.seed || 7;
  patchChunks();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance', alpha: false });
  lazyMatrices(); leanCommands(renderer);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;  // aqGrade writes display values itself
  renderer.toneMapping = THREE.NoToneMapping; renderer.info.autoReset = false; renderer.sortObjects = true;
  // Plants and gravel have cut-out points, and such a thing makes the chip finish the colour of whatever lies under it. So they go first, and wood, stones and
  // equipment after them: what is hidden is then thrown away before it costs anything (under the gravel lies a mat of the size of the tank)
  const late = (q) => q.renderOrder || (q.material.userData.solid ? 140 : 0); renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || late(a) - late(b) || a.material.id - b.material.id || a.z - b.z || a.id - b.id);
  const scene = new THREE.Scene(), roomScene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, 1, 2, 900);
  scene.fog = new THREE.Fog(0x000000, 1, 2);               // only switches on the shared water code
  roomScene.background = new THREE.Color(0x050406);

  // ---- lights. Order matters: 0 = lamp, 1 = window
  const lampL = new THREE.DirectionalLight(0xffffff, PI); lampL.position.set(1.2, 10, 1.8); const sunL = new THREE.DirectionalLight(0xffffff, 1); sunL.position.set(-8, 4, 5); const hemi = new THREE.HemisphereLight(0xffffff, 0x8a6a50, 1);
  for (const l of [lampL, sunL, hemi]) { l.layers.enableAll(); scene.add(l); }
  const rSun = sunL.clone(), rHemi = hemi.clone(); roomScene.add(rSun, rHemi);
  // ---- reflections: a tiny room with a window and a lamp
  const env = (() => {
    const s = new THREE.Scene(), box = (w, h, d, x, y, z, r, g, b) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide })); m.position.set(x, y, z); s.add(m); };
    box(20, 12, 20, 0, 0, 0, 0.16, 0.105, 0.075); box(0.2, 5, 6, -9.5, 1.5, 2, 3.2, 3.0, 2.8); box(7, 0.2, 2.4, 0, 5.6, 0, 6, 6, 5.6); box(20, 0.2, 20, 0, -5.8, 0, 0.07, 0.045, 0.03); box(5, 3, 0.2, 5, 2, 9.6, 0.5, 0.42, 0.34);
    const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.02); p.dispose(); s.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); return t;
  })();
  scene.environment = env.texture; roomScene.environment = env.texture; const envC = layEnv(renderer, env.texture);

  // ---- shared materials and targets
  const keep = (m) => { m.userData.shared = true; return m; }, scrData = new Uint8Array(96 * 80), scrTex = dataTex(96, 80, scrData, { repeat: false, mips: false, fmt: THREE.RedFormat }); scrTex.unpackAlignment = 1;
  const shared = { kit: keep(kitMaterial()), rubber: keep(kitMaterial({ side: THREE.DoubleSide })), kitRoom: keep(kitMaterial()), clear: keep(clearMaterial()), hose: keep(clearMaterial('vec3(.70,.86,.84)', 0.16)), dot: makeDotTex(), tRoom: { value: null }, uPx: { value: 1000 }, scrData, scrTex, mirL: new PaneMirror(high ? 512 : 256, high ? 1024 : 512, high ? 4 : 0, high ? 1 : 0.6), mirR: new PaneMirror(high ? 512 : 256, high ? 1024 : 512, high ? 4 : 0, high ? 1 : 0.6), mirT: new Mirror(high ? 512 : 224) };
  shared.drop = keep(aqShader({ transparent: true, vs: 'varying vec3 vN; void main(){ vUv = uv; vec4 q = vec4(position, 1.); vec3 n = normal;\n#ifdef USE_INSTANCING\n q = instanceMatrix * q;\n#endif\n vec4 w = modelMatrix * q; vW = w.xyz; vN = n; gl_Position = projectionMatrix * viewMatrix * w; }', fs: `varying vec3 vN; void main(){ vec3 N = normalize(vN), V = normalize(uAq[8].xyz - vW); float c = max(dot(N, V), 0.); vec3 L = uAq[10].rgb * uAq[1].x * .8 + uAq[17].rgb * .9; vec3 col = L * (vec3(.7, .86, .86) * (.10 + .9 * pow(1. - c, 2.)) + pow(max(dot(N, normalize(vec3(-.3, .8, .5))), 0.), 40.) * 1.6 + smoothstep(.3, 1., -N.y) * .35); gl_FragColor = vec4(col, .35 + .6 * pow(1. - c, 1.5) + .3 * smoothstep(.9, 1., c)); ${OUT} }` }));
  const dblur = new DepthBlur(), blur = new RoomLayer(shared, dblur); scene.add(blur.back); const direct = new Screen(4); let lens = null, probe = null, pr = 0, lensMode = high ? 4 : 0, lensOk = false;   // lensMode: MSAA samples of the macro lens, −1 = lens off
  const phone = buildPhone(scene); const room = buildRoom(roomScene, shared), chestM = chestMaterial(true); let knobs = null, chest = null, roomInfo = null;
  const bucket = buildBucket(shared); scene.add(bucket.grp);
  const tankG = new THREE.Group(), fxG = new THREE.Group(), creatureG = new THREE.Group(); scene.add(tankG, fxG, creatureG);

  const solids = new Solids(), softF = new SoftField(); let softKey = ''; const vial = new Vial(shared), siphon = buildSiphon(shared); scene.add(siphon.grp); let solidKey = '';

  // ---- live values that ease towards the state
  const W = { level: 0, levelTarget: 0, levelTo: null, levelHold: false, pouring: false, lamp: 0, dark: 0, flick: 1, stir: 0, plume: null, mulm: 0, mulmMul: 1, heater: 0, bub: 0, scraped: false, lidLift: 0, work: 0, lidO: 0, catLeft: -1, catBack: -1, autoSiphon: false, lampZ: 0, vialShow: false, cur: { sigma: [0.0052, 0.0030, 0.0040], scat: 0.0024, col: [0.62, 0.70, 0.64], dust: 0, film: 0, algae: 0, milky: 0, health: 1, moss: 0, stems: 0, floats: 0, anubias: 0, bio: 0, leaves: 0 }, first: true };
  const CAT_W = { near: 28, sleep: 32 }, catOpt = {};                            // free width that Vasya takes beside the tank, cm; his places can be changed here
  let life = null, S = structuredClone(DEFAULT_STATE), catWas = 'none', buildKey = '', placeKey = '', ctx = null, T = null, creatures = null, roomDirty = true, shadeKey = '', time = 0, frame = 0, rippleI = 0, viewW = 390, viewH = 520;

  // ============ build everything that depends on the size of the tank, soil and hardscape
  function build() {
    fx.clear(); pieces = null; if (T) { disposeTree(tankG); tankG.clear(); }
    const { L, H, W: Wd, soil, soilDepth } = S.tank, hL = L / 2, hW = Wd / 2, k = clamp(Math.min(L / 41, H / 34, Wd / 25), 0.6, 1.35), dp = soil === 'none' ? 0 : Math.max(0.6, soilDepth || 3);
    const field = dp && S.hard.hmap ? makeField(S.hard.hmap, hL, hW) : null, slope = S.hard.slope || 'back', soilAt = field ? (x, z) => Math.max(0.02, field.at(x, z)) : (x, z) => { if (!dp) return 0.02; const u = x / hL, v = clamp(z / hW, -1, 1), s = smooth(-1, 1, v); if (slope !== 'back') { const e = fbm3(x * 0.13, 3.3, z * 0.13, 3) * 0.55 * Math.min(1, dp / 3), base = slope === 'flat' ? dp * 0.98 : slope === 'mid' ? dp * (0.68 + 1.0 * Math.exp(-((u / 0.48) ** 2) - (((v + 0.2) / 0.7) ** 2))) : dp * lerp(0.62, 1.62, smooth(-0.9, 0.9, slope === 'left' ? -u : u)) * lerp(1.10, 0.90, s); return Math.max(0.3, base + e); } return Math.max(0.3, dp * lerp(1.30, 0.78, s) + dp * 0.34 * Math.exp(-(((u + 0.1) / 0.55) ** 2) - (((v + 0.25) / 0.6) ** 2)) + dp * 0.16 * Math.exp(-(((u - 0.75) / 0.35) ** 2) - (((v + 0.7) / 0.5) ** 2)) + fbm3(x * 0.13, 3.3, z * 0.13, 3) * 0.55 * Math.min(1, dp / 3)); };
    ctx = { id: (ctx ? ctx.id : 0) + 1, L, H, W: Wd, hL, hW, k, high, seed, bush: S.hard.bush, field, beds: S.hard.beds, ties: S.hard.ties, woodT: S.hard.woodT, stoneT: S.hard.stoneT, caveT: S.hard.caveT, soilAt, groundAt: soilAt, land: null, stones: [], stonePts: [], wood: null, bub: { x: -0.8 * hL, z: -0.52 * hW }, pearls: [] };
    if (S.land) { ctx.land = terrain(ctx, S.land.side, fbm3); ctx.soilAt = ctx.groundAt = ctx.land.sand; }
    T = { items: {} }; const add = (o, mir = true) => { tankG.add(o); if (mir) o.traverse((q) => { if (q.isMesh && q.material.visible !== false && !q.material.transparent) q.layers.enable(1); }); return o; };
    shared.mirL.set(-1, hL, hW, H); shared.mirR.set(1, hL, hW, H);
    T.glass = buildGlass(ctx, shared); tankG.add(T.glass.grp); T.top = buildLidLamp(ctx, shared); tankG.add(T.top.grp);
    // stones first: they change the ground for everybody else
    let grid = null; const gx = 90, gz = 60;
    solids.static.length = 0; solids.version++;
    if (S.hard.stone !== 'none') {
      const st = buildStones(ctx, S.hard.stone), lo = buildStones(ctx, S.hard.stone, true).mesh; T.stones = add(st.mesh, false); lo.layers.set(1); lo.raycast = () => {}; tankG.add(lo); T.stonesLow = lo; ctx.stones = st.stones; solids.static.push(...st.shapes.map(stoneSolid)); grid = new Float32Array(gx * gz).fill(-99);
      const P = st.mesh.geometry.attributes.position, N = st.mesh.geometry.attributes.normal; for (let i = 0; i < P.count; i++) { const gi = clamp(Math.round((P.getX(i) / hL * 0.5 + 0.5) * (gx - 1)), 0, gx - 1), gj = clamp(Math.round((P.getZ(i) / hW * 0.5 + 0.5) * (gz - 1)), 0, gz - 1), q = gj * gx + gi; grid[q] = Math.max(grid[q], P.getY(i)); if (i % 3 === 0 && P.getY(i) > soilAt(P.getX(i), P.getZ(i))) ctx.stonePts.push({ p: V3().fromBufferAttribute(P, i), n: V3().fromBufferAttribute(N, i) }); }
    }
    if (S.land) { const l = T.land = buildLand(ctx, { patch, at, makeRng, vnoise3, fbm3, aqShader, OUT, VS_PLAIN, lampVS: '#define AQ_NOISE 0.\n' + AQ_LIGHT + 'varying vec3 vL; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; vL = (uAq[10].rgb * uAq[1].x * aqLampAt(vW) * .75 + uAq[9].rgb * .8 + uAq[17].rgb * .12) * vec3(.9, .97, 1.); }',      // haze over the bank: its light changes slowly and comes from the corners
      stoneShape, stoneMaterial, RIPPLE, GROW_FC, shared, high, uPx: shared.uPx, txs, UPN, PART_V, soilParts: () => (T.soil ? [T.soil, ...(T.soilX || [])] : []) }, { pl: S.land.pl }); T.glass.front.material.uniforms.uL = l.U.uL; tankG.add(l.grp); ctx.stones = [...l.stones, ...l.dry]; solids.static.push(...l.shapes.map(stoneSolid), ...l.dryShapes.map(stoneSolid)); grid = new Float32Array(gx * gz).fill(-99);
      const P = l.geo.attributes.position, N = l.geo.attributes.normal; for (let i = 0; i < P.count; i++) { const gi = clamp(Math.round((P.getX(i) / hL * 0.5 + 0.5) * (gx - 1)), 0, gx - 1), gj = clamp(Math.round((P.getZ(i) / hW * 0.5 + 0.5) * (gz - 1)), 0, gz - 1), q = gj * gx + gi; if (P.getY(i) < 40) grid[q] = Math.max(grid[q], P.getY(i)); if (i % 3 === 0 && P.getY(i) > ctx.land.h(P.getX(i), P.getZ(i))) ctx.stonePts.push({ p: V3().fromBufferAttribute(P, i), n: V3().fromBufferAttribute(N, i) }); } }
    const deco = S.hard.items && S.hard.items.length ? buildDecor(ctx, S.hard.items, DECO) : null; ctx.decor = deco;   // things chosen by the player: see decor.js
    if (deco) { T.decor = add(deco.grp); for (const s of deco.solids) s.own = 1; solids.static.push(...deco.solids); const step = Math.max(1, Math.floor(deco.pts.length / 900)); for (let i = 0; i < deco.pts.length; i += step) ctx.stonePts.push(deco.pts[i]); }
    ctx.groundAt = (x, z) => { const s = ctx.land ? ctx.land.h(x, z) : ctx.decor ? ctx.decor.ground(x, z, soilAt(x, z)) : soilAt(x, z); if (!grid) return s; const u = clamp((x / hL * 0.5 + 0.5) * (gx - 1), 0, gx - 1.001), v = clamp((z / hW * 0.5 + 0.5) * (gz - 1), 0, gz - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, g = (p, q) => Math.max(grid[q * gx + p], s); return lerp(lerp(g(i, j), g(i + 1, j), a), lerp(g(i, j + 1), g(i + 1, j + 1), a), b); };
    if (S.hard.wood) { ctx.wood = buildWood(ctx); T.wood = add(ctx.wood.mesh, false); tankG.add(ctx.wood.low); solids.static.push(...ctx.wood.limbs.map(limbSolid)); }
    if (S.hard.cave) { const c = buildCave(ctx); T.cave = add(c.mesh); ctx.cave = c; solids.static.push(caveSolid(c)); ctx.stones.push({ x: c.x, z: c.z, r: c.r * 0.8, top: c.top }); }
    if (soil !== 'none') { const s = buildSoil(ctx, soil); T.soil = add(s.mesh, false); tankG.add(s.low); add(s.grains, false); add(s.patch, false); T.soilX = [s.grains, s.patch]; } T.glass.floor.visible = soil === 'none';
    T.leaves = buildDryLeaves(ctx); add(T.leaves.mesh);
    const m = buildMoss(ctx), st = buildStems(ctx), an = buildAnubias(ctx); T.moss = m; T.stems = st; T.anubias = an; add(m.mesh); st.meshes.forEach((o) => add(o, false)); add(an.mesh);
    T.filter = buildFilter(ctx, shared); add(T.filter.sponge.grp); add(T.filter.internal.grp); T.heater = buildHeater(ctx, shared); add(T.heater.grp); T.thermo = buildThermometer(ctx); tankG.add(T.thermo.mesh);
    const fl = buildFloats(ctx); T.floats = fl; tankG.add(fl.leaves, fl.roots); const db = buildDebris(ctx); T.debris = db; tankG.add(db.mulm, db.eggs);
    for (let i = 0; i < m.tips.length; i += 9) ctx.pearls.push({ p: m.tips[i].p, g: m.tips[i].g, kind: 0 }); for (const t of an.tips) for (let i = 0; i < 3; i++) ctx.pearls.push({ p: t.p.clone().add(V3((hash3(i, Math.round(t.p.x * 50), 1) - 0.5) * t.s * 0.8, 0.12 - 0.05 * i, (hash3(i, Math.round(t.p.z * 50), 2) - 0.5) * t.s * 0.6)), g: t.g, kind: 1 });
    T.water = buildWater(ctx, shared); tankG.add(T.water.grp); T.bag = buildBag(ctx, shared, solids); tankG.add(T.bag.grp);
    if (creatures) creatures.dispose(); creatureG.clear(); probe = null; foc.staged = null; gearSolids(); softPlants(); PUSH.in.fill(0); const cOpts = { camera, renderer, cat: catOpt, sdf: solids.fn, soft: softF.fn, pushers: PUSH.in, scene: creatureG, groundAt: ctx.groundAt, perches, tankSize: { L, H, W: Wd }, pond: ctx.land ? (o, y) => { const cx = ctx.land.m * 0.58 * hL, cz = 0.38 * hW; for (let i = 0; i < 50 && ctx.land.h(o.x, o.z) > y; i++) { const dx = cx - o.x, dz = cz - o.z, d = Math.hypot(dx, dz) || 1; if (d < 1) break; o.x += dx / d * 0.7; o.z += dz / d * 0.7; } } : null, quality: high ? 'high' : 'low', reducedMotion: calm, seed }; try { creatures = createCreatures(cOpts); } catch (e) { console.error('creatures.js:', e); creatures = noCreatures(); }
    if (life) { life.dispose(); life = null; } if (ctx.land) { life = createLandLife({ scene: fxG, camera, renderer, land: T.land, groundAt: ctx.groundAt, quality: high ? 'high' : 'low', seed, calm }); const l = [], y1 = 18.2; for (const q of ctx.stonePts) if (q.p.y < y1 && q.p.y > 3 && q.n.y > -0.1) l.push(q); for (let i = 0; i < 90; i++) { const x = ctx.land.m * hash3(i, 3, 1) * hL * 0.95, z = (hash3(i, 5, 2) * 2 - 1) * hW * 0.93, h = ctx.land.h(x, z); if (h < y1 && h > 7) l.push({ p: V3(x, ctx.groundAt(x, z) + 0.05, z), n: V3(ctx.land.h(x - 0.6, z) - ctx.land.h(x + 0.6, z), 1.2, ctx.land.h(x, z - 0.6) - ctx.land.h(x, z + 0.6)).normalize() }); } life.seats(l); }
    siphon.reset(ctx); aqSet(0, hL, hW, W.level, H); placeKey = ''; shadeKey = '';
  }

  // while the player arranges things, only they are rebuilt: animals and glass stay
  const arr = { on: false, sel: null, ring: null, keyA: '' };
  function rebuildDecor() {
    if (T.decor) { tankG.remove(T.decor); disposeTree(T.decor); T.decor = null; } solids.static = solids.static.filter((s) => !s.own); ctx.stonePts = ctx.stonePts.filter((s) => !s.k);
    const deco = S.hard.items.length ? buildDecor(ctx, S.hard.items, DECO) : null; ctx.decor = deco; const add = (o) => { tankG.add(o); o.traverse((q) => { if (q.isMesh) q.layers.enable(1); }); };
    if (deco) { T.decor = deco.grp; add(deco.grp); for (const s of deco.solids) s.own = 1; solids.static.push(...deco.solids); const step = Math.max(1, Math.floor(deco.pts.length / 900)); for (let i = 0; i < deco.pts.length; i += step) ctx.stonePts.push(deco.pts[i]); }
    for (const k of ['moss', 'anubias']) { tankG.remove(T[k].mesh); disposeTree(T[k].mesh); } T.moss = buildMoss(ctx); T.anubias = buildAnubias(ctx); add(T.moss.mesh); add(T.anubias.mesh); T.moss.mesh.visible = S.plants.moss > 0.005; T.anubias.mesh.visible = S.plants.anubias > 0.005; T.moss.mesh.count = T.moss.shown(W.cur.moss);
    T.soil?.userData.contact?.(); solids.version++; shadeKey = ''; softKey = ''; softPlants();
  }
  let greenKey = '';
  function rebuildGreen() {                                 // one more bunch or tuft: only plants are rebuilt
    ctx.beds = S.hard.beds; ctx.ties = S.hard.ties; for (const m of T.stems.meshes) { tankG.remove(m); disposeTree(m); } T.stems = buildStems(ctx); T.stems.meshes.forEach((o) => { tankG.add(o); });
    tankG.remove(T.moss.mesh); disposeTree(T.moss.mesh); T.moss = buildMoss(ctx); tankG.add(T.moss.mesh); T.moss.mesh.traverse((q) => { if (q.isMesh) q.layers.enable(1); }); T.moss.mesh.count = T.moss.shown(W.cur.moss); T.stems.grow(W.cur.stems); shadeKey = ''; softKey = ''; softPlants();
  }
  const partOf = (n) => ctx?.decor?.parts.find((p) => p.it.n === n);
  // soil under the finger, kept inside the glass
  function soilPoint(clientX, clientY, lift = 0) { aimRay(clientX, clientY); const o = ray.ray.origin, d = ray.ray.direction; let t = Math.max(0, (o.z - ctx.hW) / Math.max(-d.z, 1e-3)); for (let i = 0; i < 120; i++) { tmp.copy(o).addScaledVector(d, t); if (tmp.z < -ctx.hW) break; const h = tmp.y - lift - ctx.soilAt(clamp(tmp.x, -ctx.hL, ctx.hL), clamp(tmp.z, -ctx.hW, ctx.hW)); if (h < 0.04) break; t += Math.max(0.08, h * 0.5); } tmp.copy(o).addScaledVector(d, t); return { x: clamp(tmp.x, -ctx.hL, ctx.hL), z: clamp(tmp.z, -ctx.hW, ctx.hW) }; }
  function ringAt(p, x, z, ok) { if (!arr.ring) { arr.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 60), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false })); arr.ring.rotation.x = -PI / 2; arr.ring.raycast = () => {}; arr.ring.renderOrder = 50; scene.add(arr.ring); } arr.ring.visible = !!p; if (!p) return; const R = p.D.r * p.s * 1.02; arr.ring.scale.set(R, R, 1); arr.ring.position.set(x, ctx.soilAt(clamp(x, -ctx.hL, ctx.hL), clamp(z, -ctx.hW, ctx.hW)) + 0.3, z); arr.ring.material.color.set(ok ? '#ffffff' : '#ff5a3c'); }
  // the real outline of a thing: points of its surface, taken once, to see whether a mast or a roof would go through the wood
  const outline = new Map();
  function cloud(id) { const key = ctx.id + id; if (outline.has(key)) return outline.get(key); const d = buildDecor(ctx, [{ id, n: 900, u: 0, w: 0, r: 0 }], DECO), P = d?.parts[0], l = []; if (P) { const st = Math.max(1, Math.floor(P.pts.length / 170)); for (let i = 0; i < P.pts.length; i += st) { const q = P.pts[i].p; if (q.y - P.y > 0.4) l.push([q.x - P.x, q.y - P.y, q.z - P.z]); } } if (d) disposeTree(d.grp); if (outline.size > 60) outline.clear(); outline.set(key, l); return l; }
  function through(id, x, z, r = 0) { const l = cloud(id), y = ctx.soilAt(x, z), c = Math.cos(r), s = Math.sin(r), S1 = solids.static.filter((q) => !q.own); let hit = 0; for (const [a, b, e] of l) { const px = x + a * c + e * s, pz = z - a * s + e * c; for (const q of S1) if (q.f(px, y + b, pz, null) < -0.2) { hit++; break; } } return hit > l.length * 0.02; }
  // may it stand here: inside the glass, not on the filter or heater, not inside another thing
  function fits(id, n, x, z, rot) { const D = ITEMS[id]; if (!D || !ctx) return false; const r = D.r * D.s * sizeK(ctx), k = D.free ? 0.2 : 0.72; if (Math.abs(x) > ctx.hL - r * 0.62 || Math.abs(z) > ctx.hW - r * 0.55) return false; if (D.free) return true; if (S.gear.filter !== 'none' && Math.hypot(x - ctx.bub.x, z - ctx.bub.z) < r * 0.7 + 2) return false; for (const s of solids.static) if (!s.own) for (const h of [0.6, 2, 4.5]) if (s.f(x, ctx.soilAt(x, z) + h, z, null) < r * 0.42) return false; for (const p of ctx.decor?.parts || []) if (p.it.n !== n && !p.D.free && Math.hypot(p.x - x, p.z - z) < (r + p.D.r * p.s) * k - 0.4) return false; return !through(id, x, z, rot ?? partOf(n)?.it.r ?? 0); }
  const arrange = {
    start() { arr.on = true; }, stop() { arr.on = false; arr.sel = null; if (arr.ring) arr.ring.visible = false; if (arr.keyA) { arr.keyA = ''; buildKey = ''; } },
    grab(clientX, clientY) { if (!ctx?.decor) return null; aimRay(clientX, clientY); const h = ray.intersectObjects(ctx.decor.grp.children, false)[0]; if (h) return h.object.userData.n; const q = soilPoint(clientX, clientY); let best = null, bd = 1e9; for (const p of ctx.decor.parts) { const d = Math.hypot(p.x - q.x, p.z - q.z) - p.D.r * p.s; if (d < 0.8 && d < bd) { bd = d; best = p.it.n; } } return best; },
    select(n) { arr.sel = n; const p = partOf(n); ringAt(p, p?.x, p?.z, p && fits(p.it.id, n, p.x, p.z)); },
    from(clientX, clientY) { return soilPoint(clientX, clientY); },
    move(n, x, z) { const p = partOf(n); if (!p) return null; [x, z] = inside(x, z, p.ext, ctx.hL, ctx.hW); const ok = fits(p.it.id, n, x, z); p.mesh.position.set(x - p.x, p.D.free ? 0 : ctx.soilAt(x, z) - p.y, z - p.z); T.moss.mesh.visible = T.anubias.mesh.visible = false; ringAt(p, x, z, ok); return { u: x / ctx.hL, w: z / ctx.hW, ok }; },
    place(id, rot = 0) { let best = null; const r = makeRng((ctx.decor?.parts.length || 0) * 97 + 5); for (const a of [rot, 0, 0.5, -0.5, 1.2, -1.2]) { for (let i = 0; i < 220; i++) { const x = r.range(-0.85, 0.85) * ctx.hL, z = r.range(-0.6, 0.75) * ctx.hW; if (!fits(id, -1, x, z, a)) continue; const free = ctx.decor ? ctx.decor.dist(x, ctx.soilAt(x, z) + 1, z) : 5, c = free - Math.abs(x) * 0.08 + (z > 0 ? 0.6 : 0); if (!best || c > best.c) best = { c, u: x / ctx.hL, w: z / ctx.hW, r: a }; } if (best) break; } return best; },
    back(n) { const p = partOf(n); if (p) p.mesh.position.set(0, 0, 0); T.moss.mesh.visible = S.plants.moss > 0.005; T.anubias.mesh.visible = S.plants.anubias > 0.005; },
    where(n) { const p = partOf(n); return p ? { x: p.x, z: p.z } : null; }, fits: (id, n, u, w, r) => fits(id, n, u * ctx.hL, w * ctx.hW, r), scale: () => (ctx ? sizeK(ctx) : 1),
  };
  // the houseplant: built on first use, rebuilt when it moves to another corner or climbs to the shelf
  function vineSet(instant) {
    const v = S.gear.vine; if (v?.jar) { if (!T.jar) { T.jar = buildJar(ctx, shared); tankG.add(T.jar.grp); } T.jar.grp.visible = true; T.jar.grp.position.set((S.place === 'radiator' || S.place === 'printer' ? -1 : 1) * (ctx.hL + 5.2), 0, -ctx.hW * 0.5); } else if (T.jar) T.jar.grp.visible = false;
    const on = v && !v.jar; if (!on) { if (T.vine) { tankG.remove(T.vine.grp); disposeTree(T.vine.grp); T.vine = null; solidKey = ''; gearSolids(); } return; } const key = v.pos + (v.up ? 1 : 0); if (T.vine && T.vine.key !== key) { tankG.remove(T.vine.grp); disposeTree(T.vine.grp); T.vine = null; }
    if (!T.vine) { const g = solids.gear; solids.gear = g.filter((q) => !q.vine); T.vine = buildVine(ctx, shared, solids.fn, v.pos, v.up); solids.gear = g; tankG.add(T.vine.grp); T.vine.grp.traverse((q) => { if (q.isMesh && q.material.visible !== false) q.layers.enable(1); }); T.vine.fresh = true; solidKey = ''; }
    const c = T.vine.cur; if (instant || c.lf == null) { c.lf = v.lf; c.rt = v.rt; c.hp = v.hp; T.vine.draw(c.lf, c.rt, c.hp); } gearSolids();
  }
  function vineTick(dt) { const v = S.gear.vine; if (!T?.vine || !v || v.jar) return; const c = T.vine.cur; if (Math.abs(c.lf - v.lf) + Math.abs(c.rt - v.rt) + Math.abs(c.hp - v.hp) < 0.004) return; c.lf = damp(c.lf, v.lf, 2.2, dt); c.rt = damp(c.rt, v.rt, v.rt < c.rt ? 9 : 2.2, dt); c.hp = damp(c.hp, v.hp, 1.5, dt); T.vine.draw(c.lf, c.rt, c.hp); }
  // things in sdf() that depend on the equipment
  function gearSolids() { const g = S.gear, k = [ctx.id, g.filter, g.heater, g.thermometer, S.hard.leaves > 0.02 ? Math.floor((S.hard.leaves - 0.02) * 4) : -1, T.vine ? T.vine.key + Math.round((g.vine?.rt || 0) / 3) : ''].join(); if (k === solidKey) return; solidKey = k; solids.gear = [...(g.filter === 'sponge' ? T.filter.sponge.solids : g.filter === 'internal' ? T.filter.internal.solids : []), ...(g.heater ? T.heater.solids : []), ...(g.thermometer ? T.thermo.solids : []), ...(T.vine && g.vine && !g.vine.jar ? T.vine.solids(g.vine.rt) : [])]; solids.litter = S.hard.leaves > 0.02 ? T.leaves.sheets.filter((q) => q.tone <= S.hard.leaves - 0.02).map((q) => (q.solid ||= leafSheet(q))) : []; solids.version++; }
  // plants for soft(): rebuilt in small steps of growth, so that waiting for days costs nothing
  function softPlants() { const p = S.plants, lv = clamp(S.tank.water) * (S.tank.H - 2), k = [ctx.id, ...[p.stems, p.anubias, p.floats].map((v) => Math.round(v * 40)), Math.round(p.health * 8), Math.round(lv * 1.5)].join(); if (k === softKey) return; softKey = k; softF.set(plantShapes(T, ctx, p, lv)); }

  // ============ light that reaches each cell of the tank, and how open the cell is
  const dens = new Float32Array(LG.nx * LG.ny * LG.nz), blurT = new Float32Array(LG.nx * LG.nz), blurA = new Float32Array(LG.nx * LG.nz), LT = new Float32Array(LG.nx * LG.ny * LG.nz), tmpA = new Float32Array(LT.length), tmpB = new Float32Array(LT.length);
  function shade() {
    const { nx, ny, nz } = LG, { hL, hW, H } = ctx, p = S.plants, vol = (2 * hL / nx) * (H / ny) * (2 * hW / nz); dens.fill(0);
    const put = (x, y, z, w) => { const u = (x / hL * 0.5 + 0.5) * nx - 0.5, v = y / H * ny - 0.5, q = (z / hW * 0.5 + 0.5) * nz - 0.5, i = Math.floor(u), j = Math.floor(v), k = Math.floor(q), a = u - i, b = v - j, c = q - k; for (let d = 0; d < 8; d++) { const ii = i + (d & 1), jj = j + ((d >> 1) & 1), kk = k + (d >> 2); if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue; dens[(kk * ny + jj) * nx + ii] += w / vol * (d & 1 ? a : 1 - a) * ((d >> 1) & 1 ? b : 1 - b) * (d >> 2 ? c : 1 - c); } };
    if (ctx.wood) for (let i = 0; i < ctx.wood.samples.length; i += 3) { const s = ctx.wood.samples[i]; put(s.p.x, s.p.y, s.p.z, 0.10 * Math.min(s.R, 1.6)); }
    for (let i = 0; i < ctx.stonePts.length; i += 2) { const q = ctx.stonePts[i].p; put(q.x, q.y - 0.5, q.z, 0.16); }
    if (ctx.cave) for (let i = 0; i < 90; i++) { const a = i / 90 * PI, z = ((i * 7) % 11) / 11 - 0.5; put(ctx.cave.x + Math.cos(a) * 2.2, ctx.cave.top - 2.4 + Math.sin(a) * 2.2, ctx.cave.z + z * 4, 0.28); }
    for (const t of T.moss.tips) if (t.g < p.moss) put(t.p.x, t.p.y - 0.3, t.p.z, 0.030 * (0.6 + 0.4 * p.moss));
    if (p.stems > 0.01) for (const s of T.stems.pts) if (s.r < 0.42 + 0.62 * p.stems) { const h = s.h * (0.10 + 0.84 * p.stems); for (let y = 0.8; y < Math.min(h, W.level - s.y); y += 1.1) put(s.x, s.y + y, s.z, 0.26 * s.w * (0.3 + 0.7 * p.health)); }
    for (const t of T.anubias.tips) if (t.g < p.anubias) { put(t.p.x, t.p.y, t.p.z, 0.55 * t.s); put(t.p.x + 0.8, t.p.y, t.p.z + 0.4, 0.3 * t.s); put(t.p.x - 0.8, t.p.y, t.p.z - 0.4, 0.3 * t.s); }
    for (const o of T.floats.ros) if (o.g < p.floats) for (let i = 0; i < 6; i++) put(o.x + Math.cos(i * 1.05) * 0.8 * o.s, W.level, o.z + Math.sin(i * 1.05) * 0.8 * o.s, 0.42 * o.s);
    const f = S.gear.filter === 'sponge' ? T.filter.sponge.box : S.gear.filter === 'internal' ? T.filter.internal.box : null; if (f) for (let y = f[3]; y < f[4]; y += 0.6) for (let i = 0; i < 12; i++) put(f[0] + Math.cos(i * 0.52) * f[2] * 0.7, y, f[1] + Math.sin(i * 0.52) * f[2] * 0.7, 0.22);
    blurT.fill(1);
    for (let j = ny - 1; j >= 0; j--) { for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { let s = 0, w = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = clamp(i + a, 0, nx - 1), kk = clamp(k + b, 0, nz - 1), q = a || b ? (a && b ? 0.35 : 0.6) : 1.5; s += q * blurT[kk * nx + ii]; w += q; } const v = s / w, id = (k * ny + j) * nx + i; LT[id] = v * Math.exp(-dens[id] * 0.5); blurA[k * nx + i] = Math.min(1, LT[id] * 1.012 + 0.004); LT[id] = v * Math.exp(-dens[id] * 0.28); } blurT.set(blurA); }
    // openness: density blurred along each axis in turn
    let src = dens, dst = tmpA; for (const [st, n] of [[1, nx], [nx, ny], [nx * ny, nz]]) { for (let id = 0; id < src.length; id++) { const c = Math.floor(id / st) % n, a = c > 0 ? src[id - st] : src[id], b = c < n - 1 ? src[id + st] : src[id]; dst[id] = src[id] * 0.4 + (a + b) * 0.3; } [src, dst] = [dst, src === dens ? tmpB : src]; }
    const d = LG.data; for (let id = 0; id < src.length; id++) { d[id * 2] = 255 * clamp(LT[id]); d[id * 2 + 1] = 255 * clamp(Math.exp(-src[id] * 1.05)); }
    LG.tex.needsUpdate = true;
  }

  // ============ state
  // ---- cover and cat. The cover slides aside while something goes over the rim. The cat may lie on it only while it is
  // in its place and nobody works with the water: until then he sits beside the tank, whatever state.cat says
  let cat = 'none';                                         // where he really is
  const lidWanted = () => W.lidLift > 0 || S.siphon.on || (siphon.active && siphon.S.y < ctx.H + 0.6) || view === 'surface' || (S.bag.visible && T.bag.stage !== 'home');
  function lidCat() {                                       // true when the cat has moved and the creatures must know
    const busy = lidWanted() || W.work > 0; if (busy || W.lidO > 0.01) W.catBack = time + 0.35; const c = S.cat === 'lid' && S.tank.lid && time < W.catBack ? 'near' : S.cat; if (c === cat) return false; if (cat === 'lid') W.catLeft = time + 0.28; cat = c; return true;
  }
  function lidMove(dt) {
    const open = lidWanted() && cat !== 'lid' && time >= W.catLeft ? 1 : 0; W.lidO = clamp(W.lidO + Math.sign(open - W.lidO) * Math.min(Math.abs(open - W.lidO), dt / 0.2)); const o = W.lidO * W.lidO * (3 - 2 * W.lidO), g = T.top.lid; g.visible = S.tank.lid && W.lidO < 0.985; g.position.set((S.place === 'radiator' || S.place === 'printer' ? 1 : -1) * o * (ctx.L + 4), 0.6 * Math.min(1, o * 6), 0);
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].ok() || time > waiting[i].until) waiting.splice(i, 1)[0].res();
  }
  const until = (ok, limit) => (ok() ? Promise.resolve() : new Promise((res) => { waiting.push({ ok, res, until: time + limit }); }));
  const seatCat = () => { const sd = S.place === 'radiator' || S.place === 'printer' ? -1 : 1; catOpt.near = { x: sd * (ctx.hL + 15.5) }; };        // far enough not to stick his nose into the frame of the 'tank' view
  const tellCat = () => { creatures.update(cat === S.cat ? S : { ...S, cat }); if (view === 'room') goView('room', false); };
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const merge = (a, b) => { for (const k in b) if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k]; return a; };
  // instant: jump to the new state without easing (first load, tests)
  function update(state, { instant = false } = {}) {
    if (instant) { W.first = true; mirFresh = 0; }
    S = merge(structuredClone(DEFAULT_STATE), state); const t = S.tank;
    const key = [S.land ? 'land' + S.land.side : '', t.L, t.H, t.W, t.soil, t.soilDepth, S.hard.wood, S.hard.stone, S.hard.cave, S.hard.slope, S.hard.bush, S.hard.hv, JSON.stringify([S.hard.woodT, S.hard.stoneT, S.hard.caveT])].join(), gk = JSON.stringify([S.hard.beds, S.hard.ties]), ik = JSON.stringify(S.hard.items || []); if (arr.on && ctx && key + arr.key0 === buildKey) { if (ik !== (arr.keyA || arr.key0)) { arr.keyA = ik; rebuildDecor(); } } else if (key + ik !== buildKey) { buildKey = key + ik; arr.key0 = ik; arr.keyA = ''; build(); greenKey = gk; if (view) { const o = { ...orb }, h = { ...hand }; goView(view, true); Object.assign(orb, o); Object.assign(hand, h); } }
    if (gk !== greenKey) { greenKey = gk; rebuildGreen(); }
    BG.value.fromArray(BGS[S.hard.bg] || BGS.none); LEAF.uEat.value = S.hard.leafEat || 0;
    const pk = [S.place, S.time.winter, ctx.id].join(); if (pk !== placeKey) { placeKey = pk; roomInfo = room.setPlace(S.place, ctx); uRoom.value.w = S.time.winter ? 1 : 0; if (chest) { chest.geometry.dispose(); scene.remove(chest); } chest = new THREE.Mesh(chestGeometry(roomInfo.x0, roomInfo.x1, roomInfo.zw + 1, roomInfo.zf, roomInfo.fy), chestM); chestM.uniforms.tTl.value?.dispose(); chestM.uniforms.tTl.value = tableLight(ctx); chest.renderOrder = -950; scene.add(chest); { if (knobs) { scene.remove(knobs); knobs.geometry.dispose(); } const G = new Geo(), I = roomInfo; for (const u of [-1, 1]) for (const y of [-14, -37]) if (y - 6 > I.fy + 10) { const x = lerp(I.x0, I.x1, 0.5 + u * 0.25); for (const q of [-1, 1]) G.add(cyl(0.42, 0.5, 2.2, 12), 0xb08a4e, 0.34, 0.95, at(x + q * 5.2, y, I.zf - 0.1, PI / 2)); G.add(cyl(0.48, 0.48, 14.5, 16), 0xb08a4e, 0.30, 0.95, at(x, y, I.zf + 1.0, 0, 0, PI / 2)); } knobs = new THREE.Mesh(G.build(), shared.kit); knobs.renderOrder = -940; scene.add(knobs); } bucket.grp.position.set(S.place === 'printer' ? 8 : 10, roomInfo.fy, roomInfo.zf + 30); roomDirty = true; if (view === 'bucket') goView(view, true); }
    const lv = clamp(t.water) * (t.H - 2); if (W.pouring) W.levelTo = lv; else if (!W.levelHold || Math.abs(lv - W.lastLv) > 0.01) { W.levelTarget = lv; W.levelHold = false; } W.lastLv = lv; if (W.first) W.level = lv;
    gearSolids(); softPlants(); const g = S.gear, f = g.filter; T.filter.sponge.grp.visible = f === 'sponge'; T.filter.internal.grp.visible = f === 'internal' && !S.land; T.heater.grp.visible = g.heater && !S.land; if (T.land) { T.land.set(S.land, g.filterOn, g.fall ?? 1); if (instant || W.first) T.land.tick(0, true); } T.thermo.mesh.visible = g.thermometer; T.thermo.u.value = S.water.temp; lidCat(); if (instant) { W.catLeft = -1; W.lidO = lidWanted() && cat !== 'lid' ? 1 : 0; lidMove(0); } T.bag.set(S.bag, cat, S.place); siphon.mulmChanged(S.growth.mulm); if (instant && !S.siphon.on) siphon.hide(); vial.set(S.vial, instant || !W.vialSeen); W.vialSeen = true; T.top.lamp.visible = g.lamp; if (g.feeder && !T.feeder) { T.feeder = buildFeeder(ctx, shared); (t.lid ? T.top.lid : tankG).add(T.feeder.grp); } if (T.feeder) { T.feeder.grp.visible = !!g.feeder; if (g.feeder) T.feeder.set(g.feeder); } vineSet(instant); foamMaterial.u.uClog.value = g.clog;
    const bub = f === 'sponge' ? T.filter.sponge.bub : T.filter.internal.bub; ctx.bub = { x: bub[0], z: bub[1], y: bub[2] };
    T.leaves.mesh.visible = S.hard.leaves > 0.02; T.moss.mesh.visible = S.plants.moss > 0.005; T.stems.meshes.forEach((m) => { m.visible = S.plants.stems > 0.005; }); T.anubias.mesh.visible = S.plants.anubias > 0.005; T.floats.leaves.visible = T.floats.roots.visible = S.plants.floats > 0.005 && t.water > 0.05; T.debris.mulm.visible = S.growth.mulm > 0.02; T.debris.eggs.visible = S.growth.snailEggs > 0.01; buildDebris.u.uE.value = S.growth.snailEggs;
    if (W.scraped && S.growth.algae < (W.algaeBefore ?? 9) - 0.02) { W.scraped = false; scrData.fill(0); scrTex.needsUpdate = true; } if (!W.scraped) W.algaeBefore = S.growth.algae;
    bucket.grp.visible = S.bucket.visible; bucket.set(S.bucket.litres, S.bucket.cloudy, S.bucket.steam); { const st = T.bag.stage + S.bag.visible; T.bag.grp.visible = S.bag.visible; if (st !== W.bagStage) { W.bagStage = st; T.bag.tick(time, W.first ? lv : W.levelTarget, 0, camera); if (view === 'bag') goView('bag', instant); } }
    phone.show(!!S.scale, ctx); seatCat(); if (!!S.scale !== W.scaleWas) { W.scaleWas = !!S.scale; if (view === 'room') goView('room', instant); } if (cat !== catWas) { catWas = cat; if (view === 'room') goView('room', instant); }
    life?.update(S, S.land?.now || 0); creatures.update(cat === S.cat ? S : { ...S, cat }); creatureG.traverse((o) => { if (o.isMesh || o.isPoints) { if (!probe && o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) probe = o; if (o.material && o.material.isShaderMaterial && !o.material.uniforms.uAq) Object.assign(o.material.uniforms, { uAq: { value: AQ }, tAqL: { value: LG.tex }, tAqC: { value: texCaustic }, tAqN: { value: texNoise }, tAqD: { value: texSlope }, tAqS: { value: SHADE.tex } }); } });
    if (W.first) { settle(1e3); W.first = false; }
  }

  // plant health in the engine is a growth rate: half of the best still looks green, a third is a little yellow, below that leaves fade fast
  const leafLook = (h) => { const T = [0, 0, 0.1, 0.12, 0.2, 0.32, 0.3, 0.66, 0.45, 0.9, 0.6, 1]; for (let i = 2; i < T.length; i += 2) if (h <= T[i]) return lerp(T[i - 1], T[i + 1], (h - T[i - 2]) / (T[i] - T[i - 2])); return 1; };
  // moves live values towards the state and writes them for the shaders
  function settle(dt) {
    const C = W.cur, w = S.water, d = (a, b, r) => damp(a, b, r, dt), day = clamp(S.time.daylight), dark = W.dark, G = S.growth, P = S.plants;
    if (!W.pouring) W.level = d(W.level, W.levelTarget, 1.6);
    const on = S.gear.lamp && S.gear.lampOn ? S.gear.lampK ?? 1 : 0, lamp0 = W.lamp; W.lampRaw = d(W.lampRaw ?? on, on, 7); W.lamp = W.lampRaw * W.flick * (1 - dark); if (Math.abs(W.lamp - lamp0) > 0.004) roomDirty = true;
    W.stir = d(W.stir, 0, 0.35); W.heater = d(W.heater, S.gear.heaterOn && S.gear.heater ? 1 - dark : 0, 5); T.heater.uOn.value = W.heater; if (!W.pouring) W.mulmMul = d(W.mulmMul, 1, 0.5);
    // optics of the water: weights of clear water, bacterial bloom, green water, dust
    const mk = Math.pow(w.milky, 1.25), gr = Math.pow(w.green, 1.2), du = clamp(w.dust + W.stir * 0.25), tn = w.tannin, sum = 0.0024 + mk * 0.115 + gr * 0.085 + du * 0.040, tc = [0, 1, 2].map((i) => ([0.62, 0.70, 0.64][i] * 0.0024 + [0.86, 0.90, 0.84][i] * mk * 0.115 + [0.225, 0.300, 0.080][i] * gr * 0.085 + [0.66, 0.59, 0.48][i] * du * 0.040) / sum);
    C.scat = d(C.scat, sum, 1.2); C.dust = d(C.dust, du * 0.052, 1.2); for (let i = 0; i < 3; i++) { C.sigma[i] = d(C.sigma[i], [0.0052, 0.0030, 0.0040][i] + tn * [0.0025, 0.0150, 0.0440][i] + gr * [0.022, 0.004, 0.050][i], 1.2); C.col[i] = d(C.col[i], tc[i] * [1, 1 - tn * 0.28, 1 - tn * 0.62][i], 1.2); }
    for (const [k, v] of [['film', w.film], ['algae', G.algae], ['health', leafLook(P.health)], ['moss', P.moss], ['stems', P.stems], ['floats', P.floats], ['anubias', P.anubias], ['bio', G.biofilm], ['leaves', S.hard.leaves]]) C[k] = d(C[k], v, 1.4); W.mulm = d(W.mulm, G.mulm, 1.4); T.moss.mesh.count = T.moss.shown(C.moss); T.stems.grow(C.stems);
    // colour of daylight: cool white at noon, honey at low sun, almost nothing at night
    const warm = (1 - smooth(0.35, 0.85, day)) * smooth(0, 0.12, day), da = Math.pow(day, 0.65) * (1 - dark * 0.7), nb = (1 - smooth(0, 0.35, day)) * (1 - dark * 0.6), dl = [lerp(1.0, 1.10, warm), lerp(0.965, 0.66, warm), lerp(0.93, 0.36, warm)].map((c, i) => c * 0.33 * da + [0.118, 0.122, 0.150][i] * nb);
    const sunOn = S.place === 'window' ? smooth(0.25, 0.8, day) * (1 - dark) : 0, lc = { warm: [1.10, 0.955, 0.74], cool: [0.90, 1.0, 1.16] }[S.gear.tone] || [1.0, 0.995, 0.96], moonK = S.gear.moon && S.gear.lamp && !on ? 1 - dark : 0, night = 1 - smooth(0.02, 0.4, day);
    const lk = [on, day, dark > 0.5].join(); if (lk !== W.lightKey) { W.lightKey = lk; roomDirty = true; }
    AQ.set([ctx.hL, ctx.hW, Math.max(0, W.level), ctx.H, W.lamp, time % 3600, 0.8 * (1 - clamp(mk * 1.4 + gr + du * 0.4)), 0.34, ...C.sigma, C.scat, ...C.col, C.dust, dl[0] * 0.16 + 0.012 * nb + 0.010 * moonK, dl[1] * 0.18 + 0.030 * nb + 0.045 * moonK, dl[2] * 0.20 + 0.052 * nb + 0.17 * moonK, W.lampZ], 0);
    aqSet(8, undefined, undefined, undefined, C.algae); aqSet(9, dl[0] * 0.30 + 0.072 * nb + 0.03 * moonK, dl[1] * 0.32 + 0.142 * nb + 0.13 * moonK, dl[2] * 0.34 + 0.215 * nb + 0.42 * moonK, night); aqSet(10, ...lc, 0); aqSet(12, C.moss, C.stems, C.floats, C.anubias); aqSet(13, C.health, C.bio, W.mulm * W.mulmMul, C.leaves);
    aqSet(14, lerp(1.05, 1.5, warm), lerp(0.92, 0.75, warm), lerp(0.74, 0.30, warm), sunOn); aqSet(15, -0.744, 0.402, -0.533, 0.12 + 0.5 * W.stir); aqSet(17, ...dl, day); aqSet(18, undefined, undefined, lerp(0.42, 0.52, night), frame % 64);
    const b = SOILS[S.tank.soil]?.bounce || [0.05, 0.06, 0.06]; aqSet(19, ...b, C.film);
    const run = S.gear.filterOn && S.gear.filter !== 'none' ? 1 - 0.75 * S.gear.clog : 0; W.bub = d(W.bub, run * (1 - dark), 2.5); if (W.plume) aqSet(16, W.plume.x, W.plume.z, W.plume.k, W.plume.y); else aqSet(16, ctx.bub.x, ctx.bub.z, W.bub * smooth(ctx.bub.y - 1, ctx.bub.y + 1.5, W.level) * (S.gear.filter === 'internal' ? 0.45 : 1), ctx.bub.y);
    const env_ = 0.10 + 0.27 * dl[0] / 0.33 + 0.35 * W.lamp; scene.environmentIntensity = env_; roomScene.environmentIntensity = 0.06 + dl[0] * 1.0 + 0.10 * W.lamp; for (const [s, h] of [[sunL, hemi], [rSun, rHemi]]) { s.color.setRGB(dl[0], dl[1], dl[2]); s.intensity = 2.6; h.color.setRGB(dl[0] + 0.05 * W.lamp, dl[1] + 0.05 * W.lamp, dl[2] + 0.05 * W.lamp); h.groundColor.setRGB(dl[0] * 0.5, dl[1] * 0.36, dl[2] * 0.28); h.intensity = 1.5; } rHemi.intensity = 2.0; if (S.place === 'window') { rSun.position.set(-7, 5, 3); } else rSun.position.set(-8, 4, 5);
    exposure = view === 'tray' ? 0.62 : lerp(1.14, 1.42, night) * lerp(1.12, 1, W.lamp) * (view === 'bucket' || view === 'stir' ? 1.18 : 1) * (S.gear.lamp || !bench.busy() ? 1 : 1.45) * (1 + 0.12 * macro) * lerp(1, 2.3, macro * night * (1 - W.lamp)); T.glass.front.visible = macro < 0.6;
    const sk = [S.plants.moss, S.plants.stems, S.plants.floats, S.plants.anubias, S.plants.health, S.gear.filter].map((x) => (typeof x === 'number' ? x.toFixed(2) : x)).join() + Math.round(W.level * 1.2) + ctx.id; if (sk !== shadeKey) { shadeKey = sk; shade(); }
  }
  let exposure = 1;

  // ============ cameras
  const frameR = { top: 0, right: 0, bottom: 0, left: 0 }, frameNow = { ...frameR }, orb = { x: 0, y: 0, tx: 0, ty: 0 }, cam0 = { t: V3(), yaw: 0, pitch: 0, w: 40, h: 40, d: 0, fov: 34 }, cam1 = { ...cam0, t: V3() }, camN = { ...cam0, t: V3() }; let view = null, viewT = 1, shakeA = 0, macro = 0, soft = 0;
  const foc = { id: null, ok: false, p: V3(), len: 2.2, yaw: 0, pitch: 0.1, wait: 0, dodge: 0, pTo: 0.1, side: null, staged: null, at: V3(), q: V3(), ln: 2.2, dir: null, turn: 0, type: 'shrimp', cut: 0, cutK: 0, z: 1 };       // the shrimp the macro lens follows
  function viewSpec(name) {
    const { L, H, W: Wd, hL, hW } = ctx, wide = viewW / viewH > 1.05;
    switch (name) {
      case 'room': if (S.scale) return wide ? { t: V3(16, 13, 0), yaw: -0.06, pitch: 0.10, w: 112, h: 62, d: hW, fov: 34 } : { t: V3(15.5, 14, 0), yaw: 0.03, pitch: 0.10, w: 99, h: 51, d: 15, fov: 34 };   // choosing the size: the camera stands still, only the tank grows
        { const side = S.place === 'printer' || S.place === 'radiator' ? 1 : 0; return wide ? { t: V3(side * 13, H * 0.36, 0), yaw: -0.10, pitch: 0.12, w: 132, h: 88, d: hW, fov: 34 } : (() => { const beside = cat === 'near' || cat === 'sleep', cs = S.place === 'radiator' || S.place === 'printer' ? -1 : 1, cw = CAT_W[cat] || 0; return { t: V3(beside ? cs * cw / 2 : side * 5, H * 0.5 - 2.5 + (cat === 'lid' ? 6 : 0), 0), yaw: beside ? 0.04 * cs : -0.10, pitch: 0.11, w: Math.max(L / 0.63, beside ? L + cw + 5 : 0), h: H + 17 + (cat === 'lid' ? 14 : 0), d: hW, fov: 34 }; })(); }
      case 'close': { if (foc.ok) return { t: foc.at.set(foc.p.x, foc.p.y + foc.len * 0.13, foc.p.z), yaw: foc.yaw, pitch: foc.pitch, w: clamp(foc.len / 0.53, 1.7, 30) / foc.z, h: clamp(foc.len / 0.53, 1.7, 30) / foc.z * (foc.type === 'cat' ? 0.9 : 0.55), d: 0, fov: 12 };
        const x = 0.08 * hL, z = 0.30 * hW; return { t: V3(x, ctx.groundAt(x, z) + 4.6, z), yaw: 0.10, pitch: 0.08, w: 15.5, h: 13, d: 0, fov: 26 }; }
      case 'bench': return { t: V3(0, H * 0.40, 0), yaw: -0.09, pitch: 0.36, w: wide ? L * 1.5 : L + 5, h: H + 15, d: hW, fov: 34 };             // while hands are inside: a little from above
      case 'socket': { const x1 = Math.min(ctx.hL + 14, (roomInfo?.x1 ?? 40)); return { t: V3((x1 - 6) / 2, H * 0.40, -hW), yaw: -0.02, pitch: 0.07, w: x1 + 12, h: H + 22, d: 4, fov: 34 }; }
      case 'surface': return { t: V3(0, (W.level > 5 ? W.level : H * 0.85) - 1.5, 0.12 * hW), yaw: -0.07, pitch: 0.80, w: wide ? L * 0.86 : L * 0.62, h: wide ? Wd * 0.88 : Wd * 0.80, d: 0, fov: 32 };             // from above, at a slant; the lamp is pushed to the back for it
      case 'stir': return { t: bucket.grp.position.clone().add(V3(0, 13, 1)), yaw: -0.10, pitch: 0.86, w: 36, h: 37, d: 6, fov: 34 };   // looking into the bucket while something is stirred
      case 'bucket': return { t: bucket.grp.position.clone().add(V3(0, 12.5, 0)), yaw: -0.16, pitch: 0.47, w: 42, h: 42, d: 8, fov: 34 };
      case 'tray': return { t: V3(0, 0.6, 0), yaw: 0, pitch: 1.12, w: tray.size.L + 1.9, h: tray.size.W + 1.2, d: 2, fov: 30 };   // straight down into the white tray
      case 'bag': return T.bag.frame();
      case 'test': return { t: V3(0.06 * hL, H * 0.40, 0), yaw: -0.05, pitch: 0.10, w: L * 0.5, h: H * 0.62, d: hW, fov: 34 };
      default: { const cn = (cat === 'near' || cat === 'sleep') && frameR.right > viewW * 0.12 ? (S.place === 'radiator' || S.place === 'printer' ? -1 : 1) : 0;   // the cat beside the tank peeks out from under the panel
        return wideTank() ? { t: V3(cn * 5.5, (H + 4.6) / 2 - 0.8, 0), yaw: -0.075, pitch: 0.13, w: L + 3.4 + (cn ? 13 : 0), h: H + 9.5, d: hW, fov: 34 } : fitTank(); }
    }
  }
  // A phone held upright: the whole frame of the tank and the lamp fit exactly between the sides. The taller the free space,
  // the more the camera looks down: the water surface and the depth of the floor then fill the height instead of the wall
  const wideTank = () => viewW / viewH > 1.05 && viewW > 560;   // a real landscape; a nearly square stage on a phone is fitted too
  function fitTank() {
    const { L, H, W: Wd, hL, hW } = ctx, f = frameR, fw = Math.max(0.2, (viewW - f.left - f.right) / viewW), fh = Math.max(0.2, (viewH - f.top - f.bottom) / viewH), free = fh * viewH / (fw * viewW), fov = 34, tn = Math.tan(fov * PI / 360), X = tn * viewW / viewH * fw * (1 - 2 * 0.024), Y = tn * fh * 0.985, tall = smooth(0.95, 1.55, free * (L / H) / (41 / 34)), yaw = -0.05, pitch = lerp(0.14, 0.349, tall);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), F = [sy * cp, sp, cy * cp], R = [cy, 0, -sy], U = [-sy * sp, cp, -cy * sp], pts = [], ex = hL + GT, ez = hW + GT, bl = L * 0.44 + 0.3;      // F: from the target to the camera
    for (const x of [-1, 1]) { for (const z of [-1, 1]) for (const y of [-GT - 0.6, H]) pts.push([x * ex, y, z * ez]); pts.push([x * (hL + 0.75), H + 0.4, 2.6], [x * bl, H + 4.5, 2.7], [x * bl, H + 4.5, -2.7]); }
    const P = pts.map((p) => [p[0] * R[0] + p[2] * R[2], p[0] * U[0] + p[1] * U[1] + p[2] * U[2], p[0] * F[0] + p[1] * F[1] + p[2] * F[2]]); let D = 100, ox = 0, oy = H / 2;
    for (let i = 0; i < 40; i++) { let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const [a, b, c] of P) { const q = 1 / (D - c), u = (a - ox) * q, v = (b - oy) * q; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); } ox += (x0 + x1) / 2 * D * 0.8; oy += (y0 + y1) / 2 * D * 0.8; D *= lerp(1, Math.max((x1 - x0) / 2 / X, (y1 - y0) / 2 / Y), 0.8); }
    return { t: V3(R[0] * ox + U[0] * oy, U[1] * oy, R[2] * ox + U[2] * oy), yaw, pitch, w: 2 * D * tn * viewW / viewH * fw, h: 0, d: 0, fov };
  }
  const setCam1 = (q) => { cam1.t.copy(q.t); for (const k of ['yaw', 'pitch', 'w', 'h', 'd', 'fov']) cam1[k] = q[k]; };
  function goView(name, instant) { if (name === 'close' && foc.id != null) { stage(); foc.wait = 0; if (instant) foc.ok = false; follow(0); } view = name; cam0.t.copy(camN.t); for (const k of ['yaw', 'pitch', 'w', 'h', 'd', 'fov']) cam0[k] = camN[k]; setCam1(viewSpec(name)); viewT = instant ? 1 : 0; orb.tx = orb.ty = 0; hand.tz = 1; if (instant) hand.z = 1; zoomReset(instant); if (instant) { orb.x = orb.y = 0; macro = name === 'close' ? 1 : 0; soft = name === 'test' ? 1 : 0; Object.assign(frameNow, frameR); } }
  // first solid thing, soil or pane along a ray, by steps of the distance field; Infinity when the ray leaves the tank freely
  const stp = V3();
  function march(o, d, from = 0, far = 400) {
    const { hL, hW, H } = ctx, sl = (p, v, lo, hi) => { const i = 1 / (Math.abs(v) < 1e-6 ? 1e-6 : v), a = (lo - p) * i, b = (hi - p) * i; return a < b ? [a, b] : [b, a]; }, X = sl(o.x, d.x, -hL, hL), Y = sl(o.y, d.y, -0.1, H), Z = sl(o.z, d.z, -hW, hW), t0 = Math.max(from, X[0], Y[0], Z[0]), t1 = Math.min(far, X[1], Y[1], Z[1]); march.exit = t1; if (t1 <= t0) return Infinity;
    for (let t = t0, i = 0; t < t1 && i < 200; i++) { stp.copy(o).addScaledVector(d, t); const q = Math.min(solids.dist(stp.x, stp.y, stp.z), (stp.y - ctx.groundAt(stp.x, stp.z)) * 0.7); if (q < 0.04) return t; t += Math.max(q * 0.92, 0.1); } return Infinity;
  }
  // where the watched animal is: fills foc.q (point), foc.ln (length), foc.dir (heading or null)
  function subject() {
    if (foc.id == null) return false; if (foc.type === 'spot') { const s = foc.spot; if (!s) return false; foc.q.copy(s.live ? s.live() : s.p); foc.ln = s.w * 0.53; foc.dir = null; return true; } const f = foc.type === 'crab' ? life?.info(foc.id) : creatures.focusInfo?.(foc.id, foc.type), p = f ? f.centre : foc.type === 'shrimp' && creatures.focusPoint(foc.id); if (!p) return false;
    foc.q.copy(p); foc.ln = f?.len || foc.mm / 10 || 2.2; const d = f?.fwd; foc.dir = d && Math.hypot(d.x, d.z) > 0.35 ? d : null; if (foc.type === 'cat') { foc.ln = 14; foc.turn = d ? Math.atan2(d.x, d.z) : 0; } return true;
  }
  // keeps the lens on it: smooth position, a side view when its heading is known, a way around wood and stones
  function follow(dt) {
    if (!subject()) { foc.ok = false; return; }
    if (foc.type === 'shrimp' && foc.side != null && creatures.posing && !creatures.posing()) foc.side = null;
    const len = foc.ln, dir = foc.dir, fresh = !foc.ok, k = (rate) => (fresh ? 1 : 1 - Math.exp(-rate * dt)), cat = foc.type === 'cat';
    foc.p.lerp(foc.q, k(foc.type === 'fish' ? 7 : 5)); foc.len = lerp(foc.len, len, k(3)); foc.ok = true; let want = foc.side ?? foc.yaw;
    if (cat) { foc.yaw = lerp(foc.yaw, cat === 'near' ? -Math.sign(foc.turn || 1) * 0.16 : clamp(foc.turn * 0.55, -0.7, 0.7), k(2)); foc.pitch = lerp(foc.pitch, 0.06, k(2)); foc.cut = foc.cutK = 0; return; }
    if (dir && foc.side == null) { const side = (s) => clamp(Math.atan2(-dir.z * s, dir.x * s), -0.9, 0.9), l = side(1), r = side(-1), cost = (y) => Math.abs(y - foc.yaw) + 0.35 * Math.abs(y); want = cost(l) < cost(r) ? l : r; }
    if ((foc.wait -= dt) <= 0) {                            // twice a second: find an angle from which wood and stones hide neither head nor tail
      foc.wait = 0.5; let best = foc.dodge, bq = foc.pTo, low = 1e9;
      const hit = (s) => { eyeV.copy(foc.p); eyeV.y += len * 0.08; if (dir) eyeV.addScaledVector(dir, len * 0.36 * s); if (foc.type === 'crab') for (const c of life?.crabs || []) if (c.id !== foc.id) { stp.copy(c.centre).sub(eyeV); const t = stp.dot(tmp), r = c.len * 1.15; if (t > 0 && t < 45 && stp.lengthSq() - t * t < r * r) return true; } return march(eyeV, tmp, 0.2 + len * 0.12, 45) < Infinity; };
      for (const d of [0, 0.45, -0.45, 0.9, -0.9]) for (const q of [0.1, 0.5, 0.95]) { const y = clamp(want + d, -1.25, 1.25), base = Math.abs(d) + (foc.type === 'spot' ? Math.abs(q - (foc.spot?.pitch ?? 0.1)) : q - 0.1) * 1.2 + (d === foc.dodge && q === foc.pTo ? -0.35 : 0); if (base >= low) continue; tmp.set(Math.sin(y) * Math.cos(q), Math.sin(q), Math.cos(y) * Math.cos(q)); let c = base + (hit(1) ? 6 : 0); if (c < low && hit(-0.8)) c += 4; if (c < low && hit(0)) c += 4; if (c < low) { low = c; best = d; bq = q; } }
      foc.dodge = best; foc.pTo = bq; foc.cut = low > 3.5 ? 1 : 0;
    }
    foc.cutK = lerp(foc.cutK, foc.cut, k(3));
    foc.yaw = lerp(foc.yaw, clamp(want + foc.dodge, -1.25, 1.25), k(1.3)); foc.pitch = lerp(foc.pitch, foc.pTo, k(1.5));
  }
  // focus(id, type) every frame is fine: only a new subject does anything. The creatures seat a shrimp side-on for a viewer in front of the tank
  function stage() { if (foc.id == null || foc.staged === foc.id || !creatures) return; foc.staged = foc.id; foc.side = null; foc.ok = false; foc.wait = 0; if (foc.type === 'spot') { foc.side = foc.spot?.yaw ?? 0; foc.pTo = foc.spot?.pitch ?? 0.1; foc.dodge = 0; return; } if (foc.type === 'crab') { life?.focus(foc.id); return; } if (foc.type !== 'shrimp') { creatures.setFocus?.(foc.id, foc.type); return; } keepEye.copy(camera.position); camera.position.set(-5, 22, 100); const p = creatures.setFocus?.(foc.id, foc.type) && creatures.focusPoint(foc.id); if (p) foc.side = Math.atan2(camera.position.x - p.x, camera.position.z - p.z); camera.position.copy(keepEye); }
  function release() { life?.focus(null); if (foc.id != null || foc.staged != null) creatures?.setFocus?.(null); foc.id = foc.staged = foc.side = null; foc.ok = false; }
  // places worth a look: finds, bare plants, the pipe that shrimp climb, a dead shrimp on the ground
  function spotOf(kind) {
    if (!ctx) return null; const s = critters.where(kind, ctx, W.level); if (s) return s; const L = Math.max(4, W.level), { hL, hW } = ctx;
    if (kind === 'plants' && T.stems.pts?.length) { // the thickest clump that is not hidden behind wood or stones
      const a = T.stems.pts; let b = null, bs = -1; for (let i = 0; i < a.length; i += Math.max(1, Math.floor(a.length / 36))) { const p = a[i], y = ctx.soilAt(p.x, p.z) + 5; let s = 0; for (const q of a) if (Math.abs(q.x - p.x) < 5 && Math.abs(q.z - p.z) < 5) s++; eyeV.set(p.x, y, p.z + 1.5); tmp.set(0, 0.12, 1).normalize(); if (march(eyeV, tmp, 0.2, 60) < Infinity) s *= 0.12; if (s > bs) { bs = s; b = p; } } return { p: V3(b.x, ctx.soilAt(b.x, b.z) + 5.5, b.z + 1), w: 13, pitch: 0.12 }; }
    if (kind === 'plants') { const a = T.stems.pts || [], n = a.length || 1, x = a.length ? a.reduce((q, p) => q + p.x, 0) / n : 0.5 * hL, side = a.filter((p) => p.x > 0.3 * hL), l = side.length > 3 ? side : a, cx = l.length ? l.reduce((q, p) => q + p.x, 0) / l.length : x, cz = l.length ? l.reduce((q, p) => q + p.z, 0) / l.length : -0.4 * hW; return { p: V3(cx, ctx.soilAt(cx, cz) + 5.5, cz + 1), w: 13, pitch: 0.12 }; }
    if (kind === 'vroot') { const v = T.vine, q = S.gear.vine; if (!v || !q || q.jar) return null; const d = Math.min(q.rt * 0.5, L * 0.42); return { p: V3(v.base.x * 0.94, L - d, v.base.z + 1), w: clamp(q.rt * 0.8, 11, 20), pitch: 0.06 }; }
    if (kind === 'vleaf') { const v = T.vine; return v ? { p: V3(v.base.x * 0.86, ctx.H + 4.5, v.base.z + 1), w: 21, pitch: 0.10 } : null; }
    if (kind === 'top') return { p: V3(ctx.bub.x * 0.86, L - 1.4, ctx.bub.z + 2), w: 14, pitch: 0.10 };
    if (kind === 'ground') { const x = 0.05 * hL, z = 0.62 * hW; return { p: V3(x, ctx.groundAt(x, z) + 1.2, z), w: 12, pitch: 0.4 }; }
    if (kind === 'shell' || kind === 'dead') { const q = creatures.lying?.(kind); return q ? { p: q.p.clone(), w: Math.max(3.4, q.len * 2.1), pitch: 0.42 } : null; } return null;
  }
  // what the screensaver may look at besides animals: plants, wood, decorations, the waterfall, flowers. Every call gives another corner
  function sights() {
    if (!ctx) return []; const out = [], any = (l) => l[Math.floor(Math.random() * l.length)], put = (k, p, w, pitch = 0.12) => { if (p) out.push({ k, p: p.clone(), w, pitch, yaw: (Math.random() - 0.5) * 0.7 }); }, { hL, hW } = ctx, wet = Math.max(4, W.level);
    { const l = T.moss.tips.filter((q) => q.g < S.plants.moss && q.p.z > -hW * 0.4); if (l.length > 12) put('moss', any(l).p, 7 + Math.random() * 4, 0.22); }
    if (ctx.wood) { const l = ctx.wood.samples.filter((q) => q.n.y > 0.4 && q.R > 0.35 && q.p.y > 5 && q.p.y < wet - 2); if (l.length) put('wood', any(l).p, 11 + Math.random() * 5, 0.14); }
    if (ctx.decor?.parts.length) { const p = any(ctx.decor.parts), l = p.pts.filter((q) => q.p.y < wet); if (l.length) put('decor', any(l).p, 13 + Math.random() * 7, 0.14); }
    if (S.plants.stems > 0.1) { const s = spotOf('plants'); if (s) put('plants', s.p, 15, 0.10); } if (S.gear.filter === 'sponge' && !ctx.land) { const q = T.filter.sponge.perch; put('filter', V3(q.x, q.y - 1.2, q.z), 14, 0.12); } if (S.gear.vine) { const s = spotOf('vroot'); if (s) put('vine', s.p, s.w, 0.08); }
    if (ctx.land) { const F = ctx.land.fall.steps, m = ctx.land.m; if (S.gear.filterOn) { put('fall', F[1], 19, 0.10); put('fall', F[3].clone().setY(F[3].y + 3), 17, 0.24); } put('bay', V3(m * 0.42 * hL, 9.5, 0.45 * hW), 34, 0.06); const L = S.land.pl.filter((q) => q.p), fl = L.filter((q) => (S.land.bl?.[q.k]?.on || 0) > 0.3); for (const [l, k, w] of [[fl, 'flower', 11], [L.filter((q) => q.k === 'fern' || q.k === 'moss'), 'green', 15], [L.filter((q) => q.k === 'ivy' || q.k === 'brom'), 'wall', 16]]) if (l.length) { const q = any(l).p; put(k, V3(q[0], q[1] + (k === 'wall' ? 0 : 1.6), q[2]), w, k === 'wall' ? 0.05 : 0.26); } }
    return out;
  }
  function gaze(s) { release(); foc.id = 'sight' + Math.random(); foc.type = 'spot'; foc.spot = { p: s.p, w: s.w, pitch: s.pitch, yaw: s.yaw }; foc.z = 1; goView('close', true); }
  function focus(id, type = 'shrimp') { if (type === 'spot' && id != null) { const s = spotOf(id); if (!s) return false; foc.spot = s; } if (id == null) { if (foc.id != null) { release(); if (view === 'close') goView('close'); } return; } if (id === foc.id && type === foc.type) return; if (foc.staged != null) creatures?.setFocus?.(null); foc.id = id; foc.type = type; foc.z = 1; foc.staged = null; foc.ok = false; foc.dodge = 0; foc.pTo = 0.1; foc.mm = ((type === 'fish' ? S.fish : type === 'snail' ? S.snails : S.shrimp).find((q) => q.id === id) || {}).mm; if (ctx && view === 'close') goView('close', false); }

  // ---- pinch zoom: the picture is magnified about the point under the fingers, x and y are the shift in px. to: where it is heading
  const zm = { z: 1, x: 0, y: 0, to: { z: 1, x: 0, y: 0 }, focus: 60, cx: 0, cy: 0, box: [0, 0, 0, 0], n: 0, hit: [999, 999, 999, 999, 999], moss: 999, fresh: true, pin: null, stamp: -9, moved: 0, w: V3() }, AF = [[0, 0], [-0.16, 0.05], [0.16, 0.05], [0, 0.17], [0, -0.13]];
  // what lies under the finger: an animal, moss, wood, stone or soil. Its place is kept, so the focus stays on it
  function depthAt(clientX, clientY) {
    aimRay(clientX, clientY); const o = ray.ray.origin, d = ray.ray.direction, a = animalAt(), t = march(o, d); let best = t < Infinity ? t : Math.min(march.exit, 400); if (a && a.d < best + 0.6) best = a.d;
    else for (const q of T.moss.tips) if (q.g < S.plants.moss) { tmp.copy(q.p).sub(o); const k = tmp.dot(d); if (k < best && tmp.lengthSq() - k * k < 0.5) best = k; } zm.moved = 0; zm.w.copy(o).addScaledVector(d, best); return true;
  }
  /* ───────── hands ───────── */
  let bkTurn = 0, bkSoil = 0, pieces = null;
  const planeAt = (cx, cy, z) => { aimRay(cx, cy); const o = ray.ray.origin, d = ray.ray.direction, t = (z - o.z) / (Math.abs(d.z) < 1e-4 ? -1e-4 : d.z); return { x: o.x + d.x * t, y: o.y + d.y * t }; };
  const bench = createBench({ V3, Geo, cyl, tube, at, rbox, shared, clamp, lerp, smooth, makeRng, aqShader, OUT, ctx: () => ctx, level: () => W.level, tank: () => tankG, room: () => roomInfo, soilPal: () => SOILS[S.tank.soil]?.pal || SOILS.quartz.pal, soilPoint, planePoint: planeAt, stream: () => fx.makeStream(),
    magnet: () => fx.makeMagnet(ctx), scr: { data: scrData, keep: () => W.scraped, push: () => { scrTex.needsUpdate = true; }, done: () => { W.scraped = true; } },
    rootPoint: (cx, cy) => { const v = T?.vine; if (!v) return null; const z = v.base.z + 0.8, q = planeAt(cx, cy, z), rt = v.cur.rt; return Math.abs(q.x - v.base.x) < 5.5 + rt * 0.12 && q.y < W.level + 1 && q.y > ctx.H - 1 - rt - 2.5 ? V3(q.x, clamp(q.y, 0.5, W.level - 0.3), z) : null; },
    greenPoint: (cx, cy) => { for (const z of [0.5, 0, -0.5, -0.8]) { const zz = z * ctx.hW, q = planeAt(cx, cy, zz); if (Math.abs(q.x) > ctx.hL || q.y < 0 || q.y > W.level + 1) continue; for (const p of T.stems.pts) if (p.r < 0.42 + 0.62 * W.cur.stems && Math.hypot(p.x - q.x, p.z - zz) < 3.4 && q.y < p.y + p.h * (0.10 + 0.84 * W.cur.stems) + 1.5) return V3(q.x, Math.max(q.y, p.y + 2), zz); } const h = benchApi.hard(cx, cy); return h; },
    screenY: (y) => { const b = canvas.getBoundingClientRect(); return clamp((y - b.top - frameNow.top) / Math.max(80, b.height - frameNow.top - frameNow.bottom)); },
    reshape: () => T.soil?.userData.reshape?.(), ring: (x, z, r, ok, show) => { if (!show) { if (arr.ring) arr.ring.visible = false; return; } ringAt({ D: { r }, s: 1 }, x, z, ok); }, plume: (p) => { W.plume = p; }, planeY: (cx, cy, y) => { aimRay(cx, cy); const o = ray.ray.origin, d = ray.ray.direction, t = (y - o.y) / Math.min(d.y, -1e-3); return { x: o.x + d.x * t, z: o.z + d.z * t }; },
    bucket: () => ({ pos: bucket.grp.position, h: BK.h, r: bkR, level: () => Math.max(0.45, bucketLevel(S.bucket.litres)), turn: bkTurn, soil: bkSoil }), swirl: (a, d, s) => { bkTurn = a; bucket.swirl(a, d, s, SOILS[S.tank.soil]?.pal[1]); }, ripple: (x, z, a) => ripple(x, z, a), puff: (p, k) => critters.puff(p, k), lidOff: () => { W.lidLift++; return () => { W.lidLift = Math.max(0, W.lidLift - 1); }; },
    blocked: (x, z) => { const y = ctx.soilAt(x, z); for (const s of solids.static) for (const h of [0.8, 2.4]) if (s.f(x, y + h, z, null) < 0.5) return true; return false; },
    hardPoint: (cx, cy) => { const l = [T.wood, T.stones, T.cave, T.decor].filter(Boolean); let h = null; for (const [a, b] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12], [18, 18], [-18, 18], [18, -18], [-18, -18]]) { aimRay(cx + a, cy + b); h = ray.intersectObjects(l, true).find((q) => q.object.visible); if (h) break; } return h ? { u: +(h.point.x / ctx.hL).toFixed(3), y: +h.point.y.toFixed(2), w: +(h.point.z / ctx.hW).toFixed(3), p: h.point.clone() } : null; },
    landed: (w, hit) => { shakeA = calm ? 0 : Math.min(0.5, w * hit / 400); benchApi.landed?.(w, hit); } }); scene.add(bench.grp);
  const tray = createTrayView({ scene, camera, renderer, planeY: (cx, cy, y) => { aimRay(cx, cy); const o = ray.ray.origin, d = ray.ray.direction, t = (y - o.y) / Math.min(d.y, -1e-3); return { x: o.x + d.x * t, z: o.z + d.z * t }; }, rbox, high, calm });
  const benchApi = {
    rootLen: (y) => ctx.H - 1 - y,
    hard: (cx, cy) => { aimRay(cx, cy); const h = ray.intersectObjects([T.moss.mesh, T.anubias.mesh].filter((m) => m.visible), true)[0]; return h ? h.point.clone() : null; },
    landed: null, use: (k, a, h) => bench.use(k, a, h), stop: () => bench.stop(), pause: () => bench.pause(), start: (x, y) => bench.start(x, y), move: (x, y) => bench.move(x, y), end: () => bench.end(), tool: () => bench.tool, busy: () => bench.busy(),
    soil: () => ({ depth: ctx.field ? ctx.field.mean() : S.tank.soilDepth, map: ctx.field?.save(), low: ctx.field ? Math.min(...ctx.field.save()) : 0, vol: ctx.field ? ctx.field.mean() * ctx.L * ctx.W : 0 }), reshape: () => T.soil?.userData.reshape?.(true),
    land(what, h) { const o = { tank: tankG, filter: T.filter.sponge.grp.visible ? T.filter.sponge.grp : T.filter.internal.grp, heater: T.heater.grp, lamp: T.top.lamp, wood: T.wood, stone: T.stones, cave: T.cave, decor: T.decor, soil: T.soil }[what]; bench.land(o, h ?? 5, { tank: 1.6, wood: 0.7, stone: 1.3, decor: 1 }[what] || 0.5); },
    puffAt: (x, z, k = 1) => critters.puff(V3(x, ctx.soilAt(x, z) + 0.15, z), k),
    // things that can be hung from a finger, and where they may stand
    hang(what, o = {}) { const n = { wood: [T.wood, ctx.wood?.low].filter(Boolean), stone: [T.stones], cave: [T.cave], filter: [T.filter.sponge.grp.visible ? T.filter.sponge.grp : T.filter.internal.grp], heater: [T.heater.grp] }[what]; if (n && n[0]) return { nodes: n, ...o }; const p = partOf(what); if (!p) return null; return { nodes: [p.mesh], mode: 'drop', heavy: 1, ...o, free: { r: p.D.r * p.s, inside: (x, z) => inside(x, z, p.ext, ctx.hL, ctx.hW).map((v, i) => v), fits: (x, z) => fits(p.it.id, what, x, z) } }; },
    bucketSoil: (k) => { bkSoil = k; if (bench.tool) bench.tool.soil = k; bucket.swirl(bkTurn, 0, k, SOILS[S.tank.soil]?.pal[1]); },
    // stones come out of the box one by one: ids are the stones that hang now, the rest of the pile is hidden
    stones(ids, seen) { const st = T.stones; if (!st) return null; if (pieces) { pieces.list.forEach((m, i) => { m.visible = seen.includes(i) || ids.includes(i); }); return ids.map((i) => pieces.list[i]); } const g = st.geometry, P = g.attributes.position, idx = g.index.array; pieces = { list: ctx.stones.filter((s) => s.v1).map((s) => { const q = new THREE.BufferGeometry(), I = []; for (const k in g.attributes) q.setAttribute(k, new THREE.BufferAttribute(g.attributes[k].array.slice(s.v0 * g.attributes[k].itemSize, s.v1 * g.attributes[k].itemSize), g.attributes[k].itemSize)); for (const i of idx) if (i >= s.v0 && i < s.v1) I.push(i - s.v0); q.setIndex(I); const m = new THREE.Mesh(q, st.material); m.raycast = () => {}; tankG.add(m); return m; }) }; void P; st.visible = false; if (T.stonesLow) T.stonesLow.visible = false; ctx.loose = 1; T.soil?.userData.contact?.(); pieces.list.forEach((m, i) => { m.visible = seen.includes(i) || ids.includes(i); }); return ids.map((i) => pieces.list[i]); },
    unstone() { if (pieces) { for (const m of pieces.list) { tankG.remove(m); m.geometry.dispose(); } pieces = null; if (ctx.loose) { ctx.loose = 0; T.soil?.userData.contact?.(); } } if (T?.stones) T.stones.visible = T.stonesLow.visible = true; },
    spot: (what) => (what === 'cave' && ctx.cave ? { x: ctx.cave.x, z: ctx.cave.z, r: ctx.cave.r } : { x: 0, z: 0, r: 4 }), shake: (k) => { shakeA = calm ? 0 : Math.max(shakeA, k); },
    freeAt: (s) => ({ at: s, r: s.r, inside: (x, z) => [clamp(x, -ctx.hL + s.r * 0.8, ctx.hL - s.r * 0.8), clamp(z, -ctx.hW + s.r * 0.7, ctx.hW - s.r * 0.7)], fits: (x, z) => S.gear.filter === 'none' && !S.hard.fil || Math.hypot(x - ctx.bub.x, z - ctx.bub.z) > s.r * 0.6 + 2 }),
    hide(l) { const v = l ? 1 : 0; if (ctx && (ctx.loose || 0) !== v) { ctx.loose = v; T.soil?.userData.contact?.(); } for (const p of ctx.decor?.parts || []) p.mesh.visible = !(l && l.includes(p.it.n)); },
    item(n, put) { const p = partOf(n); if (!p) return null; const r = p.D.r * p.s, k = p.D.free ? 0.2 : 0.72; return { nodes: [p.mesh], x: p.x, z: p.z, free: { at: { x: p.x, z: p.z }, r, inside: (x, z) => { [x, z] = inside(x, z, p.ext, ctx.hL, ctx.hW); return p.D.free ? [x, z] : [clamp(x, -ctx.hL + r * 0.63, ctx.hL - r * 0.63), clamp(z, -ctx.hW + r * 0.56, ctx.hW - r * 0.56)]; }, fits: (x, z) => { if (Math.abs(x) > ctx.hL - r * 0.62 || Math.abs(z) > ctx.hW - r * 0.55) return false; if (p.D.free) return true; if (Math.hypot(x - ctx.bub.x, z - ctx.bub.z) < r * 0.7 + 2) return false; for (const s of solids.static) if (!s.own) for (const h of [0.6, 2, 4.5]) if (s.f(x, ctx.soilAt(x, z) + h, z, null) < r * 0.42) return false; return !put.some((q) => !q.free && Math.hypot(q.x - x, q.z - z) < (r + q.r) * k - 0.4); } } }; },
    count: () => (ctx.stones || []).filter((s) => s.v1).length, stoneAt: (i) => { const s = ctx.stones[i]; return { x: s.x, z: s.z, r: s.r }; }, arranging: (v) => { arr.on = v; if (!v && arr.keyA) { arr.keyA = ''; buildKey = ''; } }, unitX: (dx) => dx / ctx.hL, at: () => ({ hL: ctx.hL, hW: ctx.hW, H: ctx.H }),
  };
  // the camera while hands are busy: any side, closer or farther
  const hand = { z: 1, tz: 1 }, handy = () => view === 'bench' || view === 'stir' || view === 'socket' || view === 'room' || bench.tool;
  function handOrbit(dx, dy) { const b = view === 'stir' || view === 'bucket', p = camN.pitch; orb.tx = clamp(orb.tx - dx * 0.0062, b ? -3 : -1.2, b ? 3 : 1.2); orb.ty = clamp(orb.ty + dy * 0.0048, (b ? 0.25 : 0.03) - p, 1.32 - p); }
  const handZoom = (k) => { hand.tz = clamp(hand.tz * k, 0.75, 3); };
  const canZoom = () => view === 'tank' || view === 'surface';
  function zoomClamp() {                                    // the frame never leaves the tank
    const o = zm.to, f = frameR, m = 26, lim = (v, c, a, b, lo, hi) => { const p = hi - m - c - b * o.z, q = lo + m - c - a * o.z; return p > q ? 0 : clamp(v, Math.min(p, 0), Math.max(q, 0)); };
    o.x = lim(o.x, zm.cx, zm.box[0], zm.box[1], f.left, viewW - f.right); o.y = lim(o.y, zm.cy, zm.box[2], zm.box[3], f.top, viewH - f.bottom);
  }
  function zoomBy(k, clientX, clientY) {
    if (view === 'close' && k > 0) return (foc.z = clamp(foc.z * k, 0.3, 2.4)); if (!canZoom() || !(k > 0)) return zm.to.z; const b = canvas.getBoundingClientRect(), o = zm.to, x = clientX == null ? zm.cx : (clientX - b.left) * viewW / (b.width || 1), y = clientY == null ? zm.cy : (clientY - b.top) * viewH / (b.height || 1), z = clamp(o.z * k, 1, 6), q = z / o.z;
    o.x = x - zm.cx - (x - zm.cx - o.x) * q; o.y = y - zm.cy - (y - zm.cy - o.y) * q; o.z = z; if (time > zm.stamp + 0.15 || zm.pin == null) { zm.stamp = time; zm.pin = clientX == null ? null : depthAt(clientX, clientY); } if (z < 1.005) o.x = o.y = 0; zoomClamp(); return z;
  }
  function panBy(dx, dy) { if (!canZoom()) return; zm.to.x += dx; zm.to.y += dy; zm.moved += Math.hypot(dx, dy); if (zm.moved > 24) { zm.moved = 0; zm.pin = null; } zoomClamp(); }          // after a pan the middle of the frame decides again
  function zoomReset(instant) { zm.to.z = 1; zm.to.x = zm.to.y = 0; if (instant) { zm.z = 1; zm.x = zm.y = 0; } }
  function zoomStep(dt, dist, c, tn) {                      // eases the zoom, remembers where the tank lies on the screen, focuses on what is in the middle
    const k = 1 - Math.exp(-13 * dt), o = zm.to; for (const q of ['z', 'x', 'y']) { zm[q] = lerp(zm[q], o[q], k); if (Math.abs(zm[q] - o[q]) < 1e-4) zm[q] = o[q]; } zm.cx = viewW / 2 + c[0]; zm.cy = viewH / 2 + c[1];
    if (canZoom()) { const s = viewH / 2 / tn, B = zm.box; B[0] = B[2] = 1e9; B[1] = B[3] = -1e9; for (let i = 0; i < 8; i++) { tmp.set((i & 1 ? 1 : -1) * (ctx.hL + 0.6), i & 2 ? ctx.H + 0.8 : -0.8, (i & 4 ? 1 : -1) * ctx.hW).applyMatrix4(camera.matrixWorldInverse); const x = tmp.x / -tmp.z * s, y = -tmp.y / -tmp.z * s; B[0] = Math.min(B[0], x); B[1] = Math.max(B[1], x); B[2] = Math.min(B[2], y); B[3] = Math.max(B[3], y); } }
    if (zm.z > 1.05) { // like a camera: the nearest solid thing around the middle of the frame, one probe per frame
      const f0 = frameNow; for (let i = zm.fresh ? 0 : 4; i < 5; i++) { zm.n = (zm.n + 1) % 5; const f = frameNow, w = viewW - f.left - f.right, h = viewH - f.top - f.bottom, q = AF[zm.n], x = (f.left + w * (0.5 + q[0]) - zm.cx - zm.x) / zm.z, y = (f.top + h * (0.5 + q[1]) - zm.cy - zm.y) / zm.z, s = tn / (viewH / 2); tmp.set(x * s, -y * s, -1); const l = tmp.length(); tmp.divideScalar(l).transformDirection(camera.matrixWorld); const t = march(camera.position, tmp); zm.hit[zm.n] = (t < Infinity ? t : Math.min(march.exit, dist + ctx.hW)) / l; } zm.fresh = false; zm.aim = Math.min(...zm.hit, zm.moss); if (zm.n === 0) { tmp.set((((f0.left + viewW - f0.right) / 2 - zm.cx - zm.x) / zm.z) * tn / (viewH / 2), -(((f0.top + viewH - f0.bottom) / 2 - zm.cy - zm.y) / zm.z) * tn / (viewH / 2), -1); const l = tmp.length(); tmp.divideScalar(l).transformDirection(camera.matrixWorld); zm.moss = 999; for (const q of T.moss.tips) { if (q.g > S.plants.moss) continue; const a = q.p.x - camera.position.x, b = q.p.y - camera.position.y, c1 = q.p.z - camera.position.z, d = a * tmp.x + b * tmp.y + c1 * tmp.z; if (a * a + b * b + c1 * c1 - d * d < 0.7 && d / l < zm.moss) zm.moss = d / l; } } if (zm.pin) zm.aim = -tmp.copy(zm.w).applyMatrix4(camera.matrixWorldInverse).z; zm.focus = damp(zm.focus, zm.aim || dist, 7, dt); } else { zm.fresh = true; zm.pin = null; zm.focus = dist - ctx.hW * 0.6; }
  }
  function setFrame(f) {
    const n = { top: 0, right: 0, bottom: 0, left: 0, ...f }; let far = 0; for (const k in frameR) { far = Math.max(far, Math.abs((n[k] || 0) - frameR[k])); frameR[k] = n[k] || 0; } if (frame < 2) Object.assign(frameNow, frameR);
    if (view === 'tank' && ctx && far > 0.5 && !wideTank()) { if (frame < 2) setCam1(viewSpec(view)); else { cam0.t.copy(camN.t); for (const k of ['yaw', 'pitch', 'w', 'h', 'd', 'fov']) cam0[k] = camN[k]; setCam1(viewSpec(view)); viewT = 0; } }     // the camera glides to the new fit, a pinch zoom stays
  }
  const keepEye = V3(), camT = V3(), fwd = V3(), keepPos = V3(), keepQ = new THREE.Quaternion(), pm = new THREE.Matrix4(); let keepF = '';
  function placeCamera(dt) {
    viewT = Math.min(1, viewT + dt / (cine.on ? cine.glide : 0.7)); const e = viewT < 1 ? viewT * viewT * (3 - 2 * viewT) : 1; if (view === 'close') { follow(dt); setCam1(viewSpec('close')); } else if (viewT >= 1 && view === 'bag' && dt > 0) cam1.t.lerp(viewSpec(view).t, 1 - Math.exp(-1.2 * dt)); macro = damp(macro, view === 'close' ? 1 : 0, 6, dt); soft = damp(soft, view === 'test' ? 1 : 0, 6, dt); aqSet(24, foc.p.x, foc.p.y, foc.p.z, foc.ok && foc.type !== 'cat' && !(foc.type === 'spot' && foc.spot?.w > 7) ? foc.len * 0.6 * macro : 0);
    camN.t.lerpVectors(cam0.t, cam1.t, e); for (const k of ['yaw', 'pitch', 'w', 'h', 'd', 'fov']) camN[k] = lerp(cam0[k], cam1[k], e); for (const k in frameR) frameNow[k] = damp(frameNow[k], frameR[k], 9, dt);
    orb.x = damp(orb.x, orb.tx, 8, dt); orb.y = damp(orb.y, orb.ty, 8, dt); shakeA = damp(shakeA, 0, 3.2, dt);
    const f = frameNow, fw = Math.max(0.2, (viewW - f.left - f.right) / viewW), fh = Math.max(0.2, (viewH - f.top - f.bottom) / viewH), asp = viewW / viewH, tn = Math.tan(camN.fov * PI / 360); const dist = Math.max(camN.h / 2 / (tn * fh), camN.w / 2 / (tn * asp * fw)) / (hand.z = damp(hand.z, hand.tz, 9, dt)) / cine.z + camN.d;
    const idle = calm ? 0 : 1, yaw = camN.yaw + orb.x + cine.yaw + idle * 0.011 * Math.sin(time * 0.21), pitch = clamp(camN.pitch + orb.y + cine.pitch + idle * 0.006 * Math.sin(time * 0.17 + 1), -0.02, handy() ? 1.42 : 1.2);
    fwd.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)); camT.set(camN.t.x + cine.x * Math.cos(yaw), camN.t.y + cine.y, camN.t.z - cine.x * Math.sin(yaw)); camera.position.copy(camT).addScaledVector(fwd, dist); camera.lookAt(camT); if (shakeA > 0.002) { camera.position.y += Math.sin(time * 41) * 0.35 * shakeA; camera.rotation.z += Math.sin(time * 33) * 0.006 * shakeA; }
    camera.fov = camN.fov; camera.aspect = asp; camera.near = Math.max(0.5, dist - 90); camera.far = dist + 420; if (foc.ok && view === 'close') camera.near = lerp(camera.near, Math.max(0.5, dist - lerp(Math.max(4.5, foc.len * 2), foc.len * 0.32 + 0.15, foc.cutK)), e);   // passers-by near the lens vanish; with no free angle the wood in front does too
    camera.updateMatrixWorld(); { const c = shiftC; c[0] = (f.left - f.right) / 2; c[1] = (f.top - f.bottom) / 2; camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); zoomStep(dt, dist, c, tn); camera.zoom = zm.z; camera.setViewOffset(viewW, viewH, -c[0] - zm.x, -c[1] - zm.y, viewW, viewH); }
    aqSet(18, clamp((f.left + (viewW - f.right)) / 2 / viewW), clamp(1 - (f.top + (viewH - f.bottom)) / 2 / viewH)); return dist;
  }
  const shiftC = [0, 0], cine = { on: false, glide: 0.7, yaw: 0, pitch: 0, z: 1, x: 0, y: 0 };      // the screensaver's camera: slow moves on top of any view
  function bind(cam, w, h, screen) { const m = cam.matrixWorld.elements; aqSet(5, m[0], m[4], m[8], m[12]); aqSet(6, m[1], m[5], m[9], m[13]); aqSet(7, m[2], m[6], m[10], m[14]); aqSet(8, m[12], m[13], m[14]); aqSet(11, w, h, exposure, screen); }

  // ============ one frame
  function world(dt) {
    life?.tick(dt); if (T.land) { T.land.lod(macro > 0.25 || zm.z > 2.2, macro > 0.05 || zm.z > 1.3); T.land.tick(dt); if (S.gear.filterOn && (W.fallT = (W.fallT || 0) - dt) < 0) { W.fallT = 0.5; const q = T.land.fall[3]; ripple(q.x + (Math.random() - 0.5) * 1.5, q.z + (Math.random() - 0.5), 0.55); } } T.feeder?.tick(dt); vineTick(dt); if (T.bag.grp.visible) T.bag.tick(time, W.level, dt, camera); siphon.tick(dt, (S.siphon.on && cat !== 'lid') || W.autoSiphon, W.level, W.mulm, solids); solids.live = T.bag.inTank ? [T.bag.solid] : []; if (siphon.active) solids.live.push(siphon.solid); { const b = T.bag.solid, on = T.bag.inTank ? 1 : 0; aqSet(25, b.x, b.z, b.R * on, b.y0 - b.R); }
    if (lidCat()) { catWas = cat; tellCat(); } lidMove(dt); creatures.tick(dt, time); finds(dt); gatherPushers(high ? 24 : 8, siphon);
  }
  const step = (dt) => { time += dt; tray.tick(dt); bench.tick(dt); fx.tick(dt); settle(dt); world(dt); };   // moves the world without drawing (tests)
  shared.mirL.cam.layers.enable(PANE); shared.mirR.cam.layers.enable(PANE + 1); shared.mirT.cam.layers.enable(TOP);
  let catG = null; const nodeEye = new THREE.Vector4(), lookAt0 = new THREE.Vector3(), size = new THREE.Vector2(), clearC = new THREE.Color(), near = createNear(); let mirI = 0, mirFresh = 0, mirT = 0, mirEvery = high ? 1 : 2, mirMs = 16, mirCalm = 0;
  const critters = createCritters(makeRng, { patch, aqShader: (o) => aqShader({ ...o, vs: PLANT_V + o.vs }), OUT, high }); scene.add(critters.grp); let digT = 1;
  function beardAt() { // where black brush algae sit: old anubias leaves, the pipe of the filter, tops of the wood
    const r = makeRng(seed + 311), out = [], add = (p, n, s, g, k) => { if (p.y < W.level - 0.6) out.push({ p: p.clone(), n: n.clone().add(V3((r() - 0.5) * 0.8, (r() - 0.5) * 0.6, (r() - 0.5) * 0.8)).normalize(), s: s * (0.7 + 0.6 * r()), a: r() * TAU, g, k }); };
    if (T && S.gear.filter === 'sponge' && !ctx.land) { const q = T.filter.sponge.perch, tuft = Array.from({ length: 16 }, () => [r() * TAU, lerp(q.y + 0.8, Math.min(q.top, W.level - 0.8), r()), r() * 0.7]); for (let i = 0; i < 230; i++) { const c = tuft[i % 16], a = c[0] + (r() - 0.5) * 1.1, y = c[1] + (r() - 0.5) * 1.1; add(V3(q.x + Math.cos(a) * q.tube, y, q.z + Math.sin(a) * q.tube), V3(Math.cos(a), 0.15, Math.sin(a)), 0.46, c[2] + r() * 0.2, 'pipe'); } }
    if (T) for (const q of T.anubias.tips) if (q.g < S.plants.anubias) { const g = r() * 0.7; for (let i = 0; i < 7; i++) add(tmp.copy(q.p).add(V3((r() - 0.5) * 0.9, (r() - 0.5) * 0.25, (r() - 0.5) * 0.9)), q.n, 0.34, g + r() * 0.2, 'leaf'); }
    if (ctx.wood) { const w = ctx.wood.samples, mid = []; for (let i = 0; i < 400 && mid.length < 11; i++) { const s = w[Math.floor(r() * w.length)]; if (s.n.y > 0.1 && s.p.y > ctx.groundAt(s.p.x, s.p.z) + 1 && mid.every((q) => q.p.distanceTo(s.p) > 3)) mid.push({ p: s.p, g: r() * 0.7, R: 0.5 + 0.8 * r(), n: 0 }); } for (let i = 0; i < 9000; i++) { const s = w[Math.floor(r() * w.length)], q = mid.find((q) => q.n < 40 && s.p.distanceTo(q.p) < q.R); if (q) { q.n++; add(s.p, s.n, 0.40, q.g + 0.25 * r(), 'wood'); } } }
    return out;
  }
  function finds(dt) { // small life, growths on shrimp, dust under catfish
    const f = S.finds || {}, _b = f.beard && (f.beardAt = beardAt), need = f.scuta || f.vorti || f.ellob, list = need && creatures.focusInfo ? S.shrimp.filter((s) => s.mm > 9 && s.state !== 'dead').slice(0, 60).map((s) => { const q = creatures.focusInfo(s.id, 'shrimp'); return q && { ...q, id: s.id }; }).filter(Boolean) : null;
    if (list && foc.type === 'shrimp') list.pick = foc.id; const fl = f.ich && creatures.focusInfo ? S.fish.filter((s) => s.state === 'ok').map((s) => ({ ...creatures.focusInfo(s.id, 'fish'), id: s.id, kind: s.kind })).filter((q) => q.centre) : null;
    critters.tick(dt, ctx, f, Math.max(4, W.level), list, fl);
    if ((digT -= dt) < 0 && S.tank.soil !== 'none' && creatures.focusInfo) { digT = 0.35; for (const x of S.fish) if (x.kind === 'cory' && x.state === 'ok' && Math.random() < 0.22) { const q = creatures.focusInfo(x.id, 'fish'); if (q && q.centre.y - ctx.soilAt(q.centre.x, q.centre.z) < q.len * 0.42) critters.puff(tmp.copy(q.centre).addScaledVector(q.fwd, q.len * 0.46).setY(ctx.soilAt(q.centre.x, q.centre.z) + 0.1), 0.35 + 0.65 * clamp(S.growth.mulm)); } }
  }
  function tick(dt = 0.016) {
    dt = clamp(dt || 0, 0, 0.1); if (!ctx) update({}); if (!view) goView('tank', true); time += dt; frame++;
    bench.tick(dt); tray.tick(dt); fx.tick(dt); settle(dt); world(dt);
    draw(dt);
  }
  const freeRect = () => ({ x: AQ[72], y: AQ[73], w: Math.max(0.2, (viewW - frameNow.left - frameNow.right) / viewW), h: Math.max(0.2, (viewH - frameNow.top - frameNow.bottom) / viewH) });
  function drawVial() { if (!vial.mesh.visible) return; renderer.autoClear = false; renderer.render(vial.scene, dblur.cam); renderer.autoClear = true; }
  TXL.fresh = () => { roomDirty = true; };
  let shKey = null, shStill = NaN, shBase = null, shOld = 0;
  const shCol = new THREE.Color();
  function turnShade() { SHADE.fresh = false; const rt = SHADE.next; SHADE.next = SHADE.rt; SHADE.rt = rt; renderer.properties.get(SHADE.tex).__webglTexture = renderer.properties.get(rt.texture).__webglTexture; }
  const shCopy = (() => { const scene = new THREE.Scene(), material = new THREE.ShaderMaterial({ depthFunc: THREE.AlwaysDepth, toneMapped: false, uniforms: { t: { value: null } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'uniform sampler2D t; void main(){ vec4 h = texelFetch(t, ivec2(gl_FragCoord.xy), 0); gl_FragColor = h; gl_FragDepth = h.a > 0. ? 1. - h.r : 1.; }' }), m = new THREE.Mesh(fullTri(), material); m.frustumCulled = false; m.layers.enableAll(); scene.add(m); return { scene, material }; })();
  function castShade() {                                    // the lamp's view of the tank: one small depth picture
    const c = SHADE.cam, H = ctx.H + 2, sx = 0.16, sz = 0.30, X = ctx.hL + 1 + H * sx / 2, Z = ctx.hW + 1 + H * sz / 2; aqSet(26, sx, sz, W.lamp > 0.02 ? 0.86 : 0, H);
    c.projectionMatrix.set(1 / X, sx / X, 0, -H * sx / 2 / X, 0, -sz / Z, -1 / Z, H * sz / 2 / Z, 0, -2 / H, 0, 1, 0, 0, 0, 1); c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); c.matrixWorld.identity(); c.matrixWorldInverse.identity();
    const keep8 = [AQ[32], AQ[33], AQ[34]]; bind(c, 512, 512, -1); aqSet(8, 0, ctx.H + 40, 26); const q = AQ[96 + 3]; AQ[99] = 0; const mossN = T.moss.mesh.count; T.moss.mesh.count = Math.min(mossN, 700);
    // stones, wood and equipment stand still: they are drawn into a picture of their own, and only again after a change. Plants sway: they are added on a
    // copy of it
    let sum = H * 7 + ctx.id * 3.1; for (let i = 48; i < 56; i++) sum += Math.round(AQ[i] * 150) * (i - 40);      // growth and health move slowly
    const still = [], sway = []; tankG.traverse((o) => { if (!o.isMesh) return; o.layers.disable(3); if (!casts(o)) return; if (SWAYS.has(idOf(o))) { sway.push(o); return; } still.push(o); let v = 1; for (let u = o; u && u !== tankG; u = u.parent) v &= u.visible ? 1 : 0; const e = o.matrixWorld.elements; sum += v * (o.id * 0.37 + o.geometry.id * 1.7 + (o.count || 1) * 0.011 + e[12] * 3.3 + e[13] * 5.1 + e[14] * 7.7 + e[0] * 11.3 + e[2] * 13.1 + e[5] * 17.9 + Math.min(o.geometry.drawRange.count, 1e7) * 1e-4); });
    const ca = renderer.getClearAlpha(), ac = renderer.autoClear, P = renderer.properties, base = SHADE.base, rt = SHADE.next; renderer.getClearColor(shCol); renderer.setClearColor(0x000000, 0);
    if (Math.abs(sum - shStill) > 1e-3 || shBase !== shadeKey || ++shOld > 60 || !P.get(base).__webglFramebuffer) { shStill = sum; shBase = shadeKey; shOld = 0; for (const o of still) o.layers.enable(3); renderer.setRenderTarget(base); renderer.clear(); renderer.render(scene, c); for (const o of still) o.layers.disable(3); }
    // the copy brings its depth along, worked out from the height: a depth buffer that is copied by the chip itself comes out empty on Apple chips
    shCopy.material.uniforms.t.value = base.texture; renderer.setRenderTarget(rt); renderer.autoClear = false; renderer.render(shCopy.scene, c); renderer.autoClear = ac;
    if (sway.length) { for (const o of sway) o.layers.enable(3); renderer.autoClear = false; renderer.render(scene, c); renderer.autoClear = ac; for (const o of sway) o.layers.disable(3); }
    renderer.setRenderTarget(null); SHADE.fresh = true; if (!P.get(SHADE.tex).__webglTexture) turnShade(); renderer.setClearColor(shCol, ca); T.moss.mesh.count = mossN; AQ[99] = q; AQ[32] = keep8[0]; AQ[33] = keep8[1]; AQ[34] = keep8[2];
  }
  const SWAYS = new Set(['moss', 'stems', 'floats', 'anubias', 'vine']), idOf = (o) => { let u = o; while (u && u !== tankG) { if (u.userData.id) return u.userData.id; u = u.parent; } return ''; };
  const CASTS = new Set(['wood', 'stone', 'cave', 'decor', 'plant', 'leaf', 'filter', 'heater']);
  const casts = (o) => { let u = o, t = null; while (u && u !== tankG) { t ||= u.userData.type; u = u.parent; } return CASTS.has(t) && !(o.material.transparent && !o.material.depthWrite); };
  const camKey = () => `${camera.fov.toFixed(3)},${camera.zoom.toFixed(3)},${camera.view.offsetX.toFixed(1)},${camera.view.offsetY.toFixed(1)}`;
  const lastPos = V3(), mirF = new THREE.Frustum(), mirB = new THREE.Box3(); let trayHid = null;
  const topSeen = () => { mirF.setFromProjectionMatrix(pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); mirB.min.set(-ctx.hL, W.level - 0.6, -ctx.hW); mirB.max.set(ctx.hL, W.level + 0.6, ctx.hW); return mirF.intersectsBox(mirB); };      // no work for a surface that is out of the frame
  // every pass of a frame shows the same world: places of things are worked out once, not again for each mirror, shade and main picture
  function draw(dt) { const dist = placeCamera(dt); try { passes(dt, dist); } finally { scene.matrixWorldAutoUpdate = true; } }
  function passes(dt, dist) {
    if (T.soil?.userData.macro && foc.q) T.soil.userData.macro(foc.q.x, foc.q.z, macro > 0.3 && foc.ln < 9); W.lampZ = damp(W.lampZ, view === 'surface' ? -ctx.hW * 0.66 : 0, dt > 0.09 ? 40 : 7, dt); T.top.lamp.position.z = W.lampZ; T.top.lamp.rotation.z = shakeA > 0.01 ? Math.sin(time * 9) * 0.012 * shakeA : 0; life?.show(); renderer.getDrawingBufferSize(size); shared.uPx.value = size.y / Math.tan(camera.fov * PI / 360) / 2 * camera.zoom; scene.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false; { let q = AQ[102] > 0 ? 8 : 0; const a = PUSH.now; for (let i = 3; i < a.length && a[i] > 0; i += 4) if (a[i] > q) q = a[i]; if (!T.solid) { T.solid = []; tankG.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && (o.material === shared.kit || o.material === shared.rubber) && o.geometry.index?.count > 2400) T.solid.push(o); }); } near.run(T, ctx, camera, W.level, q, (catG?.parent?.parent ? catG : (catG = creatureG.getObjectByName('cat'))), shared.uPx.value, macro > 0.3 ? dist : zm.z > 2 ? zm.focus : 0, macro > 0.3 ? (foc.ok ? foc.len * 0.42 : 5) + 3 : 11); } renderer.info.reset();
    // corners read the shade and the stems of the frame before, see NODES
    if (SHADE.fresh) turnShade();
    const eye = camera.position, jump = (eye.x - nodeEye.x) ** 2 + (eye.y - nodeEye.y) ** 2 + (eye.z - nodeEye.z) ** 2 > 4 || dt > 0.09;
    const stemsOn = T.stems && S.plants.stems > 0.005, mossOn = T.moss && S.plants.moss > 0.005;
    if ((stemsOn || mossOn) && tankG.visible) { bind(camera, size.x, size.y, 1);
      { const { directionalLights: { value: D }, hemisphereLights: { value: [Q] }, envMapIntensity: q } = NODES.lit; [lampL, sunL].forEach((l, i) => { D[i].direction.setFromMatrixPosition(l.matrixWorld).sub(lookAt0.setFromMatrixPosition(l.target.matrixWorld)).normalize(); D[i].color.copy(l.color).multiplyScalar(l.visible ? l.intensity : 0); }); Q.direction.setFromMatrixPosition(hemi.matrixWorld).normalize(); Q.skyColor.copy(hemi.color).multiplyScalar(hemi.intensity); Q.groundColor.copy(hemi.groundColor).multiplyScalar(hemi.intensity); q.value = scene.environmentIntensity; }
      const has = (stemsOn ? 1 : 0) + (mossOn ? 2 : 0); paintNodes(renderer, camera, jump || nodeEye.w !== has, stemsOn, mossOn); nodeEye.w = has; } else nodeEye.w = 0; nodeEye.x = eye.x; nodeEye.y = eye.y; nodeEye.z = eye.z;
    // room backdrop, only when needed
    const moved = keepPos.distanceToSquared(camera.position) > 0.0009 || Math.abs(keepQ.dot(camera.quaternion)) < 0.9999999 || keepF !== camKey();
    let drewRoom = false; if (roomDirty || (moved && (macro < 0.5 || frame % 6 === 0))) { drewRoom = true; bind(camera, blur.a.width, blur.a.height, 0); blur.run(renderer, roomScene, camera, dist); keepPos.copy(camera.position); keepQ.copy(camera.quaternion); keepF = camKey(); roomDirty = false; }
    { const tr = view === 'tray', away = tr || (view === 'bucket' || view === 'stir') && viewT > 0.9; if (tankG.visible === away) { tankG.visible = !away; } if (!!trayHid !== tr) { if (tr) { trayHid = scene.children.filter((o) => o.visible && !o.isLight && o !== tray.group && o !== tankG); for (const o of trayHid) o.visible = false; } else { for (const o of trayHid) o.visible = true; trayHid = null; } } if (tr) for (const o of trayHid) o.visible = false; }    // looking down into the bucket: the grains must not shine past the chest
    // side panes: every frame, two of them take turns; slower when the device is short of time or the tank is dark. The surface from below: a few times a second
    if (dt > 0) { mirMs += (Math.min(dt, 0.05) * 1000 - mirMs) * 0.03; if (mirMs > 23 && mirEvery < 4) { mirEvery++; mirMs = 17; mirCalm = 0; } else if (mirMs < 17.6 && mirEvery > (high ? 1 : 2) && ++mirCalm > 300) { mirEvery--; mirCalm = 0; } }
    if (view !== 'bucket' && view !== 'tray') {
      const first = mirFresh < 1 || jump, moving = lastPos.distanceToSquared(camera.position) > 0.0004, dark = W.lamp < 0.05 && AQ[71] < 0.3, every = Math.max(mirEvery, dark && !moving ? 6 : 1); lastPos.copy(camera.position); mirI++; mirT--;
      const list = []; if (first || mirI % every === 0) { const l = [shared.mirL, shared.mirR].filter((m) => m.seen(camera, size.x, size.y)), t = mirI / every | 0, slow = !moving && l.every((m) => m.thin); if (first) list.push(...l); else if (l.length && !(slow && t % 2)) list.push(l[(slow ? t >> 1 : t) % l.length]); }      // panes seen as narrow strips by a camera at rest: half as often
      if (first || (mirT <= 0 && topSeen())) { mirT = moving ? 2 * every : 5 * every; shared.mirT.set(0, Math.max(0.5, W.level), 0, 0, -1, 0, ctx.L, ctx.W); if (shared.mirT.aim(camera.position)) list.push(shared.mirT); }
      if (list.length) {
        const mossN = T.moss.mesh.count, anN = T.anubias.mesh.count; mirFresh++; clearC.setRGB(AQ[12] * 0.03, AQ[13] * 0.04, AQ[14] * 0.045); T.top.grp.visible = blur.back.visible = false; T.moss.mesh.count = Math.ceil(mossN * (high ? 0.6 : 0.3));
        for (const m of list) { if (m !== shared.mirT && !m.aim(camera, size.x, size.y)) continue; creatureG.visible = m !== shared.mirT; near.mirror(m === shared.mirL ? 0 : m === shared.mirR ? 1 : 2, m.cam); bind(m.cam, m.w && m.lim ? m.w : m.rt.width, m.h && m.lim ? m.h : m.rt.height, 0); renderer.setRenderTarget(m.rt); renderer.setClearColor(clearC, 1); renderer.clear(); renderer.render(scene, m.cam); }
        renderer.setRenderTarget(null); T.top.grp.visible = creatureG.visible = blur.back.visible = true; T.moss.mesh.count = mossN; T.anubias.mesh.count = anN;
      }
    }
    if (view !== 'bucket' && view !== 'stir' && view !== 'tray' && (shadeKey !== shKey || (frame % 8 === 0 && W.lamp > 0.05))) { shKey = shadeKey; castShade(); }
    const zb = smooth(1.4, 6, zm.z) * 0.30 * (1 - macro), lensOn = (macro > 0.02 || zb > 0.02 || soft > 0.02) && lensMode >= 0; bind(camera, size.x, size.y, lensOn ? 2 + (lens?.half || 0) : 1); T.water.surface.renderOrder = camera.position.y < W.level ? 2 : 10; T.water.surface.visible = W.level > 0.3; T.water.shafts.visible = T.water.particles.visible = W.level > 1;
    vial.u.tBg.value = lensOn && lens ? lens.low.texture : shared.tRoom.value; vial.tick(dt, W.vialShow || (view === 'test' && S.vial.on), freeRect(), viewW, viewH); if (!lensOn) { if (blur.back.visible) blur.grade(renderer); direct.draw(renderer, scene, camera, size.x, size.y); drawVial(); return; }
    { const rich = globalThis.AQ_RICH ?? !!T.land; if (lens && lens.rich !== rich) { lens.dispose(); lens = null; } if (!lens) lens = new MacroLens(renderer, dblur, lensMode, rich); } lens.size(size.x, size.y); if (probe) { probe.onBeforeRender(renderer, scene, camera); creatureG.updateMatrixWorld(); }   // creatures read the lens from this call
    const blurBy = soft > 0.02 && soft > macro ? [20, soft * 0.85, 0] : zb > 0.02 && macro < 0.5 ? [zm.focus, zb, lerp(9, 3, zb * 3.3)] : [dist, macro * (foc.ok ? 1 : 0.4), foc.ok ? foc.len * 0.42 : 5];
    renderer.setRenderTarget(lens.hdr); renderer.render(scene, camera); lens.finish(renderer, camera, ...blurBy); aqSet(11, size.x, size.y, exposure, 1); renderer.render(lens.scene, dblur.cam); vial.u.tBg.value = lens.low.texture; drawVial();
    if (!lensOk) {   // some phones cannot resolve this target and give a black frame: try without MSAA, then without the lens
      const gl = renderer.getContext(), px = new Uint8Array(4); let sum = 0; for (const [a, b] of [[0.5, 0.5], [0.3, 0.6], [0.7, 0.6], [0.4, 0.3], [0.6, 0.35]]) { gl.readPixels(Math.floor(size.x * a), Math.floor(size.y * b), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); sum += px[0] + px[1] + px[2]; }
      if (sum > 0) lensOk = true; else { lens.dispose(); lens = null; lensMode = lensMode > 0 ? 0 : -1; }
    }
  }

  // ============ queries
  function perches() {
    if (!ctx) return []; const r = makeRng(seed + 99), out = [], { hL, hW } = ctx, lv = W.pouring ? AQ[2] : W.levelTarget || W.level, add = (pos, normal, kind) => { if (ctx.land && kind === 'glass' && pos.y < ctx.land.h(pos.x, pos.z) + 1) return; if (pos.y < Math.max(lv - 0.5, 1.5) && Math.abs(pos.x) < hL - 0.4 && Math.abs(pos.z) < hW - 0.4) out.push({ pos, normal, kind }); }, e = 0.4;
    for (let i = 0; i < 62; i++) { const x = r.range(-0.93, 0.93) * hL, z = lerp(-0.5, 0.94, Math.pow(r(), 0.7)) * hW, y = ctx.groundAt(x, z), n = V3(ctx.groundAt(x - e, z) - ctx.groundAt(x + e, z), 2 * e, ctx.groundAt(x, z - e) - ctx.groundAt(x, z + e)).normalize(); if (n.y > 0.45) add(V3(x, y, z), n, y > ctx.soilAt(x, z) + 0.15 ? 'stone' : 'soil'); }
    const some = (list, n, f, kind) => { let g = 0, c = 0; while (list.length && c < n && g++ < n * 40) { const s = list[Math.floor(r() * list.length)]; if (!f(s)) continue; add(s.p.clone(), s.n.clone(), kind); c++; } };
    if (ctx.wood) some(ctx.wood.samples, 36, (s) => s.n.y > 0.5 && s.R > 0.35 && s.p.y > ctx.groundAt(s.p.x, s.p.z) + 0.4, 'wood'); some(ctx.stonePts, 12, (s) => s.n.y > 0.55 && !s.k, 'stone'); if (ctx.decor) for (const p of ctx.decor.parts) some(p.pts, clamp(Math.round(p.area / 28), 2, 12), (s) => s.n.y > 0.55, p.D.wood ? 'wood' : 'stone'); if (T) { some(T.moss.tips, 20, (s) => s.g < S.plants.moss && s.p.z > -2, 'moss'); some(T.anubias.tips, 8, (s) => s.g < S.plants.anubias, 'leaf'); }
    for (let i = 0; i < 8; i++) { const s = i < 5 ? 0 : i < 7 ? 1 : -1, y = r.range(0.2, 0.85) * Math.max(lv, 4); if (s === 0) add(V3(r.range(-0.85, 0.85) * hL, y, hW - 0.45), V3(0, 0, -1), 'glass'); else add(V3(s * (hL - 0.45), y, r.range(-0.6, 0.8) * hW), V3(-s, 0, 0), 'glass'); }
    if (T?.vine && S.gear.vine) for (const q of T.vine.seats(S.gear.vine.rt, r)) add(q.p, q.n, 'moss'); if (S.gear.filter === 'sponge') { const q = T.filter.sponge.perch; for (let i = 0; i < 6; i++) { const a = r() * TAU, up = i < 3; add(V3(q.x + Math.cos(a) * q.r * (up ? 0.6 : 1), up ? q.y : q.y - r.range(1, 4), q.z + Math.sin(a) * q.r * (up ? 0.6 : 1)), up ? V3(0, 1, 0) : V3(Math.cos(a), 0, Math.sin(a)), 'sponge'); } } return out;
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), tmp = V3(), eyeV = V3(); ray.layers.enableAll();
  const aimRay = (clientX, clientY) => { const b = canvas.getBoundingClientRect(); ndc.set((clientX - b.left) / b.width * 2 - 1, 1 - (clientY - b.top) / b.height * 2); ray.setFromCamera(ndc, camera); };
  // an animal under the finger; what is hidden behind wood, stones or soil does not count
  function animalAt() {
    const list = ray.intersectObjects(life ? [...creatures.pickables(), ...life.pickables()] : creatures.pickables(), true); if (!list.length) return null; const wall = march(ray.ray.origin, ray.ray.direction) + 0.6;
    for (const c of list) { let o = c.object; while (o && !o.userData.type && o.parent) o = o.parent; const u = o.userData; if (u.type !== 'cat' && c.distance > wall) continue; return { type: u.type || null, id: u.idOf && c.instanceId != null ? u.idOf(c.instanceId) : u.id ?? null, point: c.point, d: c.distance }; } return null;
  }
  // exact hit first; a fingertip is wider than a shrimp, so a near miss (up to 18 px) counts too, unless the finger is on a device
  function pick(clientX, clientY) {
    const none = { type: null, id: null, point: null }; if (!ctx) return none; aimRay(clientX, clientY); let c = animalAt(); if (c) return { type: c.type, id: c.id, point: c.point }; const o = thingAt(none); if (o.type === 'heater' || o.type === 'filter' || o.type === 'lid' || o.type === 'feeder' || o.type === null) return o;
    for (const rad of [8, 18]) { let best = null; for (let i = 0; i < 8; i++) { aimRay(clientX + Math.cos(i * PI / 4) * rad, clientY + Math.sin(i * PI / 4) * rad); c = animalAt(); if (c && c.type !== 'cat' && (!best || c.d < best.d)) best = c; } if (best) return { type: best.type, id: best.id, point: best.point }; } return o;
  }
  function thingAt(none) {
    const near = (list, g, rad) => { let best = null, bd = 1e9; for (const t of list) if (t.g < g) { const d = ray.ray.distanceSqToPoint(t.p); if (d < rad * rad) { const q = tmp.copy(t.p).sub(ray.ray.origin).dot(ray.ray.direction); if (q < bd) { bd = q; best = t; } } } return best && { d: bd, p: best.p.clone() }; }, hits = [];
    const see = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; }, objs = []; tankG.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && ['heater', 'filter', 'lid', 'feeder', 'vine', 'wood', 'stone', 'cave', 'decor', 'soil', 'thermometer'].includes(o.userData.type) && see(o)) objs.push(o); });
    for (const h of ray.intersectObjects(objs, false)) hits.push({ d: h.distance, type: h.object.userData.type, id: null, p: h.point }); const m = near(T.moss.tips, S.plants.moss, 0.9), a = near(T.anubias.tips, S.plants.anubias, 1.3); if (m) hits.push({ d: m.d - 0.5, type: 'plant', id: 'moss', p: m.p }); if (a) hits.push({ d: a.d - 0.5, type: 'plant', id: 'anubias', p: a.p });
    if (S.plants.stems > 0.01) for (const s of T.stems.pts) { const o = ray.ray, t = (s.z - o.origin.z) / o.direction.z, x = o.origin.x + o.direction.x * t, y = o.origin.y + o.direction.y * t; if (Math.abs(x - s.x) < 1.2 && y > s.y && y < Math.min(W.level, s.y + s.h * S.plants.stems)) { hits.push({ d: t, type: 'plant', id: 'stems', p: V3(x, y, s.z) }); break; } }
    if (S.plants.floats > 0.05) { const t = (W.level - ray.ray.origin.y) / ray.ray.direction.y; if (t > 0) { const p = ray.ray.at(t, V3()); if (T.floats.ros.some((o) => o.g < S.plants.floats && Math.hypot(o.x - p.x, o.z - p.z) < 1.7 * o.s)) hits.push({ d: t, type: 'plant', id: 'floats', p }); } }
    const front = (ctx.hW - ray.ray.origin.z) / ray.ray.direction.z, fp = ray.ray.at(front, V3()), inFront = Math.abs(fp.x) < ctx.hL && fp.y > 0 && fp.y < ctx.H; hits.sort((p, q) => p.d - q.d); const h = hits.find((o) => o.type !== 'soil'); if (h) return { type: h.type === 'stone' || h.type === 'cave' || h.type === 'decor' ? 'wood' : h.type, id: h.type === 'stone' || h.type === 'cave' || h.type === 'decor' ? h.type : h.id, point: h.p }; return inFront ? { type: 'glass', id: null, point: fp } : none;
  }

  // ---- siphon in the hand, and points on the water
  const waiting = [], sp = V3(), eyeP = V3();
  function siphonFree(x, z) {                               // keeps the bell inside the panes and out of wood and stones
    const m = siphon.BR + 0.5; sp.set(clamp(x, -ctx.hL + m, ctx.hL - m), 0, clamp(z, -ctx.hW + m, ctx.hW - m)); const live = solids.live; solids.live = []; solids.skipLitter = true;                             // dry leaves are light: the bell may lift them
    for (let i = 0; i < 6; i++) { let low = 9; for (const h of [1.2, 4, 8]) { const y = ctx.soilAt(sp.x, sp.z) + h, d = solids.dist(sp.x, y, sp.z, eyeV) - siphon.BR - 0.1; if (d < low) { low = d; tmp.copy(eyeV); } } if (low >= 0) break; const l = Math.hypot(tmp.x, tmp.z) || 1; sp.x = clamp(sp.x - tmp.x / l * low, -ctx.hL + m, ctx.hL - m); sp.z = clamp(sp.z - tmp.z / l * low, -ctx.hW + m, ctx.hW - m); }
    solids.live = live; solids.skipLitter = false; return sp;
  }
  function siphonAt(clientX, clientY, sucking = false) {
    if (!ctx) return { x: 0, z: 0, inside: false, near: [] }; aimRay(clientX, clientY); const o = eyeP.copy(ray.ray.origin), d = ray.ray.direction, { hL, hW } = ctx, SL = 1.5; let inside = false;
    // a fingertip may miss the gravel by 1.5 cm at the sides, under its lower edge or above the back line: the bell still goes to the nearest soil
    let t = Math.max(0, (o.z - hW) / Math.max(-d.z, 1e-3)); stp.copy(o).addScaledVector(d, t); const ex = Math.abs(stp.x) - hL; if (ex > 0 && ex <= SL) o.x -= Math.sign(stp.x) * (ex + 0.05); const under = stp.y < 0 && t > 0; if (under) inside = stp.y >= -SL - GT && Math.abs(stp.x) <= hL + SL;
    for (let i = 0; i < 200 && !inside && !under; i++) { stp.copy(o).addScaledVector(d, t); if (stp.z < -hW || Math.abs(stp.x) > hL + SL) { stp.z = Math.max(stp.z, -hW); inside = Math.abs(stp.x) <= hL + SL && stp.y - ctx.soilAt(clamp(stp.x, -hL, hL), stp.z) <= SL; break; } const h = stp.y - ctx.soilAt(clamp(stp.x, -hL, hL), stp.z); if (h < 0.05) { inside = true; break; } t += Math.max(h * 0.5, 0.1); }
    const p = siphonFree(stp.x, stp.z), x = p.x, z = p.z; siphon.moveTo(x, z, !!sucking && inside);
    const near = [], all = creatures._debug?.colony?.all, y = ctx.soilAt(x, z); if (all) { for (const a of all) if (a.state !== 'dead' && Math.hypot(a.pos.x - x, a.pos.y - y, a.pos.z - z) < 2.5 + siphon.BR) near.push(a.id); } else for (const a of S.shrimp) { const q = creatures.focusPoint(a.id); if (q && Math.hypot(q.x - x, q.y - y, q.z - z) < 2.5 + siphon.BR) near.push(a.id); } return { x, z, inside, near };
  }
  function waterPoint(clientX, clientY) { aimRay(clientX, clientY); const t = march(ray.ray.origin, ray.ray.direction), p = ray.ray.at(Math.max(0, t < Infinity ? t : march.exit > 0 ? march.exit : 80), V3()); p.x = clamp(p.x, -ctx.hL + 1, ctx.hL - 1); p.z = clamp(p.z, -ctx.hW + 1, ctx.hW - 1.2); return p; }

  const ripple = (x, z, a) => { aqSet(20 + rippleI, x, z, time % 3600, a); rippleI = (rippleI + 1) % 4; };
  const fx = buildEffects({ feeder: () => (T.feeder?.grp.visible ? T.feeder : null), ctx: () => ctx, group: fxG, shared, W, ripple, startle: (p, r) => creatures?.startle?.(p, r), feedAt: (x, z, g) => (creatures?.feedAt ? (creatures.feedAt(x, z, g), true) : false), shake: (a) => { shakeA = calm ? 0.25 * a : a; }, time: () => time, work: () => { W.work++; if (lidCat()) { catWas = cat; tellCat(); } return () => { W.work--; }; }, lidOff: () => { W.lidLift++; return () => { W.lidLift--; }; }, catGone: () => until(() => cat !== 'lid' && time >= W.catLeft, 1), lidBack: () => until(() => !S.tank.lid || lidWanted() || W.lidO < 0.01, 1), vial: () => vial, siphon: () => siphon, siphonFree, solid: solids.fn, waterPoint, camera: () => camera, free: freeRect });

  // cheap: same numbers do nothing, a new pixel ratio only resizes the canvas; the picture is redrawn at once so it never blinks
  function resize(w, h, dpr = 1) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); const p = Math.min(dpr, 2), same = w === viewW && h === viewH && pr; if (same && p === pr) return; pr = p; viewW = w; viewH = h; renderer.setDrawingBufferSize(w, h, p);
    if (!same) { const k = Math.min(1, 700 / Math.max(w, h)) * (high ? 1 : 0.7); blur.size(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))); roomDirty = true; if (view) setCam1(viewSpec(view)); }
    if (view && ctx && frame > 0) draw(0);
  }
  function dispose() { near.dispose(); life?.dispose(); tray.dispose(); bench.dispose(); fx.clear(); if (creatures) creatures.dispose(); for (const s of [scene, roomScene]) { disposeTree(s); s.clear(); } bucket.dispose(); blur.dispose(); if (lens) lens.dispose(); direct.dispose(); dblur.dispose(); vial.dispose(); CLEAN.tex.dispose(); env.dispose(); envC.dispose(); for (const k of ['mirL', 'mirR', 'mirT', 'dot', 'scrTex']) shared[k].dispose(); for (const k of ['kit', 'rubber', 'kitRoom', 'clear', 'hose', 'drop']) shared[k].dispose(); LG.tex.dispose(); texNoise.dispose(); texSlope.dispose(); texCaustic.dispose(); renderer.dispose(); }

  return {
    tray, cine, sights, gaze, lens: () => ({ view, ok: foc.ok, id: foc.id, type: foc.type, hidden: foc.cutK > 0.6, len: foc.len }), get land() { return T?.land || null; }, landHit: (cx, cy) => { aimRay(cx, cy); return T?.land?.hit(ray) || null; },
    mindOf: (id, type) => (type === 'crab' ? life?.mindOf(id) : creatures.mindOf?.(id, type)), get life() { return life; },
    startle: (p, r) => creatures?.startle?.(p, r),
    three: { scene, camera, renderer }, debug: { near, SHADE, NODES, look(p, w, pitch = 0.2, yaw = -0.4) { foc.id = 'look' + w + p.x; foc.type = 'spot'; foc.spot = { p, w, pitch, yaw }; foc.staged = null; foc.ok = false; goView('close', true); }, shared, AQ, W, step, soft: softF, PUSH, creatures: () => creatures, frame: () => ({ view, ...frameNow, fov: camera.fov, pitch: camN.pitch, foc, zm }), march, S: () => S }, update, setView(name, instant) { if (!ctx) update({}); if (name !== 'close') release(); goView(name, instant); }, focus, arrange, bench: benchApi, zoomBy, panBy, zoom: () => (view === 'close' ? foc.z : zm.to.z), stir: (a) => { W.stir = clamp(W.stir + a, 0, 3); }, zoomReset: () => zoomReset(false), setFrame, effect: (n, p) => { if (!ctx) update({}); return fx.run(n, p); },
    groundAt: (x, z) => (ctx ? ctx.groundAt(x, z) : 0), perches, sdf: solids.fn, soft: softF.fn, pushers: PUSH.in, pick, siphonAt, orbit(dx, dy) { orb.tx = clamp(orb.tx - dx * 0.0045, -0.436, 0.436); orb.ty = clamp(orb.ty + dy * 0.003, -0.12, 0.35); }, handOrbit, handZoom, handy, tick, resize, dispose,
  };
}
