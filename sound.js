// Звук: пузыри фильтра, мотор и короткие отклики. Записи лежат в snd/, таблица в snd/map.js.
// Пока запись грузится или если она не загрузилась, тот же звук синтезируется на месте.
import { FIRST, HITS, BEDS } from './snd/map.js';
const DIR = new URL('./snd/', import.meta.url);
/* громкость каждой записи */
const VOL = {"drop": 0.348, "thud": 0.736, "plant": 0.398, "snip": 0.225, "plate": 0.512, "plug": 0.397, "zap": 0.442, "feeder": 0.164, "feed": 0.255, "pop": 0.283, "scrape": 0.202, "tick": 0.048, "click": 0.407, "no": 0.183, "good": 0.471, "bad": 0.67, "soft": 0.238, "sponge": 0.096, "sparse": 0.147, "internal": 0.086, "fall": 0.103, "pour": 0.22, "grains": 0.267, "rake": 0.15, "swirl": 0.211, "siphon": 0.088, "purr": 0.14, "pump": 0.038};
export function createSound() {
  let ac = null, out = null, noise = null, nextB = 0, nextF = 0, nextD = 0, fall = null, fizz = null, hum = null, motor = null, gurT = 0, on = false;
  const R = Math.random;
  /* динамик телефона слабый и без низов, поэтому там всё громче */
  const PHONE = !!window.matchMedia?.('(pointer: coarse)').matches, LOUD = PHONE ? 4 : 0.9;
  /* айфон глушит Web Audio, когда звонок выключен. Тип playback ставит игру в один ряд с музыкой и видео; на старых iOS то же делает тихая запись по кругу */
  let hush = null;
  function session(play) {
    const a = navigator.audioSession, want = play ? 'playback' : 'auto';
    if (a) { try { if (a.type !== want) a.type = want; } catch { /* нет */ } return; }
    if (!/iP(hone|ad|od)/.test(navigator.userAgent)) return;
    if (!play) return void hush?.pause();
    if (!hush) { const n = 4000, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer), w = (o, t) => [...t].forEach((c, i) => { b[o + i] = c.charCodeAt(0); }); w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true); hush = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); hush.loop = true; hush.setAttribute('playsinline', ''); }
    if (hush.paused) hush.play()?.catch(() => {});
  }
  function start() {
    session(true);
    if (ac) { if (ac.state !== 'running') ac.resume()?.catch?.(() => {}); return; }
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    ac = new A(); const c = ac.createDynamicsCompressor(); out = ac.createGain(); out.gain.value = LOUD; out.connect(c).connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = R() * 2 - 1; ac.resume()?.catch?.(() => {}); const u = ac.createBufferSource(); u.buffer = ac.createBuffer(1, 1, ac.sampleRate); u.connect(ac.destination); u.start(); // пустой звук прямо в касании отпирает iOS
    load('hits').then(() => load('pour', 'grains', 'rake', 'swirl', 'siphon'));
  }
  const ready = () => on && ac && ac.state === 'running';
  function tone(f0, f1, dur, vol, t = ac.currentTime, type = 'sine', att = 0.005) { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.03); }
  function hiss(f0, f1, q, dur, vol, t = ac.currentTime, att = 0.05) { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f).connect(g).connect(out); s.start(t, R()); s.stop(t + dur + 0.05); }
  const blob = (t, v = 1, lo = 240) => { const f = lo + 640 * R() ** 1.7, d = 0.03 + R() * 0.06; tone(f, f * (1.35 + R() * 0.9), d, (0.01 + 0.022 * R()) * v, t, 'sine', 0.006); };
  function loop(make) { const g = ac.createGain(); g.gain.value = 0; g.connect(out); const n = make(g); return { set: (v) => g.gain.setTargetAtTime(v, ac.currentTime, 0.4), n }; }
  /* звук, который длится, пока рука что-то делает: струя, песок, карточка по грунту, ложка в ведре */
  const FL = { pour: [700, 0.7, 0.085], grains: [3400, 0.6, 0.05], rake: [1500, 0.8, 0.045], swirl: [420, 0.9, 0.06] }, fl = {};
  function flowing(n, v, p) { const k = Math.max(0, Math.min(1, v)); if (run(n, k, 0.16, { rate: 0.88 + 0.26 * (p ?? 0.5) })) return; const [f0, q, vol] = FL[n], t = ac.currentTime; const o = fl[n] ||= (() => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.Q.value = q; f.frequency.value = f0; g.gain.value = 0; s.connect(f).connect(g).connect(out); s.start(0, R()); return { f, g, b: 0 }; })(); const a = Math.max(0, Math.min(1, v)); o.g.gain.cancelScheduledValues(t); o.g.gain.setTargetAtTime(vol * a, t, 0.06); o.g.gain.setTargetAtTime(0, t + 0.16, 0.07); o.f.frequency.setTargetAtTime(f0 * (0.65 + 0.8 * (p ?? 0.5)), t, 0.1);
    if (n === 'pour' && a > 0.03 && t > o.b) { o.b = t + 0.03 + R() * 0.07; for (let i = 0; i < 2; i++) blob(t + R() * 0.06, 0.7 + 1.3 * a, 170 + 230 * (p ?? 0.5)); } if (n === 'grains' && a > 0.05 && t > o.b) { o.b = t + 0.02 + R() * 0.03; tone(2400 + R() * 2600, 1500, 0.012, 0.010 * a, t, 'triangle', 0.001); } if (n === 'swirl' && a > 0.2 && t > o.b) { o.b = t + 0.12 + R() * 0.2; blob(t, 1.1 * a, 150); } }
  /* ── записи ── */
  const buf = {}, wait = {}, beds = {}, last = {}, lastT = {}; let shift = 0;
  function load(...names) {
    return Promise.all((names.length ? names : ['hits', ...Object.keys(BEDS)]).map((n) => wait[n] ||= (async () => {
      try {
        const r = await fetch(new URL(n + '.mp3', DIR)); if (!r.ok) throw 0; const raw = await r.arrayBuffer();
        const b = await new Promise((ok, no) => { const p = ac.decodeAudioData(raw, ok, no); p?.catch?.(no); });
        if (n === 'hits') { const d = b.getChannelData(0), N = Math.min(d.length, b.sampleRate * 0.65); let m = 0, i = 0; for (let j = 0; j < N; j++) m = Math.max(m, Math.abs(d[j])); while (i < N && Math.abs(d[i]) <= 0.1 * m) i++; shift = i / b.sampleRate - FIRST; } // mp3 в разных браузерах начинается с разной паузы
        buf[n] = b;
      } catch { buf[n] = null; }
    })()));
  }
  /* удар: каждый раз другой дубль и чуть другая высота */
  function hit(n, vol = 1, { rate = 1, at = 0, spread = 0.04, gap = 0.03 } = {}) {
    const t = ac.currentTime + at, L = HITS[n]; if (t - (lastT[n] ?? -9) < gap) return; lastT[n] = t;
    let i = Math.floor(R() * L.length); if (i === last[n]) i = (i + 1) % L.length; last[n] = i;
    const s = ac.createBufferSource(), g = ac.createGain(); s.buffer = buf.hits; s.playbackRate.value = rate * (1 + (R() * 2 - 1) * spread); g.gain.value = VOL[n] * vol; s.connect(g).connect(out); s.start(t, Math.max(0, L[i][0] + shift), L[i][1]);
  }
  /* петля: начинается со случайного места, громкость ведёт тот, кто её просит */
  function bed(n) {
    if (!buf[n]) { load(n); return null; }
    return beds[n] ||= (() => { const [a, b] = BEDS[n], s = ac.createBufferSource(), g = ac.createGain(); s.buffer = buf[n]; s.loop = true; s.loopStart = a; s.loopEnd = b; g.gain.value = 0; s.connect(g).connect(out); s.start(0, a + R() * (b - a)); return { g: g.gain, r: s.playbackRate }; })();
  }
  /* фон: true, если запись готова и синтез не нужен */
  function hold(n, v) { if (!v && !beds[n]) return false; const b = bed(n); if (!b) return false; b.g.setTargetAtTime(VOL[n] * v, ac.currentTime, 0.4); return true; }
  /* звук, пока длится дело: сам гаснет, если его перестали просить */
  function run(n, v, sec, { rate = 1, up = 0.06, down = 0.07 } = {}) { const b = bed(n); if (!b) return false; const t = ac.currentTime; b.g.cancelScheduledValues(t); b.g.setTargetAtTime(VOL[n] * v, t, up); b.g.setTargetAtTime(0, t + sec, down); b.r.setTargetAtTime(rate, t, 0.1); return true; }
  /* «касание» и «вопрос» остались синтезом: так выбрал Кирилл */
  const REC = {
    thud(k = 1) { hit('thud', Math.min(1.3, 0.35 + k), { rate: 1.14 - 0.24 * Math.min(1, k) }); }, bump(k = 1) { hit('thud', 0.45 * k, { rate: 1.3 }); },
    plug() { hit('plug'); hit('soft', 0.8, { at: 0.28, spread: 0 }); }, drip() { hit('drop'); }, drop() { hit('drop', 1, { at: 0.24 }); },
    feed() { hit('feed', 1, { gap: 0.3, spread: 0.08 }); }, tick() { hit('tick', 1, { spread: 0.1 }); },
    good() { hit('good', 1, { spread: 0 }); }, bad() { hit('bad', 1, { spread: 0 }); }, soft() { hit('soft', 1, { spread: 0 }); },
  };
  for (const n of ['pop', 'plant', 'click', 'no', 'zap', 'plate', 'scrape', 'snip', 'feeder']) REC[n] = () => hit(n);
  const LONG = { pour: (s = 2.3) => run('pour', 0.9, s, { up: 0.12, down: 0.16 }), siphon: () => run('siphon', 1, 0.7, { up: 0.05, down: 0.14 }), purr: () => run('purr', 1, 4.6, { up: 0.5, down: 0.6 }) };
  const FX = {
    thud(k = 1) { tone(150 - 45 * Math.min(1, k), 46, 0.20 + 0.10 * k, 0.16 * Math.min(1.3, 0.35 + k), undefined, 'sine', 0.003); hiss(900, 300, 0.7, 0.13, 0.05 * k, undefined, 0.004); const t = ac.currentTime; for (let i = 0; i < 6; i++) tone(2000 + R() * 1800, 1300, 0.016, 0.014, t + 0.04 + R() * 0.16, 'triangle', 0.001); },
    soft() { tone(330, 220, 0.12, 0.05); tone(660, 655, 0.35, 0.016, ac.currentTime + 0.04); }, pop() { tone(240, 760, 0.07, 0.12, undefined, 'sine', 0.003); hiss(1200, 400, 1, 0.05, 0.05, undefined, 0.003); },
    plant() { hiss(1800, 700, 0.9, 0.12, 0.05, undefined, 0.02); tone(210, 130, 0.09, 0.05); }, click() { tone(1900, 1500, 0.03, 0.06, undefined, 'triangle', 0.001); tone(784, 782, 0.5, 0.03, ac.currentTime + 0.05); }, tick() { tone(900, 700, 0.02, 0.02, undefined, 'triangle', 0.001); }, no() { tone(190, 150, 0.12, 0.05, undefined, 'triangle'); },
    plug() { tone(120, 60, 0.09, 0.14, undefined, 'square', 0.002); tone(2200, 900, 0.03, 0.05, ac.currentTime + 0.02, 'triangle', 0.001); tone(523, 522, 0.6, 0.03, ac.currentTime + 0.16); }, zap() { for (let i = 0; i < 4; i++) hiss(4200, 2600, 4, 0.03, 0.07, ac.currentTime + i * 0.05 + R() * 0.02, 0.002); }, plate() { const t = ac.currentTime; for (const [f, v] of [[1870, 0.035], [3120, 0.018], [4710, 0.010]]) tone(f, f * 0.998, 0.5, v, t, 'sine', 0.001); }, scrape() { hiss(1400, 900, 1.2, 0.16, 0.035, undefined, 0.03); },
    snip() { tone(3200, 1800, 0.025, 0.05, undefined, 'triangle', 0.001); tone(2600, 1300, 0.03, 0.05, ac.currentTime + 0.05, 'triangle', 0.001); },
    drip() { tone(620, 1500, 0.07, 0.1); tone(1250, 900, 0.16, 0.025, ac.currentTime + 0.05); }, bump(k = 1) { tone(110, 55, 0.12, 0.10 * k, undefined, 'sine', 0.003); hiss(500, 250, 0.8, 0.06, 0.04 * k, undefined, 0.003); },
    tap() { tone(520, 380, 0.045, 0.03); },
    drop() { const t = ac.currentTime + 0.24; tone(620, 1500, 0.07, 0.1, t); tone(1250, 900, 0.16, 0.025, t + 0.05); },
    pour(s = 2.3) { hiss(500, 1300, 0.8, s, 0.07, undefined, 0.25); const t = ac.currentTime; for (let i = 0; i < s * 20; i++) blob(t + 0.1 + R() * (s - 0.2), 1.7, 180 + (i / s) * 11); },
    siphon() { const t = ac.currentTime; if (t < gurT) return; gurT = t + 0.16; hiss(260 + R() * 160, 420 + R() * 200, 3, 0.24, 0.06, t, 0.04); for (let i = 0; i < 3; i++) blob(t + R() * 0.16, 1.5, 130); },
    feeder() { const t = ac.currentTime; hiss(320, 300, 5, 1.7, 0.035, t, 0.08); for (let i = 0; i < 34; i++) tone(210 + 20 * R(), 190, 0.03, 0.012, t + i * 0.05, 'square', 0.002); for (let i = 0; i < 12; i++) tone(1700 + R() * 1200, 900, 0.02, 0.018, t + 0.5 + R() * 0.8, 'triangle', 0.002); },
    feed() { const t = ac.currentTime; for (let i = 0; i < 9; i++) tone(1500 + R() * 900, 900, 0.022, 0.022, t + 0.12 + R() * 0.4, 'triangle', 0.002); },
    good() { const t = ac.currentTime; [[523, 0], [784, 0.12], [1047, 0.26]].forEach(([f, d]) => { tone(f, f * 0.998, 0.7, 0.045, t + d); tone(f * 3.98, f * 3.9, 0.12, 0.007, t + d); }); },
    bad() { const t = ac.currentTime; tone(233, 226, 0.7, 0.07, t, 'sine', 0.03); tone(277, 262, 0.9, 0.045, t + 0.16, 'sine', 0.04); },
    note() { const t = ac.currentTime; tone(659, 657, 0.5, 0.035, t); tone(880, 878, 0.6, 0.025, t + 0.1); },
    purr() { const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), am = ac.createOscillator(), ag = ac.createGain(); s.buffer = noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 190; am.frequency.value = 24; ag.gain.value = 0.11; g.gain.value = 0.12; am.connect(ag).connect(g.gain); const e = ac.createGain(); e.gain.setValueAtTime(0.0001, t); for (let i = 0; i < 3; i++) { e.gain.linearRampToValueAtTime(1, t + i * 1.3 + 0.4); e.gain.linearRampToValueAtTime(0.35, t + i * 1.3 + 1.25); } e.gain.linearRampToValueAtTime(0.0001, t + 4.2); s.connect(f).connect(g).connect(e).connect(out); s.start(); am.start(); s.stop(t + 4.3); am.stop(t + 4.3); },
  };
  /* свернули игру: фильтр не должен журчать из фона */
  document.addEventListener('visibilitychange', () => { if (!on || !ac) return; try { if (document.hidden) { ac.suspend(); hush?.pause(); } else start(); } catch { /* нет */ } });
  return {
    toggle(v, quiet) { on = v; if (quiet) return; try { if (v) start(); else { ac?.suspend(); session(false); } } catch { /* звука не будет */ } },
    /* что со звуком на самом деле: off, wait (браузер ещё не разрешил) или on */
    state: () => (!on ? 'off' : ac?.state === 'running' ? 'on' : 'wait'),
    wake() { if (on) try { start(); } catch { /* нет */ } },
    flow(n, v, p) { if (n && ready()) try { flowing(n, v, p); } catch { /* нет */ } },
    load, play(n, x) { if (ready()) try { if (LONG[n]?.(x)) return; if (REC[n] && buf.hits) REC[n](x); else FX[n]?.(x); } catch { /* нет */ } },
    /* s: {filter, run, clog} — забитую губку и молчащий компрессор слышно */
    tick(s) {
      if (!ready()) return; const t = ac.currentTime, bub = s.run && s.filter === 'sponge', mot = s.run && s.filter === 'internal', k = 1 - 0.75 * Math.min(1, s.clog || 0);
      const c = Math.min(1, s.clog || 0), far = s.fall ? 0.4 : 1;
      const rSponge = hold('sponge', bub ? (1 - c) ** 0.8 : 0), rSparse = hold('sparse', bub && c > 0.15 ? 0.35 + 0.65 * c : 0), rPump = hold('pump', bub ? 1 : 0), rMotor = hold('internal', mot ? far * (1 - 0.6 * c) : 0), rFall = hold('fall', s.fall ? 0.92 + 0.08 * Math.sin(t * 0.37) : 0);
      if (bub && !rSponge && !rSparse) { if (nextB < t) nextB = t; while (nextB < t + 0.15) { blob(nextB, 0.85); if (R() < 0.12) blob(nextB + 0.01, 1.4, 160); nextB += (0.022 + R() * 0.085) / k; } }
      fizz ||= loop((g) => { const s2 = ac.createBufferSource(), f = ac.createBiquadFilter(); s2.buffer = noise; s2.loop = true; f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 0.7; s2.connect(f).connect(g); s2.start(); }); fizz.set(bub && !rSponge ? 0.0045 * k : mot && !rMotor ? 0.003 : 0);
      hum ||= loop((g) => { const o = ac.createOscillator(), f = ac.createBiquadFilter(); o.type = 'triangle'; o.frequency.value = 100; f.type = 'lowpass'; f.frequency.value = 260; o.connect(f).connect(g); o.start(); }); hum.set(bub && !rPump ? 0.011 : 0);
      motor ||= loop((g) => { const o = ac.createOscillator(), f = ac.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = 50; f.type = 'lowpass'; f.frequency.value = 180; o.connect(f).connect(g); o.start(); }); motor.set(mot && !rMotor ? (s.fall ? 0.007 : 0.02) : 0);
      // водопад на берегу: ровный шорох, поверх него капли и бульканье, изредка капает с крышки
      if ((s.fall && !rFall) || fall) { fall ||= loop((g) => { for (const [hz, q, v] of [[420, 0.5, 1], [1500, 0.6, 0.5], [4200, 0.8, 0.16]]) { const b = ac.createBufferSource(), f = ac.createBiquadFilter(), a = ac.createGain(); b.buffer = noise; b.loop = true; f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = q; a.gain.value = v; b.connect(f).connect(a).connect(g); b.start(0, R()); } }); fall.set(s.fall && !rFall ? 0.020 * (0.9 + 0.2 * Math.sin(t * 0.37)) : 0); }
      if (s.fall) { if (nextF < t) nextF = t; while (!rFall && nextF < t + 0.15) { blob(nextF, 0.55 + 0.5 * R(), 300 + 500 * R()); nextF += 0.04 + R() * R() * 0.32; } if (t > nextD) { if (nextD && buf.hits) hit('drop', 0.3, { rate: 1.1 + 0.4 * R() }); else if (nextD) { tone(900 + 500 * R(), 1900, 0.05, 0.022, t); tone(1500, 1200, 0.12, 0.008, t + 0.04); } nextD = t + 3 + R() * 11; } }
    },
  };
}
