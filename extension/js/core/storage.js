// Settings, personal bests and replays, kept on this PC only (chrome.storage.local,
// or localStorage when the page runs outside the extension during development).

const area = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local ? chrome.storage.local : null;

async function read(key, fallback) {
  try {
    if (area) {
      const got = await area.get(key);
      return got[key] === undefined ? fallback : got[key];
    }
    const raw = localStorage.getItem(`lanstack:${key}`);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

async function write(key, value) {
  try {
    if (area) await area.set({ [key]: value });
    else localStorage.setItem(`lanstack:${key}`, JSON.stringify(value));
  } catch (e) {
    console.warn('LanStack could not save', key, e);
  }
}

export const DEFAULT_KEYS = {
  left: ['ArrowLeft', ''],
  right: ['ArrowRight', ''],
  soft: ['ArrowDown', ''],
  hard: ['Space', ''],
  cw: ['ArrowUp', 'KeyX'],
  ccw: ['KeyZ', 'ControlLeft'],
  r180: ['KeyA', ''],
  hold: ['KeyC', 'ShiftLeft'],
  retry: ['KeyR', ''],
  pause: ['Escape', ''],
};

export const ACTION_LABELS = {
  left: 'Move left',
  right: 'Move right',
  soft: 'Soft drop',
  hard: 'Hard drop',
  cw: 'Rotate clockwise',
  ccw: 'Rotate counter-clockwise',
  r180: 'Rotate 180°',
  hold: 'Hold',
  retry: 'Retry (solo)',
  pause: 'Pause / menu',
};

export function defaultSettings() {
  return {
    name: '',
    handling: { das: 10, arr: 2, sdf: 6 },
    keys: structuredClone(DEFAULT_KEYS),
    audio: { sfx: 0.6 },
    visual: { ghost: 0.3, grid: true, shake: true, particles: true, actionText: true },
    net: { port: 7420, lastHost: '', hosts: [], subnets: '' },
    targeting: 'random',
  };
}

function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(saved)) {
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = merge(base[k], saved[k]);
    else if (saved[k] !== undefined) out[k] = saved[k];
  }
  return out;
}

export async function loadSettings() {
  return merge(defaultSettings(), await read('settings', null));
}

let saveTimer = null;
export function saveSettings(settings) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => write('settings', settings), 200);
}

// ---------- records ----------

export async function loadRecords() {
  return read('records', {});
}

/** Lower is better for time, higher for score and lines. Returns true for a new best. */
export async function submitRecord(mode, entry) {
  const records = await loadRecords();
  const best = records[mode];
  const better = !best || (entry.kind === 'time' ? entry.value < best.value : entry.value > best.value);
  const totals = records._totals || { games: 0, pieces: 0, lines: 0, frames: 0 };
  totals.games++;
  totals.pieces += entry.pieces || 0;
  totals.lines += entry.lines || 0;
  totals.frames += entry.frames || 0;
  records._totals = totals;
  if (better) records[mode] = entry;
  await write('records', records);
  return better;
}

// ---------- replays ----------

const MAX_REPLAYS = 20;

export async function loadReplays() {
  return read('replays', []);
}

export async function saveReplay(replay) {
  const [replays, records] = await Promise.all([loadReplays(), loadRecords()]);
  const pinned = new Set(Object.values(records).map((r) => r && r.replayId).filter(Boolean));
  replays.unshift(replay);
  const kept = [];
  for (const r of replays) {
    if (kept.length < MAX_REPLAYS || pinned.has(r.id)) kept.push(r);
  }
  await write('replays', kept);
}

export async function deleteReplay(id) {
  const replays = await loadReplays();
  await write('replays', replays.filter((r) => r.id !== id));
}
