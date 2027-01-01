// What the camera really sees of the plants and the soil.
//
// Every plant is one instanced mesh with thousands of fronds, whorls or grains. The full mesh stays for the mirrors (layer 1) and for the
// lamp's shade picture (layer 3). The main camera gets a second mesh that shares geometry and material but holds only the instances inside
// the frame, the nearest ones first: what they cover is then rejected by the depth test before the expensive light is computed.
// The picture is the same, only the work is less. The list is made again only when the frame has moved by more than its margin.
import * as THREE from 'three';

// layers of the scene: 0 main camera, 1 everything that mirrors, 3 the lamp's shade picture; here: a pane each, and whole plants for the surface from below
export const PANE = 4, TOP = 6;
const MARGIN = 0.05, DRIFT = 0.018, BINS = 96;

// half thickness of the layer around the sharp depth fd (0 = the lens itself) that holds at most `cap` detailed things
const bins = new Uint32Array(64);
function layer(D, n, cap, reach, fd, fz) {
  bins.fill(0); const w = fd ? fz : reach, k = 64 / w; let c = 0; for (let i = 0; i < n; i++) if (D[i] < reach) { const q = Math.abs(D[i] - fd); if (q < w) { bins[(q * k) | 0]++; c++; } } if (c <= cap) return w;
  c = 0; for (let i = 0; i < 64; i++) { c += bins[i]; if (c > cap) return i / k; } return w;
}

