// Game modes: each turns a mode id + options into an engine config.

import { MODERN_RULES, CLASSIC_RULES, FPS, MIN_WIDTH, MAX_WIDTH, W } from './game.js';

/** Speed curve for the modern modes: seconds per row shrink each level. */
export function levelGravity(level) {
  const l = Math.min(Math.max(level, 1), 20);
  const secondsPerRow = Math.pow(0.8 - (l - 1) * 0.007, l - 1);
  return Math.min(20, 1 / (FPS * secondsPerRow));
}

/** Classic speed: frames per row, LanStack's own curve. */
export function classicFramesPerRow(level) {
  return Math.max(1, Math.round(48 * Math.pow(0.82, level)));
}

export const MODES = {
  classic: {
    name: 'Classic',
    blurb: 'Old-school rules. No hold, one preview, no hard drop. How long can you last?',
    result: 'score',
    options: { startLevel: 0 },
  },
  sprint: {
    name: 'Sprint',
    blurb: 'Clear 40 lines as fast as you can.',
    result: 'time',
    options: {},
  },
  blitz: {
    name: 'Blitz',
    blurb: 'Two minutes. Score as high as you can. Speed rises as you clear.',
    result: 'score',
    options: {},
  },
  marathon: {
    name: 'Marathon',
    blurb: 'Modern rules, 150 lines, a new level every 10.',
    result: 'score',
    options: {},
  },
  zen: {
    name: 'Zen',
    blurb: 'Endless and slow. Topping out just clears the board.',
    result: 'lines',
    options: {},
  },
  finesse: {
    name: 'Finesse',
    blurb: 'Training: place every piece with the fewest key presses. Faults show you the shortest way.',
    result: 'percent',
    options: { drill: 'targets', pieces: 50, strict: false, use180: true },
  },
  custom: {
    name: 'Custom',
    blurb: 'Your own board width, gravity, goal, previews and starting garbage.',
    result: 'lines',
    options: { width: 10, gravity: 0.02, goalLines: 0, hold: true, previews: 5, startGarbage: 0, levelUp: false },
  },
};

export const MODE_ORDER = ['classic', 'sprint', 'blitz', 'marathon', 'zen', 'finesse', 'custom'];

/**
 * @param {string} mode
 * @param {object} options  mode options (see MODES[mode].options)
 * @param {{das:number, arr:number, sdf:number}} handling
 * @param {number} seed
 */
export function modeConfig(mode, options, handling, seed) {
  const opts = { ...(MODES[mode]?.options || {}), ...(options || {}) };
  switch (mode) {
    case 'classic': {
      const start = clampInt(opts.startLevel, 0, 19);
      const level = (g) => start + Math.floor(g.stats.lines / 10);
      return { seed, rules: CLASSIC_RULES, handling, level, gravity: (g) => 1 / classicFramesPerRow(g.level) };
    }
    case 'sprint':
      return { seed, rules: MODERN_RULES, handling, gravity: () => 0.02, goal: { lines: 40 } };
    case 'blitz': {
      const level = (g) => Math.min(15, 1 + Math.floor(g.stats.lines / 8));
      return { seed, rules: MODERN_RULES, handling, level, gravity: (g) => levelGravity(g.level), goal: { frames: 120 * FPS } };
    }
    case 'marathon': {
      const level = (g) => Math.min(15, 1 + Math.floor(g.stats.lines / 10));
      return { seed, rules: MODERN_RULES, handling, level, gravity: (g) => levelGravity(g.level), goal: { lines: 150 } };
    }
    case 'zen':
      return { seed, rules: { ...MODERN_RULES, topoutResets: true }, handling, gravity: () => 0.02 };
    case 'custom': {
      const rules = { ...MODERN_RULES, hold: !!opts.hold, previews: clampInt(opts.previews, 1, 6) };
      const base = Math.min(20, Math.max(0, Number(opts.gravity) || 0));
      const level = opts.levelUp ? (g) => Math.min(15, 1 + Math.floor(g.stats.lines / 10)) : undefined;
      const gravity = opts.levelUp ? (g) => Math.max(base, levelGravity(g.level)) : () => base;
      const goalLines = clampInt(opts.goalLines, 0, 999);
      return {
        seed, rules, handling, level, gravity,
        width: clampInt(opts.width, MIN_WIDTH, MAX_WIDTH),
        goal: goalLines ? { lines: goalLines } : {},
        startGarbage: clampInt(opts.startGarbage, 0, 18),
      };
    }
    case 'finesse': {
      const drill = opts.drill !== 'free';
      const rules = { ...MODERN_RULES, finesse: true, finesse180: opts.use180 !== false, drill, hold: !drill };
      const pieces = clampInt(opts.pieces, 0, 1000);
      return {
        seed, rules, handling,
        gravity: () => (drill ? 0 : 0.02),
        goal: drill ? (pieces ? { pieces } : {}) : { lines: 40 },
      };
    }
    case 'versus':
      return versusConfig(opts, handling, seed);
    default:
      throw new Error(`Unknown mode: ${mode}`);
  }
}

export const GRAVITY_PRESETS = { low: 0.02, normal: 0.05, high: 0.15 };

/** Versus: gravity from the room settings, optionally rising every 30 seconds. */
export function versusConfig(settings, handling, seed) {
  const base = GRAVITY_PRESETS[settings.gravity] ?? GRAVITY_PRESETS.normal;
  const rise = settings.speedUp !== false;
  const gravity = (g) => Math.min(20, rise ? base * Math.pow(1.25, Math.floor(g.frame / (30 * FPS))) : base);
  return { seed, rules: MODERN_RULES, handling, gravity, width: clampInt(settings.width ?? W, MIN_WIDTH, MAX_WIDTH) };
}

function clampInt(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
