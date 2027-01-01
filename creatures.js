// creatures.js: everything alive in the tank (and the cat next to it).
//
//   shrimp   one parametric body (carapace, six plates, tail fan, limbs) at three levels of detail,
//            drawn with InstancedMesh; legs, swimmerets, antennae and tail flex are solved in the vertex shader
//   shells   the same shrimp geometry with a "ghost" flag
//   snails   spiral shells grown along a logarithmic curve
//   fish     lofted bodies with thin fins, swimming wave in the vertex shader
//   cat      a smooth-union distance field meshed once, then covered with fur shells
//
// Units: 1 = 1 cm. +Y up. Creature-local axes: +X forward, +Y up (away from the surface), +Z right.
// All lighting comes from the three.js lights of the scene, so blackout, flicker and day/night just work.

import * as THREE from 'three';
import { nature, newMind, feel, choose, sayShrimp, sayFish, saySnail, fishNeeds, snailNeeds, needs, natureText } from './mind.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Small fast seeded random generator (mulberry32).
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stable 0..1 number from an id (string or number) and a salt.
function hashId(id, salt = 0) {
  const s = String(id);
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// Smooth curve through sorted [x, y] stations (monotone-ish Catmull-Rom), returns a function.
function curve(points) {
  const n = points.length;
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const p1 = points[i], p2 = points[i + 1];
    const p0 = points[Math.max(0, i - 1)], p3 = points[Math.min(n - 1, i + 2)];
    const h = p2[0] - p1[0], t = (x - p1[0]) / h;
    const m1 = i === 0 ? (p2[1] - p1[1]) : (p2[1] - p0[1]) / (p2[0] - p0[0]) * h;
    const m2 = i === n - 2 ? (p2[1] - p1[1]) : (p3[1] - p1[1]) / (p3[0] - p1[0]) * h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

/* ------------------------------------------------------------------ noise */

// One tileable RGBA noise map feeds every creature:
//   r  soft clouds (4 octaves)   g  round specks   b  fine grain   a  long streaks
function makeNoiseTexture(rand) {
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const lattice = (size) => { const g = new Float32Array(size * size); for (let i = 0; i < g.length; i++) g[i] = rand(); return g; };
  const sample = (g, sx, sy, u, v) => {
    const x = u * sx, y = v * sy, x0 = Math.floor(x), y0 = Math.floor(y);
    let fx = x - x0, fy = y - y0; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const X0 = x0 % sx, X1 = (x0 + 1) % sx, Y0 = y0 % sy, Y1 = (y0 + 1) % sy, w = Math.max(sx, sy);
    return lerp(lerp(g[Y0 * w + X0], g[Y0 * w + X1], fx), lerp(g[Y1 * w + X0], g[Y1 * w + X1], fx), fy);
  };
  const o1 = lattice(4), o2 = lattice(8), o3 = lattice(16), o4 = lattice(32), f1 = lattice(64), f2 = lattice(128), st = lattice(64);
  // specks: one jittered dot per cell
  const C = 24, dots = [];
  for (let i = 0; i < C * C; i++) dots.push([rand(), rand(), 0.18 + 0.3 * rand() * rand()]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = (y * N + x) * 4;
    const clouds = 0.5 * sample(o1, 4, 4, u, v) + 0.27 * sample(o2, 8, 8, u, v) + 0.15 * sample(o3, 16, 16, u, v) + 0.08 * sample(o4, 32, 32, u, v);
    let speck = 0;
    const cx = Math.floor(u * C), cy = Math.floor(v * C);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const d = dots[((cy + j + C) % C) * C + ((cx + i + C) % C)];
      const dx = u * C - (cx + i + d[0]), dy = v * C - (cy + j + d[1]);
      speck = Math.max(speck, 1 - smooth(d[2] * 0.55, d[2], Math.sqrt(dx * dx + dy * dy)));
    }
    const grain = 0.55 * sample(f2, 128, 128, u, v) + 0.45 * sample(f1, 64, 64, u, v);
    const streak = 0.6 * sample(st, 8, 64, u, v) + 0.4 * sample(f1, 16, 64, u, v);
    data[k] = clamp((clouds - 0.2) / 0.6, 0, 1) * 255; data[k + 1] = speck * 255; data[k + 2] = grain * 255; data[k + 3] = streak * 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------- geometry builder */

// Collects vertices with one extra vec4 `aPart` (meaning depends on the creature) and an index.
class Builder {
  constructor() { this.p = []; this.n = []; this.u = []; this.a = []; this.i = []; }
  get count() { return this.p.length / 3; }
  v(x, y, z, nx, ny, nz, u, v, a, b, c, d) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.a.push(a, b, c, d);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  // Grid of rows × cols vertices made by fn(r, c) -> [x,y,z,u,v,a,b,c,d]; smooth normals are computed for the patch.
  grid(rows, cols, fn, { closed = false, flip = false, both = false } = {}) {
    const start = this.count, istart = this.i.length;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const q = fn(r, c); this.v(q[0], q[1], q[2], 0, 0, 0, q[3], q[4], q[5], q[6], q[7], q[8]);
    }
    const last = closed ? cols : cols - 1;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < last; c++) {
      const c1 = (c + 1) % cols;
      const a = start + r * cols + c, b = start + r * cols + c1, d = start + (r + 1) * cols + c, e = start + (r + 1) * cols + c1;
      if (flip) this.quad(a, b, e, d); else this.quad(a, d, e, b);
    }
    this.smooth(start, istart);
    if (both) this.mirrorFaces(start, istart);
    return start;
  }
  // Area-weighted smooth normals for vertices added since `start`.
  smooth(start, istart) {
    const { p, n, i } = this;
    for (let k = istart; k < i.length; k += 3) {
      const a = i[k] * 3, b = i[k + 1] * 3, c = i[k + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (const q of [a, b, c]) { n[q] += x; n[q + 1] += y; n[q + 2] += z; }
    }
    for (let k = start * 3; k < n.length; k += 3) {
      const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1; n[k] /= l; n[k + 1] /= l; n[k + 2] /= l;
    }
  }
  // Adds a back side (thin blades are visible from both sides while the material stays single-sided).
  mirrorFaces(start, istart) {
    const end = this.count, iend = this.i.length, off = end - start;
    for (let k = start; k < end; k++) {
      this.v(this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2], -this.n[k * 3], -this.n[k * 3 + 1], -this.n[k * 3 + 2],
        this.u[k * 2], this.u[k * 2 + 1], this.a[k * 4], this.a[k * 4 + 1], this.a[k * 4 + 2], this.a[k * 4 + 3]);
    }
    for (let k = istart; k < iend; k += 3) this.tri(this.i[k] + off, this.i[k + 2] + off, this.i[k + 1] + off);
  }
  // Ellipsoid. `m` optionally maps the finished point.
  ellipsoid(cx, cy, cz, rx, ry, rz, rows, cols, part, m) {
    const start = this.count;
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const th = r / rows * Math.PI, ph = c / cols * TAU;
      const nx = Math.cos(th), ny = Math.sin(th) * Math.cos(ph), nz = Math.sin(th) * Math.sin(ph);
      let x = cx + rx * nx, y = cy + ry * ny, z = cz + rz * nz;
      let ax = nx / rx, ay = ny / ry, az = nz / rz; const l = Math.hypot(ax, ay, az); ax /= l; ay /= l; az /= l;
      if (m) { const o = m(x, y, z, ax, ay, az); [x, y, z, ax, ay, az] = o; }
      this.v(x, y, z, ax, ay, az, c / cols, r / rows, part[0], part[1], part[2], part[3]);
    }
    const w = cols + 1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = start + r * w + c;
      if (r > 0) this.tri(a, a + w + 1, a + 1);
      if (r < rows - 1) this.tri(a, a + w, a + w + 1);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.a, 4));
    g.setIndex(this.i);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); // instances are culled by hand
    return g;
  }
}

/* ------------------------------------------------- shared surface shader */

// Lighting used by every creature: wrapped diffuse, light leaking through thin tissue, a soft wet film.
// The film also reflects a simple procedural surrounding (lamp strip above, window on the left, dark plants),
// scaled by the light that really reaches the point, so there is no env map to load.
const SURROUND = /* glsl */`vec3 surroundings(vec3 r, float rough) {
  vec2 p = r.xz / max(r.y, 0.08);
  float s = 0.18 + rough * 0.9;
  float lamp = r.y > 0.0 ? (1.0 - smoothstep(1.5 - s, 1.5 + s, abs(p.x))) * (1.0 - smoothstep(0.34 - s * 0.5, 0.34 + s, abs(p.y))) : 0.0;
  float window = smoothstep(0.55, 0.95, -r.x) * smoothstep(-0.3, 0.3, r.y) * (1.0 - smoothstep(0.5, 0.9, r.y));
  float up = smoothstep(-0.4, 0.9, r.y);
  return vec3(1.0, 0.97, 0.9) * lamp * 1.5 / (1.0 + rough * 2.5) + vec3(0.85, 0.92, 1.0) * window * 0.12 + mix(vec3(0.02, 0.03, 0.02), vec3(0.10, 0.13, 0.11), up);
}
`;
// The same light for bodies of a few dozen points, found at the corners: their triangles are no larger than a few points. What depends on the tissue is kept
// apart: light that passes through (vBt), shine of the wet film (vBs), reflections in it (vBe)
const BODY_VERT = SURROUND + /* glsl */`varying vec3 vBt, vBs, vBe;
void aqBody(vec3 p, vec3 N, vec3 V, vec4 clip) {
  vVd = vVe = vBt = vBs = vBe = vec3(0.0); if (uAq[11].w < -.5) return; if (!(dot(N, N) > 0.5)) N = V;
  float in_ = vLa.x, sh = in_ > 0.5 ? vLb.w : 1.0, nv = clamp(dot(N, V), 0.0, 1.0), ro = 0.32, al = ro * ro, F0 = 0.04 * mix(1.0, uAq[1].w, in_ * (1.0 - smoothstep(uAq[0].z - 0.05, uAq[0].z + 0.1, p.y))), w = 0.35, w2 = 1.0 / (1.35 * 1.35);
  vec3 Nw = (vec4(N, 0.0) * viewMatrix).xyz, l0 = directionalLights[0].direction, l1 = directionalLights[1].direction;
  vec3 L0 = directionalLights[0].color * uAq[10].rgb * (uAq[1].x * mix(0.10 * exp(-0.045 * length(p.xz * vec2(0.7, 1.0))), vLa.w * mix(vLa.y, 1.0, uAq[26].z * 0.45), in_)), L1 = directionalLights[1].color * mix(1.0, 0.12 * vLa.z, in_) + aqSunBeam(p) * (in_ * 3.0);
  if (in_ > 0.5) L0 *= vLb.rgb * (sh * 1.75); float n0 = dot(N, l0), n1 = dot(N, l1), s0 = clamp(n0, 0.0, 1.0), s1 = clamp(n1, 0.0, 1.0);
  vec3 dif = L0 * clamp((n0 + w) * w2, 0.0, 1.0) + L1 * clamp((n1 + w) * w2, 0.0, 1.0); vBs = L0 * (s0 * aqGgx(l0, V, N, al, s0, nv, F0)) + L1 * (s1 * aqGgx(l1, V, N, al, s1, nv, F0));
  vBt = (L0 * (pow(clamp(-dot(V, normalize(l0 + N * 0.35)), 0.0, 1.0), 2.5) + clamp(0.25 - 0.75 * n0, 0.0, 1.0) * 0.5) + L1 * (pow(clamp(-dot(V, normalize(l1 + N * 0.35)), 0.0, 1.0), 2.5) + clamp(0.25 - 0.75 * n1, 0.0, 1.0) * 0.5)) * 0.31830989;
  vec3 irr = ambientLightColor * (1.0 - in_) + mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, dot(N, hemisphereLights[0].direction) * 0.5 + 0.5) + aqAmbient(Nw, p) * (in_ * 3.14159 * mix(0.26, mix(1.12, 0.66, min(uAq[26].z * 1.2, 1.0)), sh));
  vec3 ibl = textureLod(tEnvI, envMapRotation * Nw, 0.0).rgb * (envMapIntensity * mix(1.0, 0.12 * vLa.z, in_)), R = (vec4(reflect(-V, N), 0.0) * viewMatrix).xyz, Re = envMapRotation * mix(R, Nw, al), ra = textureLod(tEnvC, Re, 4.0 - ((0.4 - ro) / 0.095 + 2.0)).rgb * (envMapIntensity * mix(1.0, mix(0.25, 1.0, vLa.z), in_));
  vec4 q = ro * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a4 = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a4 + q.zw; float Em = 1.0 - ab.x - ab.y, ss = F0 * ab.x + ab.y, Fa = F0 + (1.0 - F0) * 0.047619, ms = ss * Fa / (1.0 - Em * Fa) * Em, fr = 1.0 - nv, f2 = fr * fr;
  float x = 1.0; if (AQ_SCREEN) x = aqExpo((clip.xy / max(clip.w, 1e-3) * 0.5 + 0.5) * uAq[11].xy); vec3 T = vLt.rgb * x;
  vVd = ((dif + irr) * 0.31830989 + ibl * (1.0 - ss - ms)) * T; vVe = (ra * ss + ibl * ms) * T + vLs * x; vBt *= T; vBs *= T; vBe = surroundings(R, 0.36) * (L0 + L1 + irr) * ((0.03 + 0.55 * f2 * f2 * fr) * 0.55) * T;
}`;

const LIGHT_PARS = /* glsl */`
vec3 gLight = vec3(0.0);
float gThin = 0.0;             // 0 solid .. 1 thin tissue
vec3 gThinColor = vec3(1.0);   // colour of light that passed through
float gFilm = 1.0;             // strength of the wet film
void RE_Direct_Creature(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal,
  const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  float nl = dot(geometryNormal, directLight.direction);
  float w = 0.12 + 0.45 * gThin;
  float dif = saturate((nl + w) / ((1.0 + w) * (1.0 + w)));
  reflectedLight.directDiffuse += dif * directLight.color * BRDF_Lambert(material.diffuseColor);
  float back = pow(saturate(dot(geometryViewDir, -normalize(directLight.direction + geometryNormal * 0.35))), 2.5);
  reflectedLight.directDiffuse += (back + saturate(0.25 - 0.75 * nl) * 0.5) * gThin * directLight.color * gThinColor * RECIPROCAL_PI;
  reflectedLight.directSpecular += gFilm * saturate(nl) * directLight.color * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material);
  gLight += directLight.color;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Creature
${SURROUND}#if defined(AQ_OWN) && defined(USE_FOG) && AQ_VL < 3
// The whole light of a body at once: what RE_Direct_Creature, the light from all sides, the reflections of the room and the wet film add up to, by the
// same formulas as in three.js, but without metal, coloured shine and everything else a shrimp has not. About half of the work of the long way.
// ro: roughness, widened where the slope changes within a dot; film: roughness of the film itself; occ: how open the place is
vec3 ownLight(vec3 p, vec3 N, vec3 V, vec3 col, float ro, float film, float occ) {
  float in_ = aqInside(p), sh = in_ > 0.5 ? aqShade(p) : 1.0, nv = saturate(dot(N, V)), al = ro * ro, F0 = 0.04 * mix(1.0, uAq[1].w, in_ * aqWet(p)), w = 0.12 + 0.45 * gThin, w2 = 1.0 / ((1.0 + w) * (1.0 + w));
  vec2 g = aqGrid(p); vec3 Nw = (vec4(N, 0.0) * viewMatrix).xyz, l0 = directionalLights[0].direction, l1 = directionalLights[1].direction;
  vec3 L0 = directionalLights[0].color * uAq[10].rgb * (uAq[1].x * mix(0.10 * exp(-0.045 * length(p.xz * vec2(0.7, 1.0))), aqLampAt(p) * mix(g.x, 1.0, uAq[26].z * 0.45), in_)), L1 = directionalLights[1].color * mix(1.0, 0.12 * g.y, in_) + aqSunBeam(p) * (in_ * 3.0);
  if (in_ > 0.5) L0 *= aqCaustic(p) * (sh * 1.75); gLight = L0 + L1; float n0 = dot(N, l0), n1 = dot(N, l1), s0 = saturate(n0), s1 = saturate(n1);
  vec3 dif = L0 * saturate((n0 + w) * w2) + L1 * saturate((n1 + w) * w2), shine = L0 * (s0 * aqGgx(l0, V, N, al, s0, nv, F0)) + L1 * (s1 * aqGgx(l1, V, N, al, s1, nv, F0));
  vec3 thru = L0 * (pow(saturate(-dot(V, normalize(l0 + N * 0.35))), 2.5) + saturate(0.25 - 0.75 * n0) * 0.5) + L1 * (pow(saturate(-dot(V, normalize(l1 + N * 0.35))), 2.5) + saturate(0.25 - 0.75 * n1) * 0.5);
  vec3 irr = ambientLightColor * (1.0 - in_) + mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, dot(N, hemisphereLights[0].direction) * 0.5 + 0.5) + aqAmbient(Nw, p) * (in_ * 3.14159 * mix(0.26, mix(1.12, 0.66, min(uAq[26].z * 1.2, 1.0)), sh));
  vec3 ibl = textureLod(tEnvI, envMapRotation * Nw, 0.0).rgb * (envMapIntensity * mix(1.0, 0.12 * g.y, in_)), R = (vec4(reflect(-V, N), 0.0) * viewMatrix).xyz;
  float mp = ro >= 0.8 ? 3.0 - ro * 5.0 : ro >= 0.4 ? 5.0 - ro * 7.5 : ro >= 0.305 ? (0.4 - ro) / 0.095 + 2.0 : (0.305 - ro) / 0.095 + 3.0; vec3 Re = envMapRotation * mix(R, Nw, al);
  vec3 ra = (ro >= 1.0 ? textureLod(tEnvI, Re, 0.0).rgb : textureLod(tEnvC, Re, 4.0 - mp).rgb) * (envMapIntensity * mix(1.0, mix(0.25, 1.0, g.y), in_));
  vec4 q = ro * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a4 = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a4 + q.zw;
  float Em = 1.0 - ab.x - ab.y, ss = F0 * ab.x + ab.y, Fa = F0 + (1.0 - F0) * 0.047619, ms = ss * Fa / (1.0 - Em * Fa) * Em, fr = 1.0 - nv, f2 = fr * fr;
  return col * ((dif + irr) * 0.31830989 + ibl * (1.0 - ss - ms)) + gThinColor * thru * (gThin * 0.31830989) + shine * gFilm + ra * ss + ibl * ms + surroundings(R, film) * (gLight + irr) * ((0.03 + 0.55 * f2 * f2 * fr) * gFilm * occ * 0.55);
}
#endif
`;

// MeshStandardMaterial with injected vertex/fragment code.
//   vertPars / vert   must define `vec3 cPos` and `vec3 cNor` in instance space
//   fragPars / frag   edit diffuseColor, may set cRough, gThin, gThinColor, gFilm, cBump, cEmit
function creatureMaterial({ name, uniforms, vertPars = '', vert, fragPars = '', frag, defines = {}, transparent = false, bump = true, side = THREE.FrontSide }) {
  defines = { AQ_VL: defines.LOD > 1 ? 2 : 1, AQ_OWN: 1, ...defines };      // light by vertices, see scene.js: bodies are made of small triangles
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0, transparent, side });
  m.name = name;
  m.defines = { ...m.defines, ...defines };
  if (side === THREE.DoubleSide) m.forceSinglePass = true;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms); if (defines.AQ_BODY) sh.vertexShader = sh.vertexShader.replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n' + BODY_VERT);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + vertPars)
      .replace('#include <beginnormal_vertex>', vert + '\nvec3 objectNormal = cNor;')
      .replace('#include <begin_vertex>', 'vec3 transformed = cPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n#define AQ_GONE { if (uAq[0].x > 0.) discard; gl_FragColor = vec4(0.); return; }\n' + fragPars)
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + LIGHT_PARS)
      .replace('#include <color_fragment>', 'float cRough = 0.4; float cBump = 0.0; vec3 cEmit = vec3(0.0); float cSpecOcc = 1.0; float cGrey = 0.0;\n' + frag)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;')
      .replace('#include <normal_fragment_maps>', bump ? /* glsl */`{
        // bump from the scalar cBump, as in three's bumpmap chunk
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
        vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1);
        vec3 g = sign(det) * (dFdx(cBump) * r1 + dFdy(cBump) * r2);
        normal = normalize(abs(det) * normal - g);
      }` : '')
      .replace('#include <lights_physical_fragment>', /* glsl */`
#if defined(AQ_OWN) && defined(USE_FOG)
      { vec3 d = max(abs(dFdx(nonPerturbedNormal)), abs(dFdy(nonPerturbedNormal))); vec3 c = ownLight(vAqW, normal, normalize(vViewPosition), diffuseColor.rgb, min(max(roughnessFactor, 0.0525) + max(max(d.x, d.y), d.z), 1.0), cRough, cSpecOcc);
        if (cGrey > 0.0) { const vec3 lw = vec3(0.3, 0.6, 0.1); c = mix(c, diffuseColor.rgb / max(dot(diffuseColor.rgb, lw), 1e-4) * dot(c, lw), cGrey); }   // no rainbow from the caustics
        c = aqWater(c + cEmit, vAqW); if (!(c.r + c.g + c.b < 1e4)) c = diffuseColor.rgb * 0.3; c = min(max(c, 0.0), vec3(8.0)); float al = diffuseColor.a;
#ifdef OPAQUE
        al = 1.0;
#endif
        gl_FragColor = vec4(AQ_SCREEN ? aqGrade(c, gl_FragCoord.xy) : AQ_LENS ? c * AQ_FINE : c, clamp(al, 0.0, 1.0)); return; }
#endif
      #include <lights_physical_fragment>`)
      .replace('#include <opaque_fragment>', /* glsl */`{
        vec3 wn = inverseTransformDirection(normal, viewMatrix);
        vec3 wv = inverseTransformDirection(geometryViewDir, viewMatrix);
        float nv = saturate(dot(normal, geometryViewDir));
        float fres = 0.03 + 0.55 * pow(1.0 - nv, 5.0);
        outgoingLight += surroundings(reflect(-wv, wn), cRough) * fres * gFilm * cSpecOcc * (gLight + irradiance) * 0.55;
        if (cGrey > 0.0) { const vec3 lw = vec3(0.3, 0.6, 0.1); outgoingLight = mix(outgoingLight, diffuseColor.rgb / max(dot(diffuseColor.rgb, lw), 1e-4) * dot(outgoingLight, lw), cGrey); }   // no rainbow from the caustics
        outgoingLight += cEmit;
      }
      #include <opaque_fragment>`);
    // the shader is finished half-way, see patch() in scene.js: what follows would only make the driver carry numbers that nobody reads
    if (sh.fog) { const f = sh.fragmentShader, a = f.indexOf(defines.AQ_VL > 2 ? 'float roughnessFactor = cRough;' : '#include <lights_fragment_begin>'); if (a > 0) sh.fragmentShader = f.slice(0, a) + '}\n'; }
  };
  m.customProgramCacheKey = () => name + JSON.stringify(defines);
  return m;
}

/* ================================================================ SHRIMP */
// Built in body lengths: rostrum tip at x = +0.50, tail tip at x = -0.50, ground at y = 0, straight abdomen.
// The shader bends the abdomen at the joints below and solves every limb from its hip and foot.
//
// aPart.x is the kind of part:
//   0 shell plate  (seg, edge 0..1, flesh thickness)     1 flesh core  (fractional seg)
//   2 limb         (limb index, side, ribbon)            3 antenna     (which, side, ribbon side)
//   4 swimmeret    (seg, hinge x, hinge y)               5 tail fan    (7, spread sign, blade width)
//   6 eye          (side)                                7 egg         (seg, random, dot)
//   8 head parts   (0, tint, thickness)

const JOINT_X = [0, 0.095, 0.045, -0.035, -0.125, -0.195, -0.255, -0.36];
const JOINT_Y = [0, 0.170, 0.170, 0.175, 0.175, 0.178, 0.180, 0.180];

const CARA_TOP = curve([[0.085, 0.256], [0.12, 0.2575], [0.17, 0.2555], [0.22, 0.250], [0.27, 0.241], [0.31, 0.2305], [0.335, 0.2205], [0.352, 0.206], [0.362, 0.190]]);
const CARA_BOT = curve([[0.085, 0.096], [0.12, 0.084], [0.17, 0.079], [0.22, 0.083], [0.27, 0.096], [0.31, 0.114], [0.335, 0.131], [0.352, 0.150], [0.362, 0.170]]);
const CARA_WID = curve([[0.085, 0.0600], [0.12, 0.0650], [0.17, 0.0665], [0.22, 0.0640], [0.27, 0.0560], [0.31, 0.0455], [0.335, 0.0355], [0.352, 0.0240], [0.362, 0.0060]]);
const TAIL_TOP = curve([[0.12, 0.250], [0.07, 0.2545], [0.0, 0.2570], [-0.06, 0.2545], [-0.12, 0.2460], [-0.18, 0.2340], [-0.24, 0.2215], [-0.30, 0.2125], [-0.37, 0.2070]]);
const TAIL_WID = curve([[0.12, 0.0590], [0.07, 0.0600], [0.0, 0.0590], [-0.06, 0.0550], [-0.12, 0.0480], [-0.18, 0.0400], [-0.24, 0.0325], [-0.30, 0.0265], [-0.37, 0.0230]]);

// [segment, front x, back x, pleuron bottom y, front lobe, back lobe, outward layer, corner roundness]
const PLATES = [
  [1, 0.112, 0.030, 0.112, 0.000, 0.000, 0.0000, 1.0],
  [3, -0.016, -0.140, 0.086, -0.004, 0.014, 0.0000, 0.9],
  [4, -0.112, -0.208, 0.108, 0.000, 0.014, -0.0006, 0.8],
  [5, -0.182, -0.268, 0.128, 0.000, 0.014, -0.0012, 0.8],
  [6, -0.242, -0.368, 0.1545, 0.000, 0.004, -0.0018, 0.2],
  [2, 0.054, -0.052, 0.074, 0.024, 0.022, 0.0030, 1.25], // last: its lobes lie over both neighbours
];

const EYE = [0.351, 0.2045, 0.0395];

// A few hundred pixels at most: one soft body, a tail, two eyes, four leg strips.
function buildTinyShrimp() {
  const b = new Builder(), xs = [0.36, 0.30, 0.18, 0.06, -0.06, -0.18, -0.30, -0.37], cols = 7;
  const segOf = (x) => { let s = 0; for (let j = 1; j <= 6; j++) s += smooth(JOINT_X[j] + 0.03, JOINT_X[j] - 0.03, x); return s; };
  b.grid(xs.length, cols, (r, c) => {
    const x = xs[r], a = (c / (cols - 1) * 2 - 1) * Math.PI, head = x > 0.1, end = r === 0 ? 0.35 : r === xs.length - 1 ? 0.6 : 1;
    const top = head ? CARA_TOP(x) : TAIL_TOP(x), bot = head ? CARA_BOT(x) : lerp(0.092, 0.156, smooth(0, -0.30, x)), w = (head ? CARA_WID(Math.min(x, 0.33)) : TAIL_WID(x)) * end, m = lerp(bot, top, 0.45);
    return [x, m + (Math.cos(a) > 0 ? top - m : m - bot) * Math.cos(a) * end, w * Math.sin(a), x, a / Math.PI * 0.2, 0, segOf(x), 0, 0.8];
  });
  for (const s of [-1, 0, 1]) b.grid(2, 2, (r, c) => [-0.36 - 0.14 * r, 0.178 - 0.01 * r, s * (0.012 + 0.045 * r) + (c - 0.5) * 0.034, r, c * 2 - 1, 5, 7, s, 0.02], { both: true });
  for (const s of [-1, 1]) b.ellipsoid(EYE[0], EYE[1], s * EYE[2], 0.018, 0.018, 0.018, 3, 5, [6, s, 0, 0]);
  for (const s of [-1, 1]) for (const k of [3, 5]) { const a = b.count; for (const [t, r] of [[0, 0.0085], [0.47, 0.006], [1, 0.0015]]) for (const q of [-1, 1]) b.v(t, q * r, 0, 0, q, 0, t, q, 2, k, s, 1); b.quad(a, a + 1, a + 3, a + 2); b.quad(a + 2, a + 3, a + 5, a + 4); }
  return b.build();
}

// lite: the fine model with half of the triangles, for a shrimp of 170 to 380 points: there the full one has more triangles than points
function buildShrimpGeometry(lod, lite = false) {
  if (lod === 3) return buildTinyShrimp();
  const b = new Builder();
  const pick = (a, c, d, l = a) => (lod === 0 ? (lite ? l : a) : lod === 1 ? c : d);

  /* flesh: a smooth inner body, seen through the shell and in the gaps between plates */
  {
    const rows = pick(26, 9, 0, 15), cols = pick(16, 8, 0, 10);
    const segOf = (x) => { // fractional segment so the core bends softly
      let s = 0;
      for (let j = 1; j <= 7; j++) s += smooth(JOINT_X[j] + 0.02, JOINT_X[j] - 0.02, x);
      return s;
    };
    if (rows) b.grid(rows, cols + 1, (r, c) => {
      const x = lerp(0.325, -0.352, r / (rows - 1)), an = c / cols * TAU;
      const head = x > 0.1;
      const top = head ? CARA_TOP(x) - 0.018 : TAIL_TOP(x) - 0.012;
      const bot = head ? CARA_BOT(x) + 0.016 : lerp(0.118, 0.156, smooth(0.0, -0.30, x));
      const end = Math.min(smooth(0.33, 0.28, x), smooth(-0.356, -0.31, x));
      const w = (head ? CARA_WID(x) : TAIL_WID(x)) * 0.80 * (0.25 + 0.75 * end);
      const cy = (top + bot) / 2, h = (top - bot) / 2 * (0.25 + 0.75 * end);
      return [x, cy + h * Math.cos(an), w * Math.sin(an), x, an <= Math.PI ? an * 0.05 : (an - TAU) * 0.05, 1, segOf(x), 0, 0];
    });
  }

  /* swimmerets: five pairs of two-bladed paddles */
  if (lod < 2) {
    const hx = [0.066, 0.002, -0.082, -0.160, -0.226], hy = [0.118, 0.112, 0.112, 0.120, 0.132], len = [0.056, 0.066, 0.066, 0.058, 0.044];
    for (let s = 0; s < 5; s++) for (const side of [-1, 1]) for (let ramus = 0; ramus < pick(2, 1, 0); ramus++) {
      const L = len[s] * (ramus ? 0.86 : 1), W = pick(0.0125, 0.016, 0) * (ramus ? 0.85 : 1), tilt = ramus ? 0.25 : 0.75;
      const rows = pick(6, 3, 0, 5), cols = pick(3, 2, 0);
      b.grid(rows, cols, (r, c) => {
        const t = r / (rows - 1), q = c / (cols - 1) * 2 - 1;
        const w = W * (t < 0.22 ? lerp(0.32, 0.42, t / 0.22) : Math.sqrt(Math.max(0.02, 1 - Math.pow((t - 0.58) / 0.45, 2))));
        const lateral = q * w * Math.cos(tilt), fore = q * w * Math.sin(tilt) * side;
        return [fore - 0.010 * t * t + (ramus ? -0.006 : 0), -L * t, side * (0.020 + (ramus ? -0.006 : 0.010) + 0.010 * t) + lateral + 0.0015 * (1 - q * q), t, q, 4, s + 1, hx[s], hy[s]];
      }, { both: true });
    }
  }

  /* limbs: position = (t along the limb, offset, offset) in the limb's own frame */
  const limb = (index, side, st, tube, ox = 0, oy = 0, flat = 1) => {
    if (!tube) { // camera-facing ribbon for the lighter models
      const start = b.count;
      for (const [t, r] of st) for (const q of [-1, 1]) b.v(t, q * r, 0, 0, q, 0, t, q, 2, index, side, 1);
      for (let k = 0; k < st.length - 1; k++) { const a = start + k * 2; b.quad(a, a + 1, a + 3, a + 2); }
      return;
    }
    const start = b.count, w = tube + 1;
    st.forEach(([t, r], k) => {
      const n = st[Math.min(k + 1, st.length - 1)], p = st[Math.max(k - 1, 0)];
      const slope = clamp(-(n[1] - p[1]) / Math.max(1e-3, (n[0] - p[0]) * 0.2), -0.8, 0.8);
      for (let c = 0; c <= tube; c++) {
        const an = c / tube * TAU, cs = Math.cos(an), sn = Math.sin(an);
        b.v(t, ox + r * cs * flat, oy + r * sn, slope, cs, sn, t, c / tube * 2 - 1, 2, index, side, 0);
      }
    });
    for (let k = 0; k < st.length - 1; k++) for (let c = 0; c < tube; c++) { const a = start + k * w + c; b.quad(a, a + w, a + w + 1, a + 1); }
  };
  const thin = (st, k) => st.map(([t, r]) => [t, r * k]);
  const few = (st, n) => st.filter((_, i) => i % n === 0 || i === st.length - 1);
  const WALK = [[0, 0.0070], [0.06, 0.0080], [0.18, 0.0082], [0.32, 0.0072], [0.42, 0.0056], [0.455, 0.0058], [0.475, 0.0044], [0.50, 0.0047], [0.58, 0.0048], [0.625, 0.0046], [0.645, 0.0036], [0.75, 0.0034], [0.88, 0.0028], [0.915, 0.0029], [0.93, 0.0021], [0.965, 0.0016], [1.0, 0.0003]];
  const CLAW = [[0, 0.0066], [0.10, 0.0074], [0.28, 0.0068], [0.42, 0.0052], [0.45, 0.0043], [0.52, 0.0052], [0.64, 0.0076], [0.70, 0.0074], [0.72, 0.0046], [0.77, 0.0068], [0.83, 0.0080], [0.875, 0.0074]];
  const FING = [[0.865, 0.0036], [0.90, 0.0040], [0.94, 0.0038], [0.975, 0.0032], [1.0, 0.0014]];
  const JAW = [[0, 0.0055], [0.15, 0.0064], [0.36, 0.0052], [0.42, 0.0046], [0.55, 0.0048], [0.70, 0.0040], [0.85, 0.0032], [1.0, 0.0008]];
  const tube = pick(7, 0, 0, 5), tip = lite ? 4 : 6;
  for (const side of [-1, 1]) {
    for (let k = 3; k <= 5; k++) limb(k, side, lod === 0 ? WALK : lod === 1 ? few(WALK, 2) : [[0, 0.0085], [0.47, 0.0062], [0.92, 0.0036], [1, 0.001]], tube);
    if (lod < 2) {
      limb(0, side, lod === 0 ? JAW : few(JAW, 2), tube);
      for (const k of [1, 2]) {
        const fat = k === 1 ? 1 : 0.82;
        if (lod === 0) {
          limb(k, side, thin(CLAW, fat), tube, 0, 0, 1.15);
          limb(k, side, thin(FING, fat), tip, 0.0043 * fat, 0, 0.75);  // the two fingers of the scoop
          limb(k, side, thin(FING, fat), tip, -0.0043 * fat, 0, 0.75);
          for (let h = 0; h < 14; h++) { // brush of hairs on the finger tips
            const f = h % 2 ? 1 : -1, sp = (h / 13 - 0.5), t0 = 0.955 + 0.03 * ((h * 7) % 5) / 5, a = b.count;
            const x0 = f * 0.0043 * fat + sp * 0.006, y0 = ((h * 5) % 7 / 7 - 0.5) * 0.006;
            b.v(t0, x0 - 0.0005, y0, 0, 0, 1, 2, -1, 2, k, side, 2); b.v(t0, x0 + 0.0005, y0, 0, 0, 1, 2, 1, 2, k, side, 2);
            b.v(t0 + 0.12, x0 + sp * 0.016, y0 * 2.2, 0, 0, 1, 2, 0, 2, k, side, 2); b.tri(a, a + 1, a + 2); b.tri(a, a + 2, a + 1);
          }
        } else limb(k, side, few([...CLAW, [0.93, 0.0078 * fat], [1, 0.0035]], 2), 0);
      }
    }
  }

  /* head parts in front of the shell: feeler bases, antennal scales, mouth */
  if (lod < 2) {
    const peg = (x0, y0, z0, x1, y1, z1, r0, r1, rows, cols, tint) => { // slightly segmented peg
      for (const side of [-1, 1]) b.grid(rows, cols + 1, (r, c) => {
        const t = r / (rows - 1), an = c / cols * TAU;
        const joint = Math.abs(Math.sin(Math.min(1, t * 1.02) * Math.PI * 2.5 + 1.57 * (1 - t)));
        const rad = lerp(r0, r1, t) * (0.76 + 0.24 * Math.pow(joint, 0.35)) * (t > 0.97 ? 0.4 : 1);
        return [lerp(x0, x1, t), lerp(y0, y1, t) + rad * Math.cos(an), side * (lerp(z0, z1, t) + rad * Math.sin(an)), t, c / cols * 2 - 1, 8, 0, tint, 0.7];
      }, { flip: side > 0 });
    };
    peg(0.335, 0.188, 0.014, 0.432, 0.190, 0.018, 0.0092, 0.0050, pick(17, 3, 0, 11), pick(9, 4, 0, 6), 0.0);   // antennule base
    peg(0.335, 0.160, 0.027, 0.398, 0.158, 0.037, 0.0112, 0.0060, pick(13, 3, 0, 9), pick(9, 4, 0, 6), 0.0);    // antenna base
    b.ellipsoid(0.312, 0.140, 0, 0.042, 0.028, 0.028, pick(10, 5, 0, 7), pick(12, 6, 0, 9), [8, 0, 0.3, 0.9]);   // mouth
    for (const side of [-1, 1]) { // antennal scale: a thin rounded blade beside each antenna
      const rows = pick(12, 4, 0, 8), cols = pick(5, 2, 0, 3);
      b.grid(rows, cols, (r, c) => {
        const t = r / (rows - 1), q = c / (cols - 1) * 2 - 1;
        const w = 0.0195 * Math.pow(Math.sin(Math.PI * clamp(0.13 + 0.80 * t, 0, 1)), 0.60);
        return [0.345 + 0.122 * t, 0.174 + 0.004 * (1 - q * q) - q * w * 0.62 - 0.002 * t, side * (0.029 + 0.012 * t + q * w * 0.80), t, q, 8, 0, 1, 0.30];
      }, { both: true });
    }
  }

  /* carapace */
  {
    const rows = pick(24, 8, 6, 17), cols = pick(27, 11, 9, 21);
    b.grid(rows, cols, (r, c) => {
      const last = r === 0; // row 0 is the turned-in back rim
      const f = Math.max(0, r - 1) / (rows - 2);
      let x = lerp(0.085, 0.362, 1 - Math.pow(1 - f, 1.25));
      const v = c / (cols - 1) * 2 - 1, av = Math.abs(v), sg = v < 0 ? -1 : 1, th = av * Math.PI;
      const k = last ? 0.955 : 1;
      const top = CARA_TOP(x), bot = CARA_BOT(x), w = CARA_WID(x), mid = lerp(bot, top, 0.44);
      const sn = Math.sin(th), cs = Math.cos(th);
      const y = mid + (cs > 0 ? Math.pow(cs, 0.92) * (top - mid) : -Math.pow(-cs, 0.82) * (mid - bot)) * k;
      const z = sg * w * Math.pow(Math.max(0, sn), 0.86) * (cs < 0 ? 1 - 0.10 * cs * cs : 1) * k;
      const back = smooth(0.17, 0.085, x), low = av; // the back margin is cut round at the lower corner
      x += back * (0.036 * Math.pow(smooth(0.45, 0.95, low), 1.5) - 0.010 * Math.sin(Math.min(1, low * 1.6) * Math.PI)) + (last ? 0.006 : 0);
      const front = smooth(0.27, 0.362, x);     // the front margin slopes back below the eye
      x -= front * 0.036 * smooth(0.45, 0.95, low);
      const edge = Math.max(last ? 1 : smooth(0.101, 0.086, x - back * 0.03 * smooth(0.45, 0.95, low)), smooth(0.80, 0.90, av) * 0.35);
      return [x, y, z, x, sg * av * 0.20, 0, 0, edge, lerp(1, 0.55, smooth(0.45, 0.8, av))];
    }, { flip: true });
  }

  /* rostrum: a thin blade with teeth on both edges, rising from the back of the head */
  {
    const n = pick(61, 7, 3), teeth = 15;
    for (const side of [-1, 1]) b.grid(n, 3, (r, c) => {
      const t = r / (n - 1), x = lerp(0.268, 0.500, t);
      const base = curveRostrum(x);
      let up = 0.0105 * smooth(0.0, 0.30, t) * (1 - 0.85 * smooth(0.45, 1, t)), down = 0.0075 * smooth(0.30, 0.5, t) * (1 - 0.8 * smooth(0.55, 1, t));
      if (lod === 0) {
        const saw = (t * teeth) % 1;
        if (t > 0.04 && t < 0.90) up += 0.0040 * smooth(0, 0.75, saw) * (saw > 0.76 ? 0.1 : 1);
        if (t > 0.55 && t < 0.93) down += 0.0030 * smooth(0, 0.7, (t * 11) % 1);
      }
      const thick = 0.0052 * (1 - 0.8 * t);
      return [x, base + (c === 0 ? up : c === 2 ? -down : 0), side * (c === 1 ? thick : 0.0004), x, c - 1, 8, 0, 0.5, 0.45];
    }, { flip: side > 0 });
  }

  /* abdominal plates */
  for (const [seg, x0, x1, yb, lf, lb, layer, round] of PLATES) {
    const rows = pick(seg === 6 ? 10 : 8, 4, 3, seg === 6 ? 8 : 6), cols = pick(21, 9, 7, 17), v90 = 0.58;
    b.grid(rows + 1, cols, (r, c) => {
      const lip = r === rows, u = Math.min(1, r / (rows - 1));
      const v = c / (cols - 1) * 2 - 1, av = Math.abs(v), sg = v < 0 ? -1 : 1;
      let x = lerp(x0, x1, u);
      const swell = (0.962 + 0.038 * smooth(0, 0.75, u)) * (lip ? (seg === 6 ? 0.5 : 0.965) : 1) * (seg === 6 ? 1 - 0.34 * Math.pow(smooth(0.62, 1.02, u), 2) : 1);
      const top = TAIL_TOP(x), w = TAIL_WID(x) * swell + layer, yc = 0.168;
      let y, z, k = 0, arc;
      if (av < v90) {
        const th = av / v90 * Math.PI / 2;
        y = yc + (top - yc) * swell * Math.pow(Math.cos(th), 0.90) + layer * Math.cos(th); z = w * Math.pow(Math.sin(th), 0.90);
        arc = av / v90 * 0.115;
      } else {
        k = (av - v90) / (1 - v90);
        const lobe = Math.pow(Math.abs(2 * u - 1), 2.4) * round * (u > 0.5 && seg > 2 ? 0.45 : 1) * pick(1, 1, 0.45);
        const bottom = lerp(yb, yc, clamp(lobe * 0.62, 0, 0.8));
        y = lerp(yc, bottom, k); z = w * (1 + 0.05 * k - 0.15 * k * k);
        x += (lf * (1 - u) - lb * u) * Math.sin(k * Math.PI * 0.62);
        arc = 0.115 + k * (yc - bottom);
      }
      const edge = Math.max(seg === 6 ? 0.4 * smooth(0.9, 1, u) : lip ? 1 : smooth(0.87, 1.0, u), smooth(0.86, 1.0, k) * 0.8);
      return [x, y, z * sg, x, sg * arc, 0, seg, edge, lerp(1, 0.32, smooth(0.0, 0.7, k))];
    });
  }

  /* tail fan: telson in the middle, two blades on each side */
  {
    const rows = pick(10, 4, 3, 7), cols = pick(5, 3, 2);
    const blade = (len, wid, x0, y0, z0, yaw, order) => b.grid(rows, cols, (r, c) => {
      const t = r / (rows - 1), q = c / (cols - 1) * 2 - 1;
      const w = yaw === 0 ? wid * (1 - 0.62 * Math.pow(t, 1.1)) * (t > 0.95 ? 0.6 : 1) : wid * Math.pow(Math.sin(Math.PI * clamp(0.10 + 0.835 * t, 0, 1)), 0.6);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), lx = len * t, lz = q * w;
      return [x0 - lx * cy + lz * sy, y0 + order * 0.0028 + 0.0055 * (1 - q * q) * (1 - t * 0.5) - 0.010 * t * t - lz * Math.sign(yaw) * (Math.abs(yaw) > 0.3 ? 0.42 : 0.22), z0 + lx * sy + lz * cy, t, q, 5, 7, Math.sign(yaw), wid];
    }, { both: true });
    for (const s of [-1, 1]) {
      blade(0.158, 0.0275, -0.350, 0.175, s * 0.015, s * 0.38, -1); // outer
      blade(0.154, 0.0215, -0.352, 0.178, s * 0.009, s * 0.15, 0);  // inner
    }
    blade(0.138, 0.0165, -0.348, 0.187, 0, 0, 1);
  }

  /* eyes on short stalks */
  for (const side of [-1, 1]) {
    if (lod < 2) b.ellipsoid(EYE[0] - 0.012, EYE[1] - 0.004, side * (EYE[2] - 0.014), 0.012, 0.0115, 0.016, pick(8, 4, 0, 5), pick(10, 5, 0, 7), [8, 0, 0.0, 0.7]);
    b.ellipsoid(EYE[0], EYE[1], side * EYE[2], 0.0178, 0.0182, 0.0178, pick(10, 5, 4, 8), pick(14, 7, 6, 11), [6, side, 0, 0]);
  }

  /* antennae: camera-facing ribbons along a curve in the shader */
  for (const side of [-1, 1]) for (let which = 0; which < pick(3, 2, 1); which++) {
    const n = which === 0 ? pick(34, 14, 7) : pick(16, 7, 0), start = b.count;
    for (let k = 0; k <= n; k++) for (const q of [-1, 1]) b.v(k / n, 0, 0, 0, 1, 0, k / n, q, 3, which, side, q);
    for (let k = 0; k < n; k++) { const a = start + k * 2; b.quad(a, a + 1, a + 3, a + 2); }
  }
  return b.build();
}

const curveRostrum = curve([[0.268, 0.2375], [0.30, 0.2325], [0.34, 0.2240], [0.39, 0.2160], [0.44, 0.2125], [0.50, 0.2145]]);

// About 26 oval eggs packed between the pleura.
function buildEggGeometry(detail) {
  const b = new Builder(), rand = makeRng(77), pts = [];
  for (let tries = 0; tries < 4000 && pts.length < 27; tries++) {
    const x = lerp(0.075, -0.165, rand()), z = (rand() * 2 - 1) * 0.044;
    const hang = 0.066 * Math.sin(Math.PI * clamp((0.10 - x) / 0.29, 0, 1)) + 0.004;
    const y = 0.136 - rand() * (hang + 0.020);
    const gap = tries < 2500 ? 0.0275 : 0.022;
    if (Math.abs(z) > 0.045 - Math.max(0, 0.10 - y) * 0.35) continue;
    if (pts.every((q) => Math.hypot((q[0] - x) * 0.8, q[1] - y, q[2] - z) > gap)) pts.push([x, y, z]);
  }
  for (const [x, y, z] of pts) {
    let seg = 1; for (let j = 2; j <= 4; j++) if (x < JOINT_X[j]) seg = j;
    const yaw = (rand() - 0.5) * 1.2, pit = (rand() - 0.5) * 0.9, r = rand();
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit);
    const rot = (dx, dy, dz) => { const a = dx * cp - dy * sp, c = dx * sp + dy * cp; return [a * cy + dz * sy, c, -a * sy + dz * cy]; };
    b.ellipsoid(0, 0, 0, 0.0215, 0.0150, 0.0150, detail ? 9 : 4, detail ? 12 : 6, [7, seg, r, 0], (px, py, pz, nx, ny, nz) => {
      const p = rot(px, py, pz), n = rot(nx, ny, nz); return [x + p[0], y + p[1], z + p[2], n[0], n[1], n[2]];
    });
  }
  return b.build();
}

/* --------------------------------------------------------- shrimp shader */

const f3 = (n) => { const s = n.toFixed(4); return s; };
const glslFloats = (arr) => `float[${arr.length}](${arr.map(f3).join(', ')})`;

const SHRIMP_VERT_PARS = /* glsl */`
attribute vec4 aPart;
attribute vec4 iA;   // red, hue, female, seed
attribute vec4 iB;   // gait phase (cycles), swim 0..1, tail curl, picking 0..1
attribute vec4 iC;   // saddle, berried, milky (dead), ghost (empty shell)
attribute vec4 iD;   // pitch, lift, limp (1) + twitch (1..2), body turn
uniform float uTime;
uniform float uPx;   // world size of a pixel at distance 1
varying vec4 vPart;
varying vec4 vA;
varying vec4 vC;
varying vec3 vBody;
varying vec2 vTex;
varying float vFine;
varying float vMm;

const float JX[8] = ${glslFloats(JOINT_X)};
const float JY[8] = ${glslFloats(JOINT_Y)};
const float REST[8] = ${glslFloats([0, 0.03, 0.08, 0.17, 0.21, 0.13, 0.06, -0.27])};
const float CURL[8] = ${glslFloats([0, 0.30, 0.50, 0.70, 0.80, 0.72, 0.62, 0.55])};

// index: 0 jaw leg, 1-2 scoop legs, 3-5 walking legs
const vec3 HIP[6] = vec3[6](vec3(.305,.116,.012), vec3(.270,.106,.017), vec3(.247,.101,.021), vec3(.218,.099,.026), vec3(.186,.098,.028), vec3(.155,.099,.028));
const vec3 FOOT[6] = vec3[6](vec3(.392,.082,.018), vec3(.348,.003,.026), vec3(.378,.003,.058), vec3(.330,.0,.108), vec3(.222,.0,.138), vec3(.066,.0,.124));
const vec3 POLE[6] = vec3[6](vec3(.2,-.8,.5), vec3(.7,.15,.8), vec3(.6,.35,.8), vec3(.15,1.,.35), vec3(.0,1.,.45), vec3(-.15,1.,.35));
const vec3 LEN[6] = vec3[6](vec3(.050,.046,.02), vec3(.062,.056,.034), vec3(.078,.068,.034), vec3(.102,.112,.02), vec3(.096,.108,.02), vec3(.102,.120,.02)); // thigh, shin, hand

vec2 spin(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }

void bendTail(float seg, inout vec3 p, inout vec3 n) {
  for (int j = 7; j >= 1; j--) {
    float w = clamp(seg - float(j) + 1.0, 0.0, 1.0);
    if (w <= 0.0) continue;
    float a = w * (REST[j] + iB.z * CURL[j]);
    p.xy = spin(p.xy - vec2(JX[j], JY[j]), a) + vec2(JX[j], JY[j]);
    n.xy = spin(n.xy, a);
    float b = w * iD.w * 0.16;
    p.xz = spin(p.xz - vec2(JX[j], 0.0), b) + vec2(JX[j], 0.0);
    n.xz = spin(n.xz, b);
  }
}
void moveBody(inout vec3 p, inout vec3 n) { // nose down by pitch, up by lift
  p.xy = spin(p.xy - vec2(0.17, 0.16), -iD.x) + vec2(0.17, 0.16);
  p.y += iD.y;
  n.xy = spin(n.xy, -iD.x);
}
vec3 inBody(vec3 p) { vec3 n = vec3(0.0); moveBody(p, n); return p; }
float hash1(float x) { return fract(sin(x * 91.345) * 47453.5453); }
`;

const SHRIMP_VERT = /* glsl */`
vPart = aPart; vA = iA; vC = iC; vTex = uv; vFine = 1.0;
float cScale = length(instanceMatrix[0].xyz);
vMm = cScale * 10.0;
vec3 camL = (transpose(mat3(instanceMatrix)) * (cameraPosition - instanceMatrix[3].xyz)) / (cScale * cScale);
float pxL = uPx;                      // body-length units per pixel, times distance (also in body lengths)
vec3 cPos = position, cNor = normal;
float fem = iA.z, seed = iA.w, swim = iB.y;
float gPack = iB.w, gPick = mod(gPack, 32.0) / 31.0, gGroom = mod(floor(gPack / 32.0), 32.0) / 31.0, gHold = mod(floor(gPack / 1024.0), 32.0) / 31.0, gMode = floor(gPack / 32768.0), gSide = gMode > 2.5 ? 1.0 : -1.0, gPart = mod(gMode, 3.0), gRub = 0.5 - 0.5 * cos(uTime * 3.1 + iA.w * 9.0);
float limp = clamp(iD.z, 0.0, 1.0), twitch = clamp(iD.z - 1.0, 0.0, 1.0);
float young = smoothstep(13.0, 3.0, vMm);
int part = int(aPart.x + 0.5);

if (part == 0 || part == 1) {                                   // shell and flesh
  vBody = cPos;
  float ab = smoothstep(0.10, 0.02, cPos.x);
  if (cPos.y < 0.168) cPos.y = 0.168 + (cPos.y - 0.168) * mix(mix(0.93, 0.78, ab), 1.0, fem);
  cPos.z *= mix(mix(0.93, 0.86, ab), 1.0, fem);
  cPos.y = 0.168 + (cPos.y - 0.168) * mix(1.0, 0.93, young);
  float low = smoothstep(0.165, 0.09, cPos.y) * smoothstep(0.09, 0.05, cPos.x) * smoothstep(-0.24, -0.15, cPos.x);
  float full = step(0.001, iC.y);                                // plates spread and lift around the eggs
  cPos.z += sign(cPos.z) * low * 0.014 * full;
  cPos.y = mix(cPos.y, 0.168 + (cPos.y - 0.168) * 0.66, full * smoothstep(0.150, 0.12, cPos.y) * smoothstep(0.085, 0.03, cPos.x) * smoothstep(-0.24, -0.15, cPos.x));
  bendTail(aPart.y, cPos, cNor);
  moveBody(cPos, cNor);
} else if (part == 7) {                                         // egg
  vBody = cPos;
  float jig = sin(uTime * 2.3 + aPart.z * 6.3 + seed * 9.0) * 0.0022;
  cPos += vec3(jig, jig * 0.4, 0.0) * smoothstep(0.125, 0.06, cPos.y);
  bendTail(aPart.y, cPos, cNor);
  moveBody(cPos, cNor);
} else if (part == 4) {                                         // swimmeret: swing on its hinge, wave from back to front
  float ph = iB.x * 6.2832 + aPart.y * 1.15;
  float idle = sin(uTime * (1.1 + iC.y * 3.0) + aPart.y * 0.9 + seed * 20.0) * (0.10 + 0.22 * step(0.001, iC.y));
  float a = mix(-0.55 + idle, -0.35 + 0.75 * sin(ph), swim) * (1.0 - limp) - 0.5 * limp;
  float bendy = a + 0.35 * position.y / 0.066 * cos(ph) * swim;
  cPos.xy = spin(cPos.xy, bendy); cNor.xy = spin(cNor.xy, bendy);
  cPos.xy += aPart.zw; vBody = cPos;
  cPos.y = 0.168 + (cPos.y - 0.168) * mix(0.84, 1.0, fem);
  bendTail(aPart.y, cPos, cNor);
  moveBody(cPos, cNor);
} else if (part == 5) {                                         // tail fan: blades open and close
  vBody = cPos;
  float open = aPart.z * (0.10 * sin(uTime * 0.5 + seed * 30.0) - 0.10 + 0.55 * max(iB.z, 0.0) + 0.12 * swim) * smoothstep(0.0165, 0.025, aPart.w + 0.004);
  cPos.xz = spin(cPos.xz - vec2(-0.352, 0.0), -open) + vec2(-0.352, 0.0);
  bendTail(7.0, cPos, cNor);
  moveBody(cPos, cNor);
} else if (part == 6 || part == 8) {                            // eyes and head parts
  vBody = cPos;
  if (part == 6) {
    vec3 c = vec3(${f3(EYE[0])}, ${f3(EYE[1])}, ${f3(EYE[2])} * aPart.y);
    cPos = c + (cPos - c) * (1.0 + 0.75 * young) * mix(1.0, 0.94, fem);
  } else if (aPart.z > 0.4 && aPart.z < 0.6) cPos.x = 0.30 + (cPos.x - 0.30) * mix(1.0, 0.72, young) * mix(0.93, 1.04, hash1(seed + 3.0)); // shorter rostrum when young
  moveBody(cPos, cNor);
} else if (part == 2) {                                         // limb: hip, knee, ankle, tip
  int k = int(aPart.y + 0.5); float side = aPart.z, t = position.x;
  vec3 mir = vec3(1.0, 1.0, side);
  vec3 H = inBody(HIP[k] * mir * vec3(1.0, 1.0, mix(0.9, 1.0, fem)));
  vec3 F, hand, pole = POLE[k] * mir; float fk = float(k), knee = 0.47, wrist = 0.92;
  float own = hash1(seed * 7.0 + fk * 3.1 + side * 1.7);
  if (k >= 3) {
    float ph = fract(iB.x + (fk - 3.0) * 0.36 + (side > 0.0 ? 0.5 : 0.0) + own * 0.10);
    float back = ph < 0.65 ? ph / 0.65 : 1.0 - smoothstep(0.65, 1.0, ph);     // planted, then swung forward
    float up = ph < 0.65 ? 0.0 : sin((ph - 0.65) / 0.35 * 3.1416);
    F = FOOT[k] * mir + vec3((0.5 - back) * 0.11 + (own - 0.5) * 0.035, up * 0.030, (own - 0.5) * 0.024);
    vec3 tuck = inBody(HIP[k] * mir + vec3(-0.115 - 0.012 * (fk - 3.0), -0.075 + 0.012 * (fk - 3.0), 0.020 * side) + 0.008 * vec3(sin(iB.x * 6.28 + fk), cos(iB.x * 6.28 + fk), 0.0));
    F = mix(F, tuck, swim);
    pole = mix(pole, vec3(0.5, -0.35, 0.65 * side), swim);
    vec3 loose = inBody(HIP[k] * mir + vec3(0.035 * (4.0 - fk) + 0.02 * (own - 0.5), -0.120 - 0.02 * own, 0.012 * side));
    float kick = sin(uTime * (7.0 + own * 6.0) + own * 40.0) * smoothstep(0.35, 0.9, sin(uTime * (0.9 + own) + own * 20.0));
    loose += vec3(kick * 0.035, abs(kick) * 0.03, 0.0) * twitch;
    F = mix(F, loose, limp);
    pole = mix(pole, vec3(0.4, -0.2, 0.9 * side), limp);
    hand = mix(vec3((H.x - F.x) * 0.05, 0.019, (H.z - F.z) * 0.05), vec3(0.012, 0.012, 0.0), max(swim, limp));
  } else if (k >= 1) {                                           // scoop: peck at the ground, then up to the mouth
    knee = 0.45; wrist = 0.72;
    float rate = 1.15 + 0.5 * hash1(seed + 9.0);
    float cyc = uTime * rate + (side > 0.0 ? 0.5 : 0.0) + fk * 0.27 + seed * 13.0, beat = floor(cyc), f = fract(cyc);
    float toMouth = smoothstep(0.30, 0.52, f) * (1.0 - smoothstep(0.72, 0.98, f));
    vec2 jit = vec2(hash1(beat + seed * 31.0 + fk), hash1(beat * 1.7 + seed * 17.0 + side)) - 0.5;
    vec3 G = FOOT[k] * mir + vec3(jit.x * 0.055, 0.004 * sin(f * 60.0) * (1.0 - smoothstep(0.22, 0.3, f)) + 0.004, jit.y * 0.040);
    vec3 M = inBody(vec3(0.338 + 0.004 * fk, 0.124 - 0.004 * fk, 0.008 * side));
    vec3 rest = inBody(vec3(0.352 + 0.014 * fk, 0.066 - 0.012 * fk, (0.020 + 0.012 * fk) * side));
    rest += vec3(jit.x * 0.012, sin(uTime * 1.3 + own * 30.0) * 0.003, 0.0);
    float work = gPick * (1.0 - swim) * (1.0 - limp) * (1.0 - gGroom) * (1.0 - gHold);
    F = mix(rest, mix(G, M, toMouth), work);
    F.y += work * sin(3.1416 * smoothstep(0.30, 0.98, f)) * 0.010;
    hand = mix(vec3(-0.010, 0.032, 0.006 * side), mix(vec3(-0.012, 0.031, 0.004 * side), vec3(0.018, -0.028, 0.010 * side), toMouth), work);
    if (gHold > 0.01) { vec3 q = inBody(vec3(0.352 + 0.006 * fk, 0.112 + 0.010 * sin(uTime * 5.0 + fk * 2.0 + side), 0.013 * side)); F = mix(F, q, gHold); hand = mix(hand, vec3(-0.004, -0.026, 0.012 * side), gHold); }   // turns a crumb over in all four claws
    if (gGroom > 0.01) {
      vec3 q, hq; float gr = gGroom * (1.0 - swim) * (1.0 - limp);
      if (gPart < 0.5) { q = inBody(mix(vec3(0.398, 0.146, 0.034 * gSide), vec3(0.492, 0.078, 0.060 * gSide), clamp(gRub + 0.12 * (fk - 1.5), 0.0, 1.0)) + vec3(0.0, 0.0, 0.005 * side)); hq = vec3(-0.012, -0.024, 0.006 * side); }
      else if (gPart < 1.5) { q = k == 2 ? inBody(vec3(mix(0.10, 0.165, fract(gRub + 0.5 * step(0.0, side))), 0.066, 0.014 * side)) : F; hq = k == 2 ? vec3(0.026, -0.012, 0.004 * side) : hand; }
      else { q = k == 2 ? inBody(vec3(mix(0.165, 0.225, gRub), 0.122, 0.052 * side)) : F; hq = k == 2 ? vec3(0.016, -0.020, 0.014 * side) : hand; }
      F = mix(F, q, gr); hand = mix(hand, hq, gr);
    }
  } else {
    knee = 0.42; wrist = 0.70;
    F = inBody(FOOT[0] * mir + vec3(0.0, sin(uTime * 2.1 + side + seed * 9.0) * 0.004, sin(uTime * 1.4 + side * 2.0) * 0.003));
    hand = vec3(-0.018, 0.004, 0.0);
  }
  vec3 A = F + hand, D = A - H;
  float L1 = LEN[k].x, L2 = LEN[k].y, d = length(D), fit = max(1.0, d / ((L1 + L2) * 0.992));
  L1 *= fit; L2 *= fit; vec3 dir = D / max(d, 1e-4);
  float a = (L1 * L1 - L2 * L2 + d * d) / (2.0 * d), h = sqrt(max(L1 * L1 - a * a, 0.0));
  pole = normalize(pole - dir * dot(pole, dir));
  vec3 K = H + dir * a + pole * h;
  vec3 T1 = normalize(K - H), T2 = normalize(A - K), T3 = normalize(F - A), T, C;
  if (t < knee) { C = mix(H, K, t / knee); } else if (t < wrist) { C = mix(K, A, (t - knee) / (wrist - knee)); } else C = A + (F - A) * (t - wrist) / (1.0 - wrist);
  C += pole * 0.006 * sin(3.1416 * clamp(t / knee, 0.0, 1.0));    // the thigh is slightly bowed
  T = normalize(mix(mix(T1, T2, smoothstep(knee - 0.03, knee + 0.03, t)), T3, smoothstep(wrist - 0.02, wrist + 0.02, t)));
  float wpp = distance(camL, C) * pxL, r = max(length(position.yz), 1e-5), grow = max(1.0, 0.55 * wpp / r);
  if (aPart.w > 1.5) grow = 1.0;
  vFine = 1.0 / grow;
  if (aPart.w > 0.5 && aPart.w < 1.5) {
    vec3 toCam = normalize(camL - C), s = normalize(cross(T, toCam));
    cPos = C + s * position.y * grow;
    cNor = normalize(toCam * 0.75 + s * normal.y * 0.8 + vec3(0.0, 0.25, 0.0));
  } else {
    vec3 s = normalize(cross(T, pole)), u = cross(s, T);
    cPos = C + (s * position.y + u * position.z) * grow;
    cNor = normalize(T * normal.x + s * normal.y + u * normal.z);
  }
  vBody = vec3(t, own, 0.0);
} else {                                                         // antenna
  float t = position.x, side = aPart.z, which = aPart.y;
  float o1 = hash1(seed * 5.0 + which * 2.3 + side), o2 = hash1(seed * 11.0 + which + side * 4.0), o3 = hash1(seed * 3.0 + which * 7.0 - side);
  float sway = sin(uTime * (0.55 + 0.4 * o1) + o2 * 40.0), sway2 = sin(uTime * (0.9 + 0.5 * o3) + o1 * 40.0);
  vec3 P0, P1, P2, P3; float r;
  if (which < 0.5) {
    P0 = vec3(0.396, 0.160, 0.036); r = 0.0025;
    float fwd = o1 * o1;                                         // some feel ahead, most trail back
    P1 = P0 + vec3(0.13, 0.05 + 0.05 * o2, 0.05);
    P2 = mix(vec3(0.34, 0.26 + 0.12 * o3, 0.34), vec3(0.62, 0.30 * o3 + 0.12, 0.20), fwd);
    P3 = mix(vec3(-0.42, 0.10 + 0.22 * o2, 0.34 + 0.16 * o1), vec3(0.45, 0.16 + 0.25 * o2, 0.62), fwd);
    P2 = mix(P2, vec3(0.20, 0.30, 0.22), swim); P3 = mix(P3, vec3(-0.62, 0.24, 0.26), swim);
    P2 += vec3(0.03, 0.05, 0.04) * sway; P3 += vec3(0.08 * sway2, 0.09 * sway, 0.10 * sway2);
    float rub = gGroom * step(gPart, 0.5) * step(0.0, side * gSide) * (1.0 - swim); P1 = mix(P1, vec3(0.455, 0.102, 0.050), rub); P2 = mix(P2, vec3(0.560, 0.040, 0.085), rub); P3 = mix(P3, vec3(0.700, 0.120 + 0.05 * gRub, 0.24), rub); // pulled down through the claws
  } else {
    float inner = which - 1.0;
    P0 = vec3(0.428, 0.192, 0.018); r = mix(0.0022, 0.0018, inner);
    P1 = P0 + vec3(0.07, 0.03 + 0.02 * inner, 0.01);
    P2 = P0 + vec3(0.15, 0.10 - 0.09 * inner + 0.03 * sway, 0.04 + 0.03 * inner);
    P3 = P0 + vec3(0.24 - 0.10 * o1, 0.18 - 0.17 * inner + 0.05 * sway2, 0.07 + 0.08 * inner + 0.03 * sway);
    P3 = mix(P3, P0 + vec3(0.05, 0.12 - 0.05 * inner, 0.10), swim * 0.6);
  }
  P0.z *= side; P1.z *= side; P2.z *= side; P3.z *= side;
  P0 = inBody(P0); P1 = inBody(P1); P2 = inBody(P2); P3 = inBody(P3);
  if (limp > 0.0) { P2.y = mix(P2.y, P0.y * 0.7, limp); P3.y = mix(P3.y, 0.06, limp); }
  float q = 1.0 - t;
  vec3 C = q*q*q*P0 + 3.0*q*q*t*P1 + 3.0*q*t*t*P2 + t*t*t*P3;
  vec3 T = normalize(3.0*q*q*(P1-P0) + 6.0*q*t*(P2-P1) + 3.0*t*t*(P3-P2));
  C.y = max(C.y, 0.006);
  r *= mix(1.0, 0.35, t);
  float wpp = distance(camL, C) * pxL, grow = max(1.0, 0.5 * wpp / r);
  vFine = 1.0 / grow;
  vec3 toCam = normalize(camL - C), s = normalize(cross(T, toCam));
  cPos = C + s * aPart.w * r * grow;
  cNor = normalize(toCam * 0.7 + s * aPart.w * 0.7 + vec3(0.0, 0.3, 0.0));
  vBody = vec3(t, which, 0.0);
}
`;

const SHRIMP_FRAG_PARS = /* glsl */`
uniform sampler2D uNoise;
varying vec4 vPart;
varying vec4 vA;
varying vec4 vC;
varying vec3 vBody;
varying vec2 vTex;
varying float vFine;
varying float vMm;
`;

const SHRIMP_FRAG = /* glsl */`
{
  int part = int(vPart.x + 0.5);
  bool amano = vA.y > 2.0;
  float red = vA.x, code = -vA.y, cls = floor((code + 2.5) * 0.1), hue = amano || code > 2.0 ? 0.0 : vA.y, fem = vA.z, seed = vA.w, ghost = vC.w, dead = vC.z;
  float young = smoothstep(13.0, 3.5, vMm);
  vec2 off = vec2(seed * 7.13, seed * 3.71);
  float nv0 = abs(dot(normalize(vNormal), normalize(vViewPosition)));
  float cm = vMm * 0.1;
  // red pigment is an absorbing layer: thin = coral, thick = deep cherry
  vec3 absorb = vec3(LOD >= 2 ? 0.52 : 0.42, 3.05, 3.35) + vec3(0.05, -0.9, -0.3) * max(hue, 0.0) + vec3(0.25, 0.3, -0.7) * max(-hue, 0.0);
  if (cls > 0.5) absorb = cls < 1.5 ? vec3(3.5, 1.45, 0.42) : cls < 2.5 ? vec3(1.25, 1.75, 2.35) : cls < 3.5 ? vec3(0.10, 0.42, 3.6) : cls < 4.5 ? vec3(0.16, 1.35, 3.7) : cls < 5.5 ? vec3(2.5, 0.75, 2.2) : cls < 6.5 ? vec3(1.75, 2.75, 3.0) : vec3(4.6, 4.7, 4.3);   // blue, wild, yellow, orange, green, chocolate, black
  bool rl = code > 3.0 && mod(code + 2.5, 10.0) > 4.9;
  float strength = amano ? 0.0 : red * mix(0.80, 1.0, fem) * (1.0 - 0.80 * young);
  vec3 tissue = vec3(0.74, 0.64, 0.54);
  float D = 0.0, A = 1.0;
  vec3 extra = vec3(1.0);
  cRough = 0.36;

  if (part == 0) {                                  // shell plates
    vec2 q = vec2(vBody.x, vTex.y);
    vec4 n1 = texture2D(uNoise, q * 1.7 + off), n2 = texture2D(uNoise, q * 5.3 + off.yx), n3 = texture2D(uNoise, q * 9.0 + off);
    float edge = vPart.z * (LOD >= 2 ? 0.35 : 1.0), flesh = vPart.w, low = smoothstep(0.05, 0.19, abs(vTex.y));
    // sparse pigment is a scatter of single red cells over clear tissue; dense pigment closes into a solid coat
    float weak = 1.0 - strength, mott = (n2.r - 0.5) * 0.62 + (n3.r - 0.5) * 0.38;
    float cover = smoothstep(0.08, 0.62, strength * 1.16 - 0.03 + (n1.r - 0.5) * 0.42 * weak + mott * (0.25 + 0.85 * weak) - low * 0.30 * weak * (1.4 - fem));
    float cells = smoothstep(0.30, 0.70, max(n3.g, texture2D(uNoise, q * 15.0 + off.yx).g) + mott * 0.6);
    cover = mix(cover * (0.35 + 0.65 * cells), cover, smoothstep(0.45, 1.0, cover)) + 0.10 * strength;
    D = cover * mix(0.62, 2.35, strength * strength) * mix(0.42, 1.0, flesh) * mix(0.55, 1.30, n1.r * 0.45 + n2.r * 0.55) + 0.05 * strength;
    D += cover * 0.55 * smoothstep(0.55, 0.95, n3.g);                       // dark pigment cells
    float pale = smoothstep(0.35, 0.9, texture2D(uNoise, q * 6.7 + off * 1.3).g) * (0.35 + 0.65 * n1.r);
    D *= 1.0 - 0.52 * pale;                                                  // and light ones
    D *= 1.0 - 0.50 * smoothstep(0.35, 1.0, edge);                           // thin rims of the plates
    // feather lines of the gills under the lower half of the carapace
    float gill = smoothstep(0.10, 0.13, vBody.x) * smoothstep(0.27, 0.22, vBody.x) * smoothstep(0.075, 0.11, abs(vTex.y)) * smoothstep(0.175, 0.15, abs(vTex.y));
    D *= 1.0 + 0.16 * gill * sin(vBody.x * 420.0 + abs(vTex.y) * 90.0 + n1.r * 6.0);
    float groove = smoothstep(0.006, 0.0, abs(vBody.x - 0.243 + 1.6 * pow(abs(vTex.y) - 0.02, 2.0) * 3.0)) * smoothstep(0.13, 0.05, abs(vTex.y));
    D *= 1.0 + 0.25 * groove;
    float stripe = step(0.66, fract(seed * 13.7)) * (1.0 - smoothstep(0.003, 0.011, abs(vTex.y + (n2.r - 0.5) * 0.008))) * smoothstep(0.30, 0.2, vBody.x);
    D *= 1.0 - 0.72 * stripe * (0.5 + 0.5 * n1.r);
    tissue = mix(tissue * mix(0.46, 1.0, clamp(D * 1.2, 0.0, 1.0)), vec3(0.86, 0.72, 0.58), max(stripe, pale * 0.5 * cover));
    if (rl) { float e1 = vBody.x + (n1.r - 0.5) * 0.10 + (n2.r - 0.5) * 0.05, mid = smoothstep(0.015, -0.035, e1) * smoothstep(-0.29, -0.23, e1); D *= 1.0 - 0.95 * mid; tissue = mix(tissue, vec3(0.80, 0.74, 0.66), mid * 0.7); } // rili: a clear waist between a coloured head and tail
    D *= mix(0.86, 1.25, 1.0 - nv0);
    // organs that show through: dark stomach, yellow-green saddle
    float gut = smoothstep(1.0, 0.2, length(vec2((vBody.x - 0.262) / 0.052, (abs(vTex.y) - 0.035) / 0.075)));
    extra = mix(vec3(1.0), vec3(0.36, 0.30, 0.22), gut * mix(0.75, 0.30, clamp(D, 0.0, 1.0)));
    float sad = smoothstep(1.0, 0.45, length(vec2((vBody.x - 0.150) / 0.078, abs(vTex.y) / (0.052 + 0.02 * n2.r)))) * vC.x * step(0.02, vBody.x);
    tissue = mix(tissue, vec3(0.52, 0.47, 0.10) * (0.75 + 0.5 * n3.r), sad); D *= 1.0 - 0.80 * sad;
    A = 1.0 - exp(-(0.24 + 3.6 * D + 2.0 * sad + 0.9 * gut) * mix(0.55, 1.25, flesh) / max(nv0, 0.22));
    gThin = mix(0.85, 0.30, clamp(D * 0.6 * flesh + flesh * 0.3, 0.0, 1.0));
    cRough = 0.17 + 0.13 * n3.b + 0.13 * n2.r;
    #if LOD == 0
      cBump = cm * (0.00010 * n2.b + 0.0007 * n3.r);
    #endif
    if (amano) { // grey glass with rows of red-brown dashes, a pale line along the back
      D = 0.0; float row = abs(vTex.y + 0.004 * (n2.r - 0.5)) * 58.0, lane = floor(row), at = fract(vBody.x * mix(16.0, 30.0, step(4.0, lane)) + lane * 0.37 + 0.5 * n1.r);
      float dash = smoothstep(1.0, 0.45, length(vec2((at - 0.5) / mix(0.36, 0.25, step(4.0, lane)), (fract(row) - 0.5) / 0.30))) * step(1.0, lane) * step(lane, 8.0) * smoothstep(0.25, 0.5, n2.r + 0.25 * n3.b) * smoothstep(0.35, 0.29, vBody.x);
      tissue = mix(vec3(0.33, 0.31, 0.25), vec3(0.56, 0.50, 0.40), smoothstep(0.012, 0.004, abs(vTex.y)));
      tissue = mix(tissue, vec3(0.16, 0.045, 0.020), dash * 0.9); A = clamp(0.42 + 0.35 * (1.0 - nv0) + 0.5 * dash + 0.3 * gut, 0.0, 0.96);
    }
    diffuseColor.rgb = tissue * (exp(-absorb * D) + vec3(0.026, 0.013, 0.011)) * extra; // a little scatter keeps the red natural
    cSpecOcc = mix(1.5, 0.45, smoothstep(0.08, 0.2, abs(vTex.y))) * (0.45 + 0.8 * n2.r); gFilm = 1.35;
    float under = smoothstep(0.17, 0.085, vBody.y); extra *= 1.0 - 0.42 * under * under * flesh;              // the belly sits in its own shade
  } else if (part == 1) {                           // flesh inside
    float line = 1.0 - smoothstep(0.006, 0.014, abs(vTex.y)); // gut along the back
    D = strength * 0.95 + 0.10;
    diffuseColor.rgb = mix(vec3(0.36, 0.29, 0.235), vec3(0.62, 0.58, 0.50), young) * exp(-absorb * D) * mix(vec3(1.0), vec3(0.22, 0.17, 0.10), line * 0.75);
    A = mix(0.34 + 0.58 * strength, 0.30, young); gThin = 0.6; gFilm = 0.3;
  } else if (part == 2) {                           // limbs
    float t = vBody.x; bool scoop = vPart.y > 0.5 && vPart.y < 2.5;
    float joint = scoop ? max(smoothstep(0.035, 0.0, abs(t - 0.455)), smoothstep(0.03, 0.0, abs(t - 0.715)))
                        : max(smoothstep(0.03, 0.0, abs(t - 0.465)), max(smoothstep(0.022, 0.0, abs(t - 0.64)), smoothstep(0.02, 0.0, abs(t - 0.925))));
    float band = 0.5 + 0.5 * sin(t * 26.0 + vBody.y * 6.0);
    D = strength * mix(0.55, 1.25, fem) * mix(1.15, 0.55, t) * (0.72 + 0.4 * band) * (1.0 - 0.38 * joint) + 0.03;
    A = clamp(0.42 + 0.5 * D + (1.0 - nv0) * 0.25, 0.0, 0.96) * mix(1.0, 0.7, young);
    if (vPart.w > 1.5) { D *= 0.35; A = 0.55 * (1.0 - smoothstep(0.98, 1.10, t)); }
    diffuseColor.rgb = tissue * (exp(-absorb * D * mix(0.8, 1.3, 1.0 - nv0)) + 0.02);
    gThin = 0.75; cRough = 0.32; cSpecOcc = 0.5;
    A *= pow(vFine, 0.8);
  } else if (part == 3) {                           // antennae: ringed, brighter than the body
    float ring = 0.88 + 0.12 * sin(vBody.x * (vBody.y < 0.5 ? 300.0 : 150.0));
    D = (0.25 + strength * 0.9) * ring;
    diffuseColor.rgb = vec3(0.86, 0.74, 0.64) * exp(-absorb * D);
    A = 0.88 * mix(1.0, 0.5, vBody.x) * pow(vFine, 0.75) * mix(1.0, 0.6, young);
    gThin = 0.7; gFilm = 0.6;
  } else if (part == 4) {                           // swimmerets
    float hair = texture2D(uNoise, vec2(vTex.x * 0.35, vTex.y * 0.5) + off).a, rim = smoothstep(0.62, 1.0, max(abs(vTex.y), vTex.x));
    D = strength * mix(0.85, 0.22, vTex.x) * (0.6 + 0.5 * hair);
    diffuseColor.rgb = tissue * exp(-absorb * D);
    A = mix(0.62, 0.30 * smoothstep(0.30, 0.65, hair), rim); gThin = 0.9; gFilm = 0.35; cSpecOcc = 0.3;
  } else if (part == 5) {                           // tail fan
    float t = vTex.x, q = abs(vTex.y);
    vec4 n = texture2D(uNoise, vec2(t * 0.5, vTex.y * 0.35) + off);
    float fringe = max(smoothstep(0.80, 0.97, t), smoothstep(0.86, 1.0, q) * smoothstep(0.25, 0.5, t));
    float rib = smoothstep(0.10, 0.0, abs(q - 0.10)) * 0.5;
    D = strength * mix(1.9, 0.75, smoothstep(0.0, 0.85, t)) * (0.62 + 0.7 * n.r) * (1.0 - 0.75 * fringe) + rib * 0.3 * strength;
    D *= 1.0 - 0.5 * smoothstep(0.5, 0.9, texture2D(uNoise, vec2(t, vTex.y * 0.5) * 1.7 + off).g);
    diffuseColor.rgb = tissue * exp(-absorb * D);
    A = mix(clamp(0.40 + 0.36 * D, 0.0, 0.93), 0.34 * smoothstep(0.25, 0.7, n.a), fringe);
    if (amano) diffuseColor.rgb = mix(diffuseColor.rgb * 0.7, vec3(0.05, 0.02, 0.015), smoothstep(0.16, 0.05, length(vec2(t - 0.42, q * 0.4))) * 0.8);
    gThin = 0.9; cRough = 0.30; cSpecOcc = 0.6;
    #if LOD == 0
      cBump = cm * 0.0006 * n.a;
    #endif
  } else if (part == 6) {                           // eye
    float rim = pow(1.0 - nv0, 2.0);
    diffuseColor.rgb = mix(vec3(0.010, 0.007, 0.008), vec3(0.13, 0.045, 0.03), rim * 0.7);
    cRough = 0.13; gFilm = 1.5; A = 1.0;
  } else if (part == 7) {                           // egg: olive yolk, then a grey embryo with two eye dots
    float b = vC.y;
    vec3 young0 = vec3(0.40, 0.335, 0.055), mid = vec3(0.34, 0.225, 0.075), old = vec3(0.33, 0.235, 0.145);
    vec3 c = b < 0.5 ? mix(young0, mid, b * 2.0) : mix(mid, old, b * 2.0 - 1.0);
    float yolk = texture2D(uNoise, vTex * 0.6 + vPart.z).r;
    c *= (0.62 + 0.70 * yolk) * (0.82 + 0.36 * vPart.z); c = mix(c, c * vec3(1.25, 1.2, 1.05) + 0.05, pow(1.0 - nv0, 2.0));
    float dots = 0.0;
    for (int e = 0; e < 2; e++) { vec2 d = vec2((abs(fract(vTex.x - 0.25 * float(e) - vPart.z + 0.5) - 0.5)) * 1.6, vTex.y - 0.27); dots = max(dots, smoothstep(0.105, 0.065, length(d))); }
    c = mix(c, vec3(0.015, 0.01, 0.01), dots * smoothstep(0.66, 0.88, b));
    diffuseColor.rgb = c; gThin = 0.45; cRough = 0.24; A = 0.96; cSpecOcc = 0.5;
  } else {                                          // head parts
    float tint = vPart.z, t = vTex.x;
    D = strength * (tint > 0.9 ? mix(0.95, 0.40, t) : tint > 0.4 ? 1.35 : tint > 0.2 ? 0.55 + strength : 0.95) * (0.7 + 0.5 * texture2D(uNoise, vTex * 0.4 + off).r);
    if (tint < 0.1) D *= 1.0 - 0.35 * pow(abs(cos(t * 7.85)), 10.0);
    diffuseColor.rgb = tissue * exp(-absorb * D * mix(0.85, 1.2, 1.0 - nv0));
    A = clamp(1.0 - exp(-(0.75 + 2.2 * D) * vPart.w / max(nv0, 0.25)), 0.0, 1.0);
    if (tint > 0.9) A *= 0.85 - 0.45 * smoothstep(0.75, 1.0, max(abs(vTex.y), t));
    gThin = 0.8; cSpecOcc = 0.6;
  }
  if (part != 6 && part != 7) A *= mix(1.0, 0.62, young);

  // a dead shrimp turns milky pink-orange and opaque
  if (dead > 0.0 && part != 6) {
    float m = dead * (0.80 + 0.2 * texture2D(uNoise, vBody.xy * 2.0 + off).r);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.36, 0.23) * mix(0.85, 1.1, nv0), m);
    A = mix(A, max(A, part == 0 || part == 1 ? 0.98 : A), dead); gThin = mix(gThin, 0.35, dead); gFilm *= 1.0 - 0.5 * dead;
  }
  // an empty shell: colourless film, visible by its rims and highlights
  if (ghost > 0.5) {
    if (part == 1 || part == 7) AQ_GONE
    float rim = pow(1.0 - nv0, 1.6), e = part == 0 ? smoothstep(0.4, 1.0, vPart.z) : 0.25;
    diffuseColor.rgb = vec3(0.84, 0.76, 0.66) * (part == 6 ? 0.7 : 1.0);
    A = clamp(0.10 + 0.50 * rim + 0.30 * e, 0.0, 0.8) * (part == 2 || part == 3 ? vFine * 0.7 : 1.0);
    gThin = 0.9; gFilm = 1.1; cRough = 0.25;
  }
  gThinColor = diffuseColor.rgb * exp(-absorb * D * 0.25) * 1.1;
  diffuseColor.a = A;
  if (diffuseColor.a < 0.02) AQ_GONE
}
`;

function shrimpMaterial(lod, shared) {
  return creatureMaterial({
    name: 'shrimp' + lod, uniforms: shared, defines: lod > 1 ? { LOD: lod, AQ_VL: 3, AQ_BODY: 1, AQ_CORNER: 'aqBody(vAqW, normalize(vNormal), normalize(vViewPosition), gl_Position);' } : { LOD: lod }, transparent: true, bump: lod === 0,
    vertPars: SHRIMP_VERT_PARS, vert: SHRIMP_VERT, fragPars: SHRIMP_FRAG_PARS, frag: SHRIMP_FRAG,
  });
}

/* ------------------------------------------------- instanced draw lists */

// An InstancedMesh plus extra vec4 attributes, refilled every frame. Grows (rarely) by doubling.
class InstanceBatch {
  constructor(parent, geometry, material, names, capacity, renderOrder = 0) {
    this.geometry = geometry; this.names = names; this.n = 0;
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = renderOrder; this.mesh.layers.enable(1);   // seen in the side panes
    this.mesh.count = 0; this.mesh.visible = false; this.mesh.raycast = () => {}; // picking uses proxies
    parent.add(this.mesh);
    this.allocate(capacity);
  }
  allocate(capacity) {
    this.capacity = capacity;
    this.geometry.dispose(); this.mesh.dispose(); // frees the old GPU buffers
    this.mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.arrays = this.names.map((name) => {
      const at = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      at.setUsage(THREE.DynamicDrawUsage); this.geometry.setAttribute(name, at); return at;
    });
  }
  begin(need) { this.n = 0; if (need > this.capacity) this.allocate(Math.max(need, this.capacity * 2)); }
  // Basis: fwd (X), up (Y), side = fwd × up (Z), uniform scale s.
  matrix(p, f, u, s) {
    const m = this.mesh.instanceMatrix.array, o = this.n * 16;
    m[o] = f.x * s; m[o + 1] = f.y * s; m[o + 2] = f.z * s; m[o + 3] = 0;
    m[o + 4] = u.x * s; m[o + 5] = u.y * s; m[o + 6] = u.z * s; m[o + 7] = 0;
    m[o + 8] = (f.y * u.z - f.z * u.y) * s; m[o + 9] = (f.z * u.x - f.x * u.z) * s; m[o + 10] = (f.x * u.y - f.y * u.x) * s; m[o + 11] = 0;
    m[o + 12] = p.x; m[o + 13] = p.y; m[o + 14] = p.z; m[o + 15] = 1;
  }
  set(k, a, b, c, d) { const t = this.arrays[k].array, o = this.n * 4; t[o] = a; t[o + 1] = b; t[o + 2] = c; t[o + 3] = d; }
  end() {
    this.mesh.count = this.n; this.mesh.visible = this.n > 0;
    if (!this.n) return;
    const part = globalThis.AQ_PART && this.n < this.capacity * 0.7, send = (at, w) => { at.clearUpdateRanges(); if (part) at.addUpdateRange(0, this.n * w); at.needsUpdate = true; };
    send(this.mesh.instanceMatrix, 16); for (const at of this.arrays) send(at, 4);
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.dispose(); this.geometry.dispose(); }
}

// Soft contact shadows under everything that stands on a surface: one draw call.
class ContactShadows {
  constructor(parent) {
    const N = 64, d = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.hypot((x + 0.5) / N * 2 - 1, (y + 0.5) / N * 2 - 1);
      d[(y * N + x) * 4 + 3] = 255 * Math.pow(clamp(1 - r, 0, 1), 1.7);
    }
    this.tex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter; this.tex.needsUpdate = true;
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.tex } }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: 'attribute vec4 iFade; varying vec2 vUv; varying float vF; void main(){ vUv = uv; vF = iFade.x; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position.x, position.y, position.z * iFade.y, 1.0); }',
      fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; varying float vF; void main(){ gl_FragColor = vec4(0.02, 0.012, 0.008, texture2D(uMap, vUv).a * vF); }',
    });
    this.batch = new InstanceBatch(parent, g, this.material, ['iFade'], 128, -1); this.batch.mesh.userData.noMirror = true;
    this.off = new THREE.Vector3();
  }
  begin(n) { this.batch.begin(n); }
  // length along fwd, width/length ratio, strength 0..1
  add(pos, fwd, up, length, ratio, strength) {
    if (strength < 0.02 || this.batch.n >= this.batch.capacity) return;
    this.off.copy(pos).addScaledVector(up, 0.05);
    this.batch.matrix(this.off, fwd, up, length); this.batch.set(0, strength, ratio, 0, 0); this.batch.n++;
  }
  end() { this.batch.end(); }
  dispose() { this.batch.dispose(); this.material.dispose(); this.tex.dispose(); }
}

// Draws any number of shrimp and empty shells. Every item needs:
//   close (true = always the macro model), pos, fwd, up (Vector3), len (cm), red, hue, fem, seed, gait, swim, curl, pick, saddle, berried, milky, ghost, pitch, lift, limp, turn
class ShrimpDrawer {
  constructor(parent, shared, quality) {
    this.shared = shared;
    this.names = ['iA', 'iB', 'iC', 'iD'];
    this.materials = [0, 1, 2, 3].map((l) => shrimpMaterial(l, shared));
    this.lods = [0, 1, 2, 3, 0].map((l, i) => new InstanceBatch(parent, buildShrimpGeometry(l, i === 4), this.materials[l], this.names, [8, 32, 64, 64, 8][i], 2));
    this.eggs = [0, 1].map((l) => new InstanceBatch(parent, buildEggGeometry(l === 0), this.materials[l], this.names, [4, 16][l], 1));
    for (const b of [this.lods[0], this.lods[3], this.lods[4], this.eggs[0]]) b.mesh.userData.noMirror = true; // macro and tiny models are not worth a reflection
    this.maxNear = quality === 'low' ? 2 : 5; this.maxMid = quality === 'low' ? 8 : 16; this.maxLow = quality === 'low' ? 30 : 46;
    this.nearPx = quality === 'low' ? 260 : 170; this.farPx = quality === 'low' ? 70 : 54;
    this.list = []; this.v = new THREE.Vector3(); this.frustum = new THREE.Frustum(); this.pm = new THREE.Matrix4(); this.sphere = new THREE.Sphere();
    this.byDepth = (a, b) => b._depth - a._depth;
  }
  draw(items, count, camera) {
    const list = this.list; list.length = 0;
    const px = this.shared.uPx.value;
    if (camera) { this.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pm); }
    for (let i = 0; i < count; i++) {
      const it = items[i];
      if (camera) {
        this.sphere.center.copy(it.pos); this.sphere.radius = it.len * 1.1;
        if (!this.frustum.intersectsSphere(this.sphere)) continue;
        it._depth = this.v.copy(it.pos).applyMatrix4(camera.matrixWorldInverse).z * -1;
        it._size = it.len / (Math.max(0.5, it._depth) * px);
      } else { it._depth = 0; it._size = 60; }
      list.push(it);
    }
    list.sort(this.byDepth);
    // the closest large ones get the macro model
    let near = 0, mid = 0, low = 0; for (const it of list) if (it.close) near++;
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i];
      it._lod = it.close ? 0 : it._size > this.nearPx && near < this.maxNear ? (near++, it._size > 380 ? 0 : 4) : it._size > this.farPx && mid < this.maxMid ? (mid++, 1) : it._size > 24 && it.len > 0.85 && (low < this.maxLow || it._size > 90) ? (low++, 2) : 3;
    }
    for (const b of this.lods) b.begin(list.length);
    for (const b of this.eggs) b.begin(list.length);
    for (const it of list) {
      this.write(this.lods[it._lod], it);
      if (it.berried > 0 && !it.ghost && it._lod !== 2 && it._lod !== 3) this.write(this.eggs[it._lod % 4], it);
    }
    for (const b of this.lods) b.end();
    for (const b of this.eggs) b.end();
  }
  write(b, it) {
    b.matrix(it.pos, it.fwd, it.up, it.len);
    b.set(0, it.red, it.amano ? 5 : it.hue, it.amano ? 0.55 : it.fem, it.seed);
    b.set(1, it.gait % 64, it.swim, it.curl, Math.round(clamp(it.pick, 0, 1) * 31) + 32 * Math.round((it.groom || 0) * 31) + 1024 * Math.round((it.holdK || 0) * 31) + 32768 * ((it.groomAt || 0) + ((it.groomSide || 1) > 0 ? 3 : 0)));
    b.set(2, it.saddle, it.berried, it.milky, it.ghost);
    b.set(3, it.pitch - it.tilt, it.lift, it.limp, it.turn);
    b.n++;
  }
  dispose() { for (const b of this.lods) b.dispose(); for (const b of this.eggs) b.dispose(); for (const m of this.materials) m.dispose(); }
}

/* ------------------------------------------------------- the living place */

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _n = new THREE.Vector3(), _q = new THREE.Vector3(), _t = new THREE.Vector3(), _w = new THREE.Vector3();
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

// What the animals know about the tank: ground, perches, glass, water level, and how far the nearest solid thing is.
class Habitat {
  constructor({ groundAt, perches, tankSize, sdf, soft, pond = null }) {
    this.pond = pond; this.sdf = sdf || null; this.soft = soft || null; this.groundAt = groundAt; this.readPerches = perches;
    this.L = tankSize?.L ?? 41; this.H = tankSize?.H ?? 34; this.W = tankSize?.W ?? 25; this.waterY = this.H - 2;
    this.spots = []; this.key = ''; this.food = new THREE.Vector3(this.L * 0.025, 0, this.W * 0.21); // where scene.js drops the pellets
    this.rand = makeRng(99); this.rough = 0; this.litter = []; this.stones = [];
  }
  // Re-reads perches only when something they depend on has changed. Returns true then.
  update(state) {
    const t = state.tank || {}, h = state.hard || {}, p = state.plants || {}, g = state.gear || {};
    const r = (v) => Math.round((v || 0) * 8);
    this.rough = { quartz: 0.13, dark: 0.13, active: 0.12 }[t.soil] || 0; // loose grains lie on top of the ground surface
    const key = [t.L, t.H, t.W, t.soil, t.soilDepth, h.wood, h.stone, h.cave, r(h.leaves), g.filter, r(p.moss), r(p.stems), r(p.floats), r(p.anubias), r(p.roots)].join();
    this.L = t.L || this.L; this.H = t.H || this.H; this.W = t.W || this.W;
    this.waterY = Math.max(3, (this.H - 2) * (t.water ?? 1));
    // where scene.js lays the dry almond leaves: x, z, radius (they would hide a shrimp in a macro shot)
    const k = clamp(Math.min(this.L / 41, this.H / 34, this.W / 25), 0.6, 1.35); this.litter = (h.leaves || 0) > 0.02 ? [[-0.30, 0.62, 3.3], [0.26, 0.66, 2.7], [-0.70, 0.24, 2.5], [0.72, 0.60, 2.4]].map(([u, w, r]) => [u * this.L / 2, w * this.W / 2, r * k]) : [];
    if (key === this.key) return false;
    this.key = key;
    this.food.set(this.L * 0.025, 0, this.W * 0.21);
    let list = [];
    try { list = this.readPerches() || []; } catch (e) { list = []; }
    this.spots = list.filter((s) => s && s.pos && s.normal).map((s) => ({ pos: s.pos.clone(), up: s.normal.clone().normalize(), kind: s.kind, user: null, axis: null }));
    this.stones = this.spots.filter((s) => s.kind === 'stone').map((s) => s.pos); this.findAxes(); this.seatOnLeaves(); return true;
  }
  // Which way a branch runs at a perch: main direction of the neighbouring perches in the tangent plane.
  findAxes() {
    const solid = this.spots.filter((s) => s.kind === 'wood' || s.kind === 'moss'), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (const s of this.spots) {
      if (s.kind !== 'wood' && s.kind !== 'moss') continue;
      a.set(1, 0, 0).addScaledVector(s.up, -s.up.x); if (a.lengthSq() < 0.1) a.set(0, 0, 1); a.addScaledVector(s.up, -a.dot(s.up)).normalize(); b.crossVectors(s.up, a);
      let xx = 0, yy = 0, xy = 0;
      for (const o of solid) if (o !== s) { d.copy(o.pos).sub(s.pos); const q = d.lengthSq(), w = Math.exp(-q / 14) * Math.max(0, o.up.dot(s.up)); if (w < 0.02 || q < 0.01) continue; const u = d.dot(a), v = d.dot(b), k = w / q; xx += u * u * k; yy += v * v * k; xy += u * v * k; }
      if (xx + yy < 0.05) continue;
      const an = 0.5 * Math.atan2(2 * xy, xx - yy); s.axis = new THREE.Vector3().addScaledVector(a, Math.cos(an)).addScaledVector(b, Math.sin(an)).normalize();
    }
  }
  // The perches on broad leaves are rough guesses: puts them onto the upper side of the real blade.
  seatOnLeaves() {
    if (!this.soft) return; for (const s of this.spots) if (s.kind === 'leaf') { _q.copy(s.pos); _q.y += 0.9; const d = this.leafy(_q, _n); if (d > 1.9 || _n.y < 0.45) continue; s.pos.copy(_q).addScaledVector(_n, -d); s.up.copy(_n); }
  }
  inside(x, z, m, out) { out.x = clamp(x, -this.L / 2 + m, this.L / 2 - m); out.z = clamp(z, -this.W / 2 + m, this.W / 2 - m); if (this.zone) out.z = clamp(out.z, this.zone[0] + m, this.zone[1] - m); if (this.pond) this.pond(out, this.waterY - 1.1); }
  // Point on the soil and its normal.
  soil(x, z, pos, up) {
    let lift = this.rough; if (lift) for (const q of this.stones) if (Math.abs(q.x - x) < 1.3 && Math.abs(q.z - z) < 1.3) { lift = 0; break; } // bare rock has no loose grains
    const e = 0.22, y = this.groundAt(x, z) + lift;
    pos.set(x, y, z);
    if (up) up.set(this.groundAt(x - e, z) - this.groundAt(x + e, z), 2 * e, this.groundAt(x, z - e) - this.groundAt(x, z + e)).normalize();
  }
  // A free perch accepted by `score(spot)` (higher is better, <= 0 rejected); samples to stay cheap.
  find(score, who, samples = 24, ok = null) {
    let best = null, top = 0;
    const n = this.spots.length; if (!n) return null;
    for (let i = 0; i < samples; i++) {
      const s = this.spots[(this.rand() * n) | 0];
      if (s.user && s.user !== who) continue;
      if (s.pos.y > this.waterY - 0.6 || (ok && !ok(s.pos))) continue;
      const v = score(s) * (0.6 + 0.4 * this.rand());
      if (v > top) { top = v; best = s; }
    }
    return best;
  }

  /* distance to wood, stones, cave, gear (and to the bag or the siphon while they are in the tank: always asked live) */
  // biofilm: grazed bare under the feet, grows back in a few minutes of screen time
  cell(x, z) { return clamp(((x / this.L + 0.5) * 24) | 0, 0, 23) + 24 * clamp(((z / this.W + 0.5) * 14) | 0, 0, 13); }
  filmAt(x, z) { const q = this.lawn ||= Float32Array.from({ length: 336 }, () => 0.35 + 0.6 * this.rand()); return q[this.cell(x, z)]; }
  lush(s) { return s.film ??= 0.3 + 0.65 * this.rand(); }
  film(a) { return a.spot ? this.lush(a.spot) : this.filmAt(a.base.x, a.base.z); }
  eatFilm(a, dt) { const e = dt * 0.012 * (0.4 + 0.3 * a.len); if (a.spot) { this.lush(a.spot); return (a.spot.film = Math.max(0.03, a.spot.film - e * 1.6)); } this.filmAt(0, 0); const i = this.cell(a.base.x, a.base.z); return (this.lawn[i] = Math.max(0.05, this.lawn[i] - e * 0.5)); }
  regrow(dt) { const g = dt * 0.0035; for (const s of this.spots) if (s.film != null && !s.user) s.film = Math.min(1, s.film + g); if (this.lawn) for (let i = 0; i < 336; i++) this.lawn[i] = Math.min(1, this.lawn[i] + g * 0.7); }
  solid(p, normal) { return this.sdf ? this.sdf(p.x, p.y, p.z, normal) : 1000; }
  solidAt(x, y, z) { return this.sdf ? this.sdf(x, y, z) : 1000; }
  // Height of the ground under a point. groundAt() gives the top of a stone, so below an overhang the lowest height nearby counts.
  floor(x, y, z) {
    const g = this.groundAt(x, z); if (g < y + 0.9 || this.solidAt(x, y, z) < 0.02) return g; let m = g; for (let k = 0; k < 8; k++) m = Math.min(m, this.groundAt(x + Math.cos(k * 0.785) * 2.2, z + Math.sin(k * 0.785) * 2.2)); return m;
  }
  /* stems and broad leaves: nothing solid, but everybody would rather go around them. 5 = nothing near (also when scene.js sends no `soft`) */
  leafy(p, normal) { return this.soft ? this.soft(p.x, p.y, p.z, normal) : 5; }
  leafyAt(x, y, z) { return this.soft ? this.soft(x, y, z) : 5; }
  // A sidestep must not press the path into wood or stone: takes that part out of `dodge` when a solid is near p.
  bend(dodge, p, r, dt) { const d = this.solid(p, _n); if (d > r + 0.7) return; const into = dodge.dot(_n); if (into < 0) dodge.addScaledVector(_n, -into * (d < r + 0.3 ? 1 : ease(16, dt))); }
  // Moves p away from plants until rs is free, at most `max`.
  offLeaves(p, rs, max = 9) { if (this.soft) for (let k = 0; k < 2 && max > 0; k++) { const d = this.leafy(p, _n); if (d >= rs) return; const m = Math.min(rs - d, max); p.addScaledVector(_n, m); max -= m; } }
  // Is the soil here taken by something a body of this length would run into?
  blocked(x, z, len = 2.4) { const y = this.groundAt(x, z) + this.rough + 0.165 * len; return this.solidAt(x, y, z) < 0.10 * len || this.leafyAt(x, y, z) < 0.075 * len; }
  bare(x, z, len) { const r = len * 0.36; return !(this.blocked(x, z, len) || this.blocked(x + r, z, len) || this.blocked(x - r, z, len) || this.blocked(x, z + r, len) || this.blocked(x, z - r, len)); }
  // Moves p out of solids so that they stay r away. `max` limits the correction of one step. Returns the outward normal or null.
  keepOut(p, r, max = 9) {
    let hit = null;
    for (let k = 0; k < 3; k++) { const d = this.solid(p, _n); if (d >= r) break; const s = Math.min(r - d, max); p.addScaledVector(_n, s); max -= s; hit = _n; if (max <= 0) break; }
    return hit;
  }
  // Open water with r to spare on every side?
  free(p, r, rs = 0) {
    return (rs === 0 || this.leafy(p) > rs) && Math.abs(p.x) < this.L / 2 - r && Math.abs(p.z) < this.W / 2 - r && p.y < this.waterY - r * 0.6 && p.y > this.floor(p.x, p.y, p.z) + r && this.solid(p) > r;
  }
  // Can something of radius r move straight from a to b? Walks along the line in steps as long as the distance field allows.
  // rs > 0: stems and leaves have to stay that far away, too.
  clear(a, b, r, rs = 0) {
    const len = a.distanceTo(b), e0 = rs > 0 ? this.leafy(a) : 5; let t = 0; // whoever is squeezed between stems may still leave: the wished distance grows from the present one
    for (let k = 0; k < 40 && t < len; k++) {
      _q.copy(a).lerp(b, t / len); const d = this.solid(_q), near = Math.min(t, len - t), need = Math.min(r, 0.05 + near * 0.8); // both ends may touch a surface
      if (d < need || _q.y < this.floor(_q.x, _q.y, _q.z) + Math.min(r, need)) return false; let go = d - r * 0.9;
      if (rs > 0 && this.soft) { const e = this.leafy(_q); if (e < 0.96 * Math.min(rs, e0 * 0.8 + t * 0.4, 0.03 + (len - t) * 0.7)) return false; go = Math.min(go, e - rs * 0.8); } t += Math.max(0.3, go);
    }
    return true;
  }
  // A random open point that can be reached in a straight line. `pick(p)` scores it (<= 0 no).
  openPoint(from, r, out, pick, tries = 26, rs = 0) {
    let top = 0; const g = this.rand;
    for (let k = 0; k < tries; k++) {
      _w.set((g() - 0.5) * (this.L - 2 * r - 1), 0, (g() - 0.5) * (this.W - 2 * r - 1)); const lo = this.groundAt(_w.x, _w.z) + r + 0.4; _w.y = lerp(lo, this.waterY - r - 0.3, g());
      const v = pick(_w); if (v <= top || !this.free(_w, r + 0.2, rs && rs + 0.15) || !this.clear(from, _w, r, rs)) continue; top = v; out.copy(_w);
    }
    return top > 0;
  }
  // Next point to swim to on the way to `goal`: the goal itself when it is in sight, otherwise a remembered detour around the obstacle.
  // Plants are avoided while any gap is found; when there is none, nav.bush tells the swimmer to push through slowly.
  route(a, from, goal, r, dt, rs = 0) {
    const n = (a.nav ||= { t: 0, on: false, bush: false, via: new THREE.Vector3(), old: new THREE.Vector3(99, 0, 0) }); n.t -= dt;
    if (n.t > 0 && !(n.on && n.via.distanceTo(from) < 0.8)) return n.on ? n.via : goal;
    n.t = 0.35 + 0.2 * this.rand(); if (this.clear(from, goal, r, rs)) { n.on = n.bush = false; return goal; }
    if (n.on) { n.old.copy(n.via); if (n.via.distanceTo(from) > 1.2 && this.clear(from, n.via, r, n.bush ? 0 : rs)) return n.via; }
    const far = from.distanceTo(goal), look = (q) => this.openPoint(from, r, n.via, (p) => { const d = p.distanceTo(from); if (d < 2 || d > 17) return 0; return 60 - p.distanceTo(goal) - 0.35 * d - (p.distanceTo(n.old) < 2.5 ? 12 : 0) + (p.distanceTo(goal) < far + 6 && this.clear(p, goal, r, q) ? 25 : 0); }, 22, q);
    n.bush = false; n.on = look(rs); if (n.on || !rs || !this.soft) return n.on ? n.via : goal;
    n.bush = true; n.t = 0.9; if (this.clear(from, goal, r)) return goal; n.on = look(0); return n.on ? n.via : goal;
  }
  // One step of free swimming: `want` is the wished velocity; obstacles bend it, walls, ground and surface stop it.
  // rs: wished distance from stems and leaves; they slow it down and steer it aside, but never stop or jerk it.
  glide(p, vel, want, r, grip, dt, side = 1, rs = 0) {
    const parts = Math.max(1, Math.ceil(vel.length() * dt / 0.3)), h = dt / parts;
    for (let k = 0; k < parts; k++) {
      const sp = want.length(); _t.copy(want);
      if (sp > 0.2) {
        _q.copy(p).addScaledVector(want, (r + 0.5 + sp * 0.22) / sp); const d = this.solid(_q, _n), room = r + 0.7;
        if (d < room) { const q = clamp((room - d) / room, 0, 1), into = Math.min(0, _t.dot(_n)); _t.addScaledVector(_n, -into * q * 1.1); _d.crossVectors(_n, UP); if (_d.lengthSq() < 0.04) _d.set(1, 0, 0); _t.addScaledVector(_d.normalize(), -into * q * 0.8 * side); }
      }
      if (rs > 0 && this.soft) {
        if (sp > 0.2) { // a stem ahead: slide past it on the side where the way is shorter
          _q.copy(p).addScaledVector(want, (rs + 0.35 + sp * 0.16) / sp); const d = this.leafy(_q, _n), room = rs + 0.35;
          if (d < room) { const q = 1 - Math.max(0, d) / room, into = Math.min(0, _t.dot(_n)); _t.addScaledVector(_n, -into * q * 1.05); _d.crossVectors(_n, UP); if (_d.lengthSq() < 0.04) _d.set(1, 0, 0); _d.normalize(); const s = _t.dot(_d); _t.addScaledVector(_d, -into * q * 0.75 * (Math.abs(s) > sp * 0.12 ? Math.sign(s) : side)); }
        }
        const d = this.leafy(p, _n); if (d < rs) { const q = 1 - Math.max(0, d) / rs, into = Math.min(0, _t.dot(_n)); _t.multiplyScalar(1 - 0.35 * q).addScaledVector(_n, -into * q + (1.2 + sp * 0.35) * q); }
      }
      vel.lerp(_t, ease(grip, h)); p.addScaledVector(vel, h);
      const n = this.keepOut(p, r, Math.max(0.05, 14 * h + vel.length() * h)); if (n) { const into = vel.dot(n); if (into < 0) vel.addScaledVector(n, -into); }
      const X = this.L / 2 - r, Z = this.W / 2 - r, lo = this.floor(p.x, p.y, p.z) + r, hi = this.waterY - r * 0.6;
      if (Math.abs(p.x) > X) { p.x = clamp(p.x, -X, X); vel.x *= 0.2; } if (Math.abs(p.z) > Z) { p.z = clamp(p.z, -Z, Z); vel.z *= 0.2; }
      if (p.y < lo) { p.y += Math.min(lo - p.y, 14 * h + 0.05); vel.y = Math.max(vel.y, 0); } if (p.y > hi) { p.y = hi; vel.y = Math.min(vel.y, 0); }
    }
  }
  // Finds an arc from one surface to another that no part of the way touches anything. `lift`: height of the body centre over the path.
  // First between the plants (rs); if that fails and `push` is allowed, slowly through them: hop.bush.
  plan(hop, from, fromUp, to, toUp, rise0, rise1, speed, r, lift = 0, rs = 0, push = true) {
    if (!this.soft) rs = 0; hop.bush = false;
    for (const q of rs ? (push ? [rs, 0] : [rs]) : [0]) for (const [k, side] of ARCS) { hop.set(from, fromUp, to, toUp, rise0 * k, rise1 * k, speed, side); if (this.arcClear(hop, r, lift, q)) { if (rs && !q) { hop.bush = true; hop.dur *= 1.7; } return true; } }
    return false;
  }
  arcClear(hop, r, lift, rs = 0) {
    const N = Math.max(8, Math.ceil(hop.len / (rs ? 0.5 : 0.7)));
    for (let i = 1; i < N; i++) {
      const u = i / N; hop.at(u, _q); const near = Math.min(u, 1 - u) * hop.len, need = Math.min(r, 0.04 + near * 0.55), g = this.floor(_q.x, _q.y + lift, _q.z); _q.y += lift;
      if (_q.y < g + Math.min(r * 0.7, need) + lift * 0.5 || _q.y > this.waterY - 0.25 || Math.abs(_q.x) > this.L / 2 - Math.min(r, need) || Math.abs(_q.z) > this.W / 2 - Math.min(r, need) || this.solid(_q) < need || (rs && this.leafy(_q) < Math.min(rs, 0.02 + near * 0.5))) return false;
    }
    return true;
  }
}
// arcs that are tried in turn: height factor, sideways bulge (share of the distance)
const ARCS = [[1, 0], [1.5, 0], [1, 0.35], [1, -0.35], [2.2, 0], [1.6, 0.6], [1.6, -0.6], [0.45, 0], [1, 1], [1, -1]];

// Cubic path through the water or over a surface, reused by shrimp and fish.
class Hop {
  constructor() { this.p = [0, 1, 2, 3].map(() => new THREE.Vector3()); this.u = 0; this.dur = 1; this.len = 1; this.bush = false; }
  set(from, fromUp, to, toUp, rise0, rise1, speed, side = 0) {
    const d = from.distanceTo(to), sx = (to.z - from.z) * side, sz = -(to.x - from.x) * side;
    this.p[0].copy(from); this.p[3].copy(to);
    this.p[1].copy(from).lerp(to, 0.28).addScaledVector(fromUp, rise0); this.p[1].x += sx; this.p[1].z += sz;
    this.p[2].copy(from).lerp(to, 0.72).addScaledVector(toUp, rise1); this.p[2].x += sx; this.p[2].z += sz;
    this.len = d * (1 + Math.abs(side) * 0.6) + (rise0 + rise1) * 0.6; this.dur = Math.max(0.35, this.len / speed); this.u = 0;
  }
  at(u, pos, tan) {
    const [a, b, c, d] = this.p, q = 1 - u, k0 = q * q * q, k1 = 3 * q * q * u, k2 = 3 * q * u * u, k3 = u * u * u;
    pos.set(a.x * k0 + b.x * k1 + c.x * k2 + d.x * k3, a.y * k0 + b.y * k1 + c.y * k2 + d.y * k3, a.z * k0 + b.z * k1 + c.z * k2 + d.z * k3);
    if (tan) {
      const j0 = 3 * q * q, j1 = 6 * q * u, j2 = 3 * u * u;
      tan.set(j0 * (b.x - a.x) + j1 * (c.x - b.x) + j2 * (d.x - c.x), j0 * (b.y - a.y) + j1 * (c.y - b.y) + j2 * (d.y - c.y), j0 * (b.z - a.z) + j1 * (c.z - b.z) + j2 * (d.z - c.z));
    }
  }
}

// Turns a (unit fwd, unit up) frame towards a target frame without allocation.
function steerFrame(fwd, up, tf, tu, k) {
  up.lerp(tu, k); if (up.lengthSq() < 1e-6) up.copy(tu); up.normalize();
  if (fwd.dot(tf) < -0.92) fwd.addScaledVector(_d.crossVectors(up, fwd), 0.25); // avoid passing through zero on a half turn
  fwd.lerp(tf, k); fwd.addScaledVector(up, -fwd.dot(up));
  if (fwd.lengthSq() < 1e-6) fwd.set(up.y, -up.x, 0);
  fwd.normalize();
}

// Closest distance between two bodies seen as segments (centre ± half along the heading). `out` gets the vector from b to a.
function bodyDistance(p, f, h, q, g, k, out) {
  const rx = p.x - q.x, ry = p.y - q.y, rz = p.z - q.z, b = f.dot(g), c = rx * f.x + ry * f.y + rz * f.z, e = rx * g.x + ry * g.y + rz * g.z, den = 1 - b * b;
  let s = den > 1e-4 ? clamp((b * e - c) / den, -h, h) : 0, t = clamp(b * s + e, -k, k); s = clamp(b * t - c, -h, h);
  out.set(rx + f.x * s - g.x * t, ry + f.y * s - g.y * t, rz + f.z * s - g.z * t); return out.length();
}

// Everybody with a body, so that nobody swims through anybody. Fish use pos/fwd/w (half width per length), shrimp mid/f0.
class Crowd {
  constructor() { this.fish = []; this.shrimp = []; }
  // Sum of pushes on a body (centre p, heading f, half length, radius) from everyone closer than `range`; returns the smallest gap.
  push(self, p, f, half, r, range, out, skip = null) {
    let least = 99;
    const add = (o, q, g, len, ro) => {
      if (o === self || o === skip) return; const reach = half + len * 0.42 + r + ro + range; if (Math.abs(p.x - q.x) > reach || Math.abs(p.y - q.y) > reach || Math.abs(p.z - q.z) > reach) return;
      const gap = bodyDistance(p, f, half, q, g, len * 0.42, _d) - r - ro; if (gap >= range) return; least = Math.min(least, gap);
      const l = _d.length(); if (l < 0.02) _d.set(p.x - q.x + 0.01, p.y - q.y + 0.02, p.z - q.z); out.addScaledVector(_d.normalize(), (range - gap) / range);
    };
    for (const o of this.fish) add(o, o.pos, o.fwd, o.len, o.w * o.len);
    const R = half + r + range; for (const o of this.shrimp) { const e = R + o.len * 0.506, m = o.mid; if (p.x - m.x > e || m.x - p.x > e || p.z - m.z > e || m.z - p.z > e || p.y - m.y > e || m.y - p.y > e) continue; add(o, m, o.f0, o.len, 0.085 * o.len); }
    return least;
  }
  // Room for a body at rest? Looks at where the others are and at where they are going to land.
  room(self, p, f, half, r, air = 0.1) {
    for (const o of this.fish) if (o !== self && (bodyDistance(p, f, half, o.pos, o.fwd, o.len * 0.42, _d) < r + o.w * o.len + air || (o.claimed && bodyDistance(p, f, half, o.claim, o.fwd, o.len * 0.42, _d) < r + o.w * o.len + air))) return false;
    for (const o of this.shrimp) if (o !== self && Math.abs(o.claim.x - p.x) < half + o.len + r && Math.abs(o.claim.z - p.z) < half + o.len + r && bodyDistance(p, f, half, _w.copy(o.claim).addScaledVector(o.u0, 0.165 * o.len), o.f0, o.len * 0.42, _d) < r + 0.10 * o.len + air) return false;
    return true;
  }
}


/* ---------------------------------------------------------- shrimp life */

const WET = new Set(['swim', 'surf', 'flick', 'race', 'home']); // modes in open water
const _e2 = new THREE.Vector3(), _p2 = new THREE.Vector3();

class Shrimp {
  constructor(id) {
    this.id = id; this.seed = hashId(id, 1); this.rand = makeRng((hashId(id, 2) * 4294967296) >>> 0);
    this.base = new THREE.Vector3(); this.pos = new THREE.Vector3(); this.fwd = new THREE.Vector3(1, 0, 0); this.up = new THREE.Vector3(0, 1, 0);
    this.f0 = new THREE.Vector3(1, 0, 0); this.u0 = new THREE.Vector3(0, 1, 0); this.tf = new THREE.Vector3(1, 0, 0); this.tu = new THREE.Vector3(0, 1, 0);
    this.goal = new THREE.Vector3(); this.claim = new THREE.Vector3(); this.centre = new THREE.Vector3(); this.mid = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.dodge = new THREE.Vector3(); this.close = false; this.feel = this.rand() * 0.2; this.liftTo = 0; this.tiltTo = 0; this.tilt = 0; this.prey = false; this.watched = null; this.bait = null; this.still = 0; this.nav = null; this.sideways = this.rand() < 0.5 ? -1 : 1; this.racer = false; this.hop = new Hop(); this.spot = null;
    this.mode = 'new'; this.timer = 0; this.step = 0; this.cool = this.rand() * 60;
    this.len = 1; this.red = 0.8; this.hue = 0; this.fem = 1; this.gait = this.rand(); this.swim = 0; this.curl = 0; this.pick = 0;
    this.saddle = 0; this.berried = 0; this.milky = 0; this.ghost = 0; this.pitch = 0; this.lift = 0; this.limp = 0; this.turn = 0;
    this.roll = 0; this.side = this.rand() < 0.5 ? -1 : 1; this.state = 'ok'; this.shade = 1; this.gather = false; this.jam = false; this.wait = 0;
    this.mind = newMind(id, this.rand()); this.groom = 0; this.groomTo = 0; this.groomAt = 0; this.hold = null; this.holdK = 0; this.film = 0.5; this.sated = 1;
  }
}

const TINT = { blue: 1, wild: 2, yellow: 3, orange: 4, green: 5, choco: 6, black: 7 };
class ShrimpColony {
  constructor(habitat, calm, crowd) {
    this.h = habitat; this.calm = calm; this.crowd = crowd; this.map = new Map(); this.all = crowd.shrimp; this.remains = []; this.baits = []; this.mating = false; this.bride = null; this.shells = []; this.shellCount = 0; this.moultSpots = [];
    this.stress = 0; this.food = 0; this.started = false; this.time = 0; this.focus = null; this.toEye = new THREE.Vector3(0, 0, 1); this.pair = 0;
  }

  /* state → agents */
  update(state) {
    const moved = this.h.update(state), first = !this.started, seen = (this.stamp = (this.stamp || 0) + 1);
    this.stress = state.stress || 0; this.food = state.food || 0; this.night = 1 - (state.time?.daylight ?? 1); this.mealSoon = !!state.mealSoon; this.mating = !!state.mating?.on; this.bride = this.mating ? state.mating.female ?? null : null; const hunted = state.hunted || [];
    let fresh = 0; for (const s of state.shrimp || []) if (!this.map.has(s.id) && s.mm >= 6) fresh++;
    const released = !first && fresh > 0 && fresh <= 24 && this.all.length <= fresh; // a first stocking; after a jump in time everybody is already sitting
    for (const s of state.shrimp || []) {
      let a = this.map.get(s.id);
      if (!a) {
        a = new Shrimp(s.id); a.len = s.mm / 10; this.map.set(s.id, a); this.all.push(a);
        this.place(a, s, first || !released);
      }
      a.stamp = seen; a.prey = false; a.size = s.mm / 10; a.redTo = s.red ?? 0.8; a.hue = TINT[s.tint] || s.rili ? -10 * (TINT[s.tint] || 0) - (s.rili ? 5 : 0) : s.hue || 0; a.fem = s.sex === 'm' ? 0 : 1; a.sated = s.e ?? 1;
      a.berried = s.berried || 0; a.saddleTo = s.saddle ? 1 : 0; a.amano = s.kind === 'amano' ? 1 : 0; a.racer = !a.fem && !a.amano && s.mm > 12 && hashId(s.id, 13) < (this.calm ? 0.3 : 0.88);
      if (first) { a.red = a.redTo; a.saddle = a.saddleTo; }
      if (a.state !== s.state) {
        if (a.state === 'moulting' && s.state === 'ok') this.moultSpots.push({ pos: a.base.clone(), up: a.up.clone(), fwd: a.fwd.clone(), len: a.len });
        a.state = s.state || 'ok'; a.timer = Math.min(a.timer, a.rand() * 1.2);
        if (first && a.state === 'dead') { a.milky = 1; a.roll = 1; a.limp = 1; }
      }
    }
    for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i].stamp !== seen) {
      const a = this.all[i]; if (a.prey || (!first && a.len < 1.2 && hunted.some((q) => q.id === a.id))) { a.prey = true; continue; } // a fish is about to catch it
      if (a.state === 'dead' && !first) { a.full = a.len; a.k = 1; a.to = 1; this.remains.push(a); } this.remove(a);
    }
    if (moved) for (const a of this.all) if (a.spot && !this.h.spots.includes(a.spot)) this.relocate(a);
    for (const r of this.remains) r.to -= 0.3;
    this.setShells(Math.min(14, state.exuvia || 0));
    this.started = true;
  }

  remove(a) { if (a.hold) { a.hold.by = null; a.hold = null; } if (a === this.focus) this.setFocus(null); this.leave(a); if (this.map.get(a.id) === a) this.map.delete(a.id); const i = this.all.indexOf(a); if (i >= 0) { this.all[i] = this.all[this.all.length - 1]; this.all.pop(); } }
  leave(a) { if (a.spot && a.spot.user === a) a.spot.user = null; a.spot = null; }
  take(a, spot) { this.leave(a); a.spot = spot; spot.user = a; }

  // The scenery changed: hold on to the nearest perch, otherwise drop to the soil.
  relocate(a) {
    let best = null, bd = 1.2;
    for (const s of this.h.spots) if (!s.user) { const d = s.pos.distanceTo(a.base); if (d < bd) { bd = d; best = s; } }
    a.spot = null;
    if (best) { this.take(a, best); this.goTo(a, best.pos, best.up, false); } else this.dropToSoil(a);
  }

  place(a, s, first) {
    const h = this.h, r = a.rand, baby = s.mm < 6;
    if (!first && !baby && s.state === 'ok') { // released from the net: drifts down
      a.base.set((r() - 0.5) * h.L * 0.35 + h.L * 0.1, h.waterY - 2 - r() * 6, (r() - 0.5) * h.W * 0.4);
      a.swim = 1; const an = r() * TAU; a.f0.set(Math.cos(an), 0, Math.sin(an)); this.dropToSoil(a, 7); this.pose(a); return;
    }
    const wood = r() < (baby ? 0.75 : 0.60) && s.state !== 'dead' && s.state !== 'dying';
    const near = baby && !first ? this.all.find((m) => m !== a && m.fem && m.len > 1.9) : null;
    const spot = wood ? this.seek((p) => (p.kind === 'moss' ? 1.4 : p.kind === 'wood' ? 1 : p.kind === 'leaf' ? 0.55 : p.kind === 'sponge' ? 0.5 : p.kind === 'stone' ? 0.6 : 0) * (p.up.y > -0.2 ? 1 : 0.2)
      * (near ? 1 / (1 + p.pos.distanceToSquared(near.base) * 0.05) : 1), a, 60) : null;
    if (spot) { this.take(a, spot); a.base.copy(spot.pos); a.u0.copy(spot.up); this.faceAlong(a, spot, a.f0); }
    else {
      for (let k = 0; k < 40; k++) { // spread out over the soil, a little denser at the front
        h.inside((r() - 0.5) * h.L, (Math.pow(r(), 0.8) - 0.5) * h.W, 1.3, _a); h.soil(_a.x, _a.z, a.base, a.u0);
        const an = r() * TAU; a.f0.set(Math.cos(an), 0, Math.sin(an)); if (a.u0.y > 0.78 && h.bare(_a.x, _a.z, a.len) && this.roomFor(a, a.base, a.f0)) break;
      }
    }
    a.f0.addScaledVector(a.u0, -a.f0.dot(a.u0)).normalize(); if (!a.f0.lengthSq()) a.f0.set(1, 0, 0);
    a.tf.copy(a.f0); a.tu.copy(a.u0); a.claim.copy(a.base); a.mode = 'graze'; a.timer = r() * 6; a.pick = r() < 0.75 ? 1 : 0;
    a.pitch = 0.04 + r() * 0.08; this.pose(a);
  }

  /* moving around */
  // Is there space for this body here? Looks at where the others are or are heading.
  roomFor(a, pos, dir) {
    for (const o of this.all) {
      if (o === a) continue; const reach = (a.len + o.len) * 0.5, p = o.claim; if (Math.abs(p.x - pos.x) > reach || Math.abs(p.z - pos.z) > reach || Math.abs(p.y - pos.y) > reach) continue;
      if (dir ? bodyDistance(pos, dir, a.len * 0.42, p, o.f0, o.len * 0.42, _d) < (a.len + o.len) * 0.11 + 0.08 : p.distanceTo(pos) < reach * 0.84) return false;
    }
    for (const o of this.crowd.fish) { const p = o.claimed ? o.claim : o.pos, reach = (a.len + o.len) * 0.5 + 0.2; if (Math.abs(p.x - pos.x) < reach && Math.abs(p.z - pos.z) < reach && Math.abs(p.y - pos.y) < reach && p.distanceTo(pos) < reach * 0.9) return false; }
    return !this.inView(pos, a);
  }
  // A free perch whose air space is not inside something else.
  seek(score, a, samples) { return this.h.find((s) => { const c = 0.165 * a.len; return this.h.solidAt(s.pos.x + s.up.x * c, s.pos.y + s.up.y * c, s.pos.z + s.up.z * c) < 0.06 * a.len ? 0 : score(s); }, a, samples, (pos) => this.roomFor(a, pos, null)); }
  // How far head and tail stay clear of solids when the body lies along `dir` here (negative = something is in the way).
  reach(a, base, up, dir) {
    const c = 0.165 * a.len, l = 0.38 * a.len, h = this.h; let m = 9; for (const q of [l, -l]) m = Math.min(m, h.solidAt(base.x + up.x * c + dir.x * q, base.y + up.y * c + dir.y * q, base.z + up.z * c + dir.z * q)); return m - 0.05 * a.len;
  }
  // On a branch the body follows the branch, elsewhere any way will do, as long as nothing is in front of the head or the tail.
  faceAlong(a, spot, out) {
    const r = a.rand; let best = -9; for (let k = 0; k < 7 && best < 0; k++) {
      if (spot.axis) _e2.copy(spot.axis).multiplyScalar(r() < 0.5 ? -1 : 1).applyAxisAngle(spot.up, (r() - 0.5) * (0.7 + 0.35 * k)); else _e2.set(r() - 0.5, (r() - 0.35) * 0.8, r() - 0.5);
      _e2.addScaledVector(spot.up, -_e2.dot(spot.up)); if (_e2.lengthSq() < 1e-4) _e2.set(spot.up.y, -spot.up.x, 0); _e2.normalize(); const v = this.reach(a, spot.pos, spot.up, _e2); if (v > best) { best = v; out.copy(_e2); }
    }
  }
  // push: may it go through leaves when there is no gap between them?
  goTo(a, pos, up, water, speed, push = true) {
    a.claim.copy(pos);
    const d = a.base.distanceTo(pos), s = a.len / 2.5;
    if (water) { if (!this.h.plan(a.hop, a.base, a.u0, pos, up, 0.8 + d * 0.22, 0.6 + d * 0.16, speed || 4.5 + a.rand() * 2.5, 0.11 * a.len + 0.12, 0.165 * a.len, 0.085 * a.len + 0.12, push)) { a.claim.copy(a.base); return false; } a.mode = 'swim'; a.dodge.set(0, 0, 0); }
    else { a.hop.set(a.base, a.u0, pos, up, d * 0.22, d * 0.22, (speed || 1.3) * (0.4 + 0.6 * s)); a.mode = 'climb'; }
    return true;
  }
  // Flies to a perch and takes it; false when there is no open way.
  flyTo(a, spot, speed, push = false) { if (!spot || !this.goTo(a, spot.pos, spot.up, true, speed, push)) return false; this.take(a, spot); return true; }
  dropToSoil(a, speed) {
    const r = a.rand, h = this.h; this.leave(a);
    for (let k = 0; k < 18; k++) {
      h.inside(a.base.x + (r() - 0.5) * (7 + k) + a.f0.x * 2, a.base.z + (r() - 0.5) * (6 + k) + a.f0.z * 2, 1.4, _a); h.soil(_a.x, _a.z, _b, _c); if (_c.y > 0.78 && h.bare(_a.x, _a.z, a.len) && this.roomFor(a, _b, null) && this.goTo(a, _b, _c, true, speed, k > 11)) return;
    }
    // no arc fits: swim home around the obstacles
    for (let k = 0; k < 40; k++) { h.inside((r() - 0.5) * h.L, (r() - 0.4) * h.W, 1.6, _a); h.soil(_a.x, _a.z, _b, _c); if (_c.y > 0.7 && h.bare(_a.x, _a.z, a.len) && this.roomFor(a, _b, null)) break; }
    a.claim.copy(_b); a.goal.copy(_b).y += 1.2; a.mode = 'home'; a.timer = 12; a.nav = null; a.vel.set(0, 0, 0);
  }
  walkTo(a, x, z) { this.h.inside(x, z, 1.1, a.goal); a.mode = 'walk'; a.timer = 9; a.gather = false; }

  startle(point, radius = 8) { // something bumped the glass or fell in
    if (this.calm) return;
    for (const a of this.all) if (a.limp < 0.5 && a !== this.focus && a.mode !== 'flick' && (!point || a.base.distanceTo(point) < radius) && a.rand() < 0.8) this.flick(a, a.rand() * 0.25);
  }
  flick(a, delay = 0) {
    this.leave(a); this.drop(a); if (a.mind) { a.mind.fear = Math.min(1, a.mind.fear + 0.5 * (1.2 - a.mind.n.bold)); (a.mind.scare ||= new THREE.Vector3()).copy(a.base); a.mind.scare.k = 1; } a.mode = 'flick'; a.timer = -delay; a.vel.set(0, 0, 0); a.bait = null; a.kicks = 1 + ((a.rand() * 2.4) | 0); a.goal.copy(a.f0).multiplyScalar(-(5 + 4 * a.rand())).addScaledVector(a.u0, 5 + 3 * a.rand());
  }

  // Chooses the next thing to do.
  decide(a) {
    const h = this.h, r = a.rand, onSoil = !a.spot;
    if (a === this.focus && this.time < this.poseTill && a.state !== 'dying' && a.state !== 'dead') { a.mode = a.state === 'moulting' ? 'moult' : 'pose'; a.timer = 5; return; }
    if (a.state === 'dying' || a.state === 'dead') {
      if (a.spot || a.base.y > h.groundAt(a.base.x, a.base.z) + 0.8) this.dropToSoil(a, 2.2); else { a.mode = 'lie'; a.timer = 5; }
      return;
    }
    if (a.state === 'moulting') {
      if (!a.hidden) {
        const s = this.seek((p) => (p.kind === 'moss' || p.kind === 'wood' ? 1 : 0.1) * (p.pos.z < 0 ? 1 : 0.35) * (p.pos.y < h.H * 0.45 ? 1 : 0.3) / (1 + 0.04 * p.pos.distanceTo(a.base)), a);
        a.hidden = true;
        if (s) { if (a.base.distanceTo(s.pos) > 3.5) { if (this.flyTo(a, s)) return; } else { this.take(a, s); this.goTo(a, s.pos, s.up, false); return; } }
      }
      a.mode = 'moult'; a.timer = 2 + r() * 4; return;
    }
    a.hidden = false;
    if (this.mating && a.id === this.bride) { // the freshly moulted female waits deep in the moss
      if (a.spot?.kind !== 'moss') { const s = this.seek((p) => (p.kind === 'moss' ? 1 : p.kind === 'wood' ? 0.1 : 0) * (p.pos.y < h.H * 0.5 ? 1 : 0.5), a, 80); if (this.flyTo(a, s)) return; }
      a.mode = 'graze'; a.timer = 3 + r() * 4; a.pickTo = 0; return;
    }
    if (this.mating && a.racer && a.state === 'ok') { this.race(a); return; }
    if (!this.calm && r() < (a.state === 'stressed' ? 0.5 : 0) + 0.8 * smooth(0.35, 1, this.stress)) { this.surf(a); return; }
    if (a.crowd) { a.crowd = false; const s = this.seek((p) => (p.kind === 'glass' || p.kind === 'soil' ? 0 : 1 / (1 + 0.2 * p.pos.distanceTo(a.base))), a, 40); if (s && s.pos.distanceTo(a.base) <= 3.5) { this.take(a, s); this.goTo(a, s.pos, s.up, false); } else if (!this.flyTo(a, s)) this.dropToSoil(a); return; }
    if (this.food > 0.02 && a.len > 0.7 && hashId(a.id, 5) < 0.35 + this.food) { // to the table: straight at the food until somebody is in the way
      const d = Math.hypot(a.base.x - h.food.x, a.base.z - h.food.z);
      if (d > 8 || !onSoil) {
        let ok = false;
        for (let k = 0; k < 24 && !ok; k++) { const an = r() * TAU, q = a.len * 0.5 + 0.4 + r() * (2 + k * 0.25); h.inside(h.food.x + Math.cos(an) * q, h.food.z + Math.sin(an) * q, 1, _a); h.soil(_a.x, _a.z, _b, _c); ok = h.bare(_a.x, _a.z, a.len) && this.roomFor(a, _b, null); }
        if (ok && this.goTo(a, _b, _c, true)) this.leave(a); else { a.mode = 'graze'; a.timer = 4 + r() * 9; } // full table: wait
        return;
      }
      if (d > a.len * 0.5 + 0.35 && !(a.jam && r() < 0.6)) { this.walkTo(a, h.food.x, h.food.z); a.gather = true; a.jam = false; return; }
      a.mode = 'feast'; a.timer = 3 + r() * 7; a.step = 1; a.tf.set(h.food.x - a.base.x, 0, h.food.z - a.base.z).normalize();
      return;
    }
    a.gather = a.jam = false;
    if (this.baits.length && a.len > 0.7 && !a.crowd && r() < 0.5 && this.goPick(a)) return;
    a.bait = null;
    this.think(a);
  }
  // The strongest urge wins: food here, food elsewhere, a crumb to steal, fear, tiredness, dirty antennae, plain curiosity.
  think(a) {
    const h = this.h, r = a.rand, onSoil = !a.spot, m = a.mind; a.film = h.film(a);
    if (a.hold) { m.act = 'crumb'; a.mode = 'feast'; a.timer = 5 + r() * 6; a.step = 9; return; }
    const crumb = a.len > 0.9 && a.cool > -1e9 ? this.crumbs?.nearest(a.mid, false, 9, a) : null, feast = a.len > 0.7 ? this.eaters(a) : null;
    let act = choose(m, { film: a.film, onSoil, crumb, feast, bait: false, shade: a.spot?.kind === 'moss' || a.base.z < 0, mealSoon: this.mealSoon, wild: this.calm ? 0.35 : 1 }, r);
    const graze = (t, pick = 1) => { a.mode = 'graze'; a.timer = t; a.pickTo = pick; };
    if (act === 'groom') { a.groomAt = r() < 0.55 ? 0 : r() < 0.6 || a.berried ? 1 : 2; a.groomSide = r() < 0.5 ? -1 : 1; a.groomTo = 1; graze(3.5 + r() * 5, 0); a.step = 99; return; }
    if (act === 'rest') { graze(6 + r() * 12, 0); a.step = 5 + r() * 6; return; }
    if (act === 'crumb') { if (onSoil && crumb.p.distanceTo(a.mid) < 7) { crumb.by = a; a.eye = crumb; this.walkTo(a, crumb.p.x, crumb.p.z); return; } h.soil(crumb.p.x, crumb.p.z, _b, _c); if (this.goTo(a, _b, _c, true)) { this.leave(a); crumb.by = a; a.eye = crumb; return; } act = 'move'; }
    if (act === 'join') { const f = feast; h.inside(f.base.x + (r() - 0.5) * 4, f.base.z + (r() - 0.5) * 4, 1, _a); if (onSoil && _a.distanceTo(a.base) < 9 && !h.blocked(_a.x, _a.z, a.len)) { this.walkTo(a, _a.x, _a.z); return; } h.soil(_a.x, _a.z, _b, _c); if (h.bare(_a.x, _a.z, a.len) && this.goTo(a, _b, _c, true)) { this.leave(a); return; } act = 'move'; }
    if (act === 'wait') { const p = m.meal; h.inside(p.x + (r() - 0.5) * 7, p.z + (r() - 0.5) * 6, 1, _a); if (_a.distanceTo(a.base) < 5 && onSoil) { graze(4 + r() * 6); return; } h.soil(_a.x, _a.z, _b, _c); if (h.bare(_a.x, _a.z, a.len) && this.goTo(a, _b, _c, true)) { this.leave(a); return; } act = 'move'; }
    if (act === 'hide') { const from = m.scare; if (a.spot && a.spot.kind !== 'glass' && (!from || a.base.distanceTo(from) > 9)) { graze(5 + r() * 8, r() < 0.5 ? 1 : 0); return; } const s = this.seek((p) => (p.kind === 'moss' ? 1 : p.kind === 'wood' ? 0.5 : p.kind === 'leaf' ? 0.3 : 0.02) * (p.pos.z < 0 ? 1 : 0.5) * (from ? clamp(Math.hypot(p.pos.x - from.x, p.pos.z - from.z) / 16, 0.1, 1) : 1) / (1 + 0.03 * p.pos.distanceTo(a.base)), a, 40); if (s && this.flyTo(a, s)) return; graze(4 + r() * 5, 0); return; }
    if (act === 'graze') { graze((4 + r() * 11) * (1 - 0.7 * this.stress) * (0.6 + 0.8 * a.film)); return; }
    if (act === 'move') { // to where more has grown
      if (onSoil && r() < 0.72) { let bx = 0, bz = 0, bv = -1; for (let k = 0; k < 6; k++) { const an = Math.atan2(a.f0.z, a.f0.x) + (r() - 0.5) * 3.2, d = 0.8 + r() * r() * 8, x = a.base.x + Math.cos(an) * d, z = a.base.z + Math.sin(an) * d, v = h.filmAt(x, z) + r() * 0.25 - d * 0.02; if (v > bv) { bv = v; bx = x; bz = z; } } this.walkTo(a, bx, bz); return; }
      const near = !onSoil && r() < 0.6, s = near ? this.seek((p) => { const d = p.pos.distanceTo(a.base); return d < 4 && d > 0.3 && p.kind !== 'glass' && p.kind !== 'soil' ? (4.5 - d) * (p.up.dot(a.u0) + 1.1) * h.lush(p) : 0; }, a, 60) : this.seek((p) => { const d = p.pos.distanceTo(a.base); return d > 2 && p.kind !== 'glass' && p.kind !== 'soil' && p.up.y > -0.1 ? (p.kind === 'moss' ? 1.5 : 1) * h.lush(p) / (1 + 0.06 * d) : 0; }, a, 36);
      if (s && near) { this.take(a, s); this.goTo(a, s.pos, s.up, false); return; } if (s && this.flyTo(a, s)) return; if (!onSoil && r() < 0.5) { this.dropToSoil(a); return; } graze(3 + r() * 6); return;
    }
    const s = r() < 0.72 ? this.seek((p) => { const d = p.pos.distanceTo(a.base); return d > 6 && p.kind !== 'glass' && p.kind !== 'soil' && p.up.y > -0.1 ? (p.kind === 'moss' ? 1.6 : 1) * (0.4 + h.lush(p)) : 0; }, a) : null; // a swim across the tank
    if (!this.flyTo(a, s)) this.dropToSoil(a);
  }
  eaters(a) { let b = null, bd = 16; for (const o of this.all) if (o !== a && o.mode === 'feast' && !o.hold) { const d = o.base.distanceTo(a.base); if (d < bd && d > 2.5) { bd = d; b = o; } } return b; }
  // takes the crumb and carries it off to eat alone; a bold hungry neighbour may snatch it
  grab(a, c) { const m = a.mind, r = a.rand; c.by = a; c.held = true; a.hold = c; a.eye = null; m.act = 'crumb'; m.hun *= 0.8; let near = 0; for (const o of this.all) if (o !== a && o.mid.distanceToSquared(a.mid) < 16) near++; if (near && r() < 0.35 + 0.5 * (1 - m.n.bold)) { const s = this.seek((p) => { const d = p.pos.distanceTo(a.base); let q = p.kind === 'glass' || p.kind === 'soil' || d < 5 ? 0 : 1 / (1 + 0.05 * d); if (q) for (const o of this.all) if (o !== a && o.base.distanceToSquared(p.pos) < 9) q *= 0.4; return q; }, a, 30); if (this.flyTo(a, s, 8)) return; } a.mode = 'feast'; a.timer = 7 + r() * 8; a.step = 99; }
  drop(a) { if (a.hold) { a.hold.by = null; a.hold.held = false; a.hold = null; } }
  minds(dt) { // urges grow slowly, twice a second is enough
    this.mindT = (this.mindT || 0) + dt; if (this.mindT < 0.5) return; const d = this.mindT, h = this.h; this.mindT = 0; h.regrow(d); const big = this.crowd.fish, smell = this.crumbs && this.crumbs.list.some((c) => c.ground && !c.held && !c.eaten);
    for (const a of this.all) {
      if (a.state === 'dead' || !a.mind) continue; let threat = this.stress * 0.4; for (const f of big) if (f.kind === 'betta' || (f.kind === 'neon' && a.len < 1.1)) { const q = f.pos.distanceTo(a.mid); if (q < 9 && f.state !== 'dead') threat = Math.max(threat, (1 - q / 9) * (f.kind === 'betta' ? 1 : 0.6)); }
      const busy = a.mode === 'feast' ? 'feast' : WET.has(a.mode) ? 'swim' : a.groomTo ? 'groom' : a.mind.act === 'rest' ? 'rest' : a.mode === 'graze' && a.pickTo ? 'graze' : 'idle'; if (busy === 'graze') a.film = h.eatFilm(a, d);
      feel(a.mind, d, { e: a.sated, busy, film: a.film, night: this.night, threat, brood: a.berried ? 1 : 0, tiny: a.len < 0.8 ? 1 : 0, calm: this.calm });
      if (a.mode === 'feast' && this.food > 0.02 && !a.hold && !a.bait && Math.hypot(a.base.x - h.food.x, a.base.z - h.food.z) < 6) { const q = a.mind.meal ||= { x: 0, z: 0, k: 0 }; q.x = h.food.x; q.z = h.food.z; q.k = Math.min(1, q.k + d * 0.05); a.mind.act = 'table'; } if (a.bait && a.mode === 'feast') a.mind.act = 'bait';
      if (smell && a.mode === 'graze' && !a.hold && a.timer > 1.5 && a.len > 0.9 && a.mind.act !== 'crumb' && a.rand() < 0.25 + 0.4 * a.mind.hun && this.crumbs.nearest(a.mid, false, 8, a)) a.timer = a.rand() * 1.5; // smells it
      if (a.hold && a.mode === 'feast') { for (const o of this.all) if (o !== a && !o.hold && o.mode === 'graze' && o.len > a.len * 0.8 && o.mind.n.bold > 0.6 && o.mind.hun > 0.5 && o.mid.distanceToSquared(a.mid) < 6 && o.rand() < 0.05) { const c = a.hold; this.drop(a); this.grab(o, c); this.jump(a, o.mid); break; } }
    }
  }

  // Nervous swimming along the glass near the surface.
  surf(a) {
    this.leave(a); const h = this.h, r = a.rand; a.mode = 'surf'; a.timer = 6 + r() * 12; a.surfDir = r() < 0.5 ? -1 : 1; a.surfV = 4 + r() * 3.5;
    const p = 2 * (h.L + h.W); a.surfS = r() * p; a.surfY = 0.62 + 0.36 * r(); a.surfPh = r() * 20;
    a.inset = 0.7 + r() * 1.3; a.vel.set(0, 0, 0); a.nav = null;
    let best = 1e9; for (let k = 0; k < 24; k++) { this.wall(k / 24 * p, a.inset, _a); const d = Math.hypot(_a.x - a.base.x, _a.z - a.base.z); if (d < best) { best = d; a.surfS = k / 24 * p; } } // starts at the nearest pane
  }
  /* the mating swim */
  race(a) { this.leave(a); a.mode = 'race'; a.timer = 0; a.vel.copy(a.u0).multiplyScalar(4).addScaledVector(a.f0, 5); a.goal.copy(a.mid); a.loop = a.rand() < 0.5 ? -1 : 1; a.pace = 8.5 + a.rand() * 5.5; a.nav = null; }
  // Next corner of the loop: far enough, in open water, in sight, and mostly further round the tank in the same direction.
  corner(a) {
    const h = this.h, bride = this.bride != null ? this.map.get(this.bride) : null, near = bride && a.rand() < 0.22, w = a.loop; a.timer = 2.5 + a.rand() * 2;
    if (!h.openPoint(a.mid, 0.11 * a.len + 0.15, a.goal, (p) => { const dx = p.x - a.mid.x, dz = p.z - a.mid.z, d = Math.hypot(dx, p.y - a.mid.y, dz); if (d < 5 || d > 24) return 0; const round = (a.mid.z * dx - a.mid.x * dz) * w / (Math.hypot(a.mid.x, a.mid.z) * d + 1); return 0.4 + a.rand() * 0.8 + round * 0.9 + (near ? 9 / (3 + p.distanceTo(bride.mid)) : 0); }, 18, 0.085 * a.len + 0.12)) a.goal.set(-a.mid.x * 0.4, a.mid.y + (a.rand() - 0.5) * 6, -a.mid.z * 0.4);
    if (a.rand() < 0.10) a.loop *= -1;
  }
  // One stroke of free swimming for the body centre; the feet follow.
  paddle(a, speed, grip, dt, soft = 0) {
    const h = this.h, r = 0.11 * a.len + 0.10, rs = 0.085 * a.len + 0.12, at = a.nav !== undefined && soft ? h.route(a, a.mid, a.goal, r, dt, rs) : a.goal; if (soft && a.nav && a.nav.bush) speed *= 0.6; _e2.copy(at).sub(a.mid); const d = _e2.length(); _e2.multiplyScalar(speed * (soft && at === a.goal ? smooth(0, soft, d) : 1) / Math.max(d, 0.05));
    _p2.set(0, 0, 0); this.crowd.push(a, a.mid, a.f0, a.len * 0.42, 0.085 * a.len, 0.9, _p2); if (_p2.lengthSq() > 4) _p2.setLength(2); _e2.addScaledVector(_p2, 2.5 + speed * 0.55);
    h.glide(a.mid, a.vel, _e2, r, grip, dt, a.sideways, rs); a.base.copy(a.mid).addScaledVector(a.u0, -0.165 * a.len); const v = a.vel.length(); if (v < speed * 0.12) { a.stuck = (a.stuck || 0) + dt; if (a.stuck > 0.6) { a.stuck = 0; a.sideways *= -1; a.timer = Math.min(a.timer, 0); } } else a.stuck = 0; if (v > 0.5) a.tf.copy(a.vel).normalize(); return d;
  }
  wall(s, inset, out) { // point on the inner perimeter
    const l = this.h.L - 2 * inset, w = this.h.W - 2 * inset, p = 2 * (l + w); s = ((s % p) + p) % p;
    if (s < l) out.set(-l / 2 + s, 0, w / 2); else if (s < l + w) out.set(l / 2, 0, w / 2 - (s - l)); else if (s < 2 * l + w) out.set(l / 2 - (s - l - w), 0, -w / 2); else out.set(-l / 2, 0, -w / 2 + (s - 2 * l - w));
  }

  /* one step */
  tick(dt) {
    this.time += dt; const h = this.h, T = this.time;
    if (this.focus && this.time < this.poseTill && !['pose', 'lie', 'moult'].includes(this.focus.mode)) this.stage(this.focus); this.listBaits(); this.minds(dt);
    for (const a of this.all) {
      if (h.zones) h.zone = h.zones[a.side || 0]; a.timer -= dt; a.cool -= dt; if (a.press > 0) a.press -= dt;
      a.len += (a.size - a.len) * ease(0.6, dt); a.red += (a.redTo - a.red) * ease(0.5, dt); a.saddle += (a.saddleTo - a.saddle) * ease(0.6, dt);
      let swimTo = 0, pickTo = 0, pitchTo = 0.05, curlTo = 0, rollTo = 0, limpTo = 0, turnTo = 0, rate = 5, shadeTo = 1;
      const wob = Math.sin(T * 0.7 + a.seed * 50);
      switch (a.mode) {
        case 'graze': case 'feast': case 'pose':
          pickTo = a.mode === 'graze' ? (a.pickTo ?? 1) : 1; if (a.mode === 'pose') { if (a === this.focus && this.time < this.poseTill) a.timer = 9; else { a.mode = 'graze'; a.timer = Math.min(a.timer, 0.4); } } pitchTo = 0.09 + 0.05 * wob + (a.mode === 'feast' ? 0.05 : 0); rate = 2.2;
          a.step -= dt; if (a.still > 0) { a.still -= dt; pickTo = 0; a.creep = 0; a.timer = Math.max(a.timer, 0.3); } // frozen: something is looking
          if (this.mating && a.racer && a.state === 'ok' && a.mode !== 'pose') a.timer = Math.min(a.timer, a.rand() * 2.5);
          if (a.mode === 'feast' && a.bait) { a.tf.copy(a.bait.mid || a.bait.pos).sub(a.mid); a.tf.addScaledVector(a.u0, -a.tf.dot(a.u0)).normalize(); a.step = 1; }
          if (a.step < 0) { // shift a little: turn, or a couple of steps forward
            a.step = 1.2 + a.rand() * 3.5;
            const an = (a.rand() - 0.5) * (a.mode === 'feast' ? 0.5 : 1.3);
            for (const q of [1, -1, 0]) { // turns only to where there is room for the head and the tail
              a.tf.copy(a.f0).applyAxisAngle(a.u0, q * (a.mode === 'pose' ? an * 0.12 : an)); if (a.spot && a.spot.axis) { const s = a.tf.dot(a.spot.axis) < 0 ? -1 : 1; a.tf.addScaledVector(a.spot.axis, 1.6 * s).normalize(); }
              if (a.mode === 'pose' || this.reach(a, a.base, a.u0, a.tf) > -0.02 * a.len) break;
            }
            a.creep = a.rand() < 0.7 ? 0.25 + a.rand() * 0.5 : 0;
          }
          turnTo = clamp(_a.crossVectors(a.f0, a.tf).dot(a.u0) * 1.2, -0.6, 0.6);
          if (Math.abs(turnTo) > 0.05) a.gait += dt * 0.7 * Math.abs(turnTo);
          if (a.creep > 0 && !a.spot && a.mode === 'graze') { const v = Math.min(a.creep, dt * 0.45 * a.len / 2.5); a.creep -= v; this.moveOnSoil(a, a.f0, v); }
          if (a.eye && !a.hold && a.mode === 'graze') { const c = a.eye; a.eye = null; if (!c.eaten && !c.held && c.p.distanceTo(a.mid) < a.len * 0.9 + 0.4) this.grab(a, c); else if (c.by === a) c.by = null; }
          if (a.hold && (a.hold.eaten || a.mode === 'graze')) { if (a.hold.eaten) { a.hold = null; a.timer = 0; } else { a.mode = 'feast'; a.timer = 7 + a.rand() * 8; a.step = 99; } }
          if (a.timer < 0) { a.groomTo = 0; this.decide(a); }
          break;
        case 'walk': {
          pitchTo = 0.05; pickTo = 0.25; const dx = a.goal.x - a.base.x, dz = a.goal.z - a.base.z, d = Math.hypot(dx, dz);
          a.tf.set(dx, 0, dz).normalize(); rate = 2.6;
          const face = Math.max(0, a.f0.dot(a.tf)), v = (0.75 + 0.5 * a.seed) * (0.35 + 0.65 * a.len / 2.5) * face * smooth(0, 0.6, d + 0.15);
          turnTo = clamp(_a.crossVectors(a.f0, a.tf).dot(a.u0) * 1.3, -0.8, 0.8);
          if (a.wait > 0) { a.wait -= dt; a.timer -= dt * 2; } else this.moveOnSoil(a, a.f0, v * dt); if (face < 0.5) a.gait += dt * 0.8;
          if (a.bait && (d < 0.35 || a.timer < 0)) { a.mode = 'feast'; a.timer = 6 + a.rand() * 12; }
          else if (a.gather && (a.wait > 0 || d < a.len * 0.5 + 0.3)) { a.jam = a.wait > 0; a.wait = 0; a.mode = 'feast'; a.timer = 2 + a.rand() * 6; a.step = 1; a.tf.set(dx, 0, dz).normalize(); } // someone is already eating here
          else if (d < 0.35 || a.timer < 0) { if (a.gather) { a.timer = 0; a.mode = 'graze'; } else { a.mode = 'graze'; a.timer = 2 + a.rand() * 7; a.pickTo = a.rand() < 0.88 ? 1 : 0; } }
          break; }
        case 'climb': case 'swim': {
          const water = a.mode === 'swim'; a.hop.u = Math.min(1, a.hop.u + dt / a.hop.dur); const u = water ? smooth(-0.05, 1.03, a.hop.u) : a.hop.u;
          _b.copy(a.base); a.hop.at(clamp(u, 0, 1), a.base, a.tf); if (water) { _p2.set(0, 0, 0); this.crowd.push(a, a.mid, a.f0, a.len * 0.42, 0.085 * a.len, 0.7, _p2); a.dodge.addScaledVector(_p2, dt * 8); if (h.soft) { const q = 0.085 * a.len + 0.10, e = h.leafy(a.mid, _n); if (e < q) a.dodge.addScaledVector(_n, (q - e) * dt * 7); } { const q = 0.12 * a.len + 0.10, e = h.solid(a.mid, _n); if (e < q) a.dodge.addScaledVector(_n, Math.min(0.5, q - e) * Math.min(1, dt * 12)); } a.dodge.multiplyScalar(1 - ease(1.6, dt)); if (a.dodge.length() > 1.8) a.dodge.setLength(1.8); h.bend(a.dodge, a.mid, 0.11 * a.len + 0.1, dt); a.base.addScaledVector(a.dodge, smooth(0, 0.15, a.hop.u) * (1 - smooth(0.7, 0.97, a.hop.u))); } this.lift(a, 0.10 * a.len * Math.min(1, 8 * Math.min(a.hop.u, 1 - a.hop.u))); a.gait += water ? dt * 4.2 : _b.distanceTo(a.base) / (0.17 * a.len);
          const land = water ? smooth(0.72, 1.0, a.hop.u) : a.hop.u; if (a.spot && a.spot.axis && land > 0) { const k = a.tf.dot(a.spot.axis) < 0 ? -1 : 1; a.tf.normalize().lerp(_c.copy(a.spot.axis).multiplyScalar(k), land); }
          if (water) { a.tu.copy(UP); a.tu.lerp(a.goalUp || UP, 0); swimTo = 1 - smooth(0.86, 1, a.hop.u); pitchTo = -0.05; curlTo = -0.10 * swimTo; shadeTo = 0; rate = 4; a.tf.y *= 0.65; } else { a.tu.copy(a.u0); }
          if (a.spot) { _c.copy(a.spot.up); } else { h.soil(clamp(a.hop.p[3].x, -99, 99), a.hop.p[3].z, _d, _c); }
          a.tu.lerp(_c, land).normalize(); a.tf.normalize();
          if (a.hop.u >= 1) { a.mode = 'graze'; a.timer = 1.5 + a.rand() * 7; a.step = 1 + a.rand() * 2; a.pickTo = 1; a.tf.copy(a.f0); if (a.bait) { a.mode = 'feast'; a.timer = 6 + a.rand() * 12; break; } if (a.state !== 'ok' || (this.food > 0.02 && !a.spot)) a.timer = 0.2; else a.timer *= 1 - 0.85 * this.stress; }
          break; }
        case 'surf': {
          swimTo = 1; shadeTo = 0; curlTo = -0.08; a.gait += dt * 5.5; rate = 5;
          const p = 2 * (h.L + h.W), s0 = a.surfS; for (let k = 0; k < 6; k++) { this.wall(a.surfS, a.inset, _a); if (Math.hypot(_a.x - a.mid.x, _a.z - a.mid.z) > 3.2) break; a.surfS += a.surfDir * 0.9; } if (a.surfS > p || a.surfS < 0) a.surfS = ((a.surfS % p) + p) % p;
          a.goal.set(_a.x, clamp(lerp(h.waterY * 0.55, h.waterY - 0.7, a.surfY) + Math.sin(T * 0.9 + a.surfPh) * h.waterY * 0.13 + Math.sin(T * 2.3 + a.surfPh * 2) * 0.5, h.groundAt(_a.x, _a.z) + 1.5, h.waterY - 0.55 - a.len * 0.2), _a.z);
          const t0 = a.timer; this.paddle(a, a.surfV * (0.75 + 0.35 * Math.sin(T * 1.7 + a.surfPh)), 3, dt); if (a.timer === 0 && t0 > 0) { a.timer = t0; a.surfDir *= -1; } a.tu.copy(UP); if (a.rand() < dt * 0.12) a.surfDir *= -1;
          if (a.timer < 0) this.dropToSoil(a);
          break; }
        case 'race': { // males after a moult: round and round through the whole tank
          swimTo = 1; shadeTo = 0; curlTo = -0.10; pitchTo = -0.03; a.gait += dt * 7.5; rate = 7; if (!this.mating || a.state !== 'ok') { const s = this.seek((p) => (p.kind === 'glass' || p.kind === 'soil' ? 0 : 1 / (1 + 0.1 * p.pos.distanceTo(a.base))), a, 40); if (!this.flyTo(a, s, 7)) this.dropToSoil(a, 7); break; }
          if (a.timer <= 0 || a.mid.distanceTo(a.goal) < 1.6) this.corner(a); this.paddle(a, a.pace * (0.8 + 0.35 * Math.sin(T * 2.2 + a.seed * 30)) * (this.calm ? 0.5 : 1), 4.2, dt); a.tu.copy(UP);
          break; }
        case 'home': { // the long way round to a place on the soil
          swimTo = 1; shadeTo = 0; curlTo = -0.10; a.gait += dt * 4.2; rate = 4; const d = this.paddle(a, 6, 3, dt, 1.5); a.tu.copy(UP);
          if (a.mid.distanceTo(a.goal) < 0.9 || (d < 2.5 && h.clear(a.mid, a.goal, 0.2) && a.mid.distanceTo(a.goal) < 2.5)) { h.soil(a.goal.x, a.goal.z, _b, _c); a.hop.set(a.base, UP, _b, _c, 0.2, 0.4, 4); a.dodge.set(0, 0, 0); a.mode = 'swim'; } else if (a.timer < 0) this.dropToSoil(a);
          break; }
        case 'flick': { // tail flip: snap backwards, tail curling under the body
          rate = 0; if (a.timer > 0) a.timer = 0; const t = -a.timer; shadeTo = 0; swimTo = 0.6;
          if (t < 0) break;
          const u = t / 0.17, k = Math.floor(u); curlTo = -1;
          if (k >= a.kicks) { a.curl = 0.1; this.dropToSoil(a, 5); break; }
          a.curl = Math.pow(Math.sin(Math.PI * (u - k)), 0.7) * 0.95; const v = 1 - 0.5 * (t / (0.17 * a.kicks));
          _e2.copy(a.goal).multiplyScalar(v * 2.1); h.glide(a.mid, a.vel, _e2, 0.11 * a.len + 0.08, 30, dt, a.sideways); a.base.copy(a.mid).addScaledVector(a.u0, -0.165 * a.len);
          break; }
        case 'moult': { // still, then sudden jerks that split the old shell
          pitchTo = 0; rollTo = 0.16; const p = (T * (0.35 + 0.2 * a.seed) + a.seed * 9) % 1; const jerk = p < 0.10 ? Math.sin(p / 0.10 * Math.PI * 3) : 0;
          a.curl = Math.max(0, jerk) * 0.42 + 0.05; curlTo = -9; turnTo = jerk * 0.6; pickTo = 0;
          if (a.timer < 0) this.decide(a);
          break; }
        case 'lie':
          rollTo = 1; limpTo = a.state === 'dead' ? 1 : 1.0; curlTo = a.state === 'dead' ? 0.13 : 0.05 + 0.04 * Math.max(0, Math.sin(T * 1.9 + a.seed * 9)); rate = 1; shadeTo = 1;
          if (a.timer < 0) this.decide(a);
          break;
        case 'held': { // in the net: hangs, kicks now and then
          swimTo = 0.35; shadeTo = 0; rate = 5; a.gait += dt * 5; a.base.lerp(a.grab, ease(16, dt)); a.dodge.set(0, 0, 0); a.tu.copy(UP); a.tf.copy(a.f0).setY(0).normalize(); a.kick = (a.kick ?? 1) - dt; if (a.kick < 0) a.kick = 0.5 + a.rand() * 1.4; curlTo = a.kick < 0.16 ? 0.7 : 0.12; a.claim.copy(a.base);
          break; }
        default: this.decide(a);
      }
      const rare = !this.calm && a.cool < 0 && a.mode === 'graze' && a.len > 0.8;
      if (rare) { a.cool = 60 + a.rand() * 160; if (a.rand() < 0.35) this.flick(a); }
      if (a.mode === 'swim' && a.state === 'dead') { swimTo = 0.2; }

      if (rate > 0) steerFrame(a.f0, a.u0, a.tf, a.tu, ease(rate, dt));
      const k5 = ease(5, dt), k3 = ease(3, dt); if (a.mode !== 'graze') a.groomTo = 0; a.groom += (a.groomTo - a.groom) * k3; a.holdK += ((a.hold ? 1 : 0) - a.holdK) * k5; if (a.groomTo) pitchTo = a.groomAt === 1 ? 0.0 : 0.04;
      a.swim += (swimTo - a.swim) * k5; a.pick += (pickTo - a.pick) * k3; a.pitch += (pitchTo - a.pitch) * k3; a.turn += (turnTo - a.turn) * k3; a.shade += (shadeTo - a.shade) * k5;
      if (curlTo > -1) a.curl += (curlTo - a.curl) * k5;
      a.roll += (rollTo - a.roll) * ease(1.6, dt); a.limpV = (a.limpV ?? a.limp) + (limpTo - (a.limpV ?? 0)) * ease(1.5, dt);
      a.limp = a.limpV > 0.02 ? a.limpV + (a.state === 'dying' && a.limpV > 0.8 ? 0.95 : 0) : 0;
      a.milky += ((a.state === 'dead' ? 1 : a.state === 'dying' ? 0.12 : 0) - a.milky) * ease(0.25, dt);
      a.close = a === this.focus; if (a.mode !== 'swim' && a.mode !== 'climb' && a.mode !== 'home' && !(a.mode === 'walk' && a.bait)) a.claim.copy(a.base);
      this.conform(a, dt); this.pose(a); this.centreOf(a, a.mode === 'pose' ? ease(5, dt) : ease(a === this.focus ? 8 : 20, dt));
    }
    h.zone = null; this.separate(dt);
    for (let i = this.remains.length - 1; i >= 0; i--) { const r = this.remains[i]; r.to -= dt / 14; r.k += (r.to - r.k) * ease(1.2, dt); r.len = r.full * Math.max(0.01, r.k); this.pose(r); if (r.k < 0.06) this.remains.splice(i, 1); }
  }
  // The body follows the shape of what it stands on: at a bend it tilts and rises on its legs (the feet stay planted),
  // and it turns or steps away from what stands upright in front of its head or behind its tail.
  conform(a, dt) {
    if (WET.has(a.mode) || a.mode === 'lie') a.liftTo = a.tiltTo = 0;
    else if ((a.feel -= dt) < 0) {
      a.feel = 0.12 + 0.12 * a.rand(); const h = this.h, l = 0.38 * a.len, need = 0.05 * a.len, c = Math.cos(a.pitch), dip = Math.sin(a.pitch); let up = 0, tilt = 0, tight = 0;
      for (const q of [1, -1]) { // head and tail as they are drawn: grazing lowers the head and raises the tail
        _e2.copy(a.base).addScaledVector(a.u0, 0.165 * a.len - q * l * dip).addScaledVector(a.f0, q * l * c); const d = h.solid(_e2, _n), miss = need - d + (q > 0 ? 0.03 * a.len : 0); if (miss <= 0) continue; const steep = _n.dot(a.u0); tight = Math.max(tight, miss - steep * (a.lift * a.len + q * a.tilt * l));
        if (Math.abs(steep) > 0.35) { const m = Math.min(miss / Math.max(0.55, Math.abs(steep)), 0.20 * a.len) * Math.sign(steep); up += Math.max(0, m) * 0.5; tilt += q * m / (2 * l); }
        else { _p2.copy(_n).addScaledVector(a.u0, -steep).normalize(); a.tf.addScaledVector(_p2, q * 0.5).normalize(); if (!a.spot && a !== this.focus) this.nudge(a, _p2.x * Math.min(miss, 0.05), _p2.z * Math.min(miss, 0.05)); }
      }
      a.liftTo = up / a.len; a.tiltTo = clamp(tilt, -0.5, 0.5);
      a.cramp = tight > 0.075 * a.len ? (a.cramp || 0) + 1 : 0; if (a.cramp > 7 && a.mode === 'graze') { a.cramp = 0; a.crowd = true; a.timer = Math.min(a.timer, 0.3); } // no way to sit well here: moves on
    }
    const k = ease(7, dt); a.lift += (a.liftTo - a.lift) * k; a.tilt += (a.tiltTo - a.tilt) * k;
  }
  // Keeps the body centre of a climbing or swimming shrimp r away from solids by moving the whole animal.
  lift(a, r) { if (r <= 0) return; _e2.copy(a.base).addScaledVector(a.u0, 0.165 * a.len); _p2.copy(_e2); if (this.h.keepOut(_e2, r)) a.base.add(_e2.sub(_p2)); }

  moveOnSoil(a, dir, v) {
    if (v <= 0) return; const r = a.len * 0.38; // stops in front of wood and equipment, unless it is already in there and wants out
    if (this.h.blocked(a.base.x + dir.x * r, a.base.z + dir.z * r, a.len) && !this.h.blocked(a.base.x, a.base.z, a.len)) { a.creep = 0; if (a.mode === 'walk') { a.mode = 'graze'; a.timer = 0.5 + a.rand() * 3; a.pickTo = 1; } return; }
    this.h.inside(a.base.x + dir.x * v, a.base.z + dir.z * v, 0.9, _a); this.h.soil(_a.x, _a.z, _b, _c); if (_c.y < 0.68 && _c.y < a.tu.y) { a.creep = 0; if (a.mode === 'walk') a.timer = Math.min(a.timer, 0); return; } a.base.copy(_b); a.tu.copy(_c); a.gait += v / (0.17 * a.len);
  }

  // Bodies never cross: neighbours on the soil are pushed apart, of two on perches one moves on.
  separate(dt) {
    const l = this.all, sits = (a) => !WET.has(a.mode) && a.mode !== 'climb', step = Math.min(0.06, dt * 2.6);
    // a net of squares, so that everybody is compared only with those around: 1.2 cm to spare for what is pushed during this pass
    let big = 0; for (const a of l) if (a.len > big) big = a.len; const Q = big + 1.2, x0 = -this.h.L / 2 - 2, z0 = -this.h.W / 2 - 2, nx = Math.max(1, Math.ceil((this.h.L + 4) / Q)), nz = Math.max(1, Math.ceil((this.h.W + 4) / Q)), net = this.net ||= { head: new Int32Array(0), next: new Int32Array(0), at: new Int32Array(0), near: [] }; if (net.head.length < nx * nz) net.head = new Int32Array(nx * nz); if (net.next.length < l.length) { net.next = new Int32Array(l.length + 32); net.at = new Int32Array(l.length + 32); }
    net.head.fill(-1); for (let i = l.length - 1; i >= 0; i--) { const p = l[i].base, c = clamp(((p.x - x0) / Q) | 0, 0, nx - 1) + nx * clamp(((p.z - z0) / Q) | 0, 0, nz - 1); net.at[i] = c; net.next[i] = net.head[c]; net.head[c] = i; }
    const near = net.near, up = (p, q) => p - q;
    for (let i = 0; i < l.length; i++) {
      const a = l[i]; if (!sits(a)) continue;
      if (!a.spot && a.mode !== 'lie' && a !== this.focus) { // pushed against a branch or under a stone: works its way out
        if ((a.probe = (a.probe ?? a.seed) - dt) < 0) { a.probe = 0.4; a.pinned = this.h.solid(a.mid, _n) < 0.05 * a.len; if (a.pinned) a.way = Math.atan2(_n.z, _n.x), a.pinned = Math.hypot(_n.x, _n.z) > 0.25 ? 1 : 2; }
        if (a.pinned) { if (a.pinned === 2) { a.pinned = 0; a.crowd = true; a.mode = 'graze'; a.timer = 0; } else { this.h.inside(a.base.x + Math.cos(a.way) * step, a.base.z + Math.sin(a.way) * step, 0.9, _a); this.h.soil(_a.x, _a.z, a.base, null); } }
      }
      if (this.focus && a !== this.focus && !a.spot && this.inView(a.base, a)) { const t = this.toEye, s = Math.sign((a.base.x - this.focus.base.x) * t.z - (a.base.z - this.focus.base.z) * t.x) || 1; this.nudge(a, t.z * s * step, -t.x * s * step); }
      near.length = 0; { const c = net.at[i], cx = c % nx, cz = (c / nx) | 0; for (let v = Math.max(0, cz - 1); v <= Math.min(nz - 1, cz + 1); v++) for (let u = Math.max(0, cx - 1); u <= Math.min(nx - 1, cx + 1); u++) for (let j = net.head[v * nx + u]; j >= 0; j = net.next[j]) if (j > i) near.push(j); near.sort(up); }
      for (let n = 0; n < near.length; n++) {
        const b = l[near[n]], reach = (a.len + b.len) * 0.5; if (Math.abs(a.base.x - b.base.x) > reach || Math.abs(a.base.z - b.base.z) > reach || Math.abs(a.base.y - b.base.y) > reach || !sits(b)) continue;
        const need = (a.len + b.len) * 0.11 + 0.05, d = bodyDistance(a.mid, a.f0, a.len * 0.42, b.mid, b.f0, b.len * 0.42, _c); if (d >= need) continue;
        let x = _c.x, z = _c.z, m = Math.hypot(x, z); if (m < 0.02) { x = a.base.x - b.base.x + 0.01; z = a.base.z - b.base.z; m = Math.hypot(x, z) || 1; }
        const ahead = (b.base.x - a.base.x) * a.f0.x + (b.base.z - a.base.z) * a.f0.z; if (a.mode === 'walk' && ahead > 0) a.wait = 0.5; if (b.mode === 'walk' && (a.base.x - b.base.x) * b.f0.x + (a.base.z - b.base.z) * b.f0.z > 0) b.wait = 0.5; // let the other one pass
        const push = Math.min(step, need - d) / m, fa = !a.spot && a !== this.focus && a.mode !== 'lie', fb = !b.spot && b !== this.focus && b.mode !== 'lie';
        if (fa) this.nudge(a, x * push, z * push); if (fb) this.nudge(b, -x * push, -z * push);
        if (need - d > 0.16) { const o = b === this.focus || b.mode === 'lie' || b.bait === a ? a : b; if (o !== this.focus && o.mode !== 'lie' && (o.press = (o.press || 0) + dt * 2) > 1) { o.press = 0; o.bait = null; o.crowd = true; if (o.mode === 'graze' || o.mode === 'feast' || o.mode === 'walk') { o.mode = 'graze'; o.timer = 0; } } }
        if (!fa && !fb) { const o = b === this.focus || b.mode === 'lie' ? a : b; if (o !== this.focus && o.mode === 'graze' && o.timer > 0.3) { o.timer = 0.3; o.crowd = true; } }
      }
    }
  }
  nudge(a, x, z) {
    if (this.h.blocked(a.base.x + x, a.base.z + z, a.len)) { // slides along what is in the way
      if (this.h.solidAt(a.base.x + x, a.mid.y, a.base.z + z) <= this.h.solidAt(a.base.x, a.mid.y, a.base.z)) { const t = x; x = -z * a.sideways; z = t * a.sideways; if (this.h.blocked(a.base.x + x, a.base.z + z, a.len)) { a.sideways *= -1; return; } }
    }
    this.h.inside(a.base.x + x, a.base.z + z, 0.9, _a); this.h.soil(_a.x, _a.z, a.base, null); a.gait += Math.hypot(x, z) / (0.17 * a.len); }

  /* what lies around and can be picked at: dead animals and empty shells */
  listBaits() {
    const l = this.baits; l.length = 0; for (const a of this.all) if (a.state === 'dead' && a.mode === 'lie') l.push(a); for (const f of this.crowd.fish) if (f.state === 'dead' && f.vel.y > -99 && f.roll > 0.7) l.push(f);
    for (const s of this.shells) l.push(s); for (const r of this.remains) if (r.k > 0.35) l.push(r); if (l.length) for (const b of l) b.guests = 0; for (const a of this.all) if (a.bait) { if (l.includes(a.bait)) a.bait.guests++; else { a.bait = null; if (a.mode === 'feast') a.timer = Math.min(a.timer, 0.5); } }
  }
  // Walks or swims to a free place beside the nearest one, head towards it.
  goPick(a) {
    const h = this.h, r = a.rand; let b = null, bd = 17; for (const q of this.baits) { const room = q.ghost ? 3 : 4 + q.len, d = (q.mid || q.pos).distanceTo(a.mid); if (q.guests < room && d < bd && q !== a.bait) { bd = d; b = q; } } if (!b) return false;
    const c = b.mid || b.pos, f = b.f0 || b.fwd, half = b.len * 0.42, girth = (b.mid ? 0.085 : 0.11) * b.len + 0.16; // shrimp or fish
    for (let k = 0; k < 16; k++) {
      const t = (r() * 2 - 1) * half, an = r() * TAU, q = girth + a.len * 0.44, x = c.x + f.x * t + Math.cos(an) * q, z = c.z + f.z * t + Math.sin(an) * q; h.inside(x, z, 0.9, _a); if (Math.abs(_a.x - x) + Math.abs(_a.z - z) > 0.01) continue; h.soil(x, z, _b, _c); if (_c.y < 0.75 || Math.abs(_b.y - c.y) > 1 || !h.bare(x, z, a.len)) continue;
      _e2.set(-Math.cos(an), 0, -Math.sin(an)); let ok = true; for (const o of this.all) if (o !== a && o !== b && Math.abs(o.claim.x - x) < 4 && Math.abs(o.claim.z - z) < 4 && bodyDistance(_b, _e2, a.len * 0.42, o.claim, o.f0, o.len * 0.42, _d) < (a.len + o.len) * 0.10 + 0.06) { ok = false; break; } if (!ok || bodyDistance(_b, _e2, a.len * 0.42, _p2.copy(c).setY(_b.y), f, half, _d) < girth - 0.08) continue;
      if (!a.spot && bd < 5) { this.walkTo(a, x, z); a.claim.copy(_b); a.bait = b; b.guests++; return true; } if (this.goTo(a, _b, _c, true)) { this.leave(a); a.bait = b; b.guests++; return true; }
    } return false;
  }

  /* meetings with fish */
  // A fish rests against this shrimp: it steps aside.
  giveWay(a, dir, m, big = false) { if (big && a !== this.focus && a.mode !== 'lie' && !WET.has(a.mode) && a.rand() < 0.03) { this.flick(a); a.kicks = 1; return; } if (a === this.focus || a.mode === 'lie' || WET.has(a.mode)) return; if (!a.spot && a.mode !== 'climb') this.nudge(a, -dir.x * m, -dir.z * m); else if (a.mode === 'graze') { a.timer = Math.min(a.timer, 0.3); a.crowd = true; } }
  shove(fish, reach) { for (const a of this.all) if (a !== this.focus && !a.spot && a.mode !== 'lie' && !WET.has(a.mode) && a.mid.distanceTo(fish.pos) < reach + a.len * 0.5) { _e2.copy(a.mid).sub(fish.pos).setY(0); if (_e2.lengthSq() < 0.01) _e2.set(1, 0, 0); _e2.normalize(); if (a.rand() < 0.02) this.flick(a); else this.nudge(a, _e2.x * 0.05, _e2.z * 0.05); } }
  freeze(a, t) { if (a.still <= 0 && a.rand() < 0.02 && !a.prey) this.jump(a, null); else a.still = Math.max(a.still, t * 0.2); }
  jump(a, from) { if (WET.has(a.mode)) return; if (from) { _e2.copy(a.mid).sub(from).setY(0.2).normalize(); a.f0.copy(_e2).multiplyScalar(-1).addScaledVector(a.u0, _e2.dot(a.u0)); if (a.f0.lengthSq() < 0.01) a.f0.set(1, 0, 0); a.f0.normalize(); } a.still = 0; this.flick(a); a.kicks = 1; a.goal.multiplyScalar(0.75); }
  gone(a) { a.prey = false; this.remove(a); }
  // Puts a baby where the fish can see it: a new one for the record of eaten babies, or one that hides too well.
  lure(q, fish, again = false) {
    const h = this.h, a = again ? q : new Shrimp(q.id), r = a.rand; if (again) this.leave(a); else { a.len = Math.min(0.9, (q.mm || 3) / 10); a.size = a.len; a.redTo = a.red = 0.25; a.fem = r() < 0.5 ? 1 : 0; a.saddleTo = 0; a.state = 'ok'; a.prey = true; }
    for (let k = 0; k < 60; k++) { const an = r() * TAU, d = 3 + r() * (4 + k * 0.2); h.inside(fish.pos.x + Math.cos(an) * d, fish.pos.z + Math.sin(an) * d, 1.2, _a); h.soil(_a.x, _a.z, a.base, a.u0); _e2.copy(a.base).addScaledVector(a.u0, 0.5); if (h.bare(_a.x, _a.z, 1) && h.clear(fish.pos, _e2, 0.25)) break; }
    const an = r() * TAU; a.f0.set(Math.cos(an), 0, Math.sin(an)).addScaledVector(a.u0, -a.u0.x * Math.cos(an) - a.u0.z * Math.sin(an)).normalize(); a.tf.copy(a.f0); a.tu.copy(a.u0); a.mode = 'graze'; a.timer = 20; a.claim.copy(a.base); this.pose(a); this.centreOf(a, 1); if (!again) { this.map.set(a.id, a); this.all.push(a); } return a;
  }

  /* one shrimp in the spotlight */
  // It stays on a visible place, side-on to the camera, and grazes. null lets it go.
  setFocus(id, eye) {
    const old = this.focus, a = id == null ? null : this.map.get(id) || null; if (a && a === old) return true;
    if (old) { old.close = false; if (old.mode === 'pose') { old.mode = 'graze'; old.timer = 2 + old.rand() * 4; } }
    this.focus = a; if (!a) return false;
    a.close = true; this.eye = eye || this.eye; this.poseTill = this.time + 6; this.stage(a); return true;   // a first good look, then it goes on living and the camera follows
  }
  // In the way between the focused shrimp and the camera?
  inView(pos, who) {
    const f = this.focus; if (!f || who === f) return false; const t = this.toEye, dx = pos.x - f.base.x, dz = pos.z - f.base.z, along = dx * t.x + dz * t.z, side = Math.abs(dx * t.z - dz * t.x);
    return along > 0.15 && side < 0.75 * f.len + 0.5 * (who ? who.len : 0) && pos.y - f.base.y > -1.6 - 0.1 * along && pos.y - f.base.y < 2.4;
  }
  open(pos, len = 2.4) { // nothing solid in front, judged by the perches, the dry leaves and the height of the ground
    const t = this.toEye, h = this.h;
    for (const [x, z, q] of h.litter) if ((x - pos.x) * t.x + (z - pos.z) * t.z > -q * 0.8 && Math.abs((x - pos.x) * t.z - (z - pos.z) * t.x) < q * 0.8 + len * 0.45) return false;
    for (const s of h.spots) { if (s.kind === 'soil' || s.kind === 'glass') continue; const dx = s.pos.x - pos.x, dz = s.pos.z - pos.z, along = dx * t.x + dz * t.z; if (along > 0.7 && Math.abs(dx * t.z - dz * t.x) < 2.1 && s.pos.y > pos.y - 0.25 && s.pos.y < pos.y + 4) return false; }
    for (let k = 1; k < 9; k++) { const x = pos.x + t.x * k, z = pos.z + t.z * k; if (Math.abs(x) > h.L / 2 || Math.abs(z) > h.W / 2) break; if (h.groundAt(x, z) > pos.y + 0.35) return false; }
    return true;
  }
  stage(a) {
    const h = this.h, r = a.rand, t = this.toEye, eye = this.eye; if (eye) t.set(eye.x - a.base.x, 0, eye.z - a.base.z); if (t.lengthSq() < 1) t.set(0, 0, 1); t.normalize();
    const lying = a.state === 'dying' || a.state === 'dead', level = (p) => [-1, 1].every((q) => Math.abs(h.groundAt(p.x + q * a.len * 0.42, p.z) - h.groundAt(p.x, p.z)) < 0.12 * a.len), fine = (p, up, free) => (free || h.bare(p.x, p.z, a.len * 1.3)) && up.y > 0.80 && Math.abs(p.x) < h.L * 0.33 && p.z > -h.W * 0.12 && this.open(p, a.len);
    const still = !WET.has(a.mode) && a.mode !== 'climb' && (!lying || !a.spot);
    if (!(still && fine(a.base, a.u0, a.spot) && (a.spot || level(a.base)))) {
      let best = -1, spot = null; const from = _b.copy(a.base).clone();
      if (!lying) for (const s of h.spots) if ((s.kind === 'wood' || s.kind === 'stone') && (!s.user || s.user === a) && s.pos.y < h.waterY - 2 && fine(s.pos, s.up, true) && !h.spots.some((o) => (o.kind === 'moss' || o.kind === 'leaf') && o.pos.distanceToSquared(s.pos) < 20)) { const v = 1.15 / (1 + 0.06 * s.pos.distanceTo(from)); if (v > best) { best = v; spot = s; } }
      const place = new THREE.Vector3(), up = new THREE.Vector3(); let ground = false;
      for (let k = 0; k < 120; k++) { h.inside((r() - 0.5) * h.L * 0.64, (0.16 + 0.24 * r()) * h.W, 1.5, _a); h.soil(_a.x, _a.z, _b, _c); if (!fine(_b, _c) || !level(_b)) continue; const v = 1 / (1 + 0.06 * _b.distanceTo(from)); if (v > best) { best = v; place.copy(_b); up.copy(_c); ground = true; } }
      this.leave(a);
      if (ground) { a.base.copy(place); a.u0.copy(up); } else if (spot) { this.take(a, spot); a.base.copy(spot.pos); a.u0.copy(spot.up); } else { h.inside(0, h.W * 0.3, 1, _a); h.soil(_a.x, _a.z, a.base, a.u0); }
      a.curl = 0; a.swim = 0; a.shade = 1; if (!lying) { a.roll = 0; a.limp = 0; a.limpV = 0; }
    }
    // side-on, head slightly towards the viewer
    const s = a.f0.x * t.z - a.f0.z * t.x < 0 ? -1 : 1, c = 0.96 * s; a.f0.set(t.z * c + t.x * 0.28, 0, -t.x * c + t.z * 0.28); a.f0.addScaledVector(a.u0, -a.f0.dot(a.u0)).normalize(); a.tf.copy(a.f0); a.tu.copy(a.u0);
    a.mode = lying ? 'lie' : a.state === 'moulting' ? 'moult' : 'pose'; a.timer = 9; a.step = 2; a.turn = 0; a.pickTo = 1; a.claim.copy(a.base); this.pose(a); this.centreOf(a, 1);
    for (const o of this.all) if (o !== a && !WET.has(o.mode) && (this.inView(o.base, o) || ( bodyDistance(a.base, a.f0, a.len * 0.5, o.base, o.f0, o.len * 0.42, _d) < (a.len + o.len) * 0.12))) this.place(o, { mm: o.len * 10, state: o.state }, true);
  }
  // Middle of the body; smoothed so that a macro camera does not shake with every step.
  centreOf(a, k) { _a.copy(a.pos).addScaledVector(a.up, 0.165 * a.len); if (k >= 1 || a.centre.distanceToSquared(_a) > 1) a.centre.copy(_a); else a.centre.lerp(_a, k); }

  // Final drawing frame: feet on the surface, or rolled over on the side.
  pose(a) {
    a.pos.copy(a.base); a.fwd.copy(a.f0); a.up.copy(a.u0);
    if (a.roll > 0.01) {
      const an = a.roll * 1.45 * a.side; a.up.applyAxisAngle(a.f0, an);
      const k = Math.sin(Math.min(1, a.roll) * 1.5); // the body axis sinks from 0.165 to 0.06 body lengths above the ground
      a.pos.addScaledVector(a.u0, lerp(0.165, 0.062, k) * a.len).addScaledVector(a.up, -0.165 * a.len);
    }
    a.mid.copy(a.pos).addScaledVector(a.up, 0.165 * a.len);
  }

  /* empty shells lying around */
  setShells(count) {
    while (this.shells.length > count) { const s = this.shells.shift(); s.full = s.len; s.k = 1; s.to = 0.7; this.remains.push(s); }
    while (this.shells.length < count) {
      const n = this.shellCount++, r = makeRng(1000 + n * 77), m = this.moultSpots.shift();
      const s = new Shrimp('shell' + n); s.ghost = 1; s.len = m ? m.len : 1.7 + r() * 0.8; s.red = 0.3; s.pick = 0;
      for (let k = 0; k < 30; k++) { if (m && k < 15) this.h.inside(m.pos.x + (r() - 0.5) * (1.5 + k * 0.3), m.pos.z + 0.8 + (r() - 0.5) * k * 0.3, 1.2, _a); else this.h.inside((r() - 0.5) * this.h.L * 0.8, (r() - 0.3) * this.h.W * 0.8, 1.4, _a); this.h.soil(_a.x, _a.z, _b, _c); if (_c.y > 0.85 && (k > 20 || _a.z > -this.h.W * 0.15) && this.h.bare(_a.x, _a.z, s.len)) break; }
      this.h.soil(_a.x, _a.z, s.base, s.u0); const an = r() * TAU; s.f0.set(Math.cos(an), 0, Math.sin(an)); s.f0.addScaledVector(s.u0, -s.f0.dot(s.u0)).normalize();
      s.roll = r() < 0.55 ? 1 : 0.25; s.limp = 0.6; s.curl = 0.06 + r() * 0.1; s.shade = 0.45; this.pose(s); this.shells.push(s);
    }
  }
}

/* ================================================================ SNAILS */
// Shells grow along a logarithmic spiral: at every step the tube gets bigger by a constant factor.
// aPart: x = 0 shell, 1 skin, 2 tentacle or eye, 3 sole, 4 lid (operculum);  y = kind;
//        z = growth 0..1 (tentacle: way along it, 5 = eye);  w = shell: 1 inside the mouth, skin: 1 at the thin edge, tentacle: side.

const SNAIL_KINDS = ['ramshorn', 'melania', 'nerite', 'helena'];
const SHELLS = {
  //         whorls  growth/turn  coil radius  tube (radial, axial)  drop along the axis   mesh: middle distance, close
  ramshorn: { n: 4.3, W: 2.0, R: 0.700, a: 0.330, b: 0.350, T: 0.10, rows: 118, cols: 15, fine: [230, 40] },
  melania: { n: 9.0, W: 1.30, R: 0.420, a: 0.560, b: 0.640, T: 4.05, rows: 150, cols: 13, fine: [380, 26] },
  helena: { n: 6.2, W: 1.46, R: 0.400, a: 0.600, b: 0.700, T: 3.10, rows: 120, cols: 15, fine: [320, 30] },
  nerite: { n: 2.6, W: 2.75, R: 0.330, a: 0.640, b: 0.700, T: 0.42, rows: 74, cols: 19, fine: [170, 58] },
};
// outline of the foot seen from above: t = 0 tail tip, 1 front edge
const footWidth = (t, long) => Math.pow(smooth(0, long ? 0.62 : 0.50, t), 0.85) * (t > 0.87 ? Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.87) / 0.13, 2))) * 0.86 + 0.14 * smooth(1, 0.94, t) : 1) * (1 - 0.13 * smooth(0.60, 0.78, t) + 0.20 * smooth(0.78, 0.90, t));

// far: 0 close, 1 middle distance, 2 a few dozen pixels
function buildSnailGeometry(kind, far = 0) {
  const b = new Builder(), k = SNAIL_KINDS.indexOf(kind), S = SHELLS[kind], long = kind === 'melania' || kind === 'helena', rnd = makeRng(4100 + k);
  // the shell is turned so that its mouth looks down, then its mouth is put over the body at `at`; scale: 1 = listed size
  const place = {
    ramshorn: { s: 0.56, at: [0.10, 0.215, 0.0], yaw: 0.12, lean: 0.40, dip: -0.40 },
    melania: { s: 0.198, at: [0.16, 0.180, 0.0] }, helena: { s: 0.225, at: [0.16, 0.193, 0.0] },
    nerite: { s: 0.56, at: [0.115, 0.055, 0.0], yaw: -0.55, lean: -0.42, dip: -0.42 },
  }[kind];
  const M = new THREE.Matrix4(), v = new THREE.Vector3(), inner = far ? 0 : 7, rows = far === 2 ? 22 : far ? Math.round(S.rows * 0.7) : S.fine[0], cols = far === 2 ? 5 : far ? 14 : S.fine[1];
  if (long) M.makeRotationZ(-0.30).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)); // spire points back and slightly up
  else M.makeRotationY(place.yaw).multiply(new THREE.Matrix4().makeRotationX(place.lean)).multiply(new THREE.Matrix4().makeRotationZ(place.dip));
  const end = long ? 0.30 : 0;                              // where around the axis the mouth sits: it must look down, to the foot
  const mouth = new THREE.Vector3(S.R * Math.cos(end), S.R * Math.sin(end), -S.T).applyMatrix4(M);
  // growth stops leave low, uneven rings; the surface between them is never quite round
  const rests = Array.from({ length: 26 }, () => [rnd() * S.n, 0.4 + rnd()]), wob = Array.from({ length: 6 }, () => [1.3 + rnd() * 5, rnd() * TAU, 1 + Math.floor(rnd() * 4)]);
  const relief = (turn, ph) => { if (far) return 1; let h = 0; for (const [t, q] of rests) h += q * 0.012 * Math.exp(-Math.pow((turn - t) * 42, 2)); for (const [f, p0, m] of wob) h += 0.0030 * Math.sin(turn * f * TAU + p0) * Math.cos(ph * m + p0 * 2); return 1 + h * ({ ramshorn: 1.15, nerite: 0.9, melania: 1, helena: 0.6 }[kind]); };
  if (far === 2 && long) b.grid(9, 7, (r, c) => { // whorls are too small to see: a stepped cone
    const turn = S.n * (r / 8), s = Math.pow(S.W, turn - S.n), ph = -c / 6 * TAU, rad = (S.R + S.a) * 0.92 * s;
    v.set(rad * Math.cos(ph), rad * Math.sin(ph), -S.T * s).applyMatrix4(M).sub(mouth).multiplyScalar(place.s);
    return [v.x + place.at[0], v.y + place.at[1], v.z + place.at[2], turn, c / 6, 0, k, r / 8, 0];
  }, { flip: true });
  else {
    const start = b.grid(rows + 1 + inner, cols + 1, (r, c) => { // the tube, its lip, then a little way back inside
      const lip = r === rows, inn = Math.max(0, r - rows), f = Math.min(1, r / (rows - 1)), turn = S.n * (far === 2 ? Math.pow(f, 0.55) : f) + (lip && !far ? 0.004 : 0) - Math.min(inn, 4.5) * (kind === 'nerite' ? 0.007 : 0.016), s = Math.pow(S.W, turn - S.n);
      const ang = end + (S.n - turn) * TAU, ph = c / cols * TAU + Math.PI; // the seam lies on the inner side, against the older whorl
      const rib = kind === 'helena' ? 1 + 0.060 * Math.pow(0.5 + 0.5 * Math.cos(turn * TAU * 13), 1.6) * smooth(0.6, 2.2, turn) : kind === 'melania' ? 1 + 0.030 * Math.pow(0.5 + 0.5 * Math.cos(turn * TAU * 12), 2) * smooth(1, 4, turn) * (1 - 0.6 * smooth(6.5, 8.5, turn)) : 1;
      const flesh = !far && inn > 4, open = (flesh ? [0.80, 0.42, 0.02][inn - 5] : inn ? (far ? 0.9 : 0.895 - 0.010 * inn) : lip ? (far ? 0.86 : 0.955) : 1) * rib * relief(turn, ph) * (1 + { ramshorn: 0.07, melania: 0.04, helena: 0.05, nerite: 0.12 }[kind] * smooth(0.93, 1, inn ? 1 : f));
      const rad = S.R * s + S.a * s * Math.cos(ph) * open;
      v.set(rad * Math.cos(ang), rad * Math.sin(ang), S.b * s * Math.sin(ph) * open - S.T * s).applyMatrix4(M).sub(mouth).multiplyScalar(place.s);
      return [v.x + place.at[0], Math.max(v.y + place.at[1], kind === 'nerite' ? 0.014 + 0.004 * Math.min(1, inn) : -9), v.z + place.at[2], turn, c / cols + 0.5, flesh ? 1 : 0, k, flesh ? 0.5 : f, flesh ? -1 : inn || lip ? 1 : 0];
    }, { flip: true });
    const n = b.n; for (let r = 0; r <= rows + inner; r++) { const i = (start + r * (cols + 1)) * 3, j = i + cols * 3; let x = n[i] + n[j], y = n[i + 1] + n[j + 1], z = n[i + 2] + n[j + 2]; const l = Math.hypot(x, y, z) || 1; n[i] = n[j] = x / l; n[i + 1] = n[j + 1] = y / l; n[i + 2] = n[j + 2] = z / l; } // no crease along the seam
  }

  // soft body: a foot with a thin frilled edge, a flat sole, a head with a snout, two tentacles, eyes at their roots
  const L = { ramshorn: [0.47, -0.44, 0.140, 0.125], melania: [0.44, -0.02, 0.085, 0.075], helena: [0.47, -0.08, 0.100, 0.090], nerite: [0.47, -0.30, 0.295, 0.09] }[kind]; // front, back, half width, height
  const fr = [52, 12, 6][far], fc = [31, 9, 5][far], FW = (t) => L[2] * (kind === 'nerite' ? Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(0.012 + 0.976 * t, 0, 1), 0.88))), 0.55) : footWidth(clamp(0.015 + 0.98 * t, 0, 1), long));
  b.grid(fr, fc, (r, c) => {
    const t = r / (fr - 1), q = c / (fc - 1) * Math.PI, sn = Math.sin(q), e = 1 - smooth(0.05, 0.55, sn), w = FW(t) * (1 + (far ? 0 : e * (0.030 * Math.sin(t * 43 + (c * 2 > fc ? 2 : 0)) + 0.022 * Math.sin(t * 71 + 1)))), h = L[3] * Math.pow(smooth(0, 0.42, t), 1.1) * (1 - 0.45 * smooth(0.62, 0.92, t)) * (1 - 0.8 * smooth(0.94, 1, t));
    return [lerp(L[1], L[0], t), 0.004 + 0.010 * smooth(0, 0.12, sn) * smooth(0, 0.06, t) + h * Math.pow(smooth(0.16, 1, sn), 0.9) + (far ? 0 : e * 0.004 * (1 + Math.sin(t * 57)) * smooth(0, 0.1, sn)), -w * Math.cos(q), t, c / (fc - 1), 1, k, t, e];
  }, { flip: true });
  const sr = [40, 12, 6][far], sc = [8, 4, 2][far]; b.grid(sr, sc + 1, (r, c) => { // sole, seen through the glass
    const t = r / (sr - 1), q = c / sc * 2 - 1; return [lerp(L[1], L[0], t), 0.003, q * FW(t) * 0.985, t, q, 3, k, t, Math.abs(q)];
  });
  // neck and head in one piece: it leaves the mouth of the shell, bends forward and ends in the snout
  // stations of the head: x, y of the middle line, half height, half width
  const HD = { ramshorn: [[0.24, 0.098, 0.078, 0.092], [0.31, 0.090, 0.066, 0.082], [0.39, 0.076, 0.054, 0.074], [0.455, 0.058, 0.042, 0.067], [0.50, 0.044, 0.031, 0.061], [0.528, 0.034, 0.017, 0.045]],
    melania: [[0.27, 0.080, 0.058, 0.062], [0.34, 0.072, 0.046, 0.050], [0.41, 0.060, 0.035, 0.038], [0.48, 0.046, 0.027, 0.031], [0.525, 0.035, 0.021, 0.028], [0.545, 0.029, 0.012, 0.020]],
    helena: [[0.27, 0.088, 0.064, 0.068], [0.34, 0.080, 0.050, 0.054], [0.41, 0.066, 0.037, 0.041], [0.465, 0.054, 0.026, 0.031], [0.50, 0.045, 0.018, 0.022], [0.515, 0.041, 0.009, 0.012]],
    nerite: [[0.26, 0.060, 0.050, 0.150], [0.35, 0.054, 0.043, 0.122], [0.42, 0.047, 0.036, 0.096], [0.48, 0.039, 0.030, 0.080], [0.515, 0.031, 0.022, 0.066], [0.53, 0.025, 0.011, 0.042]] }[kind];
  const hy = curve(HD.map((q) => [q[0], q[1]])), hh = curve(HD.map((q) => [q[0], q[2]])), hw = curve(HD.map((q) => [q[0], q[3]])), h0 = HD[0][0], h1 = HD[5][0];
  const dm = new THREE.Vector3(Math.sin(end), -Math.cos(end), 0).transformDirection(M), rm = new THREE.Vector3(Math.cos(end), Math.sin(end), 0).transformDirection(M), am = new THREE.Vector3(0, 0, 1).transformDirection(M);
  const turnQ = new THREE.Quaternion().setFromUnitVectors(dm, new THREE.Vector3(1, 0, 0)), qa = new THREE.Quaternion(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), c0 = new THREE.Vector3(...place.at).addScaledVector(dm, -0.03), c1 = new THREE.Vector3(...place.at).addScaledVector(dm, long ? 0.07 : 0.05), c2 = new THREE.Vector3(h0, hy(h0), 0);
  const ra0 = S.a * place.s * 0.84, rb0 = S.b * place.s * 0.84, nn = [16, 6, 3][far], hr = [24, 8, 4][far], hc = [30, 11, 6][far];
  b.grid(nn + hr + 1, hc, (r, c) => {
    const th = c / (hc - 1) * TAU + Math.PI / 2, cs = Math.cos(th), sn = Math.sin(th), tip = r === nn + hr, tn = Math.min(1, r / nn), th2 = r <= nn ? 0 : Math.min(1, (r - nn) / (hr - 1)), x = lerp(h0, h1, th2);
    qa.identity().slerp(turnQ, smooth(0, 1, tn)); e1.copy(rm).applyQuaternion(qa); e2.copy(am).applyQuaternion(qa);
    let dy = e1.y * cs + e2.y * sn, dz = e1.z * cs + e2.z * sn; const l = Math.hypot(dy, dz) || 1; dy /= l; dz /= l; // the same direction on the ellipse of the head
    const k2 = tip ? 0.25 : 1, lobe = far ? 0 : 0.015 * smooth(0.86, 1, th2) * (1 - Math.abs(dz)), H = [x - lobe - (tip ? 0.004 : 0), hy(x) + hh(x) * dy * k2, hw(x) * dz * k2]; let P = H;
    if (r < nn) { const u = 1 - tn, q = smooth(0.35, 1, tn), m = (hh(h0) + hw(h0)) / 2, A = lerp(ra0, m, smooth(0, 1, tn)), B = lerp(rb0, m, smooth(0, 1, tn)); P = [0, 1, 2].map((i) => { const C = u * u * c0.getComponent(i) + 2 * u * tn * c1.getComponent(i) + tn * tn * c2.getComponent(i); return lerp(C + e1.getComponent(i) * cs * A + e2.getComponent(i) * sn * B, H[i], q); }); }
    return [P[0], Math.max(0.006, P[1]), P[2], r / (nn + hr), c / (hc - 1), 1, k, 0.5 + 0.25 * tn + 0.25 * th2, -1];
  }, { flip: true });
  const TT = { ramshorn: [[0.375, 0.095, 0.046], 0.44, 0.017, 0.58], melania: [[0.365, 0.082, 0.030], 0.24, 0.0115, 0.50], helena: [[0.370, 0.090, 0.032], 0.19, 0.0115, 0.42], nerite: [[0.385, 0.066, 0.082], 0.31, 0.012, 0.62] }[kind], tl = TT[1];
  const tr = [30, 7, 3][far], tc = [9, 5, 4][far]; for (const side of [-1, 1]) b.grid(tr, tc, (r, c) => {
    const t = r / (tr - 1), a = c / (tc - 1) * TAU, rad = TT[2] * (0.75 * Math.exp(-t * 8) + (1 - 0.74 * t)) * (far ? 1 : 1 + 0.05 * Math.sin(t * 95)) * (r === tr - 1 || r === 0 ? 0.3 : 1);
    return [TT[0][0] + tl * t * 0.80, TT[0][1] + rad * Math.cos(a) + tl * (0.34 * t - 0.36 * t * t), side * (TT[0][2] + tl * t * (TT[3] - 0.12 * t) + rad * Math.sin(a)), t, c / (tc - 1), 2, k, t, side];
  }, { flip: side > 0 });
  if (far < 2) for (const side of [-1, 1]) { // eyes: at the inner root in ramshorns, on a swelling outside of the tentacle in the others
    const e = { ramshorn: [0.408, 0.120, 0.027, 0.0100], melania: [0.392, 0.090, 0.046, 0.0070], helena: [0.396, 0.097, 0.047, 0.0075], nerite: [0.392, 0.086, 0.112, 0.0095] }[kind], n = far ? [4, 6] : [9, 14];
    if (kind !== 'ramshorn') b.ellipsoid(e[0] - 0.004, e[1] - 0.010, side * (e[2] - 0.004), e[3] * 1.7, e[3] * 1.7, e[3] * 1.7, n[0], n[1], [2, k, 0.05, side]);
    b.ellipsoid(e[0], e[1], side * e[2], e[3], e[3], e[3], n[0], n[1], [2, k, 5, side]);
  }
  if (kind === 'helena') b.grid(tr, tc + 1, (r, c) => { const t = r / (tr - 1), a = c / tc * TAU, rad = 0.024 * (1 - 0.42 * t) * (1 + 0.14 * smooth(0.80, 0.96, t)) * (far ? 1 : 1 + 0.025 * Math.sin(t * 60)) * (r === tr - 1 && !far ? 0.45 : 1); return [L[0] - 0.14 + 0.17 * t + 0.02 * t * t, 0.10 + 0.21 * t - 0.05 * t * t + rad * Math.cos(a) * 0.75, rad * Math.sin(a), t, c / tc, 1, k, 0.70, -1]; }); // breathing tube
  if (long && far < 2) { // horny lid carried on the back of the foot
    const x = lerp(L[1], L[0], 0.30), y = L[3] * 0.50 + 0.016, w = { melania: 0.030, helena: 0.036 }[kind]; b.ellipsoid(x, y, 0, w * 1.35, 0.008, w, far ? 5 : 12, far ? 8 : 24, [4, k, 0, 0], (px, py, pz, nx, ny, nz) => [px, py + (px - x) * 0.30, pz, nx, ny, nz]);
  }
  return b.build();
}

const SNAIL_VERT_PARS = /* glsl */`
attribute vec4 aPart;
attribute vec4 iA;   // seed, creep phase, motion 0..1, turn
uniform float uTime;
varying vec4 vPart; varying vec2 vTex; varying vec4 vA; varying vec3 vBody; varying float vSize;
`;
const SNAIL_VERT = /* glsl */`
vPart = aPart; vTex = uv; vA = iA; vBody = position; vSize = length(instanceMatrix[0].xyz);
vec3 cPos = position, cNor = normal;
int part = int(aPart.x + 0.5);
float hid = max(0.0, -iA.z), going = max(0.0, iA.z), wave = iA.y * 6.2832;
if (part >= 1) {
  cPos.x = mix(cPos.x, cPos.x * 0.34 - 0.03, hid); cPos.z *= 1.0 - 0.25 * hid; cPos.y = mix(cPos.y, cPos.y * 0.72 + 0.03, hid);   // pulled into the shell
  float front = smoothstep(0.1, 0.5, cPos.x);
  cPos.z += iA.w * 0.10 * front * front;                                    // the head looks into the turn
  cPos.x += 0.018 * sin(wave + cPos.x * 5.0) * going * smoothstep(-0.1, 0.4, cPos.x);
  if (part == 1 || part == 3) cPos.z *= 1.0 + 0.05 * sin(cPos.x * 16.0 - wave) * going;
  float snout = smoothstep(0.36, 0.52, position.x) * (1.0 - hid), graze = sin(uTime * 1.6 + iA.x * 30.0);          // grazing: the snout presses down, slides and lifts
  if (part == 1 && aPart.w < 0.4) { cPos.y *= 1.0 + 0.10 * graze * snout; cPos.x += 0.010 * graze * snout; cPos.z += 0.012 * sin(uTime * 0.8 + iA.x * 9.0) * snout; }
}
if (part == 2) {                                                             // tentacles feel around, now and then one of them flinches
  float t = min(aPart.z, 1.0) * step(aPart.z, 2.0); float s = uTime * 0.9 + iA.x * 40.0 + aPart.w * 1.3;
  float shy = smoothstep(0.93, 1.0, sin(uTime * 0.37 + iA.x * 70.0 + aPart.w * 2.1));
  cPos += vec3(-0.03 * sin(s * 0.7) - 0.10 * shy, 0.05 * sin(s) + 0.02 * sin(s * 2.3 - t * 3.0), 0.06 * sin(s * 0.8 + 1.0) - 0.05 * shy * aPart.w) * t * t * (1.0 - hid);
}
if (part == 2) { cPos.z *= 1.0 - 0.70 * hid; cPos.y = mix(cPos.y, 0.07, hid * 0.7); }
if (part == 0) { cPos.y += 0.008 * sin(wave); cPos.x += 0.012 * sin(wave) * going - 0.02 * hid; cPos.y -= 0.05 * hid; }
`;
const SNAIL_FRAG_PARS = /* glsl */`
uniform sampler2D uNoise; uniform float uTime;
varying vec4 vPart; varying vec2 vTex; varying vec4 vA; varying vec3 vBody; varying float vSize;
`;
// Under water a shell hardly shines: what is seen is colour, growth lines, wear and what grows on it.
const SNAIL_FRAG = /* glsl */`
{
  int part = int(vPart.x + 0.5), kind = int(vPart.y + 0.5);
  float seed = vA.x, nv0 = abs(dot(normalize(vNormal), normalize(vViewPosition)));
  if (part == 0) {
    float turn = vTex.x, round_ = vTex.y, grow = vPart.z, sn = sin(round_ * 6.2832), cs = cos(round_ * 6.2832), pxT = fwidth(turn) + 1e-5, inside = smoothstep(.55, .9, vPart.w);
    vec4 n = texture2D(uNoise, vec2(turn * 0.9, round_) + seed), m = texture2D(uNoise, vec2(turn * 3.1, round_ * 2.0) + seed), g = texture2D(uNoise, vec2(turn * 7.0, round_ * 5.0) + vec2(seed * 3.));
    float bend = turn + 0.012 * sin(round_ * 6.2832 * 2. + 1.) + (n.r - .5) * .03;                       // growth lines follow the old lip, they are not straight
    float line = texture2D(uNoise, vec2(bend * 6.0, 0.13 + round_ * 0.06)).r;
    float fine = texture2D(uNoise, vec2(bend * 17.0, 0.7 + round_ * 0.04)).r;
    float hairK = 1. - smoothstep(.10, .45, pxT * 150.), hair = (.5 + .5 * sin(bend * 6.2832 * 150. + 5. * m.r)) * hairK;   // single growth lines, only close by
    float seam = kind == 0 ? smoothstep(-.35, -.95, cs) : smoothstep(.45, .98, sn) * smoothstep(1., .9, grow);            // where a whorl rests on the older one
    float wear = 0., grime = 0., under0 = smoothstep(.02, .25, vBody.y); vec3 c;
    if (kind == 0) {            // ramshorn: thin horn-brown shell, the red animal shines through
      vec3 flesh = mix(vec3(.30, .050, .022), vec3(.46, .120, .050), n.r);
      c = mix(vec3(0.150, 0.058, 0.022), vec3(0.40, 0.175, 0.062), smoothstep(0.25, 0.8, line * 0.6 + n.r * 0.4));
      c = mix(c, flesh, .32 * smoothstep(.25, .75, grow) * (1. - smoothstep(.93, 1., grow)));
      c = mix(c, vec3(0.50, 0.27, 0.115), smoothstep(0.66, 0.95, fine) * 0.22);
      c = mix(c, vec3(.52, .33, .16), smoothstep(.955, 1., grow) * .55);                                  // the newest strip is still pale and thin
      c *= mix(0.62, 1.08, smoothstep(0.30, 1.0, grow));
      c = mix(c, c * vec3(0.40, 0.32, 0.28), smoothstep(0.35, 1., m.g) * 0.36 * smoothstep(.3, .6, grow)); // mantle spots
      wear = smoothstep(.62, .20, grow) * smoothstep(.42, .75, n.r * .6 + g.r * .5); grime = .55; gThin = 0.42 * (1. - wear);
    } else if (kind == 1) {     // melania: olive-tan with rusty flames, fine cords along the spiral
      c = mix(vec3(0.175, 0.125, 0.062), vec3(0.36, 0.285, 0.165), n.r * 0.7 + line * 0.3);
      float row = round_ * 13.0, dash = smoothstep(0.50, 0.66, texture2D(uNoise, vec2(turn * 2.6, floor(row) * 0.137 + seed)).r) * (0.45 + 0.55 * smoothstep(.15, .45, fract(row)));
      float flame = smoothstep(.55, .72, texture2D(uNoise, vec2(turn * 1.5 + .10 * sn, .35 + seed)).r) * smoothstep(-.9, .3, sn);
      c = mix(c, vec3(0.165, 0.050, 0.022), max(dash * 0.75, flame * .60));
      c *= mix(0.62, 1.0, smoothstep(0.0, 0.5, grow));
      float cord = abs(sin(round_ * 3.1416 * 13.0)); c *= .78 + .28 * cord; cBump = vSize * 0.0042 * cord * smoothstep(0.15, 0.6, grow);
      wear = smoothstep(.42, .05, grow) * smoothstep(.30, .62, n.r * .5 + g.r * .6); grime = .8; gThin = 0.10;
    } else if (kind == 3) {     // helena: gold cone wound with broad dark bands, blunt ribs
      float b = round_ + 0.03 * (n.r - 0.5) + .006 * sin(turn * 6.2832 * 13.), st = smoothstep(0.050, 0.075, abs(fract(b * 3.0 + 0.10) - 0.5) - 0.13);
      c = mix(vec3(0.54, 0.350, 0.105), vec3(0.72, 0.545, 0.235), n.r * 0.6 + line * 0.4); c = mix(mix(vec3(0.075, 0.026, 0.011), vec3(.13, .052, .02), fine), c, st); c *= mix(0.60, 1.0, smoothstep(0.0, 0.45, grow));
      c *= .86 + .20 * (.5 + .5 * cos(turn * 6.2832 * 13.));
      wear = smoothstep(.36, .04, grow) * smoothstep(.35, .65, n.r * .5 + g.r * .6); grime = .35; gThin = 0.10;
    } else {                    // zebra nerite: sharp black lightning on olive gold
      float tri = abs(fract(round_ * 6. + .25 * n.r) - .5) * 2.;
      float ph = turn * 13. + (tri - .5) * .55 + .045 * sin(round_ * 107. + 6. * m.r) + (n.r - .5) * 1.1 + (m.r - .5) * .35, w = .10 + .16 * (texture2D(uNoise, vec2(turn * .35 + .2, round_ * 2.) + seed).r - .5);
      float d = abs(fract(ph) - .5) - .25 - w * .6, aa = clamp(fwidth(ph) * .8, .012, .25), st = 1. - smoothstep(-aa, aa, d);
      c = mix(vec3(0.38, 0.285, 0.070), vec3(0.60, 0.485, 0.190), n.r * .7 + line * .3); c = mix(c, vec3(.43, .40, .14), smoothstep(.4, .8, m.r) * .4); c *= .88 + .20 * fine;
      c = mix(c, mix(vec3(0.014, 0.011, 0.008), vec3(.050, .034, .018), fine), st * .97);
      wear = smoothstep(.50, .08, grow) * smoothstep(.22, .50, n.r * .55 + g.r * .5); grime = .30; gThin = 0.03;
    }
    c *= .93 + .13 * hair; c *= .90 + .20 * g.b;
    c *= mix(1., .34, seam * .85);
    c = mix(c, mix(vec3(.50, .46, .38), vec3(.66, .63, .56), g.b), wear * .72);                             // the oldest whorls are rubbed down to chalk
    float moss = grime * smoothstep(.52, .86, texture2D(uNoise, vec2(turn * 1.3, round_ * 1.5) + seed * 2.7).r * .75 + seam * .45 + (1. - smoothstep(.2, .8, grow)) * .15); c = mix(c, vec3(.060, .078, .022) * (.7 + .7 * g.b), moss * .55);  // a film of algae
    if (inside > .01) { vec3 nacre = kind == 2 ? vec3(.56, .53, .44) : kind == 3 ? vec3(.46, .30, .13) : c * 1.25 + .03; c = mix(c, nacre * (.55 + .45 * under0), inside * .9); }
    cBump += vSize * (0.0036 * line + 0.0016 * fine + 0.0007 * hair + .0011 * g.b * (.4 + wear) - .0030 * wear * g.g);
    cRough = clamp(.40 + .22 * n.b + .30 * wear + .28 * moss - .06 * fine, .3, .95); gFilm = mix(kind == 2 ? .62 : .46, .10, max(wear, moss * .8)) * (.65 + .35 * line);
    float under = smoothstep(0.0, 0.30, vBody.y); c *= mix(0.42, 1.0, under); cSpecOcc = under;
    diffuseColor.rgb = c;
  } else if (part == 4) {       // lid: dark horn with growth rings
    vec2 q = vTex; float ring = texture2D(uNoise, vec2(length(vBody.xz - vec2(-.2, 0.)) * 9., seed)).r; diffuseColor.rgb = mix(kind == 2 ? vec3(.30, .20, .13) : vec3(.040, .020, .011), kind == 2 ? vec3(.12, .07, .05) : vec3(.085, .042, .020), ring); cRough = .6; gThin = .05; gFilm = .4; cBump = vSize * .002 * ring;
  } else {
    vec3 base = kind == 0 ? vec3(0.36, 0.105, 0.066) : kind == 1 ? vec3(0.150, 0.118, 0.082) : kind == 3 ? vec3(0.29, 0.240, 0.165) : vec3(0.215, 0.195, 0.125), dark = kind == 0 ? vec3(.115, .022, .018) : kind == 3 ? vec3(.055, .045, .035) : vec3(.026, .023, .018);
    float edge = part == 1 ? max(vPart.w, 0.) : 0.; vec2 q = (part == 1 && vPart.w < -.5 ? vec2(vTex.x * 1.7, vTex.y * (kind == 2 ? 1.8 : 1.1)) : part == 2 ? vec2(vTex.x * .9, vTex.y * .22) : part == 1 ? vec2(vTex.x * 2., vTex.y * (kind == 2 ? 1.6 : 1.)) : vBody.xz * vec2(2.3, 2.6)) + seed;
    vec4 n = texture2D(uNoise, q * .55), n2 = texture2D(uNoise, q * 1.9 + .37), n3 = texture2D(uNoise, q * 5.2), n4 = texture2D(uNoise, q * 11.);
    float near = 1. - smoothstep(.004, .016, fwidth(vBody.x) + fwidth(vBody.y) + fwidth(vBody.z)), wart = max(n3.g, n4.g * .55);                                   // the skin is made of small wet warts
    vec3 body = base * (0.58 + 0.62 * n.r) * (.86 + .28 * n2.r); if (part == 1 && vPart.z == .5) body *= .55;
    body = mix(body, dark, smoothstep(.40, .78, n2.g * .55 + n.r * .55) * (kind == 0 ? .50 : .72) * (1. - edge * .7));                       // pigment clouds and freckles
    body = mix(body, dark, (1. - wart) * (part == 3 ? .05 : .24) * near);                                                                                         // dark between the warts
    body = mix(body, base * 1.7 + vec3(.05, .045, .03), smoothstep(.62, .95, texture2D(uNoise, q * 3.3 + .6).g) * smoothstep(.45, .75, n.b) * .30);   // pale and golden flecks
    if (part == 1) { body = mix(body, base * 1.45 + .045, edge * .55); if (vPart.z > .74) { float lip = smoothstep(.93, 1., vPart.z); body = mix(body, kind == 0 ? vec3(.42, .15, .10) : base * 1.2, lip * .5); } }
    if (part == 3) { // the sole: pale, damp, with bands of shadow that run to the head, and the mouth that opens to scrape
      body = mix(base * 1.35 + 0.05, vec3(0.30, 0.25, 0.20), 0.42) * (.84 + .26 * n.r) * (.94 + .10 * n3.b); body *= 0.90 + 0.13 * sin(vBody.x * 60.0 - vA.y * 12.566) * vA.z * (1. - vPart.w * .5); body = mix(body, base * 1.5 + .06, smoothstep(.82, 1., vPart.w) * .6); body *= 1. - .22 * smoothstep(.75, .1, vPart.w) * smoothstep(-.35, .1, vBody.x); body = mix(body, body * .72, smoothstep(.55, .9, n2.g) * .5);
      float o = .5 + .5 * sin(uTime * 1.6 + vA.x * 30.), r = length((vBody.xz - vec2(0.405, 0.0)) * vec2(1.0, 0.62)); body = mix(body, base * .75, smoothstep(.052, .034, r) * .6); body = mix(body, kind == 0 ? vec3(0.20, 0.045, 0.04) : vec3(.105, .048, .036), smoothstep(.012 + .014 * o, .006 + .010 * o, r)); }
    if (part == 2) { if (vPart.z > 2.0) body = vec3(.006, .005, .005); else { body = mix(body, base * 1.5 + .03, .35 + .35 * vPart.z); if (kind == 2) body = mix(body, dark, smoothstep(.45, .7, abs(vTex.y - .5) * 2.) * .7); if (kind == 0) body = mix(body, dark, .25 * n3.g); } }
    diffuseColor.rgb = body; cRough = .36 + .30 * (1. - wart) * near + .12 * n.b; gFilm = kind == 0 ? .55 : .36; gThin = part == 2 ? (vPart.z > 2. ? 0. : 0.75) : 0.34 + .5 * edge; cBump = vSize * near * (0.0026 * wart + .0010 * n3.b) * (part == 3 ? .12 : 1.); if (part == 3) { gThin = .06; gFilm *= .5; cGrey = .9; }
    if (part == 2 && vPart.z > 2.) { cRough = .12; gFilm = 1.6; cBump = 0.; }
    float under = smoothstep(-.02, .10, vBody.y); if (part == 1) diffuseColor.rgb *= mix(.62, 1., under);
  }
  gThinColor = diffuseColor.rgb * 1.3;
}
`;

const DIGS = (k) => k === 'melania' || k === 'helena';
class SnailLife {
  constructor(habitat, parent, shared, calm) {
    this.h = habitat; this.calm = calm; this.map = new Map(); this.all = []; this.night = 0; this.focus = null; this.v = new THREE.Vector3();
    this.material = creatureMaterial({ name: 'snail', uniforms: shared, vertPars: SNAIL_VERT_PARS, vert: SNAIL_VERT, fragPars: SNAIL_FRAG_PARS, frag: SNAIL_FRAG });
    this.batches = {}; this.parent = parent;
  }
  batch(kind, far) {
    const key = kind + far; if (this.batches[key]) return this.batches[key];
    const b = (this.batches[key] = new InstanceBatch(this.parent, buildSnailGeometry(kind, far), this.material, ['iA'], 16)); b.mesh.userData.noMirror = far !== 1; return b;
  }
  update(state) {
    this.night = 1 - (state.time?.daylight ?? 1) * 1; this.lampOn = state.gear?.lampOn !== false && state.gear?.lamp !== false;
    const stamp = (this.stamp = (this.stamp || 0) + 1);
    for (const s of state.snails || []) {
      let a = this.map.get(s.id);
      if (!a) { a = this.make(s); this.map.set(s.id, a); this.all.push(a); }
      a.stamp = stamp; a.size = s.mm / 10; a.hungry = clamp(s.hungry ?? 0.4);
    }
    for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i].stamp !== stamp) { const a = this.all[i]; if (a.spot) a.spot.user = null; this.map.delete(a.id); this.all.splice(i, 1); }
    for (const a of this.all) { if (a.spot && !this.h.spots.includes(a.spot)) { a.spot = null; a.surface = 'soil'; } this.settle(a); }
  }
  make(s) {
    const rand = makeRng((hashId(s.id, 9) * 4294967296) >>> 0), h = this.h, kind = SNAIL_KINDS.includes(s.kind) ? s.kind : 'ramshorn';
    const a = { id: s.id, kind, n: nature(hashId(s.id, 9) * 1e6 | 0), hungry: 0.4, rest: 0, rand, seed: rand(), size: s.mm / 10, len: s.mm / 10, base: new THREE.Vector3(), pos: new THREE.Vector3(), fwd: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), tf: new THREE.Vector3(1, 0, 0), tu: new THREE.Vector3(0, 1, 0),
      surface: 'soil', yaw: rand() * TAU, creep: rand(), go: 1, turn: 0, turnTo: 0, timer: rand() * 10, dig: DIGS(kind) ? 0.6 : 0, spot: null };
    const r = rand();
    if (s.glass) { a.surface = 'front'; a.u = -0.1; a.v = 0.45; } else if (!DIGS(kind) && r < 0.55) { // on the glass; the front pane is where people see them best
      a.surface = ['front', 'left', 'right', 'back'][r < 0.30 ? 0 : 1 + ((rand() * 3) | 0)];
      a.u = (rand() - 0.5) * 0.8; a.v = 0.25 + 0.6 * rand();
    } else if (!DIGS(kind) && r < 0.75) { a.spot = h.find((p) => (p.kind === 'leaf' || p.kind === 'stone' || p.kind === 'wood' ? 1 : 0), a); if (a.spot) { a.spot.user = a; a.surface = 'spot'; } }
    if (a.surface === 'soil') h.inside((rand() - 0.5) * h.L, (rand() - 0.4) * h.W, 1.5, a.base);
    this.settle(a, true); a.fwd.copy(a.tf); a.up.copy(a.tu);
    return a;
  }
  // Smells food on the ground and turns to it; pulls into the shell when somebody big bumps into its head.
  sense(a, dt) {
    if ((a.senseT = (a.senseT ?? a.rand()) - dt) > 0) { const c = a.eye; if (c) { if (c.eaten || c.held) a.eye = null; else { const dx = c.p.x - a.base.x, dz = c.p.z - a.base.z, d = Math.hypot(dx, dz); if (d < a.len * 0.75) { a.go = 0; a.eats = 1; c.k -= dt * 0.02; if (c.k < 0.2) c.eaten = true; } else { let q = Math.atan2(dz, dx) - a.yaw; q = Math.atan2(Math.sin(q), Math.cos(q)); a.yaw += clamp(q, -1, 1) * dt * 0.5; a.go = 1.5; a.eats = 0; a.timer = Math.max(a.timer, 1); } } } return; }
    a.senseT = 0.7 + a.rand() * 0.6; a.eats = 0; if (a.surface === 'soil' && !a.eye && this.crumbs) a.eye = this.crumbs.nearest(a.base, false, 9 + 8 * a.n.greedy + 9 * a.hungry); if (a.surface !== 'soil') a.eye = null;
    if (!(a.hideT > 0) && a.centre) { this.v.copy(a.pos).addScaledVector(a.fwd, a.len * 0.5); for (const o of this.colony?.all || []) if (o.len > a.len * 0.9 && o.mid.distanceToSquared(this.v) < (o.len * 0.32) ** 2 && a.rand() < 0.3) { a.hideT = (2 + a.rand() * 4) * (1.6 - a.n.bold); break; } }
  }
  startle(p, r) { for (const a of this.all) if (!p || a.base.distanceTo(p) < (r || 8)) a.hideT = (3 + a.rand() * 5) * (1.7 - a.n.bold); }
  // Puts the snail on its surface: position, normal and heading.
  settle(a) {
    const h = this.h, c = Math.cos(a.yaw), s = Math.sin(a.yaw);
    if (a.surface === 'soil') { h.inside(a.base.x, a.base.z, 1, a.base); h.soil(a.base.x, a.base.z, a.base, a.tu); a.tf.set(c, 0, s); }
    else if (a.surface === 'spot') { a.base.copy(a.spot.pos); a.tu.copy(a.spot.up); a.tf.set(c, 0.3, s); }
    else {
      const side = a.surface === 'left' || a.surface === 'right', half = (side ? h.W : h.L) / 2 - 1.2, u = clamp(a.u, -1, 1) * half;
      const x = side ? (a.surface === 'left' ? -h.L / 2 : h.L / 2) : u, z = side ? u : (a.surface === 'front' ? h.W / 2 : -h.W / 2);
      const lo = h.groundAt(clamp(x, -h.L / 2 + 0.5, h.L / 2 - 0.5), clamp(z, -h.W / 2 + 0.5, h.W / 2 - 0.5)) + 0.8, y = lerp(lo, h.waterY - 0.6, clamp(a.v, 0, 1));
      if (h.pond && lo > h.waterY - 2) { a.surface = 'soil'; h.inside(clamp(x, -h.L / 2 + 2, h.L / 2 - 2), clamp(z, -h.W / 2 + 2, h.W / 2 - 2), 1, a.base); h.soil(a.base.x, a.base.z, a.base, a.tu); a.tf.set(c, 0, s); return; } // the shore stands behind this pane
      a.span = [half, Math.max(1, h.waterY - 0.6 - lo)];
      a.base.set(x, y, z); a.tu.set(side ? (a.surface === 'left' ? 1 : -1) : 0, 0, side ? 0 : a.surface === 'front' ? -1 : 1);
      if (side) a.tf.set(0, s, c); else a.tf.set(c, s, 0);
    }
    a.tf.addScaledVector(a.tu, -a.tf.dot(a.tu)).normalize();
  }
  tick(dt) {
    for (const a of this.all) {
      a.timer -= dt; a.len += (a.size - a.len) * ease(0.5, dt);
      const shy = DIGS(a.kind) && (this.lampOn || this.night < 0.6) && !a.eye;
      if (a.timer < 0) { a.timer = 5 + a.rand() * 18; a.go = a.rand() < (shy ? 0.25 : 0.22 + 0.45 * a.hungry + 0.30 * this.night + 0.22 * a.n.lively) ? (0.5 + a.rand() * 0.6) * (0.75 + 0.5 * a.n.lively) : 0; if (!a.go) a.timer *= 1.5 - a.n.lively * 0.7; a.turnTo = (a.rand() - 0.5) * 1.4; }
      this.sense(a, dt); if (a.hideT > 0) { a.hideT -= dt; a.go = 0; } a.hide = (a.hide || 0) + ((a.hideT > 0 ? 1 : 0) - (a.hide || 0)) * ease(a.hideT > 0 ? 9 : 0.9, dt); if (a.hide > 0.3) a.go = 0;
      const v = a.go * (shy ? 0.02 : 0.085) * (0.5 + a.len * 0.5) * (this.calm ? 0.5 : 1);
      a.turn += (a.turnTo * (a.go > 0 ? 1 : 0.3) - a.turn) * ease(0.8, dt); a.creep += v * dt * 3.2; a.moving = a.go > 0 ? 1 : 0; a.yaw += a.turn * dt * 0.10 * (a.go > 0 ? 1 : 0);
      a.dig += ((DIGS(a.kind) ? (shy ? 0.62 + 0.25 * a.seed : 0.10) : 0) - a.dig) * ease(0.15, dt);
      if (a.surface === 'soil') {
        const x = a.base.x + Math.cos(a.yaw) * v * dt, z = a.base.z + Math.sin(a.yaw) * v * dt; this.h.inside(x, z, 1.1, a.base);
        if (a.base.x !== x || a.base.z !== z) { // reached the glass: ramshorns and nerites climb it, melania turns round
          if (!DIGS(a.kind) || !shy) {
            a.surface = a.base.x < x ? 'right' : a.base.x > x ? 'left' : a.base.z < z ? 'front' : 'back'; const side = a.base.x !== x;
            a.u = side ? a.base.z / (this.h.W / 2 - 1.2) : a.base.x / (this.h.L / 2 - 1.2); a.v = 0; a.yaw = Math.PI / 2;
          } else a.yaw += 2;
        }
      } else if (a.surface !== 'spot') {
        a.u += Math.cos(a.yaw) * v * dt / a.span[0]; a.v += Math.sin(a.yaw) * v * dt / a.span[1];
        if (a.v < 0) { const n = a.surface; a.surface = 'soil'; a.yaw = n === 'front' ? -Math.PI / 2 : n === 'back' ? Math.PI / 2 : n === 'left' ? 0 : Math.PI; }
        if (Math.abs(a.u) > 1 || a.v > 1) { a.u = clamp(a.u, -1, 1); a.v = Math.min(a.v, 1); a.yaw += dt * 0.6; }
      }
      this.settle(a); steerFrame(a.fwd, a.up, a.tf, a.tu, ease(1.5, dt)); a.pos.copy(a.base); (a.centre ||= new THREE.Vector3()).copy(a.pos).addScaledVector(a.up, a.len * 0.3);
      if (a.dig > 0.01) a.pos.addScaledVector(a.up, -a.dig * 0.36 * a.len);
      // on the glass keep the shell clear of the pane
    }
  }
  draw(shadows, view) {
    for (const k in this.batches) this.batches[k].begin(this.all.length);
    let near = 0, mid = 0;
    for (const a of this.all) {
      if (!view.sees(a.pos, a.len)) continue;
      const px = view.pixels(a.pos, a.len), far = a === this.focus ? 0 : px > 130 && near < 3 ? (near++, 0) : px > 55 && mid < 10 ? (mid++, 1) : 2;
      const b = this.batch(a.kind, far); if (!b.n) b.begin(this.all.length);
      b.matrix(a.pos, a.fwd, a.up, a.len); b.set(0, a.seed, a.creep, a.hide > 0.03 ? -a.hide : a.moving || 0, a.turn); b.n++;
      if (a.surface === 'soil' || a.surface === 'spot') shadows.add(a.base, a.fwd, a.up, a.len * 1.35, 0.7, 0.6 * (1 - a.dig * 0.7));
    }
    for (const k in this.batches) this.batches[k].end();
  }
  dispose() { for (const k in this.batches) this.batches[k].dispose(); this.material.dispose(); }
}

/* ================================================================== FISH */
// Each species: a lofted body from [x, top, bottom, half width] stations (total length = 1, nose at +0.5) and thin fins.
// aPart: x = 0 body, 1 fin, 2 eye, 3 bristle or barbel, 4 mouth;  y = kind;  z = fin id / free; w = distance along the ray.

const FISH_KINDS = ['neon', 'cory', 'oto', 'ancistrus', 'betta'];
const FISH = {
  neon: {
    body: [[0.5, 0.003, -0.016, 0.008], [0.488, 0.022, -0.030, 0.022], [0.46, 0.043, -0.046, 0.033], [0.42, 0.065, -0.063, 0.042], [0.35, 0.090, -0.083, 0.049], [0.25, 0.111, -0.106, 0.054], [0.13, 0.119, -0.118, 0.055], [0.0, 0.108, -0.110, 0.049], [-0.10, 0.088, -0.086, 0.039], [-0.19, 0.064, -0.058, 0.027], [-0.26, 0.050, -0.044, 0.018], [-0.33, 0.040, -0.037, 0.003]],
    eye: [0.410, 0.013, 0.0385, 0.034], round: 2.1, floor: 0,
  },
  cory: {
    body: [[0.5, -0.035, -0.052, 0.012], [0.485, -0.004, -0.066, 0.028], [0.45, 0.040, -0.078, 0.046], [0.40, 0.082, -0.088, 0.060], [0.33, 0.116, -0.095, 0.070], [0.24, 0.132, -0.098, 0.072], [0.13, 0.122, -0.094, 0.066], [0.0, 0.098, -0.080, 0.052], [-0.10, 0.078, -0.064, 0.038], [-0.19, 0.060, -0.048, 0.025], [-0.26, 0.048, -0.040, 0.016], [-0.33, 0.039, -0.034, 0.003]],
    eye: [0.375, 0.036, 0.060, 0.028], round: 2.3, floor: 0.10,
  },
  oto: {
    body: [[0.5, -0.030, -0.052, 0.020], [0.485, -0.004, -0.060, 0.040], [0.45, 0.030, -0.064, 0.056], [0.40, 0.056, -0.066, 0.065], [0.33, 0.080, -0.068, 0.070], [0.24, 0.090, -0.070, 0.069], [0.13, 0.083, -0.066, 0.060], [0.0, 0.066, -0.054, 0.045], [-0.10, 0.053, -0.043, 0.033], [-0.19, 0.043, -0.034, 0.022], [-0.26, 0.037, -0.029, 0.014], [-0.33, 0.031, -0.025, 0.003]],
    eye: [0.375, 0.030, 0.061, 0.025], round: 2.2, floor: 0.066,
  },
  ancistrus: {
    body: [[0.5, -0.020, -0.050, 0.040], [0.485, 0.004, -0.056, 0.074], [0.45, 0.036, -0.060, 0.104], [0.40, 0.064, -0.062, 0.122], [0.33, 0.090, -0.062, 0.128], [0.24, 0.104, -0.060, 0.115], [0.13, 0.098, -0.054, 0.088], [0.0, 0.078, -0.044, 0.062], [-0.10, 0.060, -0.036, 0.043], [-0.19, 0.047, -0.030, 0.028], [-0.26, 0.041, -0.027, 0.018], [-0.33, 0.034, -0.022, 0.003]],
    eye: [0.365, 0.066, 0.082, 0.017], round: 2.0, floor: 0.060,
  },
  betta: { // veil-tail male: the body is a little more than half of the length, the rest is fins
    body: [[0.5, 0.014, 0.001, 0.010], [0.490, 0.029, -0.014, 0.025], [0.465, 0.043, -0.032, 0.034], [0.43, 0.052, -0.044, 0.040], [0.38, 0.066, -0.063, 0.047], [0.30, 0.078, -0.080, 0.050], [0.20, 0.083, -0.086, 0.046], [0.10, 0.079, -0.080, 0.038], [0.02, 0.070, -0.068, 0.029], [-0.05, 0.058, -0.055, 0.020], [-0.10, 0.049, -0.046, 0.013], [-0.145, 0.044, -0.040, 0.004]],
    eye: [0.432, 0.016, 0.037, 0.0175], round: 2.15, floor: 0.09,
  },
};

function buildFishGeometry(kind, far = false) {
  const b = new Builder(), F = FISH[kind], k = FISH_KINDS.indexOf(kind), st = F.body;
  const asc = (i) => curve([...st].reverse().map((s) => [s[0], s[i]]));
  const top = asc(1), bot = asc(2), wid = asc(3), rows = far ? 15 : 30, cols = far ? 11 : 19;
  const xs = Array.from({ length: rows }, (_, r) => { const t = r / (rows - 1); return lerp(0.5, st[st.length - 1][0], 0.55 * t + 0.45 * t * t); });
  const xe = st[st.length - 1][0], trunk = () => b.grid(rows, cols, (r, c) => {
    const x = xs[r], a = (c / (cols - 1) * 2 - 1) * Math.PI, T = top(x), B = bot(x), W = wid(x), e = 2 / F.round, cs = Math.cos(a), sn = Math.sin(a), mid = lerp(B, T, kind === 'neon' ? 0.5 : 0.42);
    const y = cs > 0 ? mid + Math.pow(cs, e) * (T - mid) : mid - Math.pow(-cs, kind === 'neon' ? e : 0.62) * (mid - B); // flat belly for the bottom dwellers
    const q = (y - B) / Math.max(1e-4, T - B), end = kind === 'betta' ? 0 : 0.034 * Math.pow(clamp((xe + 0.09 - x) / 0.09, 0, 1), 1.5) * (1 - Math.pow(2 * q - 1, 2)); return [x - end, y, Math.sign(sn) * Math.pow(Math.abs(sn), e) * W, x, q, 0, k, 0, 0];
  });
  // fin: rays leave the base line from A to B; dir0/dir1 at both ends, len(u) along the base
  const fin = (id, A, Bp, d0, d1, len, nu = 9, nv = 5, curlZ = 0) => {
    if (far) { nu = Math.max(4, Math.ceil(nu * 0.55)); nv = 3; }
    b.grid(nu, nv, (r, c) => {
      const u = r / (nu - 1), t = c / (nv - 1), l = len(u) * t, m = (i) => lerp(A[i], Bp[i], u) + lerp(d0[i], d1[i], u) * l;
      return [m(0), m(1), m(2) + curlZ * t * t, u, t, 1, k, id, t];
    }, { both: true });
  };
  // long veil: rays leave the base, bend back and hang down; the hem is slightly scalloped
  const veil = (id, A, Bp, d0, d1, len, hang, nu, nv) => { if (far) { nu = Math.ceil(nu * 0.5); nv = Math.ceil(nv * 0.55); } b.grid(nu, nv, (r, c) => {
    const u = r / (nu - 1), t = c / (nv - 1), l = len(u) * (1 + 0.035 * Math.sin(u * 46)) * t, dx = lerp(d0[0], d1[0], u), dy = lerp(d0[1], d1[1], u), q = Math.hypot(dx, dy); return [lerp(A[0], Bp[0], u) + dx / q * l - 0.10 * l * t, lerp(A[1], Bp[1], u) + dy / q * l - hang * t * t * len(u), 0, u, t, 1, k, id, t];
  }, { both: true }); };
  if (kind === 'betta') {
    trunk(); const T = (x) => top(x) * 0.90, B = (x) => bot(x) * 0.90;
    veil(0, [-0.112, T(-0.12), 0], [-0.112, B(-0.12), 0], [-0.80, 0.62, 0], [-0.72, -0.72, 0], (u) => 0.300 + 0.070 * Math.sin(u * 2.6 + 0.5), 0.34, 25, 11);
    veil(1, [0.135, T(0.135), 0], [-0.045, T(-0.045), 0], [-0.42, 0.92, 0], [-0.92, 0.42, 0], (u) => 0.165 + 0.075 * Math.sin(u * 2.4), 0.10, 15, 8);
    veil(3, [0.215, B(0.215), 0], [-0.090, B(-0.09), 0], [-0.22, -0.98, 0], [-0.72, -0.70, 0], (u) => 0.105 + 0.185 * Math.pow(u, 0.75), 0.06, 23, 9);
    for (const s of [-1, 1]) {
      b.grid(far ? 4 : 9, 3, (r, c) => { const t = r / (far ? 3 : 8), q = c / 2 - 0.5, w = 0.020 * (1 - 0.75 * t); return [0.300 - 0.20 * t * t - 0.03 * t + q * w, B(0.30) + 0.012 - 0.215 * t, s * (0.012 + 0.030 * t), c / 2, t, 1, k, 5, t]; }, { both: true });
      fin(4, [0.345, -0.004, wid(0.34) * 0.96 * s], [0.335, -0.030, wid(0.34) * 0.92 * s], [-0.80, 0.18, 0.62 * s], [-0.70, -0.62, 0.50 * s], (u) => 0.105 - 0.02 * u, 7, 5);
    }
    const [ex, ey, ez, er] = F.eye; for (const s of [-1, 1]) b.ellipsoid(ex, ey, s * (ez - er * 0.35), er, er, er * 0.75, far ? 5 : 10, far ? 8 : 14, [2, k, s, 0]);
    return b.build();
  }
  const px = xe + 0.012, pt = top(px) * 0.97, pb = bot(px) * 0.97;
  const fork = { neon: 0.48, cory: 0.42, oto: 0.22, ancistrus: 0.02 }[kind], tail = { neon: 0.225, cory: 0.215, oto: 0.21, ancistrus: 0.22 }[kind];
  fin(0, [px, pt, 0], [px, pb, 0], kind === 'ancistrus' ? [-0.95, 0.42, 0] : [-0.88, 0.50, 0], kind === 'ancistrus' ? [-0.98, -0.30, 0] : [-0.88, -0.50, 0], (u) => tail * (1 - fork + fork * Math.pow(Math.abs(2 * u - 1), 1.3)) * (kind === 'ancistrus' ? 0.94 + 0.12 * u : 1) * (1 - 0.18 * Math.pow(Math.abs(2 * u - 1), 8)), 17, 6);
  trunk();
  const D = { neon: [0.055, -0.045, 0.125, 0.045], cory: [0.185, 0.050, 0.150, 0.060], oto: [0.150, 0.045, 0.130, 0.062], ancistrus: [0.175, -0.060, 0.155, 0.120] }[kind];
  fin(1, [D[0], top(D[0]) - 0.006, 0], [D[1], top(D[1]) - 0.006, 0], [-0.52, 0.85, 0], [-0.86, 0.50, 0], (u) => lerp(D[2], D[3], Math.pow(u, 0.8)) * (1 - 0.15 * Math.pow(1 - u, 6)), 11, 5);
  if (kind === 'neon' || kind === 'cory') fin(2, [-0.150, top(-0.15) - 0.005, 0], [-0.185, top(-0.185) - 0.004, 0], [-0.6, 0.75, 0], [-0.95, 0.3, 0], () => 0.042, 4, 3); // adipose fin
  const an = kind === 'neon' ? [-0.02, -0.175, 0.088, 0.034] : [-0.085, -0.135, 0.085, 0.05];
  fin(3, [an[0], bot(an[0]) + 0.006, 0], [an[1], bot(an[1]) + 0.005, 0], [-0.45, -0.85, 0], [-0.88, -0.45, 0], (u) => lerp(an[2], an[3], Math.pow(u, 0.6)), 9, 4);
  const suck = kind === 'oto' || kind === 'ancistrus';
  for (const s of [-1, 1]) {
    const zp = wid(0.29) * s;
    if (suck) { // spread flat against the surface
      const big = kind === 'ancistrus' ? 1.45 : 1;
      fin(4, [0.315, bot(0.3) + 0.022, zp * 0.90], [0.265, bot(0.27) + 0.014, zp * 0.94], [-0.42, -0.02, 0.92 * s], [-0.96, -0.02, 0.36 * s], (u) => big * lerp(0.150, 0.075, Math.pow(u, 0.8)), 9, 5);
      fin(5, [0.115, bot(0.1) + 0.010, wid(0.1) * 0.6 * s], [0.080, bot(0.08) + 0.008, wid(0.08) * 0.62 * s], [-0.52, -0.03, 0.85 * s], [-0.95, -0.03, 0.42 * s], (u) => big * lerp(0.110, 0.060, u), 7, 4);
    } else {
      fin(4, [0.285, -0.030, zp * 0.96], [0.268, -0.060, zp * 0.92], [-0.86, -0.12, 0.50 * s], [-0.72, -0.62, 0.42 * s], (u) => lerp(0.120, 0.070, u), 7, 4);
      fin(5, [0.090, bot(0.09) + 0.012, 0.016 * s], [0.060, bot(0.06) + 0.010, 0.014 * s], [-0.62, -0.76, 0.22 * s], [-0.95, -0.35, 0.12 * s], (u) => lerp(0.085, 0.045, u), 6, 4);
    }
    const [ex, ey, ez, er] = F.eye; // eye: flattened ball half sunk into the head
    b.ellipsoid(ex, ey, s * (ez - er * 0.42), er, er, er * 0.72, far ? 5 : 10, far ? 8 : 14, [2, k, s, 0], (x, y, z, nx, ny, nz) => [x, y, z, nx, ny, nz]);
  }
  const hair = (x, y, z, dx, dy, dz, r) => { // tapered three-sided strand
    if (far) return;
    b.grid(9, 6, (i, c) => { const t = i / 8, a = c / 5 * TAU, q = r * (1 - 0.82 * t); return [x + dx * t, y + dy * t - 0.3 * Math.hypot(dx, dz) * t * t * (dy < 0 ? 1 : -0.4), z + dz * t + q * Math.sin(a) * 0.8, t, c / 5, 3, k, 0, t].map((n, j) => (j === 1 ? n + q * Math.cos(a) : n)); }, { both: true });
  };
  if (kind === 'cory') { for (const s of [-1, 1]) { hair(0.484, -0.056, 0.016 * s, 0.072, -0.044, 0.050 * s, 0.0068); hair(0.478, -0.060, 0.021 * s, 0.028, -0.050, 0.070 * s, 0.0062); hair(0.488, -0.060, 0.006 * s, 0.034, -0.036, 0.012 * s, 0.0044); } if (!far) { b.ellipsoid(0.484, -0.055, 0, 0.013, 0.0085, 0.024, 8, 14, [3, k, 1, 0]); b.ellipsoid(0.474, -0.066, 0, 0.012, 0.006, 0.019, 8, 14, [3, k, 1, 0]); } }
  if (kind === 'ancistrus') for (let i = 0; i < 9; i++) { const q = i / 8 * 2 - 1, L = 0.030 + 0.028 * ((i * 5) % 4) / 4; hair(0.496 - 0.036 * q * q, -0.018 + 0.010 * ((i * 3) % 3), 0.075 * q, L * (0.8 - 0.3 * Math.abs(q)), L * 0.35, L * 0.8 * q, 0.0045); }
  if (suck) b.ellipsoid(0.425, bot(0.42) + 0.004, 0, 0.044, 0.010, wid(0.42) * 0.72, 8, 14, [4, k, 0, 0]); // sucker mouth, seen on the front glass
  return b.build();
}

const FISH_VERT_PARS = /* glsl */`
attribute vec4 aPart;
attribute vec4 iA;   // seed, hungry, pale (dead), flare
attribute vec4 iB;   // tail phase, swing, body bend, fin spread
attribute vec4 iC;   // mouth open, eye turned down (blink)
varying vec2 vC;
uniform float uTime;
varying vec4 vPart; varying vec2 vTex; varying vec4 vA; varying vec3 vBody; varying float vSize; varying vec3 vUpDir;
float wave(float x) { if (aPart.y > 3.5) x = mix(x, x * 0.8 + 0.05, 0.5); float e = 0.10 + 0.90 * pow(clamp((0.42 - x) / 0.9, 0.0, 1.0), 1.6); return e * (sin(x * 6.0 + iB.x * 6.2832) * iB.y * 0.11 + iB.z * 0.16 * clamp(0.3 - x, 0.0, 1.0)); }
`;
const FISH_VERT = /* glsl */`
vPart = aPart; vTex = uv; vA = iA; vC = iC.xy; vBody = position; vSize = length(instanceMatrix[0].xyz);
vec3 cPos = position, cNor = normal;
int part = int(aPart.x + 0.5), kind = int(aPart.y + 0.5);
float belly = smoothstep(0.34, 0.16, cPos.x) * smoothstep(-0.10, 0.10, cPos.x);
if (part == 0 && cPos.y < 0.01) { // full or hollow belly
  float full = 1.0 - iA.y; cPos.z *= 1.0 + belly * mix(-0.28, 0.12, full); cPos.y -= belly * mix(-0.022, kind == 0 ? 0.012 : 0.004, full) * smoothstep(0.01, -0.03, cPos.y);
}
if (part == 0) { // mouth opens, gill covers spread
  float m = smoothstep(0.43, 0.50, cPos.x) * iC.x; cPos.y += (cPos.y > 0.0 ? 0.5 : -0.8) * m * 0.022; cPos.x += m * 0.010;
  if (kind == 4) { float g = smoothstep(0.30, 0.36, cPos.x) * smoothstep(0.42, 0.37, cPos.x) * iA.w; cPos.z *= 1.0 + 0.55 * g; cPos.y -= 0.016 * g * step(cPos.y, 0.0); }
}
if (part == 1 && kind == 4 && aPart.z < 3.5) { // cloth in slow water: waves travel to the hem
  float t = aPart.w, u = uv.x, s = uTime * (1.5 + iB.y * 2.6) + iA.x * 40.0, wide = mix(0.70, 1.0, iB.w) + 0.12 * iA.w;
  float w = sin(s - t * 4.6 + u * 7.0 + aPart.z) * 0.034 + sin(s * 0.63 - t * 7.5 - u * 11.0) * 0.022; cPos.z += w * t * (0.35 + t); cPos.y += cos(s * 0.8 - t * 5.0 + u * 5.0) * 0.014 * t * t;
  float y0 = aPart.z < 0.5 ? 0.0 : position.y; if (aPart.z < 0.5) cPos.y = cPos.y * mix(wide, 1.0, 1.0 - t); else cPos.y = mix(0.0, cPos.y, mix(1.0, wide, t));
} else if (part == 1) {
  float t = aPart.w, id = aPart.z, f = sin(uTime * (id > 3.5 && id < 4.5 && kind < 2 ? 9.0 : 2.4) + iA.x * 40.0 + id * 1.7 - t * 2.2 + uv.x * 1.5);
  if (id < 3.5) cPos.z += 0.020 * f * t * t; else { cPos.y += (kind < 2 || kind == 4 ? 0.026 : 0.004) * f * t; }
  if (id > 0.5 && id < 1.5) { cPos.x -= (1.0 - iB.w) * t * 0.05; cPos.y -= (1.0 - iB.w) * t * 0.075; }  // dorsal fin folds
}
float dz = (wave(cPos.x + 0.01) - wave(cPos.x - 0.01)) / 0.02;
cPos.z += wave(cPos.x);
cNor = normalize(cNor + vec3(-dz * cNor.z, 0.0, dz * cNor.x));
cPos.x += dz * -0.5 * (cPos.z - wave(position.x)) * 0.6;
`;
const FISH_FRAG_PARS = /* glsl */`
vec4 eyeOf(int k) { return k == 0 ? vec4(0.410, 0.013, 0.0385, 0.034) : k == 1 ? vec4(0.375, 0.036, 0.060, 0.028) : k == 2 ? vec4(0.375, 0.030, 0.061, 0.025) : k == 4 ? vec4(0.432, 0.016, 0.037, 0.0175) : vec4(0.365, 0.066, 0.082, 0.017); }
uniform sampler2D uNoise;
varying vec4 vPart; varying vec2 vTex; varying vec4 vA; varying vec2 vC; varying vec3 vBody; varying float vSize;
`;
const FISH_FRAG = /* glsl */`
{
  int part = int(vPart.x + 0.5), kind = int(vPart.y + 0.5);
  float seed = vA.x, x = vBody.x, y = vBody.y, v = vTex.y, A = 1.0;
  vec3 V0 = normalize(vViewPosition), N0 = normalize(vNormal);
  float nv0 = abs(dot(N0, V0));
  vec4 n = texture2D(uNoise, vec2(x, y) * 1.3 + seed), m = texture2D(uNoise, vec2(x, y) * 4.0 + seed * 3.0);
  // overlapping scales in rows
  float sk = kind == 4 ? 1.35 : 1.0, su = -x * 27.0 * sk, sw = y * 31.0 * sk + 0.5 * mod(floor(su), 2.0), sy = fract(sw) - 0.5, sv = fract(su) + 1.7 * sy * sy; // each scale is a plate rounded towards the tail and lying over the next one
  float nxt = step(1.0, sv), sfw = fwidth(x) * 27.0 * sk, plate = fract(sin(dot(vec2(floor(su) + nxt, floor(sw + 0.5 * nxt)), vec2(12.98, 78.23)) + seed * 9.0) * 4375.5);
  float scale = mix(0.72, (0.62 + 0.34 * fract(sv)) * mix(1.0, smoothstep(0.0, 0.16 + sfw, abs(sv - 1.0)), 0.55) + 0.26 * plate, clamp(1.4 - sfw * 2.2, 0.0, 1.0));
  vec3 c = vec3(0.5);
  if (part == 0) {
    cRough = 0.30; gThin = 0.35;
    if (kind == 0) {                                   // neon tetra
      float line = 0.030 + 0.030 * smoothstep(0.45, 0.0, x) - 0.012 * smoothstep(0.0, -0.3, x);
      float blue = smoothstep(0.026, 0.015, abs(y - line)) * smoothstep(-0.22, -0.13, x);
      float red = smoothstep(line - 0.010, line - 0.024, y) * smoothstep(0.15, 0.00, x + (y + 0.03) * 0.9);
      red *= smoothstep(0.02, 0.22, vTex.y + 0.35 * smoothstep(-0.05, -0.2, x));
      vec3 back = mix(vec3(0.075, 0.080, 0.040), vec3(0.20, 0.18, 0.09), n.r * 0.6);
      vec3 belly = mix(vec3(0.50, 0.52, 0.50), vec3(0.78, 0.80, 0.80), scale * 0.5 + 0.3 * m.r);
      belly = mix(belly, belly * vec3(0.86, 0.90, 0.88), smoothstep(-0.02, -0.09, y)); belly = mix(belly, vec3(0.62, 0.70, 0.72) * (0.85 + 0.3 * m.r), smoothstep(0.30, 0.335, x) * 0.7); c = mix(belly, back, smoothstep(line - 0.005, line + 0.03, y));
      c = mix(c, vec3(0.50, 0.018, 0.015) * (0.75 + 0.4 * scale), red * 0.95);
      vec3 shimmer = mix(vec3(0.005, 0.18, 0.42), vec3(0.02, 0.44, 0.52), clamp(0.55 + 0.9 * dot(N0, vec3(0.0, 0.8, 0.3)) - 0.3 * nv0, 0.0, 1.0));
      c = mix(c, shimmer, blue); cEmit = shimmer * blue * 0.05;
      c = mix(c, vec3(0.16, 0.155, 0.095), smoothstep(0.445, 0.495, x) * smoothstep(-0.034, 0.0, y) * 0.75); c = mix(c, vec3(0.50, 0.50, 0.44), smoothstep(0.455, 0.485, x) * smoothstep(-0.012, -0.022, y) * 0.5);
      float slit = abs(y + 0.009 + (0.5 - x) * 0.40), jaw = smoothstep(0.452, 0.468, x); c = mix(c, vec3(0.055, 0.035, 0.028), jaw * smoothstep(0.0048, 0.0016, slit) * 0.9); c *= 1.0 + 0.20 * jaw * smoothstep(0.004, 0.007, slit) * smoothstep(0.013, 0.008, slit); // mouth with a paler lip
      c = mix(c, vec3(0.03), smoothstep(0.0052, 0.0026, length(vec2(x - 0.466, y - 0.021))) * 0.85);                                        // nostril
      gFilm = 1.2; cRough = mix(0.26, 0.18, blue);
    } else if (kind == 1) {                            // pygmy cory: silver with a black line from nose to tail
      float mid = 0.010 + 0.012 * smoothstep(0.1, 0.4, x);
      float line = smoothstep(0.018, 0.010, abs(y - mid) + 0.004 * (m.r - 0.5)) * smoothstep(0.50, 0.46, x);
      float low = smoothstep(0.010, 0.004, abs(y + 0.058 - 0.05 * smoothstep(0.0, -0.3, x))) * smoothstep(0.30, 0.2, x) * 0.7;
      c = mix(vec3(0.56, 0.52, 0.42), vec3(0.24, 0.22, 0.15), smoothstep(0.02, 0.085, y));
      c = mix(c, vec3(0.70, 0.67, 0.58), smoothstep(-0.01, -0.06, y) * 0.7);
      c = mix(c, c * 0.55, smoothstep(0.45, 0.85, m.r) * 0.35 * smoothstep(0.0, 0.05, y));
      c *= 0.86 + 0.18 * smoothstep(0.1, 0.5, abs(fract(x * 24.0 + abs(y) * 5.0) - 0.5)); // rows of side plates
      c = mix(c, vec3(0.018, 0.015, 0.014), max(line, low) * 0.95);
      c = mix(c, vec3(0.015), smoothstep(0.03, 0.018, length(vec2(x + 0.30, y - 0.005))) * 0.95);
    } else if (kind == 2) {                            // otocinclus
      float mid = 0.012, wob = 0.006 * (m.r - 0.5);
      float line = smoothstep(0.022, 0.014, abs(y + wob - mid)) * smoothstep(0.50, 0.47, x);
      c = mix(vec3(0.33, 0.27, 0.16), vec3(0.17, 0.135, 0.075), smoothstep(0.30, 0.7, m.r * 0.6 + n.r * 0.4));
      c = mix(c, vec3(0.44, 0.38, 0.25), smoothstep(0.6, 0.9, m.g) * 0.4);
      c = mix(c, vec3(0.74, 0.69, 0.57), smoothstep(mid - 0.012, mid - 0.032, y));
      c = mix(c, vec3(0.035, 0.026, 0.018), line * 0.93);
      c = mix(c, vec3(0.03, 0.022, 0.016), smoothstep(0.045, 0.028, length(vec2((x + 0.285) * 0.8, y - 0.004))));
      c *= 0.90 + 0.14 * scale;
      float under = smoothstep(0.20, 0.03, v), az = abs(vBody.z); // seen when it sits on the front glass: thin skin, gut shining through, plates along the edge
      c = mix(c, vec3(0.34, 0.285, 0.225) * (0.75 + 0.5 * m.r), under * 0.85); c = mix(c, vec3(0.085, 0.082, 0.034), under * smoothstep(1.05, 0.45, length(vec2((x - 0.17) / 0.125, az / 0.042)) + 0.35 * (m.b - 0.5)) * mix(0.85, 0.25, vA.y));
      c = mix(c, vec3(0.16, 0.125, 0.080), under * smoothstep(0.030, 0.058, az) * 0.7); c *= 1.0 - 0.22 * under * smoothstep(0.35, 0.5, abs(fract(x * 22.0) - 0.5)) * smoothstep(0.05, -0.05, x);
    } else if (kind == 4) {                            // betta: dark head, every scale a small blue-teal mirror
      float turnTo = clamp(0.5 + 0.7 * dot(N0, vec3(0.15, 0.75, 0.35)) - 0.35 * nv0 + 0.35 * (n.r - 0.5), 0.0, 1.0);
      vec3 blue = mix(vec3(0.004, 0.020, 0.115), vec3(0.006, 0.150, 0.240), turnTo); c = blue * (0.62 + 0.55 * scale) * (0.75 + 0.5 * m.r);
      float head = smoothstep(0.30, 0.40, x + 0.3 * abs(y)); c = mix(c, mix(vec3(0.016, 0.014, 0.024), blue * 0.55, smoothstep(0.35, 0.75, m.g) * 0.7), head * 0.88); c = mix(c, vec3(0.010, 0.010, 0.018), smoothstep(0.047, 0.075, y) * 0.55);
      c = mix(c, vec3(0.20, 0.035, 0.030), vA.w * smoothstep(0.30, 0.34, x) * smoothstep(0.39, 0.35, x) * smoothstep(0.0, -0.05, y) * 0.8);
      c = mix(c, vec3(0.010, 0.050, 0.150), smoothstep(-0.085, -0.13, x) * 0.85); // melts into the tail
      cRough = 0.24; gFilm = 1.15; gThin = 0.10; cEmit = blue * scale * 0.05 * (1.0 - head); cBump = vSize * 0.00016 * scale * (1.0 - head);
    } else {                                           // young ancistrus: near black with pale dots
      c = mix(vec3(0.030, 0.023, 0.016), vec3(0.085, 0.066, 0.045), n.r * 0.7 + 0.2 * m.b);
      float dots = smoothstep(0.25, 0.75, texture2D(uNoise, vec2(x * 2.0, atan(vBody.z, y + 0.06) * 0.30) + seed).g);
      c = mix(c, vec3(0.42, 0.35, 0.20), dots * 0.72 * smoothstep(-0.055, -0.03, y));
      c = mix(c, vec3(0.16, 0.12, 0.09), smoothstep(-0.045, -0.058, y) * 0.8);
      cRough = 0.48; gFilm = 0.7; gThin = 0.1; cBump = vSize * 0.0011 * scale;
    }
    float ga = x - 0.297 - 2.0 * y * y, gill = smoothstep(0.010, 0.0, abs(ga)) * smoothstep(0.080, 0.045, abs(y + 0.006)), pre = smoothstep(0.006, 0.0, abs(x - 0.352 - 3.4 * (y + 0.01) * (y + 0.01))) * smoothstep(0.052, 0.03, abs(y + 0.018));
    c *= 1.0 - 0.42 * gill - (kind == 0 || kind == 1 ? 0.16 * pre : 0.0); c *= 1.0 + 0.16 * smoothstep(0.004, 0.012, ga) * smoothstep(0.030, 0.014, ga) * smoothstep(0.075, 0.03, abs(y)); cBump += vSize * 0.0011 * smoothstep(-0.004, 0.006, ga);
    if (kind != 4) { float te = smoothstep(-0.300, -0.352, x), rr = smoothstep(0.34, 0.12, abs(fract(v * 9.0) - 0.5)); vec3 ft = kind == 0 ? mix(vec3(0.62, 0.62, 0.56), vec3(0.45, 0.05, 0.04), 0.7) : kind == 1 ? vec3(0.55, 0.50, 0.40) : kind == 2 ? vec3(0.06, 0.045, 0.03) : vec3(0.11, 0.085, 0.06); c = mix(c, ft * (0.75 + 0.4 * rr), te * 0.65); A = 1.0 - te * (0.80 - 0.30 * rr); } // scales thin out over the roots of the tail rays cBump += vSize * 0.00022 * scale;
    if (kind < 3 && y < 0.0) c = mix(c, c * vec3(0.95, 0.74, 0.66), vA.y * 0.5 * smoothstep(0.3, 0.1, x) * smoothstep(-0.1, 0.05, x)); // hollow belly looks grey-pink
  } else if (part == 1) {                              // fin: clear membrane between rays
    float id = vPart.z, t = vPart.w, rays = id < 0.5 ? 18.0 : id < 1.5 ? 9.0 : id < 2.5 ? 2.0 : 8.0;
    float fx = vTex.x * rays, fa = fwidth(fx), split = smoothstep(0.35, 0.62, t); // every ray forks on its way to the hem
    float ray = mix(smoothstep(0.24 + fa, 0.08, abs(fract(fx) - 0.5)), smoothstep(0.28 + 2.0 * fa, 0.10, abs(fract(fx * 2.0) - 0.5)) * 0.8, split) * (1.0 - 0.30 * t) * (0.93 + 0.07 * sin(t * 70.0)), lead = smoothstep(0.05, 0.0, vTex.x) + (id < 0.5 ? smoothstep(0.95, 1.0, vTex.x) : 0.0);
    vec3 tint = kind == 0 ? vec3(0.62, 0.62, 0.56) : kind == 1 ? vec3(0.55, 0.50, 0.40) : kind == 2 ? vec3(0.50, 0.44, 0.32) : vec3(0.11, 0.085, 0.06);
    A = 0.23 + 0.28 * ray + 0.34 * lead;
    if (kind == 2) { float row = smoothstep(0.35, 0.7, sin(t * 16.0 + vTex.x * 2.0)) * ray; tint = mix(tint, vec3(0.10, 0.07, 0.04), row); A += 0.35 * row; if (id < 0.5) { float w = smoothstep(0.30, 0.0, t); tint = mix(tint, vec3(0.05, 0.035, 0.025), w); A = max(A, 0.85 * w); } }
    if (kind == 1 && id < 0.5) A *= 0.8;
    if (kind == 0 && id < 0.5) { tint = mix(tint, vec3(0.45, 0.05, 0.04), smoothstep(0.35, 0.0, t) * 0.7); A += 0.3 * smoothstep(0.3, 0.0, t); }
    if (kind == 3) { float sp = smoothstep(0.35, 0.75, texture2D(uNoise, vec2(vTex.x * 0.45, t * 0.35) + id * 0.21).g); tint = mix(tint, vec3(0.48, 0.40, 0.24), sp * 0.7); A = 0.62 + 0.30 * ray; if (id < 0.5 || (id > 0.5 && id < 1.5)) tint = mix(tint, vec3(0.62, 0.55, 0.40), smoothstep(0.93, 0.99, t) * 0.7); }
    if (kind == 4) { // veil: dark blue at the root, teal mirrors along the rays, clear smoky hem
      float r = id > 3.5 ? ray : smoothstep(0.42, 0.06, abs(fract(vTex.x * (id < 0.5 ? 26.0 : id < 2.0 ? 14.0 : 24.0) + 0.05 * sin(t * 9.0)) - 0.5)), cloud = texture2D(uNoise, vec2(vTex.x * 0.9, t * 0.4) + id * 0.23 + seed).r;
      vec3 deep = vec3(0.005, 0.019, 0.105), teal = vec3(0.008, 0.170, 0.250); tint = mix(deep, teal, clamp(0.25 + 0.75 * r * cloud + 0.4 * (1.0 - nv0) - 0.25 * t, 0.0, 1.0)); tint = mix(tint, vec3(0.030, 0.045, 0.110), smoothstep(0.72, 1.0, t) * 0.7);
      A = id > 4.5 ? 0.85 - 0.3 * t : id > 3.5 ? 0.16 + 0.22 * r : mix(0.97, 0.66, smoothstep(0.10, 1.0, t)) * (0.82 + 0.22 * r); cEmit = tint * r * 0.05; lead = 0.0;
    }
    A *= 1.0 - 0.45 * smoothstep(0.86, 1.0, t);
    c = tint; gThin = 0.9; gFilm = 0.4; cRough = 0.35;
  } else if (part == 2) {                              // eye: black pupil, metallic iris, dark rim
    vec4 E = eyeOf(kind); float sd = vBody.z < 0.0 ? -1.0 : 1.0; vec3 e3 = (vBody - vec3(E.x, E.y, sd * (E.z - E.w * 0.42))) / vec3(E.w, E.w, E.w * 0.72); e3.y += 0.46 * vC.y; // a cory blinks by turning the eye down
    float r = acos(clamp(dot(normalize(e3), normalize(vec3(kind == 1 ? 0.16 : 0.10, kind == 1 ? 0.26 : 0.05, sd))), -1.0, 1.0)) / 1.16;   // round from any side
    vec3 iris = kind == 0 ? vec3(0.42, 0.55, 0.55) : kind == 1 ? vec3(0.46, 0.38, 0.20) : kind == 2 ? vec3(0.52, 0.40, 0.17) : kind == 4 ? vec3(0.035, 0.085, 0.110) : vec3(0.20, 0.13, 0.06);
    if (kind == 0) iris = mix(vec3(0.66, 0.72, 0.70), vec3(0.04, 0.46, 0.60), smoothstep(-0.1, 0.6, e3.y));
    float pu = kind == 4 ? 0.50 : 0.44; c = mix(vec3(0.004), iris * (0.72 + 0.6 * m.b) * (1.0 + 0.5 * smoothstep(pu + 0.12, pu + 0.03, r)), smoothstep(pu, pu + 0.05, r)); c = mix(c, vec3(0.018), smoothstep(0.84, 0.95, r));
    c += vec3(0.75, 0.80, 0.80) * smoothstep(0.955, 0.985, dot(N0, normalize(V0 + (viewMatrix * vec4(-0.35, 0.95, 0.25, 0.0)).xyz))) * 0.55;
    cRough = 0.10; gFilm = 1.6;
  } else if (part == 3) { c = kind == 1 ? mix(vec3(0.60, 0.44, 0.34), vec3(0.66, 0.56, 0.42), vPart.w) * (vPart.z > 0.5 ? 1.05 : 0.9) : vec3(0.13, 0.095, 0.06); A = 0.95; gThin = 0.5; }
  else { float r = length(vec2((vBody.x - 0.425) / 0.044, vBody.z / 0.055)); c = mix(vec3(0.20, 0.10, 0.085), vec3(0.62, 0.46, 0.38), smoothstep(0.35, 0.75, r)); gThin = 0.4; }
  if (vA.z > 0.0 && part != 2) { c = mix(c, vec3(0.55, 0.50, 0.44) * (0.7 + 0.4 * n.r), vA.z * 0.6); gFilm *= 1.0 - 0.6 * vA.z; }
  if (vA.z > 0.5 && part == 2) c = mix(c, vec3(0.55, 0.55, 0.52), 0.7);
  if (part == 0) c *= mix(0.72, 1.0, smoothstep(-0.11, -0.02, y));
  diffuseColor.rgb = c; diffuseColor.a = A; gThinColor = c * 1.4;
}
`;

/* ------------------------------------------------------------ fish life */
// w: half width of the body per length, R: distance kept from solids, cruise and dash in cm/s, turn: how fast it turns.
const FISH_LIFE = {
  neon: { w: 0.075, R: 0.10, cruise: 3.2, dash: 24, turn: 4.0 },
  cory: { w: 0.085, R: 0.10, cruise: 9.0, dash: 26, turn: 6.0 },
  oto: { w: 0.075, R: 0.09, cruise: 10, dash: 20, turn: 6.0 },
  ancistrus: { w: 0.100, R: 0.09, cruise: 6.0, dash: 16, turn: 4.0 },
  betta: { w: 0.090, R: 0.12, cruise: 3.0, dash: 26, turn: 2.4 },
};

// Crumbs of food that sink through the water; every one can be taken by a fish or a shrimp.
class Crumbs {
  constructor(parent, habitat) {
    this.h = habitat; this.list = []; this.rand = makeRng(5); const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, r = makeRng(8), key = {};
    for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(2)).join(), s = (key[k] ||= 0.65 + 0.6 * r()); p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.5, p.getZ(i) * s); } g.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0x7a4a26, roughness: 0.85 }), 40); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.visible = false; this.mesh.raycast = () => {}; this.mesh.userData.noMirror = true; parent.add(this.mesh);
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.s = new THREE.Vector3();
  }
  feed(x, z, n = 16) {
    const g = this.rand; for (let i = 0; i < n && this.list.length < 40; i++) this.list.push({ p: new THREE.Vector3(x + (g() - 0.5) * 5, this.h.waterY - 0.05, z + (g() - 0.5) * 4), wait: g() * 2.2, v: 1.5 + g() * 1.9, a: g() * 9, s: 0.055 + g() * 0.05, k: 1, ground: false, t: 0, by: null, look: 0, nib: 0, eaten: false });
  }
  tick(dt, eaters) {
    const h = this.h, l = this.list;
    for (let i = l.length - 1; i >= 0; i--) {
      const c = l[i]; if (c.wait > 0) { c.wait -= dt; continue; } c.t += dt;
      if (c.held && c.by) { const a = c.by; c.p.copy(a.pos).addScaledVector(a.fwd, 0.352 * a.len).addScaledVector(a.up, 0.112 * a.len); if (a.mode === 'feast') { c.k -= dt * 0.055; if (c.k < 0.25) c.eaten = true; } if (c.eaten) c.held = false; else continue; }
      if (c.eaten) { c.k -= dt * 9; if (c.k <= 0) l.splice(i, 1); continue; }
      if (!c.ground) {
        c.p.y -= c.v * dt * smooth(0, 1.2, c.t); c.p.x += Math.sin(c.t * 2.1 + c.a) * 0.25 * dt; c.p.z += Math.cos(c.t * 1.7 + c.a * 2) * 0.2 * dt; h.inside(c.p.x, c.p.z, 0.4, c.p); h.keepOut(c.p, 0.08);
        const g = h.groundAt(c.p.x, c.p.z) + h.rough + 0.02; if (c.p.y <= g) { c.p.y = g; c.ground = true; c.t = 0; } else if (c.t > 40) c.eaten = true;
      } else if (c.t > 70) c.eaten = true;
      else if ((c.look -= dt) < 0) { c.look = 0.5 + this.rand(); for (const a of eaters) if (a.mode === 'feast' && a.mid.distanceToSquared(c.p) < (a.len * 0.75) ** 2) { if (++c.nib > 3) c.eaten = true; break; } } // shrimp need a few bites
    }
    this.mesh.visible = l.length > 0; let k = 0;
    for (const c of l) if (c.wait <= 0) { this.m.compose(c.p, this.q.setFromEuler(this.e.set(c.a + (c.ground ? 0 : c.t * 1.3), c.a * 2, 0)), this.s.setScalar(c.s * Math.max(0.01, c.k))); this.mesh.setMatrixAt(k++, this.m); }
    this.mesh.count = k; if (k) this.mesh.instanceMatrix.needsUpdate = true;
  }
  // Nearest free crumb; sinking = still in the water, otherwise on the ground.
  nearest(p, sinking, range, who) { let best = null, bd = range; for (const c of this.list) { if (c.eaten || c.wait > 0 || c.ground === sinking || (who && c.by && c.by !== who) || c.held) continue; const d = c.p.distanceTo(p); if (d < bd) { bd = d; best = c; } } return best; }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}

const _want = new THREE.Vector3(), _goal = new THREE.Vector3(), _aim = new THREE.Vector3(), _push = new THREE.Vector3(), _e = new THREE.Vector3(), _g = new THREE.Vector3(), _from = new THREE.Vector3();

class FishLife {
  constructor(habitat, parent, shared, calm, crowd, colony, crumbs) {
    this.h = habitat; this.parent = parent; this.calm = calm; this.crowd = crowd; this.colony = colony; this.crumbs = crumbs; this.map = new Map(); this.all = crowd.fish; this.remains = []; this.batches = {}; this.time = 0; this.evening = false; this.food = 0; this.focus = null;
    this.material = creatureMaterial({ name: 'fish', uniforms: shared, transparent: true, vertPars: FISH_VERT_PARS, vert: FISH_VERT, fragPars: FISH_FRAG_PARS, frag: FISH_FRAG });
    this.shoal = { mid: new THREE.Vector3(0, 14, 0), goal: new THREE.Vector3(0, 14, 0), dir: new THREE.Vector3(1, 0, 0), t: 0, n: 0 };
    this.group = { mid: new THREE.Vector3(), goal: new THREE.Vector3(4, 0, 4), t: 6, n: 0, call: 0 }; // the cories
    this.kills = []; this.played = new Set(); this.hides = null; this.look = { swing: 0, beat: 0, bend: 0, spread: 0, tilt: 0, flare: 0 };
  }
  batch(kind, far) { return this.batches[kind + (far ? 1 : 0)] ||= new InstanceBatch(this.parent, buildFishGeometry(kind, far), this.material, ['iA', 'iB', 'iC'], 16, 2); }

  /* state → agents */
  update(state, moved) {
    const stamp = (this.stamp = (this.stamp || 0) + 1), g = state.gear || {}, first = !this.started; this.started = true;
    const night = (state.time?.daylight ?? 1) < 0.35, off = g.lamp === false || g.lampOn === false; this.evening = night || off; this.dark = night && off; this.mealSoon = !!state.mealSoon && !this.dark;
    this.food = state.food || 0; if (moved) this.hides = null;
    for (const f of state.fish || []) {
      let a = this.map.get(f.id);
      if (!a) { a = this.make(f); this.map.set(f.id, a); this.all.push(a); }
      a.stamp = stamp; a.size = f.mm / 10; a.hungryTo = f.hungry || 0; const s = f.state || 'ok';
      if (a.state !== s) { a.state = s; if (s !== 'ok') { this.unseat(a); if (a.hunt) this.endHunt(a, false); a.mode = 'sink'; } else if (a.mode === 'sink') this.start(a); }
    }
    for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i].stamp !== stamp) {
      const a = this.all[i]; this.unseat(a); if (a === this.focus) this.focus = null; if (a.hunt) { if (a.hunt.real) this.colony.gone(a.hunt.prey); this.endHunt(a, false); } this.map.delete(a.id); this.all.splice(i, 1);
      if (a.state === 'dead') { a.k = 1; a.to = 1; a.full = a.len; this.remains.push(a); } // picked clean, not switched off
    }
    for (const r of this.remains) r.to -= 0.3;
    for (const a of this.all) if (a.spot && !this.h.spots.includes(a.spot)) { a.spot = null; if (a.mode === 'sit') this.move(a); }
    // babies that were eaten since the last time
    for (const q of (state.hunted || []).slice(-4)) if (!this.played.has(q.id)) {
      this.played.add(q.id); let prey = this.colony.map.get(q.id); if (!prey && !first) { const a = this.nearest(q.by, null); if (a) prey = this.colony.lure(q, a); } if (prey) { prey.prey = true; this.kills.push({ prey, kind: q.by, t: 0 }); }
    }
    if (this.played.size > 400) this.played = new Set([...this.played].slice(-100));
  }
  // A knock on the glass, a net, a cat: the shoal closes up and darts, cories dash or freeze, a betta backs off. The bold calm down sooner.
  startle(p, R = 14) {
    for (const a of this.all) {
      if (a.state !== 'ok' || a.hunt || (p && a.pos.distanceTo(p) > R + 6)) continue; a.fear = clamp(0.55 + 0.6 * (1 - a.n.bold)); a.root = 0; if (a.job === 'food') continue;
      if (a.kind === 'neon') { a.spurt = 0.5 + 0.5 * a.rand(); a.offT = 0; if (p) { a.vel.add(_aim.copy(a.pos).sub(p).setLength(7)); } }
      else if (a.kind === 'betta') { a.job = 'patrol'; a.timer = 5; a.watching = null; if (p) { a.goal.copy(a.pos).sub(p).setLength(9).add(a.pos); this.h.inside(a.goal.x, a.goal.z, 2.5, a.goal); a.goal.y = clamp(a.goal.y, this.h.groundAt(a.goal.x, a.goal.z) + 3, this.h.waterY - 3); } }
      else if (a.mode === 'sit') { if (a.fear > 0.8 && a.kind !== 'ancistrus') this.move(a, 19); else { a.timer = Math.max(a.timer, 3 + 5 * a.fear); a.wait = Math.max(a.wait, 2 + 4 * a.fear); } }
    }
  }
  nearest(kind, prey) { let best = null, bd = 1e9; for (const a of this.all) if (a.kind === kind && a.state === 'ok' && !(a.hunt && a.hunt.real)) { const d = prey ? a.pos.distanceTo(prey.mid) : a.seed; if (d < bd) { bd = d; best = a; } } return best; }

  make(f) {
    const rand = makeRng((hashId(f.id, 21) * 4294967296) >>> 0), kind = FISH_KINDS.includes(f.kind) ? f.kind : 'neon', V = () => new THREE.Vector3(), L = FISH_LIFE[kind], h = this.h;
    const a = { id: f.id, kind, n: nature(hashId(f.id, 21) * 1e6 | 0), fear: 0, L, w: L.w, rand, seed: rand(), size: f.mm / 10, len: f.mm / 10, hungry: f.hungry || 0, hungryTo: 0, pos: V(), fwd: new THREE.Vector3(1, 0, 0), up: UP.clone(), tf: new THREE.Vector3(1, 0, 0), tu: UP.clone(), draw: UP.clone(), vel: V(), foot: V(), claim: V(), claimed: false, centre: V(),
      to: V(), toUp: UP.clone(), toFwd: new THREE.Vector3(1, 0, 0), toOn: null, toSpot: null, on: null, skin: 0, goal: V(), hop: new Hop(), dodge: V(), give: V(), veer: V(), mark: V(), markT: 0, jam: false, push: 0, nav: null, spot: null, hunt: null, mode: 'swim', job: '', air: '', timer: rand() * 6, trip: 0, speed: 0, phase: rand(), swing: 0.3, bend: 0, spread: 1, pale: 0, roll: 0, tilt: 0, gulp: 0, blink: 0, flare: 0, blinkT: rand() * 6,
      off: new THREE.Vector3((rand() - 0.5) * 10, (rand() - 0.5) * 5, (rand() - 0.5) * 6.5), offT: 4 + rand() * 9, huntT: 12 + rand() * 25, airT: 20 + rand() * 60, sideways: rand() < 0.5 ? -1 : 1, side: rand() < 0.5 ? -1 : 1, state: f.state || 'ok', row: 0, rows: 0, turnBy: 0, wait: 0, stuck: 0, blocked: 0, root: 0, call: 0, goIn: 0, spurt: 0, come: 3 + rand() * 4, fed: 0, shown: 0, bites: 0, leave: 0, watching: null, placed: false };
    if (a.state !== 'ok') { h.inside((rand() - 0.5) * h.L * 0.7, (rand() - 0.3) * h.W * 0.7, 2.5, a.pos); a.pos.y = h.groundAt(a.pos.x, a.pos.z) + 1; h.keepOut(a.pos, this.R(a)); a.mode = 'sink'; if (a.state === 'dead') { a.pale = 1; a.roll = 1; } } else this.start(a);
    a.centre.copy(a.pos); return a;
  }
  R(a) { return a.L.R * a.len + 0.08; }
  RS(a) { return a.w * a.len + 0.13; } // from stems and leaves: the body without the fins, so a veil may brush them
  // First place of a healthy fish: free swimmers in open water, the others already sitting.
  start(a) {
    const h = this.h, r = this.R(a);
    if (a.kind === 'neon' || a.kind === 'betta') {
      const like = this.all.find((o) => o.kind === a.kind && o !== a && o.state === 'ok');
      for (let k = 0; k < 80; k++) {
        if (like) a.pos.set(a.rand() - 0.5, (a.rand() - 0.5) * 0.6, a.rand() - 0.5).multiplyScalar(7 + k * 0.2).add(like.pos); else a.pos.set((a.rand() - 0.5) * (h.L - 8), lerp(h.groundAt(0, 0) + 4, h.waterY - 3, a.rand()), (a.rand() - 0.5) * (h.W - 6));
        if (h.free(a.pos, r + 0.2, k < 60 ? this.RS(a) + 0.2 : 0) && this.crowd.room(a, a.pos, a.fwd, a.len * 0.42, a.w * a.len, 0.4)) break;
      }
      a.fwd.set(a.rand() < 0.6 ? 1 : -1, 0, (a.rand() - 0.5) * 0.6).normalize(); a.up.copy(UP); a.mode = 'swim'; a.tf.copy(a.fwd); a.tu.copy(UP);
    } else { this.chooseSeat(a); this.sitDown(a); a.fwd.copy(a.tf); a.up.copy(a.tu); a.pos.copy(this.rest(a)); }
    a.nav = null; a.vel.set(0, 0, 0); a.job = ''; a.air = '';
  }

  /* places to sit */
  unseat(a) { if (a.spot && a.spot.user === a) a.spot.user = null; a.spot = null; a.claimed = false; a.on = null; a.tilt = 0; }
  // Is this a good place? Takes it over into to/toUp/toFwd/toOn when it is free of others and of solids.
  offer(a, foot, up, fwd, on, spot = null) {
    const h = this.h, r = a.w * a.len; _e.copy(fwd).addScaledVector(up, -fwd.dot(up)); if (_e.lengthSq() < 1e-4) return false; _e.normalize(); _g.copy(foot).addScaledVector(up, FISH[a.kind].floor * a.len + 0.02);
    if (_g.y > h.waterY - 0.6) return false;
    for (const s of [-0.36, 0, 0.40]) { _push.copy(_g).addScaledVector(_e, s * a.len); if (h.solid(_push) < (on === 'soil' || on === 'glass' ? r * 0.75 : s ? 0.12 * r : 0.6 * FISH[a.kind].floor * a.len)) return false; if (on !== 'soil' && _push.y < h.groundAt(_push.x, _push.z) + r) return false; if (h.leafy(_push) < (on === 'leaf' ? r * 0.45 : r + 0.08)) return false; }
    if (!this.crowd.room(a, _g, _e, a.len * 0.44, r, a.kind === 'cory' ? 0.38 : 0.14)) return false;
    a.to.copy(foot); a.toUp.copy(up); a.toFwd.copy(_e); a.toOn = on; a.toSpot = spot; return true;
  }
  soilSeat(a, x, z, heading = null) {
    const h = this.h; h.inside(x, z, a.len * 0.5 + 0.2, _want); h.soil(_want.x, _want.z, _want, _goal); if (_goal.y < 0.80) return false;
    const an = heading ?? a.rand() * TAU; return this.offer(a, _want, _goal, _aim.set(Math.cos(an), 0, Math.sin(an)), 'soil');
  }
  glassSeat(a, wall, u, y) {
    const h = this.h, side = wall === 'left' || wall === 'right', half = (side ? h.W : h.L) / 2 - a.len * 0.6 - 0.3; u = clamp(u, -half, half); y = clamp(y, 1, h.waterY - a.len * 0.7);
    const s = wall === 'front' || wall === 'right' ? 1 : -1; _want.set(side ? s * h.L / 2 : u, y, side ? u : s * h.W / 2); _goal.set(side ? -s : 0, 0, side ? 0 : -s);
    if (y < h.groundAt(_want.x * 0.98, _want.z * 0.98) + a.len * 0.65) return false;
    const an = a.rand() < 0.5 ? (a.rand() - 0.5) * 0.7 + (a.rand() < 0.5 ? 0 : Math.PI) : (a.rand() - 0.5) * 1.2 + Math.PI / 2; return this.offer(a, _want, _goal, _aim.set(side ? 0 : Math.cos(an), Math.sin(an), side ? Math.cos(an) : 0), 'glass');
  }
  perchSeat(a, score) {
    for (let k = 0; k < 5; k++) {
      const s = this.h.find(score, a, 30); if (!s) return false; if (s.axis) _aim.copy(s.axis).multiplyScalar(a.rand() < 0.5 ? -1 : 1); else _aim.set(a.rand() - 0.5, (a.rand() - 0.4) * 0.6, a.rand() - 0.5);
      if (this.offer(a, s.pos, s.up, _aim, s.kind === 'leaf' ? 'leaf' : 'solid', s)) return true;
    } return false;
  }
  // By day the ancistrus sits in the cave or below a branch: soil with something solid close above.
  findHides() {
    const h = this.h, out = [], r = makeRng(4);
    for (let i = 0; i < 700; i++) {
      const x = (r() - 0.5) * (h.L - 3), z = (r() - 0.5) * (h.W - 3), y = h.groundAt(x, z) + h.rough; if (h.solidAt(x, y + 0.45, z) < 0.40) continue;
      let roof = 0; for (let s = 0.9; s < 4.6 && !roof; s += 0.35) if (h.solidAt(x, y + s, z) < 0.05) roof = s; if (!roof) continue;
      let near = 0; for (let k = 0; k < 6; k++) if (h.solidAt(x + Math.cos(k * 1.047) * 1.8, y + 0.7, z + Math.sin(k * 1.047) * 1.8) < 0.5) near++;
      out.push({ x, z, v: 3 / (roof + 0.8) + near * 0.35 + (z > -h.W * 0.15 ? 0.7 : 0) });
    }
    this.hides = out.sort((p, q) => q.v - p.v).slice(0, 60);
  }
  chooseSeat(a) {
    const h = this.h, r = a.rand, lo = h.groundAt(0, 0);
    for (let k = 0; k < 48; k++) {
      if (a.kind === 'cory') { const q = 1.5 + k * 0.2; if (this.soilSeat(a, this.group.goal.x + (r() - 0.5) * 2 * q, this.group.goal.z + (r() - 0.5) * 2 * q)) return true; continue; }
      if (a.kind === 'ancistrus' && !this.evening) { if (!this.hides) this.findHides(); const s = this.hides.length ? this.hides[Math.min(this.hides.length - 1, (r() * (4 + k)) | 0)] : null; if (s && this.soilSeat(a, s.x + r() - 0.5, s.z + r() - 0.5)) return true; if (k > 30 && this.soilSeat(a, (r() - 0.5) * h.L, (r() - 0.7) * h.W)) return true; continue; }
      const kind = r();
      if (kind < (a.kind === 'oto' ? 0.42 : 0.25)) { const w = r(), wall = w < 0.5 ? 'front' : w < 0.7 ? 'left' : w < 0.9 ? 'right' : 'back'; if (this.glassSeat(a, wall, (r() - 0.5) * (wall === 'front' || wall === 'back' ? h.L : h.W), lerp(lo + 2.5, h.waterY - 2, r() * (a.kind === 'oto' ? 1 : 0.5)))) return true; }
      else if (kind < 0.92) { if (this.perchSeat(a, a.kind === 'oto' ? (p) => (p.kind === 'leaf' ? 2.2 : p.kind === 'wood' ? 1 : p.kind === 'stone' ? 0.8 : 0) : (p) => (p.kind === 'wood' ? 1.4 : p.kind === 'stone' ? 1.1 : 0))) return true; }
      if (k > 24 && this.soilSeat(a, (r() - 0.5) * h.L, (r() - 0.5) * h.W)) return true;
    }
    return false;
  }
  sitDown(a) {
    a.spot = a.toSpot || null; if (a.spot) a.spot.user = a; a.foot.copy(a.to); a.tu.copy(a.toUp); a.tf.copy(a.toFwd); a.on = a.toOn; a.skin = a.on === 'solid' ? this.h.solid(a.foot) : 0; a.mode = 'sit'; a.claimed = false; a.nav = null; a.stuck = 0; a.lost = 0; a.vel.set(0, 0, 0);
    a.timer = ({ cory: 4, oto: 12, ancistrus: 14 }[a.kind] ?? 3) * (1 + 1.6 * a.rand()); a.rows = 0; a.row = 1.5 + a.rand() * 3; a.wait = 0.6 + a.rand() * 1.5; a.turnBy = 0;
  }
  // Where the body centre belongs while sitting; the snout can be tilted into the gravel.
  rest(a) { return _e.copy(a.foot).addScaledVector(a.tu, FISH[a.kind].floor * a.len + 0.01 + Math.max(0, Math.sin(a.tilt)) * a.len * 0.33); }

  // Leaves for a new seat: one arc when the way is free, otherwise it swims around things and lands at the end.
  move(a, speed = 0) {
    this.unseat(a); if (!a.placed && !this.chooseSeat(a)) { a.mode = 'swim'; a.air = 'lost'; a.trip = 0; return; } a.placed = false;
    a.claim.copy(a.to).addScaledVector(a.toUp, FISH[a.kind].floor * a.len); a.claimed = true; const d = a.pos.distanceTo(a.claim), v = speed || a.L.cruise * (0.8 + 0.5 * a.rand()), low = a.kind === 'ancistrus' ? 0.10 : a.kind === 'cory' ? 0.24 : 0.2;
    if (d < 15 && this.h.plan(a.hop, a.pos, a.tu, a.claim, a.toUp, 0.35 + d * low, 0.35 + d * low * 0.8, v, this.R(a), 0, this.RS(a), false)) { a.mode = 'hop'; a.dodge.set(0, 0, 0); } else { a.mode = 'travel'; a.speed = v; a.trip = 0; a.nav = null; }
  }

  /* swimming */
  // Steers towards `goal` at `speed`, slowing down within `soft` cm. Returns the distance. `goal` must not be a scratch vector used below.
  swim(a, goal, speed, dt, soft = 2, grip = 3) {
    const at = this.h.route(a, a.pos, goal, this.R(a), dt, this.RS(a)); if (a.nav.bush) speed *= 0.5; _want.copy(at).sub(a.pos); const d = _want.length(), end = a.pos.distanceTo(goal); _want.multiplyScalar(speed * (at === goal ? smooth(0, soft, d) : 1) / Math.max(d, 0.05)); this.stroke(a, dt, grip); return end;
  }
  // No gap between the stems, or no progress for a while: it presses on slowly and the leaves give way (see LeafPushers). `push` eases in and out.
  pressOn(a, sp, dt) {
    if (!this.h.soft) return; a.markT += dt; if (a.markT > 1.4) { const d = a.pos.distanceTo(a.mark); a.jam = sp > 1 && d < 0.35 * sp && this.h.leafy(a.pos) < a.w * a.len + 0.5; if (a.jam) a.sideways *= -1; a.mark.copy(a.pos); a.markT = 0; }
    a.push += ((a.jam || (a.nav && a.nav.bush) ? 1 : 0) - a.push) * ease(1.6, dt);
  }
  // Applies _want, leaving room for the others.
  stroke(a, dt, grip = 3, air = 0.5) {
    const sp = _want.length(); _push.set(0, 0, 0); this.crowd.push(a, a.pos, a.fwd, a.len * 0.42, a.w * a.len, a.len * air, _push, a.hunt ? a.hunt.prey : null); if (_push.lengthSq() > 4) _push.setLength(2); _want.addScaledVector(_push, 2.2 + sp * 0.6);
    this.h.glide(a.pos, a.vel, _want, this.R(a), grip, dt, a.sideways, this.RS(a) * (1 - 0.65 * a.push)); const v = a.vel.length(); this.pressOn(a, sp, dt); if (sp > 1 && v < sp * 0.12) { a.stuck += dt; if (a.stuck > 0.8) { a.sideways *= -1; a.stuck = 0; if (a.nav) { a.nav.t = 0; a.nav.on = false; } } } else a.stuck = 0;
    if (v > 0.7) { a.tf.copy(a.vel); a.tf.y *= 0.7; a.tf.normalize(); }
  }

  /* one step */
  tick(dt) {
    this.time += dt; const T = this.time, h = this.h, o = this.look; this.shoalTick(dt); this.groupTick(dt);
    for (let i = this.kills.length - 1; i >= 0; i--) { // hands the eaten babies to hunters
      const k = this.kills[i]; k.t += dt; const a = this.nearest(k.kind, k.prey); if (!a) { if (k.t > 20 || !this.all.some((q) => q.kind === k.kind && q.state === 'ok')) { this.colony.gone(k.prey); this.kills.splice(i, 1); } continue; }
      if (a.hunt) a.hunt.prey.watched = null; a.hunt = { prey: k.prey, real: true, phase: 'stalk', t: 0, tries: 0, hold: 0, at: new THREE.Vector3() }; if (a.mode !== 'swim') { this.unseat(a); a.mode = 'swim'; } a.air = ''; this.kills.splice(i, 1);
    }
    for (const a of this.all) {
      a.timer -= dt; if (a.press > 0) a.press -= dt; a.huntT -= dt; a.airT -= dt; a.offT -= dt; a.blinkT -= dt; a.len += (a.size - a.len) * ease(0.5, dt); a.hungry += (a.hungryTo - a.hungry) * ease(0.5, dt); a.fear = Math.max(0, a.fear - dt * (0.05 + 0.10 * a.n.bold)); _from.copy(a.pos);
      o.swing = 0.12; o.beat = 0.7; o.bend = 0; o.spread = 0.8; o.tilt = 0; o.flare = 0; if (a.mode === 'swim' || a.mode === 'travel') a.tu.copy(UP);
      if (a.mode === 'sink') this.sink(a, dt, o);
      else if (a.hunt) this.huntTick(a, dt, o);
      else if (a.mode === 'hop') this.hopTick(a, dt, o);
      else if (a.mode === 'travel') this.travelTick(a, dt, o);
      else if (a.kind === 'neon') this.neon(a, dt, o);
      else if (a.kind === 'betta') this.betta(a, dt, o);
      else if (a.mode === 'swim') this.airTick(a, dt, o);
      else this.sit(a, dt, o);
      if (!a.hunt && a.state === 'ok' && a.huntT < 0 && a !== this.focus) this.lookForPrey(a);
      // the way it moves decides how it looks
      const v = _from.distanceTo(a.pos) / Math.max(dt, 1e-4); if (a.mode === 'swim' || a.mode === 'travel' || a.mode === 'hop') { o.swing = Math.max(o.swing, 0.16 + Math.min(0.85, v * 0.055)); o.beat = Math.max(o.beat, 1.2 + v * 0.36); o.bend = clamp(_c.crossVectors(a.fwd, a.tf).dot(a.up) * 1.5, -1, 1); if (v > 9) o.spread *= 0.45; }
      if (a.blinkT < 0) { a.blinkT = 3 + a.rand() * 8; a.blink = a.kind === 'cory' && a.mode === 'sit' ? 1.6 : 0; } a.blink = Math.max(0, a.blink - dt * 5); a.gulp = Math.max(0, a.gulp - dt * 4);
      a.phase += o.beat * dt; a.swing += (o.swing - a.swing) * ease(5, dt); a.bend += (o.bend - a.bend) * ease(4, dt); a.spread += (clamp(o.spread, 0, 1) - a.spread) * ease(2.5, dt); a.tilt += (o.tilt - a.tilt) * ease(4, dt); a.flare += (o.flare - a.flare) * ease(2.5, dt);
      a.roll += ((a.mode !== 'sink' ? 0 : a.state === 'dead' ? 1 : 0.55 + 0.2 * Math.sin(T * 0.8 + a.seed * 9)) - a.roll) * ease(0.8, dt); a.pale += ((a.state === 'dead' ? 1 : a.state === 'dying' ? 0.35 : this.dark && a.kind === 'neon' ? 0.3 : 0) - a.pale) * ease(0.3, dt);
      if (a.mode !== 'sit' || a.tilt < 0.01) steerFrame(a.fwd, a.up, a.tf, a.tu, ease(a.hunt && a.hunt.phase !== 'stalk' ? 14 : a.mode === 'hop' ? 9 : a.L.turn, dt)); this.fit(a, dt);
    }
    this.apart(dt);
    for (const a of this.all) { a.draw.copy(a.up); if (a.roll > 0.01) a.draw.applyAxisAngle(a.fwd, a.roll * 1.5 * a.side); a.centre.lerp(a.pos, a.centre.distanceToSquared(a.pos) > 4 ? 1 : ease(14, dt)); }
    for (let i = this.remains.length - 1; i >= 0; i--) { const r = this.remains[i]; r.to -= dt / 14; r.k += (r.to - r.k) * ease(1.2, dt); r.len = r.full * Math.max(0.01, r.k); r.swing = 0; h.soil(r.pos.x, r.pos.z, _want, null); r.pos.y = Math.max(_want.y + 0.06 * r.len, r.pos.y - dt * 3); if (r.k < 0.06) this.remains.splice(i, 1); }
  }
  // Head and tail also stay out of wood: a long body is pushed and turned away from what it touches.
  fit(a, dt) {
    if (a.mode === 'sit' || (a.mode === 'hop' && a.hop.u > 0.8)) return; const h = this.h, r = a.w * a.len + 0.04, turn = Math.max(0.5, a.len);
    for (const s of [0.40, -0.30]) {
      _want.copy(a.pos).addScaledVector(a.fwd, s * a.len); const d = h.solid(_want, _n); if (d >= r) continue; const m = Math.min(r - d, 10 * dt), k = m * Math.sign(s) / turn;
      a.pos.addScaledVector(_n, m * 0.6); a.tf.addScaledVector(_n, k * 1.2).normalize(); a.fwd.addScaledVector(_n, k * 0.9); a.fwd.addScaledVector(a.up, -a.fwd.dot(a.up)).normalize();
    }
    h.keepOut(a.pos, a.w * a.len * 0.9, 12 * dt);
    if (h.soft) this.partLeaves(a, dt, turn);
  }
  // Stems bend, so the correction is gentle: the nose is led past them and the tail follows. What pushes from two sides cancels out
  // and the sum is smoothed, so a long body glides through a narrow gap without trembling.
  partLeaves(a, dt, turn) {
    const q = (a.w * a.len + 0.05) * (1 - 0.6 * a.push); _goal.set(0, 0, 0); _aim.set(0, 0, 0); let deep = 0;
    for (const s of [0.40, 0, -0.26]) { _want.copy(a.pos).addScaledVector(a.fwd, s * a.len); const d = this.h.leafy(_want, _n); if (d >= q) continue; const m = Math.min(1, (q - d) / 0.12); deep = Math.max(deep, m); _goal.addScaledVector(_n, m * (s ? 0.6 : 0.8)); if (s) _aim.addScaledVector(_n, m * Math.sign(s)); }
    if (_goal.lengthSq() > 1) _goal.normalize(); if (_aim.lengthSq() > 1) _aim.normalize(); const k = ease(deep ? 9 : 5, dt); a.give.lerp(_goal, k); a.veer.lerp(_aim, k); if (a.give.lengthSq() + a.veer.lengthSq() < 1e-6) return;
    a.pos.addScaledVector(a.give, 3.4 * dt); a.tf.addScaledVector(a.veer, 3.6 * dt / turn).normalize(); a.fwd.addScaledVector(a.veer, 2.8 * dt / turn); a.fwd.addScaledVector(a.up, -a.fwd.dot(a.up)).normalize();
  }
  // Bodies of fish never cross each other or a shrimp.
  apart(dt) {
    const l = this.all, most = Math.min(0.2, 7 * dt), soft = (a) => a.mode === 'swim' || a.mode === 'travel' || a.mode === 'hop';
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      for (let j = i + 1; j < l.length; j++) {
        const b = l[j], need = a.w * a.len + b.w * b.len + 0.06, reach = (a.len + b.len) * 0.5 + need; if (Math.abs(a.pos.x - b.pos.x) > reach || Math.abs(a.pos.y - b.pos.y) > reach || Math.abs(a.pos.z - b.pos.z) > reach) continue;
        const d = bodyDistance(a.pos, a.fwd, a.len * 0.42, b.pos, b.fwd, b.len * 0.42, _aim); if (d >= need) continue; if (d < 0.02) _aim.copy(a.pos).sub(b.pos); if (_aim.lengthSq() < 1e-4) _aim.set(0.01, 0.02, 0); _aim.normalize();
        const fa = soft(a), fb = soft(b), m = Math.min(most, need - d) / (fa && fb ? 2 : 1); if (fa) this.shift(a, _aim, m); if (fb) this.shift(b, _aim, -m);
        if (!fa && !fb) { const q = a.mode === 'sink' ? b : b.mode === 'sink' ? a : a.seed < b.seed ? a : b; if (q.mode === 'sit') { if (d < need - 0.1) this.move(q); } else this.shift(q, _aim.setY(0), q === a ? m : -m); }
      }
      for (const s of this.colony.all) {
        if (s.prey || (a.hunt && a.hunt.prey === s)) continue; const need = a.w * a.len + 0.085 * s.len + 0.06, reach = (a.len + s.len) * 0.5 + need; if (Math.abs(a.pos.x - s.mid.x) > reach || Math.abs(a.pos.y - s.mid.y) > reach || Math.abs(a.pos.z - s.mid.z) > reach) continue;
        const d = bodyDistance(a.pos, a.fwd, a.len * 0.42, s.mid, s.f0, s.len * 0.42, _aim); if (d >= need) continue; if (_aim.lengthSq() < 1e-4) _aim.set(0, 0.02, 0.01); _aim.normalize();
        const m = Math.min(most, need - d); if (!soft(a)) { this.colony.giveWay(s, _aim, m); if (a.mode === 'sit' && need - d > 0.12 && (a.press = (a.press || 0) + dt * 2) > 1.4) { a.press = 0; this.move(a); break; } } else { this.shift(a, _aim, m); if (a.len > s.len * 1.3) this.colony.giveWay(s, _aim, m, true); }
      }
    }
  }
  shift(a, dir, m) {
    const h = this.h, r = a.w * a.len; a.pos.addScaledVector(dir, m); if (a.mode === 'hop') a.dodge.addScaledVector(dir, m); h.keepOut(a.pos, r, 0.25); h.inside(a.pos.x, a.pos.z, r, a.pos); const lo = h.floor(a.pos.x, a.pos.y, a.pos.z) + r; if (a.pos.y < lo) a.pos.y += Math.min(lo - a.pos.y, 0.25); a.pos.y = Math.min(a.pos.y, h.waterY - r * 0.6);
    const v = a.vel.dot(dir); if (v * m < 0) a.vel.addScaledVector(dir, -v);
  }

  sink(a, dt, o) { // ill or dead: down to the soil, on its side
    const h = this.h, dead = a.state === 'dead'; a.vel.multiplyScalar(1 - ease(2, dt)); a.vel.y = -1.6; a.pos.addScaledVector(a.vel, dt); h.inside(a.pos.x, a.pos.z, a.len * 0.4, a.pos); h.keepOut(a.pos, 0.085 * a.len, 0.3); h.soil(a.pos.x, a.pos.z, _want, _goal);
    const y = _want.y + lerp(0.10, 0.06, clamp(a.roll, 0, 1)) * a.len; if (a.pos.y < y) a.pos.y = y; a.tu.copy(_goal.y > 0.6 ? _goal : UP); a.tf.copy(a.fwd).setY(0).normalize(); o.swing = dead ? 0 : 0.25; o.beat = dead ? 0 : 1.6; o.spread = 0.3;
  }
  hopTick(a, dt, o) {
    const H = a.hop; H.u = Math.min(1, H.u + dt / H.dur); H.at(clamp(smooth(-0.06, 1.05, H.u), 0, 1), _e, _goal);
    _push.set(0, 0, 0); this.crowd.push(a, a.pos, a.fwd, a.len * 0.42, a.w * a.len, a.len * 0.5, _push); a.dodge.addScaledVector(_push, dt * 9); if (this.h.soft) { const q = this.RS(a), d = this.h.leafy(a.pos, _n); if (d < q) a.dodge.addScaledVector(_n, (q - d) * dt * 7); } a.dodge.multiplyScalar(1 - ease(1.4, dt)); if (a.dodge.length() > 2.4) a.dodge.setLength(2.4); this.h.bend(a.dodge, a.pos, this.R(a), dt);
    _e.addScaledVector(a.dodge, 1 - smooth(0.62, 0.98, H.u)); this.h.keepOut(_e, Math.min(this.R(a), 0.05 + Math.min(H.u, 1 - H.u) * H.len * 0.5)); _e.y = Math.max(_e.y, this.h.floor(_e.x, _e.y, _e.z) + FISH[a.kind].floor * a.len); _want.copy(_e).sub(a.pos); a.pos.addScaledVector(_want, Math.min(1, (8 + 1.7 * H.len / H.dur) * dt / Math.max(_want.length(), 1e-4)));
    const land = smooth(0.66, 1, H.u); a.tf.copy(_goal).normalize(); a.tf.y *= 0.8; a.tf.lerp(a.toFwd, land).normalize(); a.tu.copy(UP).lerp(a.toUp, land).normalize(); o.spread = 0.35;
    if (H.u >= 1) { if (a.pos.distanceTo(a.claim) < 0.8) this.sitDown(a); else { a.mode = 'travel'; a.speed = Math.max(5, H.len / H.dur * 0.7); a.trip = 0; a.nav = null; } } // was held up on the way: swims the rest
  }
  travelTick(a, dt, o) { // around obstacles to a point above the seat, then down
    a.trip += dt; a.goal.copy(a.claim).addScaledVector(a.toUp, 0.5 + 0.25 * a.len); const d = this.swim(a, a.goal, a.speed, dt, 1.2, 4); o.spread = 0.5;
    if (d < 0.7 || (d < 2.5 && this.h.clear(a.pos, a.claim, a.w * a.len * 0.6, a.trip < 5 ? a.w * a.len : 0))) { a.hop.set(a.pos, UP, a.claim, a.toUp, 0, 0.3, Math.max(4, a.speed * 0.6)); a.mode = 'hop'; a.dodge.set(0, 0, 0); }
    else if (a.trip > 9) { a.trip = 0; a.lost = (a.lost || 0) + 1; let ok = false; if (a.lost > 1) for (let k = 0; k < 30 && !ok; k++) { ok = this.soilSeat(a, a.pos.x + (a.rand() - 0.5) * (3 + k * 0.4), a.pos.z + (a.rand() - 0.5) * (3 + k * 0.4)); if (ok) { _aim.copy(a.to).addScaledVector(a.toUp, this.R(a)); ok = this.h.clear(a.pos, _aim, this.R(a) * 0.8); } } if (!ok) this.chooseSeat(a); // gives up a place it cannot get to
      a.claim.copy(a.to).addScaledVector(a.toUp, FISH[a.kind].floor * a.len); a.nav = null; }
  }

  /* neon tetras: a loose shoal that hovers, drifts on, and snatches sinking crumbs */
  shoalTick(dt) {
    const s = this.shoal, h = this.h; let one = null; s.mid.set(0, 0, 0); s.n = 0; for (const a of this.all) if (a.kind === 'neon' && a.mode === 'swim') { s.mid.add(a.pos); s.n++; one = a; } if (!s.n) return; s.mid.multiplyScalar(1 / s.n); s.t -= dt; if (s.t > 0) return;
    if (this.mealSoon && one.hungry > 0.22) { s.t = 3 + 3 * h.rand(); s.goal.set(h.food.x + (h.rand() - 0.5) * 3, h.waterY - 3.4, h.food.z + (h.rand() - 0.5) * 2.5); s.waits = true; return; } s.waits = false; // they know where and when it falls
    s.t = 7 + 9 * h.rand(); const lo = h.groundAt(0, 0) + (this.dark ? 2.5 : 5), hi = this.dark ? lo + 7 : h.waterY - 3; _goal.copy(s.goal);
    if (h.openPoint(one.pos, 1.1, s.goal, (p) => (p.y < lo || p.y > hi ? 0 : 0.2 + h.rand() + (h.solid(p) > 3 ? 1.4 : 0) + (p.z > -2 ? 0.7 : 0) + (p.distanceTo(_goal) > 7 ? 0.8 : 0)), 40, 1.0)) { _want.copy(s.goal).sub(s.mid).setY(0); if (_want.lengthSq() > 4) s.dir.copy(_want).normalize(); }
  }
  neon(a, dt, o) {
    if (!this.crumbs.list.length) a.bites = 0; const s = this.shoal, h = this.h, T = this.time, c = a.wait <= 0 && a.bites < 2 && !this.dark ? this.crumbs.nearest(a.pos, true, 15, a) : null;
    if (c) { // after a crumb: straight at it, gulp, short pause
      c.by = a; o.spread = 0.6; const nose = _e.copy(a.pos).addScaledVector(a.fwd, a.len * 0.46).distanceTo(c.p); this.swim(a, c.p, 7 + 9 * smooth(0.5, 4, nose), dt, 0.2, 7); a.tf.copy(c.p).sub(a.pos).normalize();
      if (nose < 0.34 || a.pos.distanceTo(c.p) < a.len * 0.5) { c.eaten = true; a.gulp = 1; a.bites++; a.wait = 0.8 + a.rand() * 2.2; } return;
    }
    a.wait -= dt; if (a.offT < 0) { a.offT = 6 + a.rand() * 10; const k = (4.2 + 0.45 * s.n) * (1.35 - 0.7 * a.n.social) * (1 - 0.6 * a.fear) * (this.dark ? 1.25 : 1); a.off.set((a.rand() - 0.5) * 2 * k, (a.rand() - 0.5) * k * 0.9, (a.rand() - 0.5) * k * 1.2 + (a.n.bold - 0.5) * 3); if (!this.dark && a.rand() < 0.06 + 0.34 * a.n.lively) a.spurt = 0.5 + a.rand() * 0.5; }
    const g = a.goal.copy(s.goal).add(a.off); h.inside(g.x, g.z, 1.5, g); g.y = clamp(g.y + 0.4 * Math.sin(T * 0.7 + a.seed * 30), h.groundAt(g.x, g.z) + 1.4, h.waterY - 1.2); if (!h.free(g, this.R(a) + 0.3)) h.keepOut(g, this.R(a) + 0.6); h.offLeaves(g, this.RS(a) + 0.35);
    const d = a.pos.distanceTo(g), slow = (this.dark ? 0.38 : 0.82 + 0.36 * a.n.lively) * (a === this.focus ? 0.6 : 1); a.spurt = Math.max(0, a.spurt - dt);
    this.swim(a, g, (d > 7 ? 6 : a.L.cruise) * (0.75 + 0.5 * Math.max(0, Math.sin(T * 0.9 + a.seed * 40))) * slow + (a.spurt > 0 ? 9 : 0), dt, 3.5, 2.2); o.spread = 0.65 + 0.35 * Math.sin(T * 0.5 + a.seed * 20);
    if (a.vel.length() < 0.9) { const w = 0.5 * Math.sin(T * 0.31 + a.seed * 50); a.tf.set(s.dir.x * Math.cos(w) - s.dir.z * Math.sin(w), 0.04, s.dir.x * Math.sin(w) + s.dir.z * Math.cos(w)).normalize(); } // hovering side by side
  }

  /* pygmy cories: hop together, sit, root in the gravel, dash up for air */
  groupTick(dt) {
    const g = this.group, h = this.h; let n = 0; g.mid.set(0, 0, 0); for (const a of this.all) if (a.kind === 'cory' && a.state === 'ok') { g.mid.add(a.pos); n++; } g.n = n; if (!n) return; g.mid.multiplyScalar(1 / n); g.t -= dt;
    const fed = !this.dark && this.crumbs.list.length > 0; if (fed && !g.fed) { g.goal.set(h.food.x, 0, h.food.z); g.t = 14; g.call++; g.rush = true; } g.fed = fed; if (this.mealSoon && !fed && !g.early && g.t > 0) { g.t = 0; g.early = true; } if (!this.mealSoon) g.early = false; if (g.t > 0) return;
    g.t = 8 + 12 * h.rand(); g.rush = false; const early = this.mealSoon && !fed;
    for (let k = 0; k < 30; k++) { const an = h.rand() * TAU, d = 5 + h.rand() * 9; if (early) h.inside(h.food.x + (h.rand() - 0.5) * (4 + k * 0.4), h.food.z + (h.rand() - 0.5) * (4 + k * 0.4), 3, _goal); else h.inside(g.mid.x + Math.cos(an) * d, g.mid.z + Math.sin(an) * d, 3, _goal); h.soil(_goal.x, _goal.z, _goal, _push); if (_push.y > 0.85 && h.bare(_goal.x, _goal.z, 4) && h.leafyAt(_goal.x, _goal.y + 0.4, _goal.z) > 1.2 && (!fed || Math.hypot(_goal.x - h.food.x, _goal.z - h.food.z) < 6)) { g.goal.copy(_goal); g.call++; break; } }
  }
  sit(a, dt, o) {
    const T = this.time, h = this.h, g = this.group; o.swing = 0.04; o.beat = 0.5; o.spread = 0.5 + 0.4 * Math.sin(T * 0.23 + a.seed * 12); o.bend = 0.25 * Math.sin(T * 0.5 + a.seed * 30); a.wait -= dt;
    if (a.kind === 'cory') {
      if (a.call !== g.call) { a.call = g.call; a.goIn = 0.05 + a.rand() * (g.rush ? 0.5 : 1.6); } if (a.goIn > 0) { a.goIn -= dt; if (a.goIn <= 0) { this.move(a, g.rush ? 17 : 0); return; } }
      if (a.airT < 0 && a !== this.focus) { a.airT = 45 + a.rand() * 90; this.airStart(a); if (a.mode !== 'sit') return; }
      const c = this.crumbs.nearest(a.pos, false, 5, a);
      if (c || a.root > 0) { // snout down, pushing through the gravel
        a.root = Math.max(0, a.root - dt); o.tilt = 0.36 + 0.10 * Math.sin(T * 7 + a.seed * 9); o.swing = 0.35; o.beat = 3.2;
        if (c) { c.by = a; a.tf.copy(c.p).sub(a.foot); if (_e.copy(a.pos).addScaledVector(a.fwd, a.len * 0.42).distanceTo(c.p) < 0.55) { c.nib += dt * 3; if (c.nib > 1) { c.eaten = true; a.gulp = 1; } } else if (!this.creep(a, 1.6, dt)) { a.blocked += dt; if (a.blocked > 1.5) { a.blocked = 0; c.by = null; this.move(a); return; } } }
        else { a.tf.applyAxisAngle(a.tu, dt * 0.9 * Math.sin(T * 0.8 + a.seed * 20)); if (!this.creep(a, 0.8, dt)) a.root = 0; }
      } else if (a.timer < 0) { a.timer = (4 + a.rand() * 9) * (1.35 - 0.7 * a.n.lively) * (this.dark ? 2.4 : 1); if (a.rand() < (this.dark ? 0.12 : 0.30 + 0.25 * a.n.greedy + 0.35 * a.hungry)) a.root = 1.5 + a.rand() * 3; else if (a.rand() < (this.dark ? 0.08 : 0.18 + 0.26 * a.n.lively)) { this.move(a); return; } }
    } else if (a.kind === 'ancistrus' && this.ancistrus(a, dt, o)) return;
    else if (a.kind === 'oto' || (this.evening && a.job !== 'food')) this.graze(a, dt, o);
    if (a.mode !== 'sit') return;
    if (a.on === 'soil') h.soil(a.foot.x, a.foot.z, a.foot, a.tu); a.tf.addScaledVector(a.tu, -a.tf.dot(a.tu)); if (a.tf.lengthSq() < 1e-4) a.tf.copy(a.fwd); a.tf.normalize();
    this.rest(a); _want.copy(_e).sub(a.pos); a.pos.addScaledVector(_want, Math.min(ease(14, dt), 16 * dt / Math.max(_want.length(), 1e-4)));
    if (a.tilt > 0.01) { const s = Math.sin(a.tilt), c = Math.cos(a.tilt); _want.copy(a.tf).multiplyScalar(c).addScaledVector(a.tu, -s); _goal.copy(a.tu).multiplyScalar(c).addScaledVector(a.tf, s); steerFrame(a.fwd, a.up, _want, _goal, ease(8, dt)); }
  }
  // Moves the seat along its surface. False when the way is barred.
  creep(a, v, dt) {
    const h = this.h, r = a.w * a.len; if (a.on === 'leaf') return false; _goal.copy(a.fwd).addScaledVector(a.tu, -a.fwd.dot(a.tu)).normalize(); _want.copy(a.foot).addScaledVector(_goal, v * dt); _g.copy(a.pos).addScaledVector(_goal, a.len * 0.46);
    _push.set(0, 0, 0); if (this.crowd.push(a, _g, a.fwd, 0.05, r, 0.35, _push) < 0.25 && _push.dot(_goal) < 0) return false; if (h.leafy(_g) < r) return false;
    if (a.on === 'soil') { if (h.solid(_g) < r * 0.8 || Math.abs(_g.x) > h.L / 2 - 0.25 || Math.abs(_g.z) > h.W / 2 - 0.25) return false; h.soil(_want.x, _want.z, _want, _goal); if (_goal.y < 0.75) return false; }
    else if (a.on === 'glass') { const side = Math.abs(a.tu.x) > 0.5; if (Math.abs(side ? _g.z : _g.x) > (side ? h.W : h.L) / 2 - 0.4 || _g.y > h.waterY - 0.7 || _g.y < h.groundAt(clamp(_g.x, -h.L / 2 + 0.3, h.L / 2 - 0.3), clamp(_g.z, -h.W / 2 + 0.3, h.W / 2 - 0.3)) + 0.8 || h.solid(_g) < r * 0.8) return false; }
    else { const d = h.solid(_want, _n); if (_n.dot(a.tu) < 0.82 || _want.y < h.groundAt(_want.x, _want.z) + 0.5 || _want.y > h.waterY - 1 || Math.abs(d - a.skin) > 0.5) return false; _want.addScaledVector(_n, a.skin - d); a.tu.lerp(_n, ease(6, dt)).normalize(); _goal.copy(_want).addScaledVector(a.tu, FISH[a.kind].floor * a.len); if (h.solid(_goal) < 0.4 * r || h.solid(_g.addScaledVector(a.tu, 0.1)) < 0) return false; }
    a.foot.copy(_want); return true;
  }
  // Rasping in rows: a strip ahead, a tight turn, the next strip back beside it.
  graze(a, dt, o) {
    const T = this.time, slow = (a.kind === 'oto' ? 0.55 : 0.32) * (this.calm ? 0.6 : 1); o.bend = 0.45 * Math.sin(T * 2.6 + a.seed * 30); o.swing = 0.10; o.beat = 1.1; a.gulp = Math.max(a.gulp, 0.35 + 0.35 * Math.sin(T * 9)); if (a.wait > 0) return;
    if (a.turnBy > 0) { const s = Math.min(a.turnBy, dt * slow / (0.30 * a.len)); a.turnBy -= s; a.tf.applyAxisAngle(a.tu, s * a.sideways); if (a.on !== 'leaf' && !this.creep(a, slow * 0.9, dt)) a.blocked += dt; if (a.turnBy <= 0) { a.sideways *= -1; a.row = 1.6 + a.rand() * 3.2; a.rows++; a.wait = a.rand() < 0.3 ? 0.5 + a.rand() * 1.5 : 0; } }
    else { a.row -= slow * dt; if (a.on !== 'leaf' && !this.creep(a, slow, dt)) a.row = 0; if (a.row <= 0) a.turnBy = Math.PI * (0.9 + 0.2 * a.rand()); }
    if ((a.timer < 0 && a.rows > 1) || a.rows > (a.hungry > 0.5 ? 2 : 3 + 4 * (1 - a.n.lively)) || a.blocked > 2.5) { a.blocked = 0; this.move(a); }
  }
  // Hidden by day, out in the evening; comes to food slowly and drives the others away from it. True = it has left its seat.
  ancistrus(a, dt, o) {
    this.meal = Math.max(0, (this.meal || 0) - dt); if (this.crumbs.list.length) this.meal = 45; const night = this.evening, c = this.crumbs.nearest(a.pos, false, 60, null) || (this.meal > 0 && !this.crumbs.list.length ? { p: this.h.soil(this.h.food.x, this.h.food.z, _aim, null) || _aim, nib: 0 } : null);
    if (a.job !== 'food') {
      o.spread = night ? 0.7 : 0.25; if (!c) a.come = 3 + a.rand() * 4; else if ((a.come -= dt) < 0 && a.fed < 40) { a.job = 'food'; a.wait = 0; }
      if (!c) a.fed = 0; if (night !== a.wasNight) { a.wasNight = night; a.leave = 0.1 + a.rand() * 4; } if (a.leave > 0 && (a.leave -= dt) <= 0) { this.move(a); return true; } return false;
    }
    a.fed += dt; if (!c || a.fed > 40) { a.job = ''; a.come = 99; this.move(a); return true; }
    const d = Math.hypot(c.p.x - a.pos.x, c.p.z - a.pos.z), near = a.len * 0.55; o.swing = 0.2; o.beat = 1.4; o.spread = 0.9;
    for (const q of this.all) if (q !== a && q.mode === 'sit' && q.on === 'soil' && q.pos.distanceTo(a.pos) < a.len * 0.9 + q.len * 0.5) { q.root = 0; this.move(q, 14); } this.colony.shove(a, a.len * 0.75);
    if (d < near + 0.4) { c.nib += dt * 0.7; o.bend = 0.4 * Math.sin(this.time * 3); if (c.nib > 1) { c.eaten = true; a.gulp = 1; } a.tf.copy(c.p).sub(a.foot); }
    else if (a.wait <= 0) { // short scoots towards the food
      a.wait = 0.8 + a.rand() * 1.4; const s = Math.min(1, 5 / Math.max(d, 0.1)), an = Math.atan2(c.p.z - a.pos.z, c.p.x - a.pos.x), back = s === 1 ? near * 0.7 : 0, x = lerp(a.pos.x, c.p.x, s) - Math.cos(an) * back, z = lerp(a.pos.z, c.p.z, s) - Math.sin(an) * back;
      for (let k = 0; k < 14; k++) if (this.soilSeat(a, x + (a.rand() - 0.5) * k * 0.35, z + (a.rand() - 0.5) * k * 0.35, an)) { a.placed = true; this.move(a, 6); return true; }
    } return false;
  }
  airStart(a) { // a dash to the surface for a gulp of air
    const h = this.h, r = this.R(a); for (let k = 0; k < 18; k++) { a.goal.set(a.pos.x + (a.rand() - 0.5) * k, h.waterY - r * 0.7, a.pos.z + (a.rand() - 0.5) * k); h.inside(a.goal.x, a.goal.z, 1.5, a.goal); _goal.copy(a.pos).y += r; if (h.clear(_goal, a.goal, r, this.RS(a))) { this.unseat(a); a.mode = 'swim'; a.air = 'up'; a.trip = 0; return; } }
  }
  airTick(a, dt, o) {
    a.trip += dt; o.spread = 0.3;
    if (a.air === 'up') { const d = this.swim(a, a.goal, 21, dt, 0.8, 8); a.tf.copy(a.goal).sub(a.pos).normalize(); if (a.tf.y > 0.94) { a.tf.x += a.fwd.x * 0.35; a.tf.z += a.fwd.z * 0.35; a.tf.normalize(); } if (d < 0.5 || a.trip > 3) { a.air = 'turn'; a.gulp = 1; a.trip = 0; } }
    else { _want.copy(a.fwd).setY(0).multiplyScalar(3); this.stroke(a, dt, 5); if (a.trip > (a.air === 'lost' ? 1.2 : 0.25)) { a.trip = 0; a.air = 'lost'; this.move(a, 14); } }
  }

  /* betta: slow and curious; visits shrimp, shows off at the glass */
  betta(a, dt, o) {
    const h = this.h, T = this.time, r = a.rand, c = !this.dark && a.bites < 4 ? this.crumbs.nearest(a.pos, true, 11, a) : null; o.spread = 0.55 + 0.25 * Math.sin(T * 0.4 + a.seed * 9); a.wait -= dt; if (!this.crumbs.list.length) a.bites = 0;
    if (c) { c.by = a; this.swim(a, c.p, 8, dt, 0.2, 5); a.tf.copy(c.p).sub(a.pos).normalize(); if (a.pos.distanceTo(c.p) < a.len * 0.52) { c.eaten = true; a.gulp = 1; a.bites++; } return; }
    if (!a.job || a.timer < 0) {
      const k = r() * (1.35 - 0.7 * a.n.bold); a.nav = null; a.shown = 0; a.wait = 0; a.job = ''; if (this.mealSoon && a.hungry > 0.25 && a.airT > 0) { a.job = 'wait'; a.timer = 5 + r() * 4; a.goal.set(h.food.x + (r() - 0.5) * 4, h.waterY - this.R(a) - 1.6, h.food.z + (r() - 0.5) * 3); h.inside(a.goal.x, a.goal.z, 2.5, a.goal); }
      else
      if (a.airT < 0) { a.airT = 50 + r() * 60; a.job = 'air'; a.goal.set(a.pos.x + (r() - 0.5) * 8, h.waterY - this.R(a) * 0.7, a.pos.z + (r() - 0.5) * 6); h.inside(a.goal.x, a.goal.z, 2.5, a.goal); a.timer = 7; }
      else if (k < 0.42) { let best = null, bs = 0; for (const s of this.colony.all) if (!s.prey && s.mode !== 'race' && s.len > 0.9 && h.leafy(s.mid) > this.RS(a)) { const v = (0.3 + r()) / (4 + s.mid.distanceTo(a.pos)); if (v > bs) { bs = v; best = s; } } a.watching = best; if (best) { a.job = 'visit'; a.timer = 9 + r() * 5; } }
      else if (k < 0.60 && !this.dark) { a.job = 'show'; a.timer = 13; a.goal.set((r() - 0.5) * h.L * 0.6, lerp(h.groundAt(0, 0) + 5, h.waterY - 5, r()), h.W / 2 - a.len * 0.55 - 0.5); }
      if (!a.job) { a.job = 'patrol'; a.timer = 9 + r() * 6; if (!h.openPoint(a.pos, this.R(a), a.goal, (p) => 0.3 + r() + (p.distanceTo(a.pos) > 9 ? 0.7 : 0) + (p.z > 0 ? 0.4 : 0) - (p.y > h.waterY - 4 ? 0.2 : 0), 22, this.RS(a) + 0.2) && !h.openPoint(a.pos, this.R(a), a.goal, (p) => 1 + r() + Math.min(2, h.leafy(p)), 22)) a.goal.copy(a.pos); }
    }
    if (a.job === 'visit' && a.push > 0.85) { a.job = ''; a.timer = 0; a.watching = null; return; } // the shrimp sits in a thicket: not worth it
    const calmly = (a === this.focus ? 0.7 : 1) * (this.dark ? 0.5 : 1), s = a.watching; let face = null;
    if (a.job === 'visit' && s && this.colony.map.get(s.id) === s) { a.goal.copy(a.pos).sub(s.mid).setY((a.pos.y - s.mid.y) * 0.4 + 0.5); if (a.goal.lengthSq() < 0.1) a.goal.set(0, 1, 1); a.goal.setLength(a.len * 0.62 + s.len * 0.35 + 0.5).add(s.mid); h.inside(a.goal.x, a.goal.z, this.R(a) + 0.4, a.goal); h.offLeaves(a.goal, this.RS(a) + 0.1); if (this.swim(a, a.goal, 3.6 * calmly, dt, 2.5, 1.8) < 2.5) { face = s.mid; a.shown += dt; if (a.shown > 3.5) a.timer = Math.min(a.timer, 0.3); } }
    else if (a.job === 'show') { if (this.swim(a, a.goal, 4 * calmly, dt, 3, 1.8) < 1.5) { a.shown += dt; o.flare = 1; o.spread = 1; o.swing = 0.28; o.beat = 1.5; a.tf.set(Math.sin(a.shown * 0.55 + a.seed * 6) > 0 ? 1 : -1, 0.05, 0.75 + 0.3 * Math.sin(a.shown * 1.7)).normalize(); if (a.shown > 5) a.timer = 0; } }
    else { if (this.swim(a, a.goal, (a.job === 'air' ? 6 : a.L.cruise) * calmly, dt, 3, 1.6) < 1) { if (a.job === 'air') { a.gulp = 1; a.timer = 0; } else if (a.wait < -1) a.wait = 1 + r() * 3; else if (a.wait < 0) a.timer = 0; } else a.wait = -2; }
    if (face) a.tf.copy(face).sub(a.pos).normalize(); else if (a.vel.length() < 0.7 && a.job !== 'show') a.tf.set(a.fwd.x, 0.10, a.fwd.z).normalize();
  }

  /* hunting */
  lookForPrey(a) {
    const range = { neon: 6, cory: 3.5, ancistrus: 3, betta: 10 }[a.kind] || 0; a.huntT = ({ neon: 14, cory: 50, ancistrus: 60, betta: 16 }[a.kind] || 999) * (0.7 + 1.2 * a.rand()); if (!range || (a.mode !== 'swim' && a.mode !== 'sit') || a.air || (a.kind === 'ancistrus' && a.job)) return;
    for (const s of this.colony.all) if (s.len < 0.85 && !s.prey && !s.watched && s.state === 'ok' && s.mid.distanceTo(a.pos) < range && (s.spot?.kind !== 'moss' || a.rand() < 0.25) && this.h.clear(a.pos, s.mid, this.R(a) * 0.7)) { a.hunt = { prey: s, real: false, phase: 'stalk', t: 0, tries: 0, hold: 0, at: new THREE.Vector3() }; s.watched = a; this.unseat(a); a.mode = 'swim'; return; }
  }
  endHunt(a, go = true) { a.hunt.prey.watched = null; a.hunt = null; a.air = ''; if (!go) return; if (a.kind === 'neon' || a.kind === 'betta') { a.mode = 'swim'; a.job = ''; a.nav = null; } else this.move(a); }
  huntTick(a, dt, o) { // approach, stop, stare, snap
    const H = a.hunt, s = H.prey, P = s.mid, d = a.pos.distanceTo(P); H.t += dt; o.spread = 0.8; if (!H.real && (this.colony.map.get(s.id) !== s || s.prey)) { this.endHunt(a); return; }
    if (H.phase === 'stalk') {
      a.goal.copy(a.pos).sub(P); if (a.goal.lengthSq() < 0.1) a.goal.set(0, 1, 1); if (a.goal.y < 0) a.goal.y *= 0.3; a.goal.setLength(a.len * 0.5 + 1.2).add(P); a.goal.y = Math.max(a.goal.y, this.h.groundAt(a.goal.x, a.goal.z) + this.R(a) + 0.1); this.swim(a, a.goal, H.real ? (d > 5 ? 9 : 5) : 4, dt, 1.2, 3.5);
      if (d < a.len * 0.5 + 2.4) { a.tf.copy(P).sub(a.pos).normalize(); this.colony.freeze(s, 2); } if (d < a.len * 0.5 + 1.7 && this.h.clear(a.pos, P, 0.05)) { H.phase = 'stare'; H.t = 0; H.hold = (H.real ? 0.35 : 0.6) + a.rand() * (H.real ? 0.4 : 1.0); }
      else if (H.t > (H.real ? 9 : 7)) { if (!H.real) this.endHunt(a); else { H.t = 0; if (++H.tries > 2) { this.colony.gone(s); this.endHunt(a); } else this.colony.lure(s, a, true); } }
    } else if (H.phase === 'stare') { _want.set(0, 0, 0); this.stroke(a, dt, 6); a.tf.copy(P).sub(a.pos).normalize(); o.swing = 0.10; o.beat = 2.2; if (H.t > H.hold) { H.phase = 'snap'; H.t = 0; H.at.copy(P); if (!H.real || (H.tries === 0 && s.rand() < 0.35)) this.colony.jump(s, a.pos); } }
    else if (H.phase === 'snap') {
      const target = H.real ? P : H.at, near = a.len * 0.48; _want.copy(target).sub(a.pos); const q = _want.length(); _want.multiplyScalar((q < near ? 0.05 : 1) * a.L.dash / Math.max(q, 0.05)); this.h.glide(a.pos, a.vel, _want, a.w * a.len * 0.8, 16, dt, a.sideways, a.w * a.len); a.tf.copy(target).sub(a.pos).normalize(); a.gulp = 1; o.swing = 0.9; o.beat = 7;
      if (q < near + 0.12 || _e.copy(a.pos).addScaledVector(a.fwd, a.len * 0.47).distanceTo(target) < 0.42) { if (H.real) this.colony.gone(s); H.phase = 'after'; H.t = 0; } else if (H.t > 0.7) { H.t = 0; if (H.real && ++H.tries < 5) H.phase = 'stalk'; else { if (H.real) this.colony.gone(s); H.phase = 'after'; } }
    } else { _want.copy(a.fwd).setY(0.1).multiplyScalar(H.real ? 5 : 1.5); this.stroke(a, dt, 5); a.gulp = H.real ? 0.5 + 0.5 * Math.sin(H.t * 18) : 0; if (H.t > (H.real ? 0.9 : 0.5)) this.endHunt(a); }
  }

  /* drawing */
  draw(shadows, view) {
    const n = this.all.length + this.remains.length; for (const k in this.batches) this.batches[k].begin(n);
    for (let i = 0; i < n; i++) {
      const a = i < this.all.length ? this.all[i] : this.remains[i - this.all.length]; if (!view.sees(a.pos, a.len)) continue;
      const b = this.batch(a.kind, a !== this.focus && view.pixels(a.pos, a.len) < 130); if (!b.n) b.begin(n);
      b.matrix(a.pos, a.fwd, a.draw, a.len); b.set(0, a.seed, a.hungry, a.pale, a.flare); b.set(1, a.phase, a.swing, a.bend, a.spread); b.set(2, a.gulp, Math.min(1, a.blink), 0, 0); b.n++;
      if ((a.mode === 'sit' && a.on !== 'glass') || a.mode === 'sink') { _e.copy(a.pos).addScaledVector(a.tu, -FISH[a.kind].floor * a.len * (a.mode === 'sit' ? 1 : 0.7)); shadows.add(_e, a.fwd, a.tu, a.len, 0.4, 0.6); }
      else if (a.up.y > 0.5) { const g = this.h.groundAt(a.pos.x, a.pos.z), up = a.pos.y - g; if (up < 5) { _e.set(a.pos.x, g + this.h.rough, a.pos.z); shadows.add(_e, a.fwd, UP, a.len * (1 + up * 0.12), 0.45, 0.42 * (1 - up / 5)); } }
    }
    for (const k in this.batches) this.batches[k].end();
  }
  dispose() { for (const k in this.batches) this.batches[k].dispose(); this.material.dispose(); }
}

/* ------------------------------------------------- who parts the leaves */
// scene.js bends stems and leaves away from up to 24 points: x, y, z, radius (0 = empty). The last one belongs to the siphon.
// A place stays with one animal; when it is needed elsewhere its radius fades out first, so that no leaf ever snaps back.
class LeafPushers {
  constructor(out, most = 23) { this.out = out || null; this.slots = Array.from({ length: out ? Math.min(most, (out.length >> 2) - 1) : 0 }, () => ({ a: null, part: 0, r: 0, keep: false })); this.wish = []; this.t = 0; this.at = new THREE.Vector3(); this.byScore = (p, q) => q.score - p.score; this.pool = []; }
  // Where a part of an animal is: 0 the middle, 1 the head, -1 the tail. Shrimp keep the middle of the body in `mid`.
  place(a, part, out) { return out.copy(a.mid || a.pos).addScaledVector(a.f0 || a.fwd, part * 0.27 * a.len); }
  tick(dt, fish, shrimp, habitat, eye) {
    if (!this.out) return; this.t -= dt;
    if (this.t < 0) { // five times a second: who needs a place most? Those next to leaves, fish before large swimming shrimp
      this.t = 0.2; const w = this.wish; let n = 0;
      const ask = (a, part, base) => { const o = (this.pool[n] ||= { a: null, part: 0, score: 0 }); this.place(a, part, this.at); o.a = a; o.part = part; o.score = base - Math.min(5, Math.max(0, habitat.leafy(this.at))) - (eye ? eye.position.distanceTo(this.at) * 0.02 : 0); w[n++] = o; };
      for (const a of fish) { const rest = a.mode === 'sit' ? 1.5 : 0; ask(a, 1, 8 - rest); ask(a, -1, 7.8 - rest); } // head and tail: together they cover the whole body
      for (const a of shrimp) if (a.len > 1.2 && WET.has(a.mode)) ask(a, 0, 6);
      w.length = n; for (const o of w) for (const s of this.slots) if (s.a === o.a && s.part === o.part) { o.score += 1.5; break; }
      w.sort(this.byScore); if (w.length > this.slots.length) w.length = this.slots.length;
      for (const s of this.slots) s.keep = s.a !== null && w.some((o) => o.a === s.a && o.part === s.part);
      for (const o of w) if (!this.slots.some((s) => s.a === o.a && s.part === o.part)) { const s = this.slots.find((q) => q.a === null); if (!s) break; s.a = o.a; s.part = o.part; s.r = 0; s.keep = true; }
    }
    this.slots.forEach((s, i) => {
      const o = i * 4; if (!s.a) { this.out[o + 3] = 0; return; } const girth = (s.a.w || 0.085) * s.a.len, to = s.keep ? girth + 0.32 : 0; s.r += (to - s.r) * ease(s.keep ? 4 : 4.5, dt);
      if (!s.keep && s.r < 0.03) { s.a = null; this.out[o + 3] = 0; return; } this.place(s.a, s.part, this.at); this.out[o] = this.at.x; this.out[o + 1] = this.at.y; this.out[o + 2] = this.at.z; this.out[o + 3] = s.r;
    });
  }
  dispose() { if (this.out) this.out.fill(0, 0, this.slots.length * 4); }
}

/* =================================================================== CAT */
// Vasya: an elderly seal-point Thai with a plush coat: black wedge from the nose to the forehead, dark eye patches, pale temples and
// cheeks, white ruff, brown back, almost black bushy tail. He is modelled as a smooth union of ellipsoids and
// tapered capsules (a distance field), meshed once per pose, then drawn as a stack of thin fur shells.
// Cat space: +Z is where the body faces, +Y up, floor at y = 0, units cm.

// --- distance field -------------------------------------------------------
const ell = (c, r, tint, k = 1.6, rot = null) => ({ c, r, tint, k, rot, ell: true });
const cap = (a, b, ra, rb, tint, k = 1.4, tint2 = tint) => ({ a, b, ra, rb, tint, tint2, k });
const both = (f) => [f(1), f(-1)];

function primDistance(p, x, y, z) {
  if (p.ell) {
    let dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
    if (p.m) { const m = p.m, a = dx, b = dy, c = dz; dx = m[0] * a + m[1] * b + m[2] * c; dy = m[3] * a + m[4] * b + m[5] * c; dz = m[6] * a + m[7] * b + m[8] * c; }
    const ax = dx / p.r[0], ay = dy / p.r[1], az = dz / p.r[2], k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = ax / p.r[0], by = ay / p.r[1], bz = az / p.r[2], k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    return k1 < 1e-9 ? -Math.min(p.r[0], p.r[1], p.r[2]) : k0 * (k0 - 1) / k1;
  }
  const bx = p.b[0] - p.a[0], by = p.b[1] - p.a[1], bz = p.b[2] - p.a[2], px = x - p.a[0], py = y - p.a[1], pz = z - p.a[2];
  const h = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1); p.h = h;
  return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - lerp(p.ra, p.rb, h);
}
function prepare(list) {
  for (const p of list) if (p.rot) { // inverse rotation (Euler XYZ) as a flat 3×3
    const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.rot)).transpose().elements; p.m = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  }
  return list;
}
// Smooth union; with `out` also blends the coat tint (0 cream .. 1 seal).
function field(list, x, y, z, out) {
  let d = 1e3, wt = 0, ws = 0;
  for (const p of list) {
    const q = primDistance(p, x, y, z);
    if (p.cut) { const h = clamp(0.5 - 0.5 * (d + q) / p.k, 0, 1); d = lerp(d, -q, h) + p.k * h * (1 - h); continue; }
    const h = clamp(0.5 + 0.5 * (d - q) / p.k, 0, 1); d = lerp(d, q, h) - p.k * h * (1 - h);
    if (out) { const w = Math.exp(-Math.max(-1.5, q) * 1.5); ws += w * (p.ell ? p.tint : lerp(p.tint, p.tint2, p.h)); wt += w; }
  }
  if (out) out.tint = wt > 0 ? ws / wt : 0;
  return d;
}

// Naive surface nets over a box; only cells near the surface are evaluated.
function meshField(list, lo, hi, cell) {
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const g = new Float32Array(nx * ny * nz).fill(9), id = (i, j, k) => (k * ny + j) * nx + i, B = 4, at = (i, j, k) => field(list, lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = at(i + B / 2, j + B / 2, k + B / 2);
    if (Math.abs(c) > B * cell * 1.9) { if (c < 0) for (let kk = k; kk < Math.min(nz, k + B); kk++) for (let jj = j; jj < Math.min(ny, j + B); jj++) for (let ii = i; ii < Math.min(nx, i + B); ii++) g[id(ii, jj, kk)] = -9; continue; }
    for (let kk = k; kk < Math.min(nz, k + B); kk++) for (let jj = j; jj < Math.min(ny, j + B); jj++) for (let ii = i; ii < Math.min(nx, i + B); ii++) g[id(ii, jj, kk)] = at(ii, jj, kk);
  }
  const cellV = new Int32Array(nx * ny * nz).fill(-1), P = [], I = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = []; let m = 0; for (let q = 0; q < 8; q++) { v[q] = g[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; if (v[q] < 0) m |= 1 << q; }
    if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of E) if ((v[a] < 0) !== (v[b] < 0)) { const t = v[a] / (v[a] - v[b]); sx += lerp(a & 1, b & 1, t); sy += lerp((a >> 1) & 1, (b >> 1) & 1, t); sz += lerp(a >> 2, b >> 2, t); n++; }
    cellV[id(i, j, k)] = P.length / 3; P.push(lo[0] + (i + sx / n) * cell, lo[1] + (j + sy / n) * cell, lo[2] + (k + sz / n) * cell);
  }
  const quad = (a, b, c, d, f) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (f) I.push(a, b, c, a, c, d); else I.push(a, c, b, a, d, c); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = g[id(i, j, k)] < 0;
    if (s !== (g[id(i + 1, j, k)] < 0)) quad(cellV[id(i, j - 1, k - 1)], cellV[id(i, j, k - 1)], cellV[id(i, j, k)], cellV[id(i, j - 1, k)], s);
    if (s !== (g[id(i, j + 1, k)] < 0)) quad(cellV[id(i - 1, j, k - 1)], cellV[id(i - 1, j, k)], cellV[id(i, j, k)], cellV[id(i, j, k - 1)], s);
    if (s !== (g[id(i, j, k + 1)] < 0)) quad(cellV[id(i - 1, j - 1, k)], cellV[id(i, j - 1, k)], cellV[id(i, j, k)], cellV[id(i - 1, j, k)], s);
  }
  return { P, I };
}

// --- anatomy --------------------------------------------------------------
// The head is modelled once around its own centre, looking along +Z; every pose places and turns it.
const HEAD = prepare([
  ell([0, 0.55, -0.8], [4.45, 3.85, 4.4], 0.10, 1.2),                                  // skull
  ell([0, -0.85, 2.0], [3.70, 2.80, 3.05], 0.55, 1.6),                                 // face
  ...both((s) => ell([s * 2.75, -1.15, 1.0], [1.85, 2.0, 2.4], 0.45, 1.4)),            // full cheeks
  cap([0, 1.0, 3.2], [0, -0.75, 5.05], 1.45, 0.98, 0.85, 1.4, 1),                      // bridge of the nose
  ell([0, -1.80, 4.25], [1.85, 1.22, 1.65], 1, 1.1),                                   // muzzle
  ...both((s) => ell([s * 0.90, -1.74, 4.98], [1.06, 0.88, 0.95], 1, 0.35)),           // whisker pads
  ell([0, -2.75, 4.35], [1.00, 0.68, 1.05], 0.95, 0.45),                               // chin
  ...both((s) => ell([s * 1.85, 1.62, 2.8], [1.45, 0.75, 1.0], 0.45, 1.1)),            // brow
  ...both((s) => ({ ...ell([s * 2.08, 0.26, 4.50], [1.32, 0.98, 0.95], 1, 0.9), cut: true })), // eye sockets
]);
const EYE_AT = [1.93, 0.26, 3.36], EYE_R = 1.42;

const TAIL_R = (t) => lerp(1.55, 0.85, Math.pow(t, 0.8)) * (1 - 0.65 * smooth(0.93, 1, t));

// The loaf: paws tucked under the chest, a long level back from the croup to the withers, the neck rising from the shoulders to the head.
const LOAF = (nape) => [
  ell([0, 6.5, -10.2], [6.1, 6.4, 6.4], 0.46, 2.4),                                      // croup
  cap([0, 7.7, -8.0], [0, 7.6, 1.4], 6.5, 5.5, 0.38, 3.0, 0.26),                        // loins, ribs, withers
  ell([0, 5.0, -3.6], [7.0, 5.1, 9.6], 0.34, 2.6),                                      // belly spread on the floor
  ...both((s) => ell([s * 4.9, 5.0, -7.6], [2.9, 4.9, 6.0], 0.42, 1.8, [0.14, 0, 0])),  // thighs
  ...both((s) => ell([s * 3.9, 6.4, 3.0], [2.7, 5.2, 4.3], 0.20, 2.0)),                 // shoulders
  ...both((s) => ell([s * 4.3, 2.2, 5.4], [2.0, 2.1, 4.4], 0.34, 1.4)),                 // folded forearms
  ell([0, 5.6, 6.4], [4.7, 5.0, 4.3], 0.0, 2.2),                                        // white chest
  cap([0, 8.2, 2.2], nape, 5.0, 3.85, 0.25, 2.8, 0.22),                                 // neck
  ...both((s) => cap([s * 3.8, 1.0, 8.0], [s * 0.7, 0.95, 11.2], 1.10, 1.05, 1.0, 0.45, 1)), // a dark edge of the tucked paws
];
const POSES = {
  // sitting next to the glass, upright: one long line from the root of the tail over the loins and the withers up to the back of the
  // head, a free neck, a narrow chest and straight front legs. Lengths of a small 3.3 kg cat, 35 cm to the tips of the ears.
  near: {
    head: { p: [0, 29.2, 4.0], yaw: 0, pitch: 0.10 },
    body: [
      ell([0, 6.3, -8.8], [6.3, 6.3, 6.0], 0.46, 2.2),                                       // croup
      ...both((s) => ell([s * 4.7, 5.9, -4.6], [2.7, 5.5, 6.2], 0.40, 1.5, [0.20, 0, s * 0.10])), // thighs
      ...both((s) => cap([s * 5.0, 1.3, -3.6], [s * 4.8, 1.05, 3.0], 1.35, 1.20, 0.6, 1.0, 1.0)), // hind feet
      cap([0, 8.4, -8.4], [0, 14.6, -5.5], 6.0, 5.2, 0.42, 3.0, 0.33),                       // loins
      cap([0, 13.6, -5.0], [0, 18.6, -2.0], 5.2, 4.5, 0.33, 3.0, 0.27),                      // ribs up to the withers
      ell([0, 13.4, -0.4], [4.3, 6.2, 4.4], 0.10, 2.2, [-0.18, 0, 0]),                       // keel of the chest
      ...both((s) => ell([s * 3.2, 13.6, -0.2], [2.0, 5.0, 3.1], 0.20, 2.0, [-0.24, 0, s * 0.12])), // shoulder blades
      ...both((s) => cap([s * 2.7, 10.6, 1.0], [s * 2.2, 2.4, 3.9], 1.75, 1.20, 0.14, 1.3, 0.95)), // front legs
      ...both((s) => ell([s * 2.2, 1.15, 5.0], [1.45, 1.15, 2.0], 1.0, 0.7)),
      cap([0, 18.0, -1.5], [0, 28.5, 1.75], 4.6, 3.8, 0.26, 3.2, 0.22),                      // neck
      ell([0, 19.4, 2.4], [4.3, 5.4, 3.5], 0.0, 2.6),                                        // plush white front, below the chin
    ],
    box: [[-9.6, -0.6, -17], [9.6, 32.4, 10]],
    root: [1.0, 3.6, -14.2], tail: [[-0.6, 4.4, -12.4], [3.6, 2.5, -16.2], [9.2, 2.1, -13.6], [10.8, 2.0, -7.2], [10.0, 2.0, -0.6], [7.4, 2.05, 4.6], [4.6, 2.3, 7.8]],
  },
  // a loaf on the lid behind the lamp, face to the room, tail hanging over the side pane
  lid: {
    head: { p: [-1.6, 16.0, 8.8], yaw: -1.12, pitch: 0.16, roll: 0.05 }, body: LOAF([0.2, 15.2, 7.8]), box: [[-11.2, -0.6, -18.4], [11.2, 21.4, 14]],
    root: [0, 3.8, -14.4], tail: [[0, 3.8, -14.0], [-0.8, 3.0, -17.4], [-1.6, 1.4, -20.6], [-2.1, -2.8, -22.6], [-2.2, -8.0, -23.0], [-2.0, -12.6, -22.6], [-1.2, -15.8, -21.2]],
  },
  // the same loaf dozing beside the tank, chin on the ruff, tail along the flank
  sleep: {
    head: { p: [0, 11.6, 11.0], yaw: 0.10, pitch: 0.26, roll: -0.05 }, body: LOAF([0, 11.2, 8.6]), box: [[-11.2, -0.6, -18.4], [11.2, 17.6, 15.2]],
    root: [2.4, 3.0, -14.4], tail: [[1.5, 3.0, -14.2], [6.4, 2.0, -15.2], [10.4, 1.9, -11.0], [11.4, 1.9, -4.6], [11.2, 1.9, 2.0], [9.8, 2.0, 7.6], [7.2, 2.6, 11.0]],
  },
};

// --- mesh with fur data ---------------------------------------------------
// aFur: tint (0 cream .. 1 seal), hair length cm, occlusion, part (0 body, 1 head, 2/3 ears, 4 tail)
// aComb: the way the hair lies (tangent, unit length); for the tail its x carries the position along the tail.
class FurMesh {
  constructor() { this.p = []; this.n = []; this.f = []; this.c = []; this.r = []; this.i = []; }
  add(x, y, z, nx, ny, nz, tint, len, ao, part, cx, cy, cz, rx = x, ry = y, rz = z) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.f.push(tint, len, ao, part); this.c.push(cx, cy, cz); this.r.push(rx, ry, rz); return this.p.length / 3 - 1;
  }
  field(list, lo, hi, cell, part, floor, look, shade = null, puff = null) {
    const m = meshField(list, lo, hi, cell), base = this.p.length / 3, e = 0.08, o = {};
    for (let q = 0; q < m.P.length; q += 3) {
      let x = m.P[q], y = m.P[q + 1], z = m.P[q + 2], nx, ny, nz;
      for (let it = 0; it < 3; it++) { // slide onto the exact surface
        const d = field(list, x, y, z); nx = field(list, x + e, y, z) - field(list, x - e, y, z); ny = field(list, x, y + e, z) - field(list, x, y - e, z); nz = field(list, x, y, z + e) - field(list, x, y, z - e);
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; if (it < 2) { x -= nx * d; y -= ny * d; z -= nz * d; }
      }
      field(list, x, y, z, o);
      let ao = 1; for (const s of [1.2, 2.6, 5]) ao -= 0.30 * clamp((s - Math.min(field(list, x + nx * s, y + ny * s, z + nz * s), floor === null ? 99 : y + ny * s - floor + 0.4, shade ? field(shade, x + nx * s, y + ny * s, z + nz * s) : 99)) / s, 0, 1);
      const [tint, len, cx, cy, cz] = look(x, y, z, nx, ny, nz, o.tint);
      const dt = cx * nx + cy * ny + cz * nz, tx = cx - nx * dt, ty = cy - ny * dt, tz = cz - nz * dt, l = Math.hypot(tx, ty, tz) || 1;
      if (puff) { const d = puff(x, y, z, tint); x += nx * d; y += ny * d; z += nz * d; }
      this.add(x, y, z, nx, ny, nz, tint, len, clamp(ao, 0.12, 1), part, tx / l, ty / l, tz / l);
    }
    for (const q of m.I) this.i.push(q + base);
  }
  build(layers) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aFur', new THREE.Float32BufferAttribute(this.f, 4)); g.setAttribute('aComb', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('aRest', new THREE.Float32BufferAttribute(this.r, 3));
    g.setIndex(this.i);
    const layer = new Float32Array(layers); for (let i = 0; i < layers; i++) layer[i] = i / Math.max(1, layers - 1);
    g.setAttribute('aLayer', new THREE.InstancedBufferAttribute(layer, 1));
    return g;
  }
}

function addEars(m) {
  // An ear is a curved triangular cup: the outside is short dark fur, the inside bare skin with pale hairs at the rim.
  const rows = 8, cols = 9;
  for (const s of [1, -1]) {
    const part = s > 0 ? 2 : 3, A = new THREE.Vector3(s * 1.70, 3.35, 0.80), B = new THREE.Vector3(s * 4.62, 0.15, -0.05), tip = new THREE.Vector3(s * 6.35, 6.05, 0.30);
    const back = new THREE.Vector3(s * 0.45, 0.25, -1).normalize(), P = (u, v, inner) => {
      const w = Math.pow(1 - Math.pow(v, 1.18), 0.78 + 0.10 * u), c = new THREE.Vector3().lerpVectors(A, B, 0.5 + 0.5 * u), mid = new THREE.Vector3().lerpVectors(A, B, 0.5);
      const line = mid.clone().lerp(tip, v), p = line.add(c.sub(mid).multiplyScalar(w * (1 + 0.16 * Math.sin(v * Math.PI))));
      const deep = 1.35 * (1 - u * u) * Math.pow(1 - v, 0.55) * (0.75 + 0.35 * (1 - v)); // cup depth
      return p.addScaledVector(back, deep - (inner ? 0.05 : 0));
    };
    for (const inner of [false, true]) {
      const base = m.p.length / 3, g = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) g.push(P(c / (cols - 1) * 2 - 1, Math.min(0.995, 1 - Math.pow(1 - r / (rows - 1), 1.35)), inner));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const p = g[r * cols + c], px = g[r * cols + Math.min(cols - 1, c + 1)].clone().sub(g[r * cols + Math.max(0, c - 1)]), py = g[Math.min(rows - 1, r + 1) * cols + c].clone().sub(g[Math.max(0, r - 1) * cols + c]);
        const n = px.cross(py).normalize(); if ((n.dot(back) > 0) === inner) n.negate();
        const u = c / (cols - 1) * 2 - 1, v = r / (rows - 1), rim = smooth(0.62, 0.98, Math.abs(u));
        m.add(p.x, p.y, p.z, n.x, n.y, n.z, inner ? 2 + rim * 0.9 : lerp(0.90, 1, smooth(0.0, 0.25, v)), inner ? 0.06 + 0.60 * rim * (1 - v) : (0.16 + 0.22 * (1 - v)) * (1 - 0.75 * rim), inner ? 0.45 + 0.4 * rim + 0.15 * v : 0.95, part, 0, 1, 0);
      }
      for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c, q = [a, a + 1, a + cols + 1, a + cols], P3 = (i) => new THREE.Vector3().fromArray(m.p, i * 3);
        const o = P3(q[0]), f = P3(q[1]).sub(o).cross(P3(q[2]).sub(o)).dot(new THREE.Vector3().fromArray(m.n, a * 3)) > 0;
        if (f) m.i.push(q[0], q[1], q[2], q[0], q[2], q[3]); else m.i.push(q[0], q[2], q[1], q[0], q[3], q[2]);
      }
    }
  }
}

const FACE_LOOK = (x, y, z) => {
  const muzzle = smooth(2.5, 5.0, z), cheek = smooth(2.2, 4.2, Math.abs(x)) * smooth(1.2, -2.0, y);
  return [0.5, lerp(0.85, 0.14, muzzle) + 0.35 * smooth(-1, -4, z) + 0.75 * cheek + 0.6 * smooth(-1.6, -3.4, y) * smooth(4.2, 2.2, z), x * 0.8, y + 0.6 - 1.4 * cheek, -2.4 - muzzle + 0.4 * z];
};

function buildCat(poseName, layers, fine) {
  const pose = POSES[poseName], m = new FurMesh(); prepare(pose.body);
  const sit = poseName === 'near';
  const axis = (y) => lerp(-6.4, 1.6, clamp((y - 8.5) / 18, 0, 1));   // middle line of the sitting body: white in front of it, brown behind
  const loaf = !sit, lump = (x, y, z) => Math.sin(x * 1.9 + z * 0.8) * Math.sin(y * 1.6 - z * 1.1) * Math.sin(z * 1.5 + x * 0.6);
  m.field(pose.body, pose.box[0], pose.box[1], fine ? 1.20 : 1.55, 0, 0, (x, y, z, nx, ny, nz, tint) => {
    const front = loaf ? smooth(-0.5, 10.5, z + 3.0 * nz + 2.4 * lump(x * 0.6, y * 0.7, z * 0.4)) * smooth(-1.1, 0.45, nz) * smooth(0.85, 0.15, ny - 0.5 * nz) : smooth(-0.75, 0.60, nz + 0.12 * (z - axis(y)) + 0.35 * lump(x * 0.7, y * 0.8, z * 0.7)) * smooth(9.4, 12.8, y + 0.9 * lump(x * 0.8, y * 0.3, z)) * smooth(-2.2, 3.4, z - axis(y) + 1.0 * lump(z * 0.5, y * 0.9, x * 0.5)), paw = smooth(0.42, 0.85, tint), thigh = (loaf ? smooth(1, -6, z) : smooth(3, -4, z) * smooth(15, 9, y)) * (1 - paw);
    const back = smooth(0.1, 0.9, ny) * (loaf ? smooth(8, -4, z) : 1), t = clamp(lerp(tint + 0.08 * back - (loaf ? 0.12 * smooth(0.1, -0.8, ny) : 0) - (loaf ? 0.10 * smooth(-3, 5, z) : 0), tint * 0.2, front * (1 - paw)), 0, 1);
    const root = Math.hypot(x - pose.root[0], y - pose.root[1], z - pose.root[2]), rump = 0.34 * smooth(6.8, 0.8, root + 0.8 * lump(x, y, z)), scruff = sit ? smooth(17, 23, y) : smooth(11, 15, y);
    const len = lerp(1.05 + 0.75 * front + 0.55 * thigh + 1.3 * thigh * Math.max(0, lump(x, y, z)), 0.25, paw) * (1 - 0.55 * scruff);
    return [Math.min(1, t + rump * (1 - paw)), len, nx * 0.25, sit ? -1 : -0.40 - 0.5 * front, sit ? -0.25 : lerp(-1, 0.25, front)];
  }, prepare([ell(pose.head.p, [3.7, 3.3, 4.0], 0)]), (x, y, z, tint) => (tint > 0.6 ? 0 : 0.26 * lump(x * 0.9, y, z * 0.9) + 0.12 * lump(z * 1.7, x * 1.6, y * 1.5)));
  m.bodyEnd = m.p.length / 3;
  const tuftAt = (x, y, z, n, tint) => {
    if (tint > 0.72 || n.y < -0.75) return null;
    if (sit) {
      const front = smooth(-0.6, 0.4, n.z + 0.12 * (z - axis(y))) * smooth(-1.5, 2.5, z - axis(y)); if (front > 0.25 && y > 11.0 && y < 14.0) return { p: smooth(0.35, 0.75, front) * 1.2, len: 2.7, lift: 0.34, white: true }; // the ragged hem of the white front
      if (front > 0.25 && y >= 14.0) return { p: 0.26, len: 1.5, lift: 0.26 }; if (y > 17) return { p: 0.16, len: 1.1, lift: 0.22 }; if (y < 13 && z < 2 && Math.abs(x) > 4) return { p: 0.22, len: 1.9, lift: 0.35 }; return { p: 0.07, len: 1.5, lift: 0.25 };
    }
    if (z > 3 && y < 4.6 && n.z > -0.2) return { p: 0.75, len: 2.0, lift: 0.22 }; if (z > 3) return { p: 0.30, len: 2.2, lift: 0.28 }; if (z < -1 && y > 5) return { p: 0.24, len: 2.0, lift: 0.40 }; return { p: 0.10, len: 1.6, lift: 0.25 };
  };
  m.field(HEAD, [-6, -5.4, -6.4], [6, 5.6, 7.6], fine ? 0.52 : 0.68, 1, null, FACE_LOOK);
  addEars(m);
  // tail: a tube around t in 0..1, bent in the shader
  const rows = fine ? 24 : 18, cols = 8, base = m.p.length / 3;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const t = 1 - Math.pow(1 - r / (rows - 1), 1.5), a = c / cols * TAU;
    m.add(t, Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), lerp(0.72, 1, smooth(0, 0.22, t)), 1.75 + 0.35 * Math.sin(t * 37 + a * 2), 0.8 + 0.2 * Math.cos(a), 4, t, 0, 0, t * 34, a * 1.6, 0);
  }
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) { const a = base + r * cols + c, b = base + r * cols + (c + 1) % cols; m.i.push(a, b, b + cols, a, b + cols, a + cols); }
  return { fur: m.build(layers), locks: buildLocks(poseName, m, tuftAt, fine) };
}

// Loose locks: single tapered strips that always face the camera. They fray the lower edge of the ruff, the jowls, the thighs
// and above all the outline of the tail. position = root (body) or (t, cos, sin) on the tail; normal = surface;
// aFur: tint, signed half width, occlusion, part; aComb: direction of growth; aRest: along 0..1, length, seed.
function buildLocks(poseName, m, tuftAt, fine) {
  const L = new FurMesh(), r = makeRng(17), steps = 3, d = new THREE.Vector3(), n = new THREE.Vector3();
  const lock = (x, y, z, nx, ny, nz, dx, dy, dz, len, wid, tint, ao, part) => {
    const seed = r(), base = L.p.length / 3;
    for (let k = 0; k <= steps; k++) for (const q of [-1, 1]) L.add(x, y, z, nx, ny, nz, tint, q * wid, ao, part, dx, dy, dz, k / steps, len, seed);
    for (let k = 0; k < steps; k++) { const a = base + k * 2; L.i.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  };
  const count = m.bodyEnd, keep = fine ? 0.82 : 0.42;
  for (let i = 0; i < count; i++) {
    const x = m.p[i * 3], y = m.p[i * 3 + 1], z = m.p[i * 3 + 2]; n.fromArray(m.n, i * 3);
    const w = tuftAt(x, y, z, n, m.f[i * 4]); if (!w || r() > w.p * keep) continue; // chance, length, lift from the surface
    d.fromArray(m.c, i * 3).addScaledVector(n, w.lift).add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.55)).normalize();
    lock(x - n.x * 0.1, y - n.y * 0.1, z - n.z * 0.1, n.x, n.y, n.z, d.x, d.y, d.z, w.len * (0.6 + 0.65 * r()), (0.26 + 0.24 * r()) * (w.white ? 1.7 : 1), clamp((w.white ? 0.05 : m.f[i * 4]) + (r() - 0.5) * 0.05, 0, 1), m.f[i * 4 + 2], 0);
  }
  for (const s of [-1, 1]) for (let i = 0; i < (fine ? 46 : 22); i++) { // jowls: hang from the cheeks over the ruff
    const a = 0.15 + 1.25 * r(), x = s * (1.5 + 3.0 * Math.sin(a)), y = -2.9 + 2.3 * (1 - Math.cos(a)) + 0.5 * r(), z = 2.6 - 3.6 * r() * Math.sin(a);
    lock(x, y, z, s * Math.sin(a), -0.5, 0.35, s * 0.42 * Math.sin(a), -0.85, -0.30 - 0.3 * r(), 1.5 + 1.3 * r(), 0.24 + 0.2 * r(), 0.02 + 0.10 * r(), 0.9, 1);
  }
  const tail = fine ? 400 : 180;
  for (let i = 0; i < tail; i++) { const t = Math.min(0.985, Math.pow(r(), 0.85)), a = r() * TAU; lock(t, Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 0.50 + 0.40 * r(), 0, 0, 2.2 + 1.1 * r(), 0.42 + 0.24 * r(), lerp(0.74, 0.97, smooth(0, 0.22, t)), 0.8 + 0.2 * Math.cos(a), 4); }
  return L.build(1);
}

// Eyes, nose and whiskers: aPart.x = 0 eye, 1 nose, 2 whisker.
function buildCatFace() {
  const b = new Builder();
  for (const s of [1, -1]) b.grid(15, 19, (r, c) => { // a spherical patch; the lids are painted in the shader
    const v = r / 14 * 2 - 1, u = c / 18 * 2 - 1, a = u * 1.05, e = v * 0.95;
    return [Math.sin(a) * Math.cos(e) * EYE_R, Math.sin(e) * EYE_R, Math.cos(a) * Math.cos(e) * EYE_R, u, v, 0, s, 0, 0];
  }, { flip: true });
  b.ellipsoid(0, -0.82, 6.10, 0.66, 0.46, 0.46, 10, 14, [1, 0, 0, 0], (x, y, z, nx, ny, nz) => { const k = clamp((y + 1.3) / 0.8, 0, 1); return [x * lerp(0.35, 1.05, k), y, z - 0.10 * Math.abs(x), nx, ny, nz]; });
  const r = makeRng(5);
  for (const s of [1, -1]) for (let w = 0; w < 13; w++) {
    const brow = w >= 10, row = w % 3, start = b.count, x0 = brow ? s * (1.35 + 0.3 * (w - 10)) : s * (0.95 + 0.28 * (w % 4)), y0 = brow ? 1.75 : -1.55 - 0.28 * row, z0 = brow ? 3.55 : 5.55 - 0.18 * (w % 4);
    const L = brow ? 3.4 + r() : 6.6 + 2.6 * r(), dx = s * (brow ? 0.45 : 0.93), dy = brow ? 0.8 : 0.22 - 0.22 * row + (r() - 0.5) * 0.16, dz = brow ? 0.35 : 0.10 + 0.22 * r();
    for (let k = 0; k <= 9; k++) for (const q of [-1, 1]) { const t = k / 9; b.v(x0 + dx * L * t, y0 + dy * L * t - 0.07 * L * t * t * 1.8, z0 + dz * L * t - 0.10 * L * t * t, dx, dy - 0.25 * t, dz - 0.2 * t, t, q, 2, s, q * 0.036 * (1 - 0.8 * t), t); }
    for (let k = 0; k < 9; k++) { const a = start + k * 2; b.quad(a, a + 1, a + 3, a + 2); b.quad(a, a + 2, a + 3, a + 1); }
  }
  return b.build();
}

// --- shaders --------------------------------------------------------------
const CAT_MOVE = /* glsl */`
uniform float uTime, uBlink, uDim, uBreath;
uniform mat4 uHead;
uniform vec2 uEar;           // rotation of the left and right ear
uniform vec3 uTail[7]; uniform vec3 uTailRef; // a direction the tail never runs along
uniform vec3 uGlow;          // light of the tank falling on the fur
uniform vec3 uGlowFrom;
uniform float uPx;
vec3 tailAt(float t) { // uniform B-spline through the tail points
  float x = clamp(t, 0.0, 0.9999) * 6.0; int i = int(x); float f = x - float(i);
  vec3 a = uTail[max(i - 1, 0)], b = uTail[i], c = uTail[min(i + 1, 6)], d = uTail[min(i + 2, 6)];
  float f2 = f * f, f3 = f2 * f;
  return 0.5 * ((2.0 * b) + (c - a) * f + (2.0 * a - 5.0 * b + 4.0 * c - d) * f2 + (3.0 * b - a - 3.0 * c + d) * f3);
}
`;
const FUR_VERT_PARS = /* glsl */`
attribute vec4 aFur; attribute vec3 aComb; attribute vec3 aRest; attribute float aLayer;
varying vec4 vFur; varying float vLayer; varying vec3 vRest; varying vec3 vRestN; varying vec3 vWorld;
varying vec3 vComb0;
` + CAT_MOVE;
const FUR_VERT = /* glsl */`
vFur = aFur; vLayer = aLayer; vRest = aRest; vRestN = normal;
vec3 cPos = position, cNor = normal, comb = aComb; int part = int(aFur.w + 0.5);
if (part == 4) {
  float t = position.x; vec3 C = tailAt(t), D = normalize(tailAt(min(t + 0.02, 1.0)) - tailAt(max(t - 0.02, 0.0)));
  vec3 s = normalize(cross(D, uTailRef)), u = cross(s, D); cNor = s * position.z + u * position.y;
  float r = mix(1.30, 1.15, t) * sqrt(clamp(1.0 - pow(clamp((t - 0.90) / 0.10, 0.0, 1.0), 2.0), 0.0, 1.0)) * (1.0 + 0.07 * sin(t * 61.0 + position.y * 3.0)); cPos = C + cNor * r; comb = D; vRestN = vec3(0.0, 0.0, 1.0);
}
#ifdef LOCKS
  float v = aRest.x, hang = aRest.y, wide = aFur.y; vec3 T = part == 4 ? normalize(comb * aComb.x + cNor * 0.66) : aComb;
  if (part == 4) comb = T;
  cPos += T * hang * v - cNor * hang * 0.16 * v * v + vec3(0.0, part == 4 ? -0.02 : -0.16, 0.0) * hang * v * v;                 // grows out, then bends over
  vLayer = 0.35 + 0.65 * v; vRest = vec3(sign(wide), v, aRest.z);
#endif
float len = aFur.y, h = aLayer;
#ifndef LOCKS
cPos += cNor * len * h * (1.0 - 0.32 * h) + comb * len * h * h * (part == 4 ? 0.40 : 0.95);   // hairs rise, then lie down
#endif
if (part >= 1 && part <= 3) {
  if (part > 1) { float a = part == 2 ? uEar.x : uEar.y; vec3 o = vec3(part == 2 ? 2.7 : -2.7, 2.4, 0.0); vec2 q = cPos.xz - o.xz; float c = cos(a), s = sin(a); cPos.xz = vec2(c * q.x + s * q.y, -s * q.x + c * q.y) + o.xz; cNor.xz = vec2(c * cNor.x + s * cNor.z, -s * cNor.x + c * cNor.z); }
  cPos = (uHead * vec4(cPos, 1.0)).xyz; cNor = mat3(uHead) * cNor; comb = mat3(uHead) * comb;
}
#ifdef BREATH
  cPos += cNor * uBreath * sin(uTime * 1.35) * smoothstep(0.0, 0.5, 1.0 - abs(aFur.w)) * step(aFur.w, 0.5);
#endif
vComb0 = part == 4 ? vec3(1.0, 0.0, 0.0) : aComb;
#ifdef LOCKS
  { vec3 cam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz, side = cross(comb, normalize(cam - cPos)); cPos += normalize(side + vec3(1e-5)) * wide * (1.0 - 0.35 * v) * smoothstep(-0.25, 0.2, v); }
#endif
`;
const FUR_FRAG_PARS = /* glsl */`
uniform sampler2D uNoise; uniform vec3 uGlow; uniform vec3 uGlowFrom; uniform float uDim; uniform float uLayers;
varying vec4 vFur; varying float vLayer; varying vec3 vRest; varying vec3 vRestN; varying vec3 vComb0;
// Vasya's coat from white (0) over cream (.15) and warm brown (.45) to seal (1), linear colours taken from his photographs
vec3 coat(float t) {
  vec3 c = mix(vec3(0.74, 0.675, 0.625), vec3(0.64, 0.50, 0.335), smoothstep(0.0, 0.16, t));
  c = mix(c, vec3(0.315, 0.205, 0.122), smoothstep(0.14, 0.46, t)); c = mix(c, vec3(0.070, 0.044, 0.031), smoothstep(0.46, 0.78, t)); return mix(c, vec3(0.026, 0.0185, 0.016), smoothstep(0.76, 1.0, t));
}
// The face in head space: a black wedge from the nose up the forehead with a frayed upper edge, dark patches around the eyes,
// dark muzzle, lighter chin; temples, the space below the ears and the cheeks stay cream, the throat is white.
float mask(vec3 p, float fray) {
  float ax = abs(p.x), front = smoothstep(-0.6, 1.8, p.z);
  float w = mix(1.05, 1.95, smoothstep(0.4, 2.8, p.y)) + (fray - 0.5) * 1.1, wedge = smoothstep(w + 0.85, w - 0.55, ax) * smoothstep(4.0, 1.7, p.y + (fray - 0.5) * 2.6) * smoothstep(-2.4, -1.6, p.y);
  wedge *= mix(1.0, 0.80, smoothstep(0.9, 2.6, p.y));
  vec2 e = vec2(ax - 2.25, p.y + 0.22); e = vec2(e.x * 0.95 + e.y * 0.31, -e.x * 0.31 + e.y * 0.95); float eye = smoothstep(1.42, 0.62, length(e / vec2(1.90, 1.45)) + (fray - 0.5) * 0.34);
  float muzzle = smoothstep(2.55, 1.05, ax) * smoothstep(0.2, -0.8, p.y) * smoothstep(2.8, 4.4, p.z) * mix(0.60, 0.97, smoothstep(-2.75, -2.1, p.y));
  float veil = 0.42 * smoothstep(4.9, 2.5, length(vec2(ax * 0.95, p.y + 0.7)) + (fray - 0.5) * 0.8);            // brown haze that joins the patches
  float t = max(max(wedge, eye * 0.90), max(muzzle, veil)) * front;
  t = max(t, mix(0.25, 0.17, smoothstep(-4.0, 0.5, p.z)));                                                    // cream temples, browner nape
  t = max(t, 0.62 * smoothstep(2.1, 0.7, length(vec3(ax - 3.4, p.y - 2.4, p.z + 0.1))));                     // foot of the ears
  float jowl = smoothstep(0.2, -2.6, p.y - 0.12 * p.z + (fray - 0.5) * 1.4) * smoothstep(4.4, 1.6, p.z) * smoothstep(-3.8, -0.6, p.z); return mix(t, 0.0, jowl);
}
`;
const FUR_FRAG = /* glsl */`
{
  // pick the projection that faces the surface; hairs run along the first coordinate
  vec3 an = abs(vRestN), ac = abs(vComb0); vec2 q = an.y > max(an.x, an.z) ? (ac.z > ac.x ? vRest.zx : vRest.xz) : an.x > an.z ? (ac.y > ac.z ? vRest.yz : vRest.zy) : (ac.y > ac.x ? vRest.yx : vRest.xy);
  vec4 hair = texture2D(uNoise, vec2(q.x * 0.050, q.y * 0.170)), tuft = texture2D(uNoise, vec2(q.x * 0.042, q.y * 0.075) + 0.37);
  if (vFur.w > 3.5) hair = texture2D(uNoise, vRest.xy * vec2(0.13, 0.26)); // the brush of the tail stands on end
  float strand = clamp((hair.a * 0.62 + hair.b * 0.38 - 0.5) * (vFur.w > 3.5 ? 1.9 : 1.25) + 0.5, 0.0, 1.0), clump = tuft.a * 0.6 + tuft.r * 0.4, h = vLayer;
  float tint = vFur.x, A = 1.0;
  float need = h * h * 0.80 + h * 0.12;                                          // long hair parts into locks
  A = h < 0.001 ? 1.0 : smoothstep(need - 0.15, need + 0.17, strand * mix(0.72, 0.55, smoothstep(0.8, 1.8, vFur.y)) + clump * mix(0.32, 0.50, smoothstep(0.8, 1.8, vFur.y)));
  A *= 1.0 - 0.55 * h * h;
  #ifdef LOCKS // a lock: a few hairs side by side, closed at the root, each tapering to its own point
    float v = vRest.y, u = vRest.x * 0.5 + 0.5 + 0.22 * sin(vRest.z * 40.0) * v * v, cell = floor(u * 7.0), f = abs(fract(u * 7.0) - 0.5), rnd = fract(sin(cell * 12.99 + vRest.z * 78.2) * 4375.5);
    float reach = (0.62 + 0.38 * rnd) * (1.0 - 0.25 * abs(vRest.x)), thick = 0.66 * (1.0 - smoothstep(0.28, 1.0, v / reach)), soft = clamp(fwidth(u) * 7.0, 0.06, 0.5);
    A = smoothstep(thick + soft * 0.5, thick - soft, f) * smoothstep(0.0, 0.22, v) * smoothstep(1.0, 0.8, abs(vRest.x)); if (A < 0.25) AQ_GONE
    strand = 0.35 + 0.5 * rnd; clump = 0.35 + 0.3 * vRest.z; h = 0.78 + 0.22 * v;
  #endif
  if (A < 0.05) AQ_GONE      // more than half of the points of the outer layers are gaps between the hairs: no colour for them
  int part = int(vFur.w + 0.5);
  #ifndef LOCKS
  if (part == 1) tint = mask(vRest - vComb0 * vFur.y * h * h * 0.6, strand * 0.6 + clump * 0.4);
  #endif
  vec3 c = coat(clamp(tint + (clump * 0.6 + strand * 0.4 - 0.5) * 0.20 * smoothstep(0.02, 0.3, tint) * smoothstep(1.0, 0.7, tint), 0.0, 1.0));
  if (tint > 1.5) { // inside of the ear: grey-pink skin, long pale hairs growing from the front edge
    float edge = clamp(tint - 2.0, 0.0, 1.0); c = mix(vec3(0.120, 0.074, 0.070), vec3(0.030, 0.021, 0.018), smoothstep(0.25, 0.85, edge)); c = mix(c, vec3(0.40, 0.33, 0.29), smoothstep(0.50, 0.85, hair.a * 0.7 + clump * 0.4) * (0.25 + 0.75 * h) * (1.0 - edge * 0.8) * smoothstep(0.95, 0.5, vFur.z) * 0.75);
  }
  c *= mix(0.60, 1.12, h) * mix(0.90, 1.09, strand) * mix(0.82, 1.15, smoothstep(0.2, 0.8, tuft.r * 0.65 + clump * 0.35));     // darker between the hairs
  #ifndef LOCKS
  if (part == 1) {
    vec3 r = vRest; float mouth = smoothstep(0.10, 0.02, abs(r.y + 2.22 + 0.10 * r.x * r.x - 0.34 * smoothstep(0.35, 0.0, abs(r.x)))) * smoothstep(1.7, 1.2, abs(r.x)) * smoothstep(4.4, 4.9, r.z);
    float cleft = smoothstep(0.07, 0.02, abs(r.x)) * smoothstep(-1.15, -1.3, r.y) * smoothstep(-2.2, -2.0, r.y) * smoothstep(5.0, 5.3, r.z);
    c *= 1.0 - 0.75 * max(mouth, cleft);
    c = mix(c, c * 1.55 + 0.006, smoothstep(0.75, 0.2, length((r.xy - vec2(sign(r.x) * 0.85, -1.65)) * vec2(0.9, 1.1))) * smoothstep(4.6, 5.4, r.z) * 0.6);
  }
  #endif
  c *= mix(0.30, 1.0, vFur.z);
  float dark = smoothstep(0.10, 0.03, c.g); c += vec3(0.030, 0.023, 0.020) * dark * h * smoothstep(0.45, 0.9, strand) * vFur.z;   // brown tips keep black fur from looking like leather
  diffuseColor.rgb = c * uDim; diffuseColor.a = A; cRough = 0.62; gFilm = mix(0.16, 0.02, dark); gThin = 0.22 + 0.45 * h; gThinColor = c * 1.6 * uDim; cSpecOcc = 0.0;
}
`;
const FUR_LATE = /* glsl */`{
  // rim of light in the loose hair, and the glow of the tank
  vec3 wn2 = inverseTransformDirection(normal, viewMatrix); float nv2 = saturate(dot(normal, geometryViewDir));
  vec3 toTank = normalize(uGlowFrom - vWorldP); float gl = saturate(dot(wn2, toTank) * 0.75 + 0.25);
  outgoingLight += diffuseColor.rgb * uGlow * gl * gl * vFur.z;
  outgoingLight += diffuseColor.rgb * (gLight * 0.10 + irradiance * 0.20) * pow(1.0 - nv2, 2.5) * vLayer * vFur.z;
  outgoingLight += diffuseColor.rgb * (gLight * 0.085 + irradiance * 0.10) * (0.5 - 0.5 * wn2.y) * vFur.z;          // pale hair lights itself from below
}`;

const FACE_VERT_PARS = 'attribute vec4 aPart; varying vec4 vPart; varying vec2 vTex; varying float vThin;\n' + CAT_MOVE;
const FACE_VERT = /* glsl */`
vPart = aPart; vTex = uv; vThin = 1.0; vec3 cPos = position, cNor = normal; int part = int(aPart.x + 0.5);
if (part == 0) { // aim both eyes slightly outwards
  float a = aPart.y * 0.30, c = cos(a), s = sin(a); cPos.xz = vec2(c * cPos.x + s * cPos.z, -s * cPos.x + c * cPos.z); cNor.xz = vec2(c * cNor.x + s * cNor.z, -s * cNor.x + c * cNor.z);
  cPos += vec3(${EYE_AT[0].toFixed(2)} * aPart.y, ${EYE_AT[1].toFixed(2)}, ${EYE_AT[2].toFixed(2)});
}
if (part == 2) {
  vec3 camL = (inverse(modelMatrix * uHead) * vec4(cameraPosition, 1.0)).xyz, s = normalize(cross(normalize(normal), normalize(camL - cPos)));
  float w = aPart.z, wpp = distance(camL, cPos) * uPx, g = max(1.0, 0.45 * wpp / max(abs(w), 1e-4)); vThin = 1.0 / g; cPos += s * w * g; cPos.y += 0.06 * aPart.w * aPart.w * sin(uTime * 0.8 + cPos.x); cNor = vec3(0.0, 0.8, 0.6);
}
cPos = (uHead * vec4(cPos, 1.0)).xyz; cNor = mat3(uHead) * cNor;
`;
const FACE_FRAG_PARS = 'uniform sampler2D uNoise; uniform float uBlink, uDim, uPupil; uniform vec3 uGlow; uniform vec2 uGaze; varying vec4 vPart; varying vec2 vTex; varying float vThin;\n';
const FACE_FRAG = /* glsl */`
{
  int part = int(vPart.x + 0.5); float A = 1.0; vec3 c;
  if (part == 0) {
    vec2 p = vTex * vec2(1.0, 0.95); p.x *= vPart.y;                 // +x = outer corner
    float slant = 0.13; p = vec2(cos(slant) * p.x + sin(slant) * p.y, -sin(slant) * p.x + cos(slant) * p.y);
    // almond opening between two arcs; a blink brings the upper arc down
    float lid = 1.0 - uBlink, k = 1.0 - p.x * p.x / 0.60;
    float up = mix(-0.24, 0.50, lid) * pow(max(k, 0.0), 0.80) + 0.02 * p.x, lo = -0.42 * k * mix(0.62, 1.0, lid) + 0.03 * p.x;
    float open = min(up - p.y, p.y - lo), aa = fwidth(p.y) * 1.2 + 0.012;
    float inside = smoothstep(-aa, aa, open) * step(0.0, k), line = smoothstep(-0.20, -0.05, open) * step(-0.35, k);
    vec2 g = p - uGaze * vec2(vPart.y, 1.0); float r = length(g);
    vec4 n = texture2D(uNoise, vec2(atan(g.y, g.x) * 0.6366, r * 0.35));
    vec3 blue = mix(vec3(0.016, 0.026, 0.085), vec3(0.062, 0.100, 0.225), smoothstep(0.16, 0.46, r) * 0.7 + 0.7 * (n.a - 0.45));
    blue = mix(blue, vec3(0.012, 0.035, 0.085), smoothstep(0.50, 0.66, r));
    vec2 g0 = vTex * vec2(1.0, 0.95) - uGaze - vec2(0.0, 0.03);        // the pupil stays upright
    float pupil = smoothstep(aa, -aa, length(g0 / vec2(mix(0.34, 0.95, uPupil), 1.0)) - mix(0.33, 0.29, uPupil));
    vec3 eye = mix(blue, vec3(0.004), pupil); eye *= mix(0.25, 1.0, smoothstep(0.0, 0.34, up - p.y)) * mix(0.6, 1.0, smoothstep(0.0, 0.12, p.y - lo));
    c = mix(vec3(0.010, 0.007, 0.006), eye, inside); A = max(inside, line);
    cRough = mix(0.45, 0.07, inside); gFilm = mix(0.3, 2.2, inside); cEmit = eye * inside * uGlow * 0.35;
    float tear = smoothstep(0.10, 0.02, abs(p.y - lo + 0.02)) * smoothstep(-0.30, -0.62, p.x) + smoothstep(0.16, 0.05, length(p - vec2(-0.72, -0.03))); c = mix(c, vec3(0.34, 0.265, 0.235), clamp(tear, 0.0, 1.0) * 0.75 * smoothstep(-0.16, -0.02, open)); A = max(A, tear * 0.6 * smoothstep(-0.16, -0.05, open));
    float glint = smoothstep(0.085, 0.040, length(vTex - vec2(-0.12, 0.17)));
    cEmit += vec3(0.75, 0.85, 0.85) * glint * inside * (0.12 + 0.5 * dot(uGlow, vec3(0.33)));
  } else if (part == 1) {
    vec3 q = vNormal; c = vec3(0.012, 0.0095, 0.010); cRough = 0.34; gFilm = 0.8; cBump = 0.02 * texture2D(uNoise, vTex * 3.0).g;
  } else { c = vec3(0.95, 0.93, 0.90); A = 0.80 * (1.0 - 0.75 * vPart.w) * vThin; gThin = 0.9; gFilm = 0.4; }
  diffuseColor.rgb = c * uDim; diffuseColor.a = A; gThinColor = c; if (A < 0.01) AQ_GONE
}
`;

class Cat {
  constructor(parent, shared, quality, calm, options) {
    this.calm = calm; this.quality = quality; this.options = options; this.mode = 'none'; this.time = 0; this.blink = 0; this.blinkT = 3; this.rand = makeRng(31); this.ear = [0, 0]; this.earTo = [0, 0]; this.earT = 2;
    this.look = [0, 0]; this.lookTo = [0, 0]; this.lookT = 0; this.cache = {};
    this.layers = quality === 'low' ? 5 : 7;
    this.group = new THREE.Group(); this.group.name = 'cat'; this.group.visible = false; parent.add(this.group);
    const u = this.u = { uTime: shared.uTime, uPx: shared.uPx, uNoise: shared.uNoise, uBlink: { value: 0 }, uPupil: { value: 0.62 }, uGaze: { value: new THREE.Vector2(0, 0) }, uDim: { value: 0.8 }, uBreath: { value: 0.1 }, uHead: { value: new THREE.Matrix4() },
      uEar: { value: new THREE.Vector2() }, uTail: { value: Array.from({ length: 7 }, () => new THREE.Vector3()) }, uGlow: { value: new THREE.Color(0, 0, 0) }, uGlowFrom: { value: new THREE.Vector3(0, 14, 0) }, uTailRef: { value: new THREE.Vector3(0, 1, 0) } };
    const furry = (name, defines) => {
      const m = creatureMaterial({ name, uniforms: u, transparent: true, bump: false, defines, vertPars: 'varying vec3 vWorldP;\n' + FUR_VERT_PARS, vert: FUR_VERT, fragPars: 'varying vec3 vWorldP;\n' + FUR_FRAG_PARS, frag: FUR_FRAG, side: defines.LOCKS ? THREE.DoubleSide : THREE.FrontSide }), base = m.onBeforeCompile;
      m.onBeforeCompile = (sh) => { base(sh);
        sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;').replace('varying vec3 vWorld;\n', '');
        sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', FUR_LATE + '\n#include <opaque_fragment>'); }; return m;
    };
    const COAT = { AQ_VL: 3, AQ_COAT: 1, AQ_CORNER: 'aqCoat(vAqW, normalize(vNormal), normalize(vViewPosition), vLayer, vLayer, vFur.z, uGlow, uGlowFrom, gl_Position);' };
    this.fur = furry('fur', { BREATH: 1, ...COAT }); this.lockMat = furry('furlocks', { BREATH: 1, LOCKS: 1, ...COAT, AQ_CORNER: COAT.AQ_CORNER.replace('vLayer', '.78 + .22 * v') }); // they write depth, or the focus blur of scene.js would smear them into the background
    this.faceMat = creatureMaterial({ name: 'catface', uniforms: u, transparent: true, bump: false, vertPars: FACE_VERT_PARS, vert: FACE_VERT, fragPars: FACE_FRAG_PARS, frag: FACE_FRAG });
    this.v = new THREE.Vector3(); this.e = new THREE.Euler(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3(1, 1, 1);
  }
  ensure(mode) {
    if (this.cache[mode]) return this.cache[mode];
    const { fur: g, locks } = buildCat(mode, this.layers, this.quality !== 'low'), mesh = new THREE.InstancedMesh(g, this.fur, this.layers), id = new THREE.Matrix4();
    for (let i = 0; i < this.layers; i++) mesh.setMatrixAt(i, id);
    mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.raycast = () => {}; mesh.userData.noMirror = true; this.group.add(mesh);
    if (!this.face) { this.face = new THREE.Mesh(buildCatFace(), this.faceMat); this.face.frustumCulled = false; this.face.renderOrder = 4; this.face.raycast = () => {}; this.face.userData.noMirror = true; this.group.add(this.face); }
    const loose = new THREE.InstancedMesh(locks, this.lockMat, 1); loose.setMatrixAt(0, id); loose.frustumCulled = false; loose.renderOrder = 3.5; loose.raycast = () => {}; loose.userData.noMirror = true; mesh.add(loose); mesh.locks = loose;
    return (this.cache[mode] = mesh);
  }
  // Where he is. The chest has free room on the right, except next to the radiator and the printer: there he takes the left side.
  set(mode, tank, glow, daylight, place) {
    mode = POSES[mode] ? mode : 'none'; const o = this.options, L = tank.L, H = tank.H, floor = o.floor ?? -1.1;
    this.group.visible = mode !== 'none'; this.mode = mode; if (mode === 'none') return;
    const mesh = this.ensure(mode); for (const k in this.cache) this.cache[k].visible = this.cache[k] === mesh;
    const left = place === 'radiator' || place === 'printer' ? -1 : 1;
    const at = {
      near: [left * (L / 2 + (left < 0 ? 12.8 : 12.4)), floor, 0.5, left * -0.92],
      lid: [-L / 2 + 20.9, H + 0.6, -10.6, Math.PI / 2],
      sleep: [left * (L / 2 + 13.4), floor, 0.5, left > 0 ? -0.52 : 0.52],
    }[mode], spot = o[mode];
    this.group.position.set(spot?.x ?? at[0], spot?.y ?? at[1], spot?.z ?? at[2]); this.group.rotation.y = spot?.yaw ?? at[3]; this.group.scale.setScalar(1); this.group.updateMatrixWorld(true);
    this.u.uGlowFrom.value.set(0, H * 0.45, 0); this.u.uGlow.value.set(0.62, 0.72, 0.66).multiplyScalar(glow * 0.36); this.u.uDim.value = o.dim ?? 0.72;
    this.u.uPupil.value = 0.45 + 0.40 * (1 - daylight); this.u.uTailRef.value.set(mode === 'lid' ? 1 : 0, mode === 'lid' ? 0 : 1, 0.001); this.u.uBreath.value = mode === 'sleep' ? 0.20 : 0.10; this.mirror = mode === 'near' && left < 0 ? -1 : 1; // the tail lies on the side away from the tank
    this.pose(0);
  }
  pose(dt) {
    const P = POSES[this.mode], T = this.time, u = this.u, asleep = this.mode === 'sleep';
    // head: watches something small moving in the tank
    this.lookT -= dt; if (this.lookT < 0) { this.lookT = 1.5 + this.rand() * 4; this.lookTo = [(this.rand() - 0.5) * 0.34, (this.rand() - 0.6) * 0.22]; }
    for (let i = 0; i < 2; i++) this.look[i] += (this.lookTo[i] - this.look[i]) * ease(2.2, dt);
    const k = asleep ? 0 : 1; this.e.set(P.head.pitch + k * (this.look[1] - 0.02) + 0.012 * Math.sin(T * 1.6), P.head.yaw + k * this.look[0], P.head.roll || 0, 'YXZ');
    u.uHead.value.compose(this.v.set(...P.head.p), this.q.setFromEuler(this.e), this.s); u.uGaze.value.set(k * (this.lookTo[0] - this.look[0]) * 0.5, k * -0.03);
    // ears turn towards sounds
    this.earT -= dt; if (this.earT < 0) { this.earT = 0.8 + this.rand() * 4; this.earTo = [this.rand() < 0.6 ? 0.05 : 0.5 * this.rand(), this.rand() < 0.6 ? -0.05 : -0.5 * this.rand()]; }
    for (let i = 0; i < 2; i++) this.ear[i] += ((asleep ? (i ? -0.25 : 0.25) : this.earTo[i]) - this.ear[i]) * ease(7, dt); u.uEar.value.set(this.ear[0], this.ear[1]);
    // slow blink
    this.blinkT -= dt; if (this.blinkT < -1.1) this.blinkT = 4 + this.rand() * 7; const b = this.blinkT < 0 ? Math.sin(Math.min(1, -this.blinkT / 1.1) * Math.PI) : 0; u.uBlink.value = asleep ? 0.86 + 0.10 * smooth(-0.2, 0.6, Math.sin(T * 0.21)) : clamp(b * 1.35, 0, 1);
    // tail: the last third moves
    const amp = this.calm ? 0.2 : asleep ? 0.12 : 1;
    P.tail.forEach((p, i) => { const f = Math.pow(i / 6, 3) * amp, s = Math.sin(T * 1.15 - i * 0.5) + 0.4 * Math.sin(T * 2.7 - i); u.uTail.value[i].set(p[0] * (this.mirror || 1) + (this.mode === 'lid' ? 0.4 : 0.9) * f * s, p[1] + (this.mode === 'lid' ? 0.3 : 0.55) * f * (1 + Math.sin(T * 1.15 - 1)), p[2] + 1.5 * f * s); });
  }
  // Middle of the face, updated on every tick.
  focusPoint() { this.eyes ||= new THREE.Vector3(); return this.mode === 'none' ? null : this.eyes.set(0, -0.2, 2).applyMatrix4(this.u.uHead.value).applyMatrix4(this.group.matrixWorld); }
  facing() { this.gazeDir ||= new THREE.Vector3(); return this.gazeDir.set(0, 0, 1).transformDirection(this.u.uHead.value).transformDirection(this.group.matrixWorld); }
  // Rough volumes for picking: body and head.
  proxies(put) {
    if (this.mode === 'none') return; const g = this.group, a = g.rotation.y; this.f ||= new THREE.Vector3(); this.f.set(Math.sin(a), 0, Math.cos(a));
    const [y, l, h, w, z] = { near: [14, 10, 16, 8, -4], lid: [7, 16, 8, 8, -2], sleep: [7, 16, 8, 8, -2] }[this.mode];
    put(this.v.copy(g.position).addScaledVector(UP, y).addScaledVector(this.f, z), this.f, UP, l, h, w);
    put(this.v.set(0, 0, 0).applyMatrix4(this.u.uHead.value).applyMatrix4(g.matrixWorld), this.f, UP, 6, 6, 6);
  }
  // Soft contact shadow on the chest.
  shade(shadows) {
    if (this.mode === 'none' || this.mode === 'lid') return;
    const near = this.mode === 'near'; this.f ||= new THREE.Vector3(); const a = this.group.rotation.y; this.f.set(Math.sin(a), 0, Math.cos(a));
    this.v.copy(this.group.position).addScaledVector(this.f, near ? -4 : 0); shadows.add(this.v, this.f, UP, near ? 33 : 42, near ? 0.85 : 0.66, 0.85); shadows.add(this.v, this.f, UP, near ? 24 : 34, near ? 0.8 : 0.62, 0.75);
  }
  tick(dt) { if (this.mode === 'none') return; this.time += dt; this.pose(dt); }
  dispose() { for (const k in this.cache) { this.cache[k].geometry.dispose(); this.cache[k].locks.geometry.dispose(); this.cache[k].locks.dispose(); this.cache[k].dispose(); } if (this.face) this.face.geometry.dispose(); this.fur.dispose(); this.lockMat.dispose(); this.faceMat.dispose(); this.group.removeFromParent(); }
}

/* =============================================================== PICKING */
// The visible meshes are bent in the vertex shader, so rays are tested against simple invisible ellipsoids instead.
// They are filled only when somebody asks for them. userData.idOf(instanceId) gives the id.
class PickProxies {
  constructor(parent, sources) {
    this.sources = sources; this.group = new THREE.Group(); this.group.visible = false; this.group.name = 'pick proxies'; parent.add(this.group);
    this.geometry = new THREE.IcosahedronGeometry(1, 1); this.material = new THREE.MeshBasicMaterial();
    this.m = new THREE.Matrix4(); this.x = new THREE.Vector3(); this.y = new THREE.Vector3(); this.z = new THREE.Vector3(); this.p = new THREE.Vector3();
    this.sets = { shrimp: this.make('shrimp', 64), snail: this.make('snail', 16), fish: this.make('fish', 16), cat: this.make('cat', 3) };
    this.meshes = [];
  }
  make(type, capacity) {
    const s = { type, ids: [], n: 0, capacity, mesh: null }; this.alloc(s, capacity); return s;
  }
  alloc(s, capacity) {
    if (s.mesh) { s.mesh.removeFromParent(); s.mesh.dispose(); }
    s.capacity = capacity; s.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity); s.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 15, 0), 200); // always tested
    s.mesh.userData = { type: s.type, idOf: (i) => s.ids[i] ?? null, noMirror: true }; this.group.add(s.mesh);
  }
  put(s, id, centre, fwd, up, a, b, c) {
    this.x.copy(fwd).multiplyScalar(a); this.y.copy(up).multiplyScalar(b); this.z.crossVectors(fwd, up).multiplyScalar(c);
    this.m.makeBasis(this.x, this.y, this.z).setPosition(centre); s.mesh.setMatrixAt(s.n, this.m); s.ids[s.n++] = id;
  }
  list() {
    const { colony, snails, fish, cat } = this.sources, S = this.sets; this.meshes.length = 0;
    const start = (s, need) => { s.n = 0; if (need > s.capacity) this.alloc(s, Math.max(need, s.capacity * 2)); };
    start(S.shrimp, colony.all.length); // never smaller than a fingertip can hit
    for (const a of colony.all) this.put(S.shrimp, a.id, this.p.copy(a.pos).addScaledVector(a.up, a.len * 0.15), a.fwd, a.up, Math.max(0.6, a.len * 0.56), Math.max(0.5, a.len * 0.24), Math.max(0.5, a.len * 0.22));
    start(S.snail, snails.all.length);
    for (const a of snails.all) this.put(S.snail, a.id, this.p.copy(a.pos).addScaledVector(a.up, a.len * 0.35), a.fwd, a.up, Math.max(0.6, a.len * 0.62), Math.max(0.6, a.len * 0.5), Math.max(0.6, a.len * 0.5));
    start(S.fish, fish.all.length);
    for (const a of fish.all) this.put(S.fish, a.id, a.pos, a.fwd, a.up, a.len * 0.55, Math.max(0.5, a.len * 0.22), Math.max(0.5, a.len * 0.16));
    S.cat.n = 0; cat.proxies((c, f, u, a, b, d) => this.put(S.cat, 'cat', c, f, u, a, b, d));
    for (const k in S) if (S[k].n) { S[k].mesh.count = S[k].n; this.meshes.push(S[k].mesh); }
    return this.meshes;
  }
  dispose() { for (const k in this.sets) this.sets[k].mesh.dispose(); this.geometry.dispose(); this.material.dispose(); this.group.removeFromParent(); }
}

/* ================================================================ MAIN */

export function createCreatures({ scene, groundAt, perches, tankSize, quality = 'high', reducedMotion = false, seed = 1, camera = null, renderer = null, sdf = null, soft = null, pushers = null, pond = null, cat: catOptions = {} }) {
  const root = new THREE.Group(); root.name = 'creatures'; root.matrixAutoUpdate = false; scene.add(root);
  const shared = { uTime: { value: 0 }, uPx: { value: 0.0012 }, uNoise: { value: makeNoiseTexture(makeRng(seed + 7)) } };
  const habitat = new Habitat({ groundAt, perches, tankSize, sdf, soft, pond }), crowd = new Crowd();
  const shadows = new ContactShadows(root);
  const colony = new ShrimpColony(habitat, reducedMotion, crowd), drawer = new ShrimpDrawer(root, shared, quality);
  const snails = new SnailLife(habitat, root, shared, reducedMotion);
  const crumbs = new Crumbs(root, habitat), fish = new FishLife(habitat, root, shared, reducedMotion, crowd, colony, crumbs); colony.crumbs = snails.crumbs = crumbs; snails.colony = colony;
  const leaves = new LeafPushers(pushers, quality === 'low' ? 8 : 23);
  const cat = new Cat(root, shared, quality, reducedMotion, catOptions);
  const items = []; // reused draw list

  // The camera and the pixel size are picked up from the first real render (or passed in).
  const size = new THREE.Vector2(); let eye = camera;
  const probe = (r, _s, cam) => {
    if (!cam.isPerspectiveCamera || r.getRenderTarget()) return; // mirrors and other off-screen passes do not count
    eye = cam; r.getDrawingBufferSize(size); shared.uPx.value = 2 * Math.tan(cam.fov * Math.PI / 360) / cam.zoom / Math.max(1, size.y);
  };
  // Length of something on screen in device pixels; chooses the level of detail.
  const view = {
    v: new THREE.Vector3(), frustum: new THREE.Frustum(), m: new THREE.Matrix4(), ball: new THREE.Sphere(),
    aim() { if (eye) this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)); },
    sees(pos, r) { if (!eye) return true; this.ball.center.copy(pos); this.ball.radius = r; return this.frustum.intersectsSphere(this.ball); },
    pixels(pos, len) { return eye ? len / (Math.max(1, -this.v.copy(pos).applyMatrix4(eye.matrixWorldInverse).z) * shared.uPx.value) : 60; },
  };
  if (camera && renderer) probe(renderer, scene, camera);
  for (const b of [...drawer.lods, ...drawer.eggs, shadows.batch]) b.mesh.onBeforeRender = probe;

  function draw() {
    items.length = 0; view.aim();
    if (cat.mode !== 'none') cat.group.visible = view.sees(view.v.copy(cat.group.position).setY(cat.group.position.y + 12), 34);
    for (const a of colony.all) items.push(a);
    for (const s of colony.remains) items.push(s);
    for (const s of colony.shells) if (!colony.focus || s.base.distanceTo(colony.focus.base) > colony.focus.len * 1.4) items.push(s);
    shadows.begin(items.length + 80);
    for (const a of items) if (a.shade > 0.02) shadows.add(a.base, a.f0, a.u0, a.len * 1.0, 0.54, a.shade * (a.ghost ? 0.3 : 0.85));
    snails.draw(shadows, view); fish.draw(shadows, view); if (cat.group.visible) cat.shade(shadows);
    shadows.end();
    drawer.draw(items, items.length, eye);
  }

  const animals = { shrimp: colony, fish, snail: snails };
  const proxies = new PickProxies(root, { colony, snails, fish, cat });
  function placeCat(state) {
    const lamp = state.gear?.lamp !== false && state.gear?.lampOn !== false, day = state.time?.daylight ?? 1;
    const lying = state.cat === 'lid' && state.tank?.lid === false; // nothing to lie on
    cat.set(lying ? 'near' : state.cat || 'none', { L: habitat.L, H: habitat.H, W: habitat.W }, lamp ? 1 : 0.08, day, state.place);
  }

  let last = null, foodBefore = 0, fedAgo = 99;
  // Food falls: crumbs sink at x, z, the fish snatch them, the shrimp gather there.
  function feedAt(x, z, grams = 0.1) { habitat.food.set(clamp(x, -habitat.L / 2 + 3, habitat.L / 2 - 3), 0, clamp(z, -habitat.W / 2 + 3, habitat.W / 2 - 3)); crumbs.feed(habitat.food.x, habitat.food.z, Math.round(clamp(14 + grams * 60, 14, 32))); fedAgo = 0; }
  return {
    update(state) {
      const first = !last, food = state.food || 0; last = state; const key = habitat.key; colony.update(state); snails.update(state); fish.update(state, key !== habitat.key);
      if (!first && food > foodBefore + 0.02 && fedAgo > 4) feedAt(habitat.food.x, habitat.food.z, 0.15); foodBefore = food; placeCat(state); draw();
    },
    tick(dt, time) {
      const d = clamp(dt || 0, 0, 0.1); shared.uTime.value = time ?? shared.uTime.value + d;
      if (!last) return;
      fedAgo += d; colony.tick(d); snails.tick(d); fish.tick(d); crumbs.tick(d, colony.all); leaves.tick(d, fish.all, colony.all, habitat, eye); cat.tick(d); draw();
    },
    // Middle of an animal ('shrimp', 'fish', 'snail' or 'cat'); null when unknown. The same vector is updated on every tick: read it, do not change it.
    focusPoint(id, type = 'shrimp') { if (type === 'cat') return cat.focusPoint(); const a = animals[type]?.map.get(id); return a ? a.centre : null; },
    // Keeps an animal calm and in its best model for a macro shot; a shrimp also turns side-on. setFocus(null) releases it. False for an unknown id.
    setFocus(id, type = 'shrimp') {
      const known = id != null && !!animals[type]?.map.get(id); fish.focus = known && type === 'fish' ? fish.map.get(id) : null; snails.focus = known && type === 'snail' ? snails.map.get(id) : null;
      const ok = colony.setFocus(known && type === 'shrimp' ? id : null, eye ? eye.position : null); if (last) draw(); return type === 'shrimp' ? ok : type === 'cat' ? cat.mode !== 'none' : known;
    },
    // What a camera needs to frame it: { centre, fwd, up, len } (cm) or null.
    posing: () => !!colony.focus && colony.time < colony.poseTill,
    focusInfo(id, type = 'shrimp') { if (type === 'cat') return cat.mode === 'none' ? null : { centre: cat.focusPoint(), fwd: cat.facing(), up: UP, len: 13 }; const a = animals[type]?.map.get(id); return a ? { centre: a.centre, fwd: a.f0 || a.fwd, up: a.u0 || a.up, len: a.len } : null; },
    // the empty shell or the dead shrimp that lies nearest to the front pane
    lying(kind) { let b = null; const l = kind === 'shell' ? colony.shells : colony.all.filter((a) => a.state === 'dead'); for (const a of l) { const p = kind === 'shell' ? a.base : a.pos; if (!b || p.z > b.p.z) b = { p, len: a.len || 2 }; } return b; },
    mindOf(id, type = 'shrimp') { const a = animals[type]?.map.get(id); if (!a) return null; if (type === 'shrimp') return { say: sayShrimp(a, !a.fem), needs: needs(a.mind), nature: natureText(id, !a.fem), act: a.mind.act }; const t = performance.now() / 1000; if (type !== 'fish') return { say: saySnail(a, snails.night, t), needs: snailNeeds(a, snails.night), nature: natureText(a.n, false, ['bold', 'lively', 'greedy']) }; let n = 0, near = 99, big = 0; for (const o of animals.fish.all) { if (o.kind === a.kind) { n++; if (o !== a) near = Math.min(near, o.pos.distanceTo(a.pos) / a.len); } else if (o.kind === 'betta') big = 1; } const c = { n, near, big, dark: animals.fish.dark, soon: animals.fish.mealSoon && a.hungry > 0.22, high: (a.pos.y - habitat.groundAt(a.pos.x, a.pos.z)) / a.len, t }; return { say: sayFish(a, c), needs: fishNeeds(a, c), nature: natureText(a.n, true, a.kind === 'betta' || a.kind === 'ancistrus' ? ['bold', 'lively', 'greedy'] : ['bold', 'lively', 'social', 'greedy']) }; },
    startle(point, radius) { colony.startle(point, radius); snails.startle(point, Math.min(radius || 6, 7)); fish.startle(point, radius); },
    feedAt,
    dispose() { drawer.dispose(); snails.dispose(); fish.dispose(); crumbs.dispose(); leaves.dispose(); cat.dispose(); proxies.dispose(); shadows.dispose(); shared.uNoise.value.dispose(); root.removeFromParent(); },
    pickables() { return proxies.list(); },
    // scene.js reads colony.map (len, f0) to turn the macro camera
    _debug: { view, shadows, draw, stats() { let calls = 0, tris = 0; root.traverseVisible((o) => { if (o.isMesh && o.count !== 0) { calls++; tris += (o.geometry.index || o.geometry.attributes.position).count / 3 * (o.count ?? 1); } }); return { calls, tris }; }, colony, habitat, drawer, snails, fish, cat, crumbs, leaves },
  };
}

// For test pages: draws hand-posed shrimp without any behaviour.
export function createShowroom({ scene, quality = 'high', seed = 1 }) {
  const shared = { uTime: { value: 0 }, uPx: { value: 0.001 }, uNoise: { value: makeNoiseTexture(makeRng(seed + 7)) } };
  return { shared, drawer: new ShrimpDrawer(scene, shared, quality), shadows: new ContactShadows(scene), buildSnailGeometry };
}

// A white sorting tray: a flat floor with a low divider, the same shrimp with the same mind, and a finger that carries them over.
export function createTray({ scene, quality = 'high', seed = 1, camera, renderer, L, W, water = 2.4, reducedMotion = false }) {
  const root = new THREE.Group(); root.matrixAutoUpdate = false; scene.add(root); const shared = { uTime: { value: 0 }, uPx: { value: 0.0012 }, uNoise: { value: makeNoiseTexture(makeRng(seed + 7)) } };
  const habitat = new Habitat({ groundAt: () => 0, perches: () => [], tankSize: { L, H: water + 2, W } }), colony = new ShrimpColony(habitat, reducedMotion, new Crowd()), drawer = new ShrimpDrawer(root, shared, quality), shadows = new ContactShadows(root), size = new THREE.Vector2(); habitat.zones = [[0.15, W / 2], [-W / 2, -0.15]]; let held = null; for (const m of [...drawer.materials, shadows.batch.mesh.material]) m.fog = false; // plain daylight, not the water of the tank
  const draw = () => { renderer.getDrawingBufferSize(size); shared.uPx.value = 2 * Math.tan(camera.fov * Math.PI / 360) / camera.zoom / Math.max(1, size.y); shadows.begin(colony.all.length + 4); for (const a of colony.all) if (a.shade > 0.02) shadows.add(a.base, a.f0, a.u0, a.len, 0.54, a.shade * 0.9); shadows.end(); drawer.draw(colony.all, colony.all.length, camera); };
  const drop = (a, side, x, z) => { a.side = side; habitat.zone = habitat.zones[side]; habitat.inside(x, z, 1.1, _a); habitat.zone = null; habitat.soil(_a.x, _a.z, _b, _c); a.mode = 'graze'; a.dodge.set(0, 0, 0); if (!colony.goTo(a, _b, _c, true)) { a.base.copy(_b); a.timer = 1; } a.mind.act = 'swim'; };
  return {
    root, colony,
    update(list) { colony.update({ tank: { L, H: water + 2, W, soil: 'none', water: 1 }, shrimp: list, time: { daylight: 1 }, gear: {} }); for (const a of colony.all) if (!a.laid) { a.laid = 1; a.side = 0; const i = colony.all.indexOf(a); a.base.set(((i % 4) - 1.5) * L * 0.21 + (a.rand() - 0.5), 0, W * (i < 4 ? 0.15 : 0.35) + (a.rand() - 0.5) * 0.8); a.claim.copy(a.base); a.mode = 'graze'; a.spot = null; a.timer = 2 + a.rand() * 5; const an = a.rand() * TAU; a.f0.set(Math.cos(an), 0, Math.sin(an)); a.tf.copy(a.f0); } draw(); },
    tick(dt) { const d = clamp(dt || 0, 0, 0.1); shared.uTime.value += d; colony.tick(d); for (const a of colony.all) if (a !== held && !WET.has(a.mode)) { const z = habitat.zones[a.side || 0], m = 0.5; if (a.base.z < z[0] + m) a.base.z += d * 2; if (a.base.z > z[1] - m) a.base.z -= d * 2; } draw(); },
    pick(x, z, r = 1.9) { let b = null, bd = r; for (const a of colony.all) { const d = Math.hypot(a.mid.x - x, a.mid.z - z); if (d < bd) { bd = d; b = a; } } return b; },
    lift(a, p) { held = a; colony.leave(a); (a.grab ||= new THREE.Vector3()).copy(p); a.mode = 'held'; a.timer = 99; }, carry(p) { held?.grab.copy(p); }, held: () => held,
    release(side) { const a = held; held = null; if (a) drop(a, side, a.grab.x, a.grab.z); return a; },
    send(a, side) { drop(a, side, a.base.x + (a.rand() - 0.5) * 2, (side ? -1 : 1) * W * (0.15 + 0.2 * a.rand())); },
    side: (id) => colony.map.get(id)?.side || 0,
    dispose() { drawer.dispose(); shadows.dispose(); shared.uNoise.value.dispose(); root.removeFromParent(); },
  };
}
export { InstanceBatch, creatureMaterial, ContactShadows, makeNoiseTexture, makeRng };