// one instanced mesh and its short copy
class Flock {
  // centre(i, out): middle of instance i; reach(i): radius around it that can never be left, sway and pushes included
  // near: { geo, mat, u, lo, hi, cap } - the detailed copy for what is close to the lens, see closeup.js
  constructor(src, centre, reach, near = null) {
    this.src = src; this.centre = centre; this.reach = reach; const g0 = src.geometry, inst = src.isInstancedMesh; this.n0 = inst ? src.instanceMatrix.count : g0.attributes.aS0?.count || Object.values(g0.attributes).find((a) => a.isInstancedBufferAttribute).count;
    this.inst = inst;
    const twin = (shape, mat, room) => {                    // same instances, own order; the shape may be another one
      const g = inst ? new THREE.BufferGeometry() : new THREE.InstancedBufferGeometry(), pairs = [], copy = (a) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(room * a.itemSize), a.itemSize); b.setUsage(THREE.DynamicDrawUsage); pairs.push([a, b]); return b; };
      if (shape.index) g.setIndex(shape.index); if (mat.length) for (const q of shape.groups) g.addGroup(q.start, q.count, q.materialIndex); for (const k in shape.attributes) if (!shape.attributes[k].isInstancedBufferAttribute) g.setAttribute(k, shape.attributes[k]); for (const k in g0.attributes) if (g0.attributes[k].isInstancedBufferAttribute && (!g0.userData.only || g0.userData.only.includes(k))) g.setAttribute(k, copy(g0.attributes[k]));      // a stem hands on only the number of its node
      let m; if (inst) { m = new THREE.InstancedMesh(g, mat, 0); m.instanceMatrix = copy(src.instanceMatrix); if (src.instanceColor) m.instanceColor = copy(src.instanceColor); } else { m = new THREE.Mesh(g, mat); g.instanceCount = 0; }
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); m.frustumCulled = false; m.raycast = () => {}; m.userData = { type: 'lod' }; m.renderOrder = src.renderOrder; src.add(m); m.layers.set(0); m.visible = false; return { mesh: m, g, pairs };
    };
    const own = src.layers.mask & 1, seen = src.layers.mask & 2, shape = near?.flat || g0; this.spec = near;
    if (own) { this.far = twin(shape, near?.farMat || src.material, this.n0); this.near = near && twin(near.geo || g0, near.mat || src.material, Math.min(near.cap || 1e9, this.n0)); this.mid = near?.midPx ? twin(shape, src.material, this.n0) : null; src.layers.disable(0); }
    // the whole mesh stays for the surface seen from below (TOP); each side pane has a list of its own
    this.mir = seen ? [0, 1].map((k) => { const t = twin(shape, near?.farMat || src.material, this.n0); t.mesh.layers.set(PANE + k); return t; }) : []; if (seen) { src.layers.disable(1); src.layers.enable(TOP); } this.pairs = (this.far || this.mir[0]).pairs; this.ver = -1; this.count = -1; this.stamp = -1;
    // middle and radius of every instance, read once and again only when the instances themselves change
    this.P = new Float32Array(this.n0 * 4); this.idx = new Uint32Array(this.n0); this.bin = new Uint8Array(this.n0); this.read();
  }
  version() { let v = 0; for (const [a] of this.pairs) v += a.version; return v; }
  read() { const o = [0, 0, 0], P = this.P; for (let i = 0; i < this.n0; i++) { this.centre(i, o); P[i * 4] = o[0]; P[i * 4 + 1] = o[1]; P[i * 4 + 2] = o[2]; P[i * 4 + 3] = this.reach(i); } }
  limit() { return Math.min(this.n0, this.inst ? this.src.count : this.src.geometry.instanceCount); }
  // F: 6 planes (nx, ny, nz, d), Z: plane of depth, stamp: number of the frame list
  run(F, Z, stamp, span, K, band) {
    const w = this.src.matrixWorld.elements, still = w[0] === 1 && w[5] === 1 && w[10] === 1 && !w[12] && !w[13] && !w[14]; if (still !== this.still) { this.still = still; this.stamp = -1; }      // a bank that is being built up: all of it is drawn
    if (!this.far) return; const lim = this.limit(), v = this.version(); if (this.stamp === stamp && this.count === lim && this.ver === v) return; this.stamp = stamp; this.count = lim; this.ver = v; const n = this.pick(F, Z, span, lim, still), to = Flock.to;
    // the first ones are the nearest: those big enough on the screen get the detailed shape
    if (this.near) this.split(to, n, Z, K, band); else this.fill(this.far, to, n); this.shown = n;
  }
  // the same for a side pane: k = 0 left, 1 right. The far shape only
  glass(k, F, Z, stamp, span) {
    const M = this.mir[k]; if (!M) return; const lim = this.limit(), v = this.version(); if (M.stamp === stamp && M.count === lim && M.ver === v) return; M.stamp = stamp; M.count = lim; M.ver = v; this.fill(M, Flock.to, this.pick(F, Z, span, lim, this.still !== false));
  }
  // instances inside the frustum, nearest first → Flock.to
  pick(F, Z, span, lim, still) {
    const v = this.version(); if (this.read0 !== v) { this.read0 = v; this.read(); }
    const { P, idx, bin, ground: near0 } = this, cnt = Flock.cnt; cnt.fill(0); let n = 0; const z0 = span[0], zk = (BINS - 1) / Math.max(1e-3, span[1] - span[0]);
    for (let i = 0; i < lim; i++) {
      const j = i * 4, x = P[j], y = P[j + 1], z = P[j + 2], r = -P[j + 3]; let ok = true;
      if (still) for (let q = 0; q < 24; q += 4) if (!(near0 && q === 16) && F[q] * x + F[q + 1] * y + F[q + 2] * z + F[q + 3] < r) { ok = false; break; }
      if (!ok) continue; const b = Math.max(0, Math.min(BINS - 1, ((Z[0] * x + Z[1] * y + Z[2] * z + Z[3] - z0) * zk) | 0)); idx[n] = i; bin[n++] = b; cnt[b]++;
    }
    let s = 0; for (let b = 0; b < BINS; b++) { const c = cnt[b]; cnt[b] = s; s += c; } if (Flock.to.length < n) Flock.to = new Uint32Array(n + 1024); const to = Flock.to; for (let i = 0; i < n; i++) to[cnt[bin[i]]++] = idx[i];
    // ground in front of the cutting plane has one depth for all: there the last one drawn wins, so the nearest goes last
    if (near0 && this.cutAt > 0) { const dep = (i) => { const j = i * 4; return Z[0] * P[j] + Z[1] * P[j + 1] + Z[2] * P[j + 2] + Z[3]; }; let a = 0, b = 0; const B = Flock.b.length < n ? (Flock.b = new Uint32Array(n + 1024)) : Flock.b; for (let i = 0; i < n; i++) if (dep(to[i]) < this.cutAt) B[b++] = to[i]; else to[a++] = to[i]; for (let i = b - 1; i >= 0; i--) to[a++] = B[i]; }
    return n;
  }
  // band: depth of the sharp layer and its half width; what the lens blurs anyway stays simple
  split(to, n, Z, K, [fd, fz]) {
    if (this.spec.px) return this.sizes(to, n, Z, K);
    const { near: N, spec: S, P } = this, reach = K / (S.lo * 0.92); if (Flock.a.length < n) { Flock.a = new Uint32Array(n + 1024); Flock.b = new Uint32Array(n + 1024); } if (Flock.d.length < n) Flock.d = new Float32Array(n + 1024);
    const A = Flock.a, B = Flock.b, D = Flock.d; for (let i = 0; i < n; i++) { const j = to[i] * 4; D[i] = Z[0] * P[j] + Z[1] * P[j + 1] + Z[2] * P[j + 2] + Z[3]; } const w = layer(D, n, N.pairs[0][1].count, reach, fd, fz); let a = 0, b = 0;
    for (let i = 0; i < n; i++) if (D[i] < reach && Math.abs(D[i] - fd) < w) A[a++] = to[i]; else B[b++] = to[i];
    S.u.uNear.value.set(K, S.lo, S.hi, 0); S.u.uBand.value.set(fd, w, 0, 0); this.fill(N, A, a); this.fill(this.far, B, b); this.fine = a;
  }
  // the other case: the source shape is the good one, small things on the screen get a simple one. midPx: up to this size the simple shape, but with the good paint
  sizes(to, n, Z, K) {
    const { P, spec: S } = this; if (Flock.a.length < n) { Flock.a = new Uint32Array(n + 1024); Flock.b = new Uint32Array(n + 1024); } const A = Flock.a, B = Flock.b, M = this.mid ? (this.midTo ||= new Uint32Array(this.n0)) : A; let a = 0, b = 0, c = 0;
    for (let i = 0; i < n; i++) { const j = to[i] * 4, d = Z[0] * P[j] + Z[1] * P[j + 1] + Z[2] * P[j + 2] + Z[3], s = (P[j + 3] - 1) * 2 * K; if (s <= S.px * d) B[b++] = to[i]; else if (this.mid && s <= S.midPx * d) M[c++] = to[i]; else A[a++] = to[i]; } if (this.mid) this.fill(this.mid, M, c); this.fill(this.near, A, a); this.fill(this.far, B, b); this.fine = a;
  }
  fill({ mesh, g, pairs }, to, n) {
    if (n) for (const [a, b] of pairs) {
      const A = a.array, B = b.array, w = a.itemSize; if (w === 16) for (let i = 0, o = 0; i < n; i++, o += 16) { const q = to[i] * 16; for (let k = 0; k < 16; k++) B[o + k] = A[q + k]; } else if (w === 4) for (let i = 0, o = 0; i < n; i++, o += 4) { const q = to[i] * 4; B[o] = A[q]; B[o + 1] = A[q + 1]; B[o + 2] = A[q + 2]; B[o + 3] = A[q + 3]; } else for (let i = 0, o = 0; i < n; i++) { const q = to[i] * w; for (let k = 0; k < w; k++) B[o++] = A[q + k]; }
      b.clearUpdateRanges(); b.addUpdateRange(0, n * w); b.needsUpdate = true; }
    if (this.inst) mesh.count = n; else g.instanceCount = n; mesh.visible = n > 0;
  }
  dispose() { for (const q of [this.far, this.near, this.mid, ...this.mir]) if (q) { q.g.dispose(); if (this.inst) q.mesh.dispose(); } }
}
Flock.cnt = new Uint32Array(BINS); Flock.to = new Uint32Array(8192); Flock.a = new Uint32Array(8192); Flock.b = new Uint32Array(8192); Flock.d = new Float32Array(8192);

