// Finesse: the fewest key presses that take a piece from where it appears to where it lands.
//
// One input = one press: tap left/right (one column), hold left/right to slide to the wall
// (DAS, still one press), or a rotation. We search every reachable (column, rotation) at
// the top of an empty board, so tucks and spins under overhangs aren't judged here.

import { SHAPES, SIZE, kicks } from './pieces.js';

export const MOVES = ['CW', 'CCW', '180', 'DL', 'DR', 'L', 'R'];
export const MOVE_LABELS = { L: '←', R: '→', DL: 'DAS ←', DR: 'DAS →', CW: '↻', CCW: '↺', '180': '180°' };

/** Where a piece appears on a board `w` columns wide. */
export function spawnX(type, w) {
  return Math.floor((w - SIZE[type]) / 2);
}

/** Cells with their rows made relative, so the same spot matches at any height. */
export function footprintKey(cells) {
  let minY = Infinity;
  for (const [, y] of cells) minY = Math.min(minY, y);
  return cells
    .map(([x, y]) => `${x},${y - minY}`)
    .sort()
    .join(';');
}

/**
 * Shortest list of moves (see MOVES) that puts `type` on the footprint `goal`,
 * or null if no spot at the top of an empty board matches it.
 */
export function shortestPath(type, w, goal, use180 = true) {
  const shape = SHAPES[type];
  const inBounds = (x, rot) => shape[rot].every(([cx]) => x + cx >= 0 && x + cx < w);
  const keyOf = (x, rot) => footprintKey(shape[rot].map(([cx, cy]) => [x + cx, cy]));
  const turn = (x, rot, by) => {
    const to = (rot + by) % 4;
    for (const [dx] of kicks(type, rot, to)) if (inBounds(x + dx, to)) return [x + dx, to];
    return null;
  };
  const step = (x, rot, move) => {
    switch (move) {
      case 'L': return inBounds(x - 1, rot) ? [x - 1, rot] : null;
      case 'R': return inBounds(x + 1, rot) ? [x + 1, rot] : null;
      case 'DL': { let nx = x; while (inBounds(nx - 1, rot)) nx--; return nx === x ? null : [nx, rot]; }
      case 'DR': { let nx = x; while (inBounds(nx + 1, rot)) nx++; return nx === x ? null : [nx, rot]; }
      case 'CW': return turn(x, rot, 1);
      case 'CCW': return turn(x, rot, 3);
      case '180': return use180 ? turn(x, rot, 2) : null;
    }
    return null;
  };

  const start = [spawnX(type, w), 0];
  const seen = new Map([[start.join(','), null]]);
  const queue = [start];
  while (queue.length) {
    const [x, rot] = queue.shift();
    if (keyOf(x, rot) === goal) {
      const path = [];
      for (let k = `${x},${rot}`; seen.get(k); k = seen.get(k).from) path.unshift(seen.get(k).move);
      return path;
    }
    for (const move of MOVES) {
      const next = step(x, rot, move);
      if (!next) continue;
      const k = next.join(',');
      if (seen.has(k)) continue;
      seen.set(k, { from: `${x},${rot}`, move });
      queue.push(next);
    }
  }
  return null;
}

/** Every distinct spot a piece can be dropped into on an empty board. */
export function placements(type, w) {
  const shape = SHAPES[type];
  const out = [];
  const keys = new Set();
  for (let rot = 0; rot < 4; rot++) {
    for (let x = -3; x < w; x++) {
      const cells = shape[rot].map(([cx, cy]) => [x + cx, cy]);
      if (!cells.every(([cx]) => cx >= 0 && cx < w)) continue;
      const key = footprintKey(cells);
      if (keys.has(key)) continue;
      keys.add(key);
      out.push({ rot, x, key });
    }
  }
  return out;
}

export function describe(path) {
  return path.map((m) => MOVE_LABELS[m]).join('  ');
}
