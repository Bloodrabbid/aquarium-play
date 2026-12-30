// tray.js — белый лоток для отбора: сам лоток, вода, надписи карандашом, сачок и палец, который переносит креветок.
import * as THREE from 'three';
import { createTray } from './creatures.js';
const L = 8.6, W = 10.8, HW = 3, WL = 2;

export function createTrayView({ scene, camera, renderer, planeY, rbox, high, calm }) {
  let seen = null, G = null, fish = null, net = null, water = null, on = { side() {}, look() {} }, a = null, from = null, moved = 0, t = 0, tags = [];
  function build() {
    G = new THREE.Group(); scene.add(G); const white = new THREE.MeshStandardMaterial({ color: 0xe9ecec, roughness: 0.42, fog: false }), add = (g, m, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); G.add(o); return o; };
    add(rbox(L + 1.1, 0.5, W + 1.1, 0.2, 2), white, 0, -0.26, 0); for (const s of [-1, 1]) { add(rbox(0.5, HW, W + 1.1, 0.2, 2), white, s * (L / 2 + 0.3), HW / 2 - 0.4, 0); add(rbox(L + 1.1, HW, 0.5, 0.2, 2), white, 0, HW / 2 - 0.4, s * (W / 2 + 0.3)); add(rbox(0.9, 0.35, W + 1.7, 0.15, 2), white, s * (L / 2 + 0.45), HW - 0.4, 0); add(rbox(L + 1.7, 0.35, 0.9, 0.15, 2), white, 0, HW - 0.4, s * (W / 2 + 0.45)); }
    add(rbox(L, 1.5, 0.26, 0.1, 2), new THREE.MeshStandardMaterial({ color: 0xc9d6d8, roughness: 0.25, transparent: true, opacity: 0.72, fog: false }), 0, 0.72, 0);
    const label = (text, z) => { const c = document.createElement('canvas'), q = c.getContext('2d'); c.width = 512; c.height = 96; const write = (text) => { q.clearRect(0, 0, 512, 96); q.font = '700 70px "Sofia Sans Condensed","Arial Narrow",sans-serif'; q.fillStyle = 'rgba(70,80,92,.55)'; q.textBaseline = 'middle'; q.fillText(text, 10, 50); }; write(text); const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 4; const m = add(new THREE.PlaneGeometry(4.2, 0.79), new THREE.MeshBasicMaterial({ map: x, transparent: true, depthWrite: false, fog: false }), -L / 2 + 2.3, 0.02, z); m.rotation.x = -Math.PI / 2; m.renderOrder = 1; return (t) => { write(t); x.needsUpdate = true; }; };
    tags = [label('отдать', -W / 2 + 0.9), label('остаются', 0.9)];
    water = add(new THREE.PlaneGeometry(L, W, 1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 } }, vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float t; varying vec3 p; float w(vec2 q){ return sin(q.x * .9 + t * .8 + sin(q.y * .7 + t * .5)) + sin(q.y * 1.3 - t * .7 + sin(q.x * .5)); }
        void main(){ vec2 q = p.xz; float a = w(q), c = pow(max(0., 1. - abs(w(q * 1.7 + a * .4)) * .8), 6.); vec2 e = smoothstep(vec2(0.), vec2(1.2), vec2(${(L / 2).toFixed(2)}, ${(W / 2).toFixed(2)}) - abs(q)); gl_FragColor = vec4(mix(vec3(.62, .78, .82), vec3(1.), c), .05 + .10 * c + .10 * (1. - e.x * e.y)); }` }), 0, WL, 0); water.renderOrder = 5;
    net = new THREE.Group(); const gm = new THREE.MeshStandardMaterial({ color: 0x2f7d5a, roughness: 0.5, fog: false }), ring = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.08, 8, 40).rotateX(Math.PI / 2), gm), stick = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 13, 10).rotateX(Math.PI / 2 - 0.42), gm); stick.position.set(0, 2.7, 7.6);
    const bag = new THREE.Mesh(new THREE.SphereGeometry(1.52, 24, 12, 0, 6.2832, Math.PI / 2, Math.PI / 2).scale(1, 0.62, 1), new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec2 u; void main(){ vec2 g = abs(fract(u * vec2(46., 34.)) - .5); float m = smoothstep(.34, .46, max(g.x, g.y)); gl_FragColor = vec4(.16, .42, .31, .12 + .45 * m); }' })); bag.renderOrder = 6; net.add(ring, stick, bag); net.visible = false; G.add(net);
    add(new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.8, fog: false }), 0, -0.56, 0);
    fish = createTray({ scene: G, quality: high ? 'high' : 'low', camera, renderer, L, W, water: WL, reducedMotion: calm });
  }
  const at = (x, y, h = 0.5) => planeY(x, y, h), P = new THREE.Vector3();
  return {
    size: { L, W }, get group() { return G; },
    open(list, hooks, names = ['отдать', 'остаются']) { if (!G) build(); tags.forEach((f, i) => f(names[i])); on = hooks; G.visible = true; a = seen = null; for (const q of fish.colony.all) q.laid = 0; fish.colony.all.length = 0; fish.colony.map.clear(); fish.update(list); },
    close() { if (G) { G.visible = false; net.visible = false; a = null; } }, shown: () => !!G?.visible,
    start(x, y) { const p = at(x, y); a = fish.pick(p.x, p.z); from = [x, y]; moved = 0; if (a) on.look(a.id); },
    move(x, y) { if (!a) return; moved = Math.max(moved, Math.hypot(x - from[0], y - from[1])); if (moved < 7) return; const p = at(x, y - 14, 2.6); P.set(Math.min(L / 2 - 1, Math.max(-L / 2 + 1, p.x)), 2.7, Math.min(W / 2 - 1, Math.max(-W / 2 + 1, p.z))); if (fish.held() !== a) fish.lift(a, P); else fish.carry(P); },
    end() { if (!a) return; const q = a; a = null; if (fish.held() === q) { const s = P.z < 0 ? 1 : 0, was = q.side || 0; fish.release(s); if (s !== was) on.side(q.id, s); } else if (seen === q.id) { const s = q.side ? 0 : 1; fish.send(q, s); on.side(q.id, s); } else seen = q.id; },   // первое касание рассматривает, второе переносит
    where: (id) => { const q = fish?.colony.map.get(id); return q && q.mid; }, side: (id) => fish?.side(id) || 0,
    tick(dt) { if (!G?.visible) return; t += dt; water.material.uniforms.t.value = calm ? 0 : t; fish.tick(dt); const h = fish.held(); net.visible = !!h; if (h) net.position.set(h.mid.x, h.mid.y + 0.35, h.mid.z); },
    dispose() { if (!G) return; fish.dispose(); G.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } }); G.removeFromParent(); G = null; },
  };
}