// the skin of the wood: patches near the lens go to the fine mesh, the rest stays in the plain one
class Skin {
  constructor(src) {
    const S = this.spec = src.userData.near, m = S.quads.length / 4, g = new THREE.BufferGeometry(); this.src = src; for (const k in src.geometry.attributes) g.setAttribute(k, src.geometry.attributes[k]);
    this.full = src.geometry.index.array; g.setIndex(new THREE.BufferAttribute(this.full.slice(), 1).setUsage(THREE.DynamicDrawUsage)); this.aQ = new THREE.InstancedBufferAttribute(new Float32Array(S.cap * 6), 4).setUsage(THREE.DynamicDrawUsage); S.geo.setAttribute('aQ', this.aQ); S.geo.instanceCount = 0;
    const kid = (geo, mat) => { const o = new THREE.Mesh(geo, mat); geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); o.frustumCulled = false; o.raycast = () => {}; o.userData = { type: 'lod' }; o.renderOrder = src.renderOrder; src.add(o); o.layers.set(0); return o; };
    this.rest = kid(g, src.material); this.fineM = kid(S.geo, S.mat); this.fineM.visible = false; src.layers.disable(0); this.m = m; this.whole = true; this.stamp = -1; this.pick = new Uint8Array(m); this.order = [];
  }
  run(F, Z, stamp, span, K, [fd, fz], eye) {
    if (this.stamp === stamp) return; this.stamp = stamp; const { spec: S, m, pick, order } = this, M = S.mid; order.length = 0; const reach = K / (S.lo * 0.9);
    for (let i = 0; i < m; i++) { const j = i * 7, x = M[j], y = M[j + 1], z = M[j + 2], r = M[j + 3]; pick[i] = 0; const d = Z[0] * x + Z[1] * y + Z[2] * z + Z[3]; if (d - r > reach || (fd && Math.abs(d - fd) > fz * 0.9 + r)) continue; if ((eye.x - x) * M[j + 4] + (eye.y - y) * M[j + 5] + (eye.z - z) * M[j + 6] < -0.35 * d) continue; let ok = true; for (let q = 0; q < 24; q += 4) if (F[q] * x + F[q + 1] * y + F[q + 2] * z + F[q + 3] < -r - 0.2) { ok = false; break; } if (ok) order.push(d, i); }
    let n = order.length / 2; if (Flock.d.length < n) Flock.d = new Float32Array(n + 1024); const D = Flock.d; for (let i = 0; i < n; i++) D[i] = order[i * 2]; const w = layer(D, n, S.cap, reach, fd, fz), room = this.aQ.count; { let k = 0; for (let i = 0; i < n; i++) if (Math.abs(D[i] - fd) < w + 0.4 && k < room) order[k++ * 2 + 1] = order[i * 2 + 1]; n = k; }
    const q = this.aQ.array; for (let i = 0; i < n; i++) { const k = order[i * 2 + 1]; pick[k] = 1; for (let c = 0; c < 4; c++) q[i * 4 + c] = S.quads[k * 4 + c]; } S.u.uNear.value.set(K, S.lo, S.hi, 0); S.u.uBand.value.set(fd, w, 0, 0); S.geo.instanceCount = n; this.fineM.visible = n > 0; this.fine = n;
    if (n) { this.aQ.clearUpdateRanges(); this.aQ.addUpdateRange(0, n * 4); this.aQ.needsUpdate = true; } if (!n && this.whole) return;
    const I = this.rest.geometry.index, A = I.array, B = this.full; let o = 0; for (let i = 0; i < m; i++) if (!pick[i]) { for (let c = 0; c < 6; c++) A[o++] = B[i * 6 + c]; } I.clearUpdateRanges(); I.addUpdateRange(0, o); I.needsUpdate = true; this.rest.geometry.setDrawRange(0, o); this.whole = !n;
  }
  dispose() { this.rest.geometry.dispose(); this.spec.geo.dispose(); this.spec.tex.dispose(); this.spec.mat.dispose(); }
}

