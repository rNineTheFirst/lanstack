// LanStack's sound effects, made in code with Web Audio. No sound files.

let ctx = null;
let master = null;
let volume = 0.6;
let noiseBuffer = null;

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function setVolume(v) {
  volume = v;
  if (master) master.gain.value = v;
}

// Browsers only allow sound after the player has interacted with the page.
window.addEventListener('pointerdown', ensure, { once: true });
window.addEventListener('keydown', ensure, { once: true });

function tone({ freq, to, type = 'sine', dur = 0.08, vol = 0.3, delay = 0, attack = 0.004 }) {
  if (!ensure() || volume <= 0) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise({ dur = 0.1, vol = 0.2, delay = 0, freq = 1200, q = 0.8, type = 'lowpass' }) {
  if (!ensure() || volume <= 0) return;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + dur + 0.02);
}

// A pentatonic ladder so rising combos always sound in tune.
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31];
const note = (base, step) => base * Math.pow(2, LADDER[Math.min(step, LADDER.length - 1)] / 12);

export const sfx = {
  move() { tone({ freq: 1400, type: 'square', dur: 0.018, vol: 0.035 }); },
  rotate() { tone({ freq: 780, to: 1040, type: 'triangle', dur: 0.04, vol: 0.07 }); },
  spinRotate() {
    tone({ freq: 1200, to: 2400, type: 'triangle', dur: 0.09, vol: 0.09 });
    tone({ freq: 1800, to: 3000, type: 'sine', dur: 0.08, vol: 0.05, delay: 0.03 });
  },
  hold() {
    tone({ freq: 520, type: 'triangle', dur: 0.05, vol: 0.08 });
    tone({ freq: 780, type: 'triangle', dur: 0.06, vol: 0.08, delay: 0.045 });
  },
  hardDrop() {
    tone({ freq: 160, to: 55, type: 'sine', dur: 0.12, vol: 0.32 });
    noise({ dur: 0.06, vol: 0.12, freq: 900 });
  },
  lock() { noise({ dur: 0.04, vol: 0.08, freq: 2200, type: 'bandpass', q: 2 }); },
  clear(lines, combo, special) {
    const base = 392;
    const step = Math.max(0, combo);
    const n = Math.max(1, lines);
    for (let i = 0; i < n; i++) {
      tone({ freq: note(base, step + i * 2), type: special ? 'sawtooth' : 'triangle', dur: 0.16, vol: special ? 0.06 : 0.11, delay: i * 0.035 });
    }
    if (special) tone({ freq: note(base * 2, step + 4), type: 'sine', dur: 0.32, vol: 0.12, delay: 0.08 });
    noise({ dur: 0.14, vol: 0.05, freq: 4000, type: 'highpass' });
  },
  quad() {
    [0, 4, 7, 12].forEach((s, i) => tone({ freq: 330 * Math.pow(2, s / 12), type: 'sawtooth', dur: 0.3, vol: 0.06, delay: i * 0.04 }));
    tone({ freq: 1320, type: 'sine', dur: 0.4, vol: 0.1, delay: 0.16 });
  },
  allClear() {
    [0, 4, 7, 11, 14, 19].forEach((s, i) => tone({ freq: 440 * Math.pow(2, s / 12), type: 'triangle', dur: 0.4, vol: 0.09, delay: i * 0.06 }));
  },
  b2b() { tone({ freq: 2093, type: 'sine', dur: 0.2, vol: 0.06, delay: 0.05 }); },
  incoming() {
    tone({ freq: 110, to: 90, type: 'sawtooth', dur: 0.18, vol: 0.07 });
    tone({ freq: 220, type: 'square', dur: 0.05, vol: 0.03, delay: 0.1 });
  },
  garbageRise() {
    noise({ dur: 0.18, vol: 0.18, freq: 300 });
    tone({ freq: 70, to: 50, type: 'sine', dur: 0.2, vol: 0.25 });
  },
  levelUp() { [0, 7, 12].forEach((s, i) => tone({ freq: 523 * Math.pow(2, s / 12), type: 'square', dur: 0.08, vol: 0.05, delay: i * 0.07 })); },
  countdown() { tone({ freq: 660, type: 'square', dur: 0.1, vol: 0.07 }); },
  go() { tone({ freq: 1320, type: 'square', dur: 0.22, vol: 0.08 }); },
  topOut() {
    tone({ freq: 440, to: 80, type: 'sawtooth', dur: 0.7, vol: 0.1 });
    noise({ dur: 0.5, vol: 0.1, freq: 600 });
  },
  ko() {
    tone({ freq: 880, to: 1760, type: 'square', dur: 0.12, vol: 0.07 });
    tone({ freq: 1320, to: 2640, type: 'square', dur: 0.14, vol: 0.05, delay: 0.08 });
  },
  win() { [0, 4, 7, 12, 16].forEach((s, i) => tone({ freq: 523 * Math.pow(2, s / 12), type: 'triangle', dur: 0.3, vol: 0.1, delay: i * 0.09 })); },
  finish() { [0, 5, 9, 12].forEach((s, i) => tone({ freq: 587 * Math.pow(2, s / 12), type: 'triangle', dur: 0.25, vol: 0.1, delay: i * 0.08 })); },
  click() { tone({ freq: 1000, type: 'triangle', dur: 0.03, vol: 0.05 }); },
  fault() {
    tone({ freq: 330, to: 220, type: 'square', dur: 0.12, vol: 0.06 });
    tone({ freq: 247, to: 165, type: 'square', dur: 0.14, vol: 0.05, delay: 0.09 });
  },
};