// A still thing of many triangles: stones, the back wall, layers of moss on them. The triangles are put into handfuls that lie together and look
// the same way; the main camera gets only those handfuls that are in the frame and turned towards it. Half of a stone is always its far side.
class Shell {
  // pad: how far the shader may lift the surface, lean: how much it may tilt it, dry: only what is above the water is drawn,
  // loose(v): this corner is moved by the shader (head, tail), so its triangle is always drawn
  constructor(src, { pad = 0.05, lean = 0.05, dry = false, loose = null } = {}) {
    const both = src.material.side === THREE.DoubleSide;
    const g0 = src.geometry, I = g0.index.array, P = g0.attributes.position.array, m = this.m = I.length / 3, C = 3.2, bag = new Map(); this.src = src; this.dry = dry; this.stamp = -1; this.lv = null; this.room = m * 3;
    for (let t = 0; t < m; t++) { const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      let k = [Math.floor((P[a] + P[b] + P[c]) / 3 / C), Math.floor((P[a + 1] + P[b + 1] + P[c + 1]) / 3 / C), Math.floor((P[a + 2] + P[b + 2] + P[c + 2]) / 3 / C), Math.round(nx * 2.3), Math.round(ny * 2.3), Math.round(nz * 2.3)].join(), free = loose?.(I[t * 3]); if (free) k = 'free'; let q = bag.get(k); if (!q) bag.set(k, q = { t: [], n: [], s: [0, 0, 0] }); q.t.push(t); q.n.push(nx, ny, nz); q.s[0] += nx; q.s[1] += ny; q.s[2] += nz; }
    const n = this.n = bag.size, idx = this.idx = new I.constructor(m * 3), M = this.M = new Float32Array(n * 9), at = this.at = new Uint32Array(n + 1); let o = 0, j = 0;
    for (const { t, n: N, s: S } of bag.values()) {
      const b0 = [1e9, 1e9, 1e9], b1 = [-1e9, -1e9, -1e9], q = j * 9; at[j] = o; for (const i of t) for (let c = 0; c < 3; c++) { const v = I[i * 3 + c]; idx[o++] = v; for (let k = 0; k < 3; k++) { const x = P[v * 3 + k]; if (x < b0[k]) b0[k] = x; if (x > b1[k]) b1[k] = x; } }
      const l = Math.hypot(...S) || 1; let cone = 1; for (let i = 0; i < N.length; i += 3) cone = Math.min(cone, (N[i] * S[0] + N[i + 1] * S[1] + N[i + 2] * S[2]) / l);
      for (let k = 0; k < 3; k++) { M[q + k] = (b0[k] + b1[k]) / 2; M[q + 4 + k] = S[k] / l; } M[q + 3] = Math.hypot(b1[0] - b0[0], b1[1] - b0[1], b1[2] - b0[2]) / 2 + pad; M[q + 7] = cone > 0.1 && !both ? Math.min(1, Math.sqrt(1 - cone * cone) + 0.05 + lean) : 2; M[q + 8] = b1[1]; if (loose && loose(I[t[0] * 3])) M[q + 3] = 1e6; j++;      // 7: how far round the handful still shows an edge
    } at[n] = o;
    const g = new THREE.BufferGeometry(); for (const k in g0.attributes) g.setAttribute(k, g0.attributes[k]); g.setIndex(new THREE.BufferAttribute(idx.slice(), 1).setUsage(THREE.DynamicDrawUsage)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    let q; if (src.isInstancedMesh) { q = new THREE.InstancedMesh(g, src.material, 0); q.instanceMatrix = src.instanceMatrix; } else q = new THREE.Mesh(g, src.material); q.frustumCulled = false; q.raycast = () => {}; q.userData = { type: 'lod' }; q.renderOrder = src.renderOrder; src.add(q); q.layers.set(0); this.twin = q; src.layers.disable(0);
  }
  run(F, Z, stamp, span, K, band, eye, lv) {
    const { src, twin, M, at, idx, dry } = this, w = src.matrixWorld.elements, rigid = Math.abs(w[0] * w[0] + w[1] * w[1] + w[2] * w[2] - 1) + Math.abs(w[4] * w[4] + w[5] * w[5] + w[6] * w[6] - 1) + Math.abs(w[8] * w[8] + w[9] * w[9] + w[10] * w[10] - 1) < 1e-4 && !(src.geometry.drawRange.count < this.room && !dry); twin.visible = rigid; if (rigid) src.layers.disable(0); else { src.layers.enable(0); this.stamp = -1; return; }      // a bank that is being built up: all of it is drawn
    if (src.isInstancedMesh) { twin.count = src.count; if (!src.count) return; } const was = this.was ||= new Float32Array(16); let same = this.stamp === stamp && (!dry || Math.abs(this.lv - lv) < 0.1); for (let i = 0; i < 16; i++) if (Math.abs(was[i] - w[i]) > 1e-5) { same = false; was[i] = w[i]; } if (same) return; this.stamp = stamp; this.lv = lv;
    const I = twin.geometry.index, A = I.array; let o = 0; for (let i = 0, q = 0; i < this.n; i++, q += 9) {
      if (dry && M[q + 8] < lv - 1.2) continue; const X = M[q], Y = M[q + 1], Q = M[q + 2], r = M[q + 3], x = w[0] * X + w[4] * Y + w[8] * Q + w[12], y = w[1] * X + w[5] * Y + w[9] * Q + w[13], z = w[2] * X + w[6] * Y + w[10] * Q + w[14]; let ok = true; for (let k = 0; k < 24; k += 4) if (F[k] * x + F[k + 1] * y + F[k + 2] * z + F[k + 3] < -r) { ok = false; break; } if (!ok) continue;
      if (M[q + 7] < 1.5) { const a = x - eye.x, b = y - eye.y, c = z - eye.z, U = M[q + 4], V = M[q + 5], W = M[q + 6]; if (a * (w[0] * U + w[4] * V + w[8] * W) + b * (w[1] * U + w[5] * V + w[9] * W) + c * (w[2] * U + w[6] * V + w[10] * W) > M[q + 7] * Math.sqrt(a * a + b * b + c * c) + r) continue; }
      for (let k = at[i], e = at[i + 1]; k < e; k++) A[o++] = idx[k]; }
    if (o) { I.clearUpdateRanges(); I.addUpdateRange(0, o); I.needsUpdate = true; } twin.geometry.setDrawRange(0, o); this.shown = o / 3;
  }
  dispose() { this.twin.geometry.dispose(); }
}

const col = (a, i, o) => { o[0] = a[i * 16 + 12]; o[1] = a[i * 16 + 13]; o[2] = a[i * 16 + 14]; };
const size = (a, i) => { const q = i * 16; return Math.sqrt(Math.max(a[q] ** 2 + a[q + 1] ** 2 + a[q + 2] ** 2, a[q + 4] ** 2 + a[q + 5] ** 2 + a[q + 6] ** 2, a[q + 8] ** 2 + a[q + 9] ** 2 + a[q + 10] ** 2)); };

// leaves and petals of the bank: middle and reach come from the shape of the leaf itself, 1 cm more for the sway
const leaf = (m) => { const g = m.geometry, a = m.instanceMatrix.array; if (!g.boundingSphere) g.computeBoundingSphere(); const c = g.boundingSphere.center, R = g.boundingSphere.radius; return new Flock(m, (i, o) => { const q = i * 16; for (let k = 0; k < 3; k++) o[k] = a[q + k] * c.x + a[q + 4 + k] * c.y + a[q + 8 + k] * c.z + a[q + 12 + k]; }, (i) => size(a, i) * R + 1, m.userData.near); };

// moss does not grow under water: triangles of its fur are put in order of height and only those above the surface are drawn
function dryFur(m, lv) {
  const g = m.geometry; let H = g.userData.high; if (!H) { const I = g.index.array, y = g.attributes.position, n = I.length / 3, k = new Float32Array(n), o = Array.from({ length: n }, (_, i) => i); for (let i = 0; i < n; i++) k[i] = Math.max(y.getY(I[i * 3]), y.getY(I[i * 3 + 1]), y.getY(I[i * 3 + 2])); o.sort((a, b) => k[b] - k[a]); const J = new I.constructor(I.length); o.forEach((q, i) => { J[i * 3] = I[q * 3]; J[i * 3 + 1] = I[q * 3 + 1]; J[i * 3 + 2] = I[q * 3 + 2]; }); g.setIndex(new THREE.BufferAttribute(J, 1)); H = g.userData.high = Float32Array.from(o, (q) => k[q]); m.userData.lv = null; }
  if (m.userData.lv === lv) return; m.userData.lv = lv; let a = 0, b = H.length; while (a < b) { const c = (a + b) >> 1; H[c] > lv - 1.2 ? (a = c + 1) : (b = c); } g.setDrawRange(0, a * 3);
}

// one camera and what it needs to know about the last list made for it
const v4 = new THREE.Vector4(), inv = new THREE.Matrix4(), wide = new THREE.Matrix4();
class Gaze {
  constructor() { this.F = new Float32Array(24); this.Z = new Float32Array(4); this.span = [0, 1]; this.pv = new THREE.Matrix4(); this.corner = Array.from({ length: 8 }, () => new THREE.Vector4()); this.stamp = 0; this.dirty = true; }
  planes(m) { const F = this.F, e = m.elements, row = (i) => [e[i], e[4 + i], e[8 + i], e[12 + i]], w = row(3); let o = 0; for (let i = 0; i < 3; i++) { const r = row(i); for (const s of [1, -1]) { const a = w[0] + s * r[0], b = w[1] + s * r[1], c = w[2] + s * r[2], d = w[3] + s * r[3], l = 1 / (Math.hypot(a, b, c) || 1); F[o++] = a * l; F[o++] = b * l; F[o++] = c * l; F[o++] = d * l; } } }
  // how far the edges of the old frame, near and deep, have moved in the new one (1 = half a frame)
  drift() { let d = 0; for (const c of this.corner) { v4.copy(c).applyMatrix4(this.pv); if (v4.w < 0.05) return 9; d = Math.max(d, Math.abs(v4.x / v4.w - c.u), Math.abs(v4.y / v4.w - c.v)); } return d; }
  keep(camera) { const { span, corner } = this; inv.copy(this.pv).invert(); const n = camera.near, f = camera.far, d0 = Math.max(n, span[0]), d1 = Math.max(d0 + 1, span[1]); corner.forEach((c, i) => { c.u = i & 1 ? 1 : -1; c.v = i & 2 ? 1 : -1; const A = v4.set(c.u, c.v, -1, 1).applyMatrix4(inv), ax = A.x / A.w, ay = A.y / A.w, az = A.z / A.w, B = v4.set(c.u, c.v, 1, 1).applyMatrix4(inv), t = ((i & 4 ? d1 : d0) - n) / (f - n); c.set(ax + (B.x / B.w - ax) * t, ay + (B.y / B.w - ay) * t, az + (B.z / B.w - az) * t, 1); }); }
  // box: half length, height, half width of the tank; slack: cm that leaves may be pushed
  look(camera, box, slack) {
    const { F, Z, span, pv } = this; pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (!this.dirty && this.drift() <= DRIFT) return; this.stamp++; this.dirty = false;
    wide.makeScale(1 / (1 + MARGIN), 1 / (1 + MARGIN), 1).multiply(pv); this.planes(wide); for (let o = 3; o < 24; o += 4) F[o] += slack + (o > 16 ? 6 : 0);     // near and far planes glide with the subject
    const e = camera.matrixWorldInverse.elements; Z[0] = -e[2]; Z[1] = -e[6]; Z[2] = -e[10]; Z[3] = -e[14]; span[0] = 1e9; span[1] = -1e9; for (let i = 0; i < 8; i++) { const d = Z[0] * (i & 1 ? box[0] : -box[0]) + Z[1] * (i & 2 ? box[1] : 0) + Z[2] * (i & 4 ? box[2] : -box[2]) + Z[3]; span[0] = Math.min(span[0], d); span[1] = Math.max(span[1], d); } span[0] = Math.max(span[0], 0); this.keep(camera);
  }
}

export function createNear() {
  const flocks = new Map(), main = new Gaze(), panes = [new Gaze(), new Gaze()], { F } = main, box = [0, 0, 0], bb = new THREE.Box3(), band = [0, 0], now = { level: 0, hL: 1, hW: 1 }; let level = -1, slack = 0, K0 = 1, land = null;
  // the box of a thing against the frame; the wide list planes are used, so nothing pops at the edge
  function inBox(m, pad, F) {
    const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox(); bb.copy(g.boundingBox).applyMatrix4(m.matrixWorld).expandByScalar(pad); let on = true;
    for (let q = 0; q < 24; q += 4) if (F[q] * (F[q] > 0 ? bb.max.x : bb.min.x) + F[q + 1] * (F[q + 1] > 0 ? bb.max.y : bb.min.y) + F[q + 2] * (F[q + 2] > 0 ? bb.max.z : bb.min.z) + F[q + 3] < 0) { on = false; break; } return on;
  }
  const box1 = (m, pad, obj) => { const on = inBox(m, pad, F); on ? obj.layers.enable(0) : obj.layers.disable(0); return on; };
  function watch(src, make) { let f = flocks.get(src); if (!f) flocks.set(src, f = make(src)); f.used = true; return f; }
  return {
    get list() { return [...flocks.values()]; }, get stamp() { return main.stamp; },
    // T: things of the tank; called once a frame after the camera is placed
    run(T, ctx, camera, lv, push, cat, K, fd = 0, fz = 0) {                         // lv: water level; push: the farthest that an animal, the siphon or the bag can move a leaf now
      now.level = lv; now.hL = ctx.hL; now.hW = ctx.hW; for (const f of flocks.values()) f.used = false;
      if (T.soil) T.soil.renderOrder = fd ? 105 : 130; const grains = T.soilX?.[0]; if (grains && grains.userData.type === 'soil') watch(grains, (m) => { const a = m.instanceMatrix.array; const f = new Flock(m, (i, o) => col(a, i, o), (i) => size(a, i) * 1.5); f.ground = true; return f; });      // the ground is drawn in front of the cutting plane too (KEEP_NEAR in scene.js)
      if (T.moss) watch(T.moss.mesh, (m) => { const a = m.instanceMatrix.array; return new Flock(m, (i, o) => { col(a, i, o); o[0] += a[i * 16 + 4] * 0.5; o[1] += a[i * 16 + 5] * 0.5; o[2] += a[i * 16 + 6] * 0.5; }, (i) => size(a, i) * 0.95 + 0.4, m.userData.near); });
      if (T.wood?.userData.near && T.wood.parent) watch(T.wood, (m) => new Skin(m));
      if (T.stems) for (const m of T.stems.meshes) watch(m, stemFlock(now));
      if (T.land) for (const m of (T.land.shells ||= T.land.grp.children.filter((q) => q.isMesh && q.geometry.index && ['stone', 'back', 'moss'].includes(q.userData.type) && !(q.isInstancedMesh && q.userData.type !== 'moss')))) watch(m, (q) => new Shell(q, q.isInstancedMesh ? { pad: 1.2, lean: 0.12, dry: true } : {}));
      if (cat) for (const m of cat.children) if (m.isInstancedMesh && m.visible && m.geometry.attributes.aFur) watch(m, (q) => { const a = q.geometry.attributes.aFur.array; return new Shell(q, { pad: 2.2, lean: 0.18, loose: (v) => a[v * 4 + 3] > 0.5 }); });      // fur of the far side of the cat; head and tail move and are drawn whole
      if (T.solid) for (const m of T.solid) watch(m, (q) => new Shell(q));      // lamp, filter, silicone
      if (T.floats) for (const m of [T.floats.leaves, T.floats.roots]) { let on = true; for (let q = 0; q < 24; q += 4) if (Math.abs(F[q]) * ctx.hL + F[q + 1] * (F[q + 1] > 0 ? lv + 2 : lv - 12) + Math.abs(F[q + 2]) * ctx.hW + F[q + 3] < 0) { on = false; break; } on ? m.layers.enable(0) : m.layers.disable(0); }      // plants on the water: all or nothing

      if (T.land) for (const m of (T.land.greens ||= [T.land.fern, T.land.strap, T.land.oval, ...T.land.grp.children.filter((q) => q.isInstancedMesh && q.userData.type === 'green' && q !== T.land.fern && q !== T.land.strap && q !== T.land.oval)])) watch(m, leaf);
      for (const [k, f] of flocks) if (!f.used) { f.dispose(); flocks.delete(k); }
      // stems lie on the surface: when the water moves their middles move too
      if (Math.abs(lv - level) > 0.02) { level = lv; for (const f of flocks.values()) if (f.wet) { f.read0 = -1; f.stamp = -1; for (const m of f.mir) m.stamp = -1; } }
      box[0] = ctx.hL + 1; box[1] = ctx.H + 1; box[2] = ctx.hW + 1; land = T.land || null;
      if (Math.abs(fd - band[0]) > 0.7 || Math.abs(fz - band[1]) > 0.7) { band[0] = fd; band[1] = fz; main.dirty = true; } if (Math.abs(K - K0) > K0 * 0.02) { K0 = K; main.dirty = true; } if (push > slack || push < slack - 1) { slack = push + 0.3; main.dirty = panes[0].dirty = panes[1].dirty = true; }
      { const g = grains && flocks.get(grains), c = fd ? camera.near + 0.3 : 0; if (g && Math.abs((g.cutAt || 0) - c) > 0.15) { g.cutAt = c; g.stamp = -1; } } main.look(camera, box, slack); for (const f of flocks.values()) f.run(F, main.Z, main.stamp, main.span, K, band, camera.position, lv);
      // whole things: the fur of moss on stones and on the bank, the cat
      if (T.land) for (const m of (T.land.furs ||= T.land.grp.children.filter((q) => q.isInstancedMesh && q.userData.type === 'moss'))) dryFur(m, lv);
      if (cat) for (const m of cat.children) if (m.isInstancedMesh && m.visible) { const on = inBox(m, 9, F); for (const o of m.children) on ? o.layers.enable(0) : o.layers.disable(0); for (const o of cat.children) if (o !== m && !o.isInstancedMesh) on ? o.layers.enable(0) : o.layers.disable(0); }
    },
    // before a mirror is drawn. k: 0 left pane, 1 right pane, 2 the surface from below
    mirror(k, camera) {
      const g = panes[k]; if (g) { g.look(camera, box, slack); for (const f of flocks.values()) f.glass?.(k, g.F, g.Z, g.stamp, g.span); } if (land?.furs) for (const m of land.furs) !g || inBox(m, 1.5, g.F) ? m.layers.enable(1) : m.layers.disable(1);
    },
    dispose() { for (const f of flocks.values()) f.dispose(); flocks.clear(); },
  };
}

// a whorl of a stem: its middle is found as in the vertex shader (stemRest in scene.js), the radius covers leaves, sway and animals that push it
const fr = (x) => x - Math.floor(x), sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function stemFlock(now) {
  return (m) => {
    const g = m.geometry, A = g.attributes.aS0.array, B = g.attributes.aS1.array, C = g.attributes.aS2.array;
    const f = new Flock(m, (i, o) => {
      const q = i * 4, s = B[q], bx = A[q], by = A[q + 1], bz = A[q + 2], cx = C[q], cz = C[q + 1], ph = B[q + 3], wl = now.level - 0.35, dl = by + 3.4 + 1.8 * fr(bx * 7.31 + bz * 3.7), dry = wl <= dl ? 1 : 0; let x = bx + cx * s * s * 0.011, y = by + s, z = bz + cz * s * s * 0.011; const over = Math.max(y - Math.max(wl, dl), 0);
      y -= over * (1.02 + 0.4 * dry * sm(0, 5, over)); y = Math.max(y, by + Math.min(s, 0.25 + 0.4 * fr(ph * 3.1))); const nx = cx + 0.001, nz = cz + 0.002, l = Math.hypot(nx, nz) || 1; x += nx / l * over * 0.92 + Math.sin(over * 0.6 + ph) * over * 0.12; z += nz / l * over * 0.92 + Math.cos(over * 0.5 + ph) * over * 0.12;
      o[0] = Math.max(-now.hL + 0.7, Math.min(now.hL - 0.7, x)); o[1] = y; o[2] = Math.max(-now.hW + 0.7, Math.min(now.hW - 0.7, z));
    }, (i) => C[i * 4 + 2] * 1.65 + 0.4 + 0.8 * Math.pow(Math.min(1.6, B[i * 4] / 14), 1.5), m.userData.near); f.wet = true; return f;
  };
}
