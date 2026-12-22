import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, W, H, MODERN_RULES, CLASSIC_RULES } from '../extension/js/engine/game.js';
import { SHAPES, TYPES, GARBAGE, kicks } from '../extension/js/engine/pieces.js';
import { Rng, bagRandomizer } from '../extension/js/engine/rng.js';
import { modeConfig } from '../extension/js/engine/modes.js';
import { attackFor, clearName } from '../extension/js/engine/scoring.js';

const press = (action) => [{ action, down: true }, { action, down: false }];
const flat = (handling = { das: 10, arr: 2, sdf: 6 }) => ({
  seed: 1, rules: MODERN_RULES, handling, gravity: () => 0,
});
const fillRow = (g, y, holes = []) => {
  for (let x = 0; x < W; x++) g.board[y * W + x] = holes.includes(x) ? 0 : GARBAGE;
};

test('every piece has four cells in every rotation, and four turns come back', () => {
  for (const t of TYPES) {
    for (let r = 0; r < 4; r++) assert.equal(SHAPES[t][r].length, 4);
    assert.deepEqual(SHAPES[t][0], SHAPES[t][0]);
  }
  // T pointing right after one clockwise turn.
  assert.deepEqual(SHAPES.T[1].sort(), [[1, 0], [1, 1], [1, 2], [2, 1]].sort());
});

test('kick tables cover every 90 and 180 turn', () => {
  for (const t of ['I', 'T']) {
    for (let from = 0; from < 4; from++) {
      for (const turn of [1, 2, 3]) assert.ok(kicks(t, from, (from + turn) % 4).length >= 1);
    }
  }
});

test('the seven-bag deals each piece once per bag', () => {
  const next = bagRandomizer(new Rng(42));
  for (let bag = 0; bag < 5; bag++) {
    const seen = new Set();
    for (let i = 0; i < 7; i++) seen.add(next());
    assert.equal(seen.size, 7);
  }
});

test('same seed and inputs give the same game', () => {
  const run = () => {
    const g = new Game(modeConfig('sprint', {}, { das: 10, arr: 2, sdf: 6 }, 1234));
    const script = ['left', 'cw', 'hard', 'right', 'hard', 'ccw', 'left', 'left', 'hard', 'hold', 'hard'];
    for (const a of script) {
      g.step(press(a));
      for (let i = 0; i < 5; i++) g.step();
    }
    return [Array.from(g.board).join(''), g.stats.pieces, g.queue.join('')];
  };
  assert.deepEqual(run(), run());
});

test('hard drop locks at the floor and spawns the next piece', () => {
  const g = new Game(flat());
  const first = g.piece.type;
  const next = g.queue[0];
  g.step(press('hard'));
  assert.equal(g.stats.pieces, 1);
  assert.equal(g.piece.type, next);
  assert.ok(first);
  let bottom = 0;
  for (let x = 0; x < W; x++) if (g.board[(H - 1) * W + x]) bottom++;
  assert.ok(bottom >= 1);
});

test('instant auto-repeat (ARR 0) slides to the wall once DAS is charged', () => {
  const g = new Game(flat({ das: 8, arr: 0, sdf: 6 }));
  g.step([{ action: 'right', down: true }]);
  for (let i = 0; i < 8; i++) g.step();
  const maxX = Math.max(...g.cells().map(([x]) => x));
  assert.equal(maxX, W - 1);
});

test('a vertical I into a well clears four lines: quad 4, plus 10 for the all clear', () => {
  const g = new Game(flat());
  for (let y = H - 4; y < H; y++) fillRow(g, y, [9]);
  g.piece = { type: 'I', x: 7, y: H - 6, rot: 1 };
  const out = g.step(press('hard'));
  const clear = out.find((e) => e.type === 'clear');
  assert.equal(clear.lines, 4);
  assert.ok(clear.allClear);
  assert.equal(clear.attack, 14);
  assert.equal(g.stats.quads, 1);
  assert.ok(g.board.every((v) => v === 0));
});

test('a quad with stack left over sends 4', () => {
  const g = new Game(flat());
  for (let y = H - 4; y < H; y++) fillRow(g, y, [9]);
  g.board[(H - 5) * W] = GARBAGE;
  g.piece = { type: 'I', x: 7, y: H - 6, rot: 1 };
  const clear = g.step(press('hard')).find((e) => e.type === 'clear');
  assert.equal(clear.attack, 4);
});

test('a T rotated into a slot is a T-spin double worth 4', () => {
  const g = new Game(flat());
  fillRow(g, H - 1, [4]);
  fillRow(g, H - 2, [3, 4, 5]);
  g.board[(H - 3) * W + 3] = GARBAGE; // overhang
  g.piece = { type: 'T', x: 3, y: H - 3, rot: 1 };
  g.lastAction = 'move';
  g.step(press('cw'));
  const out = g.step(press('hard'));
  const clear = out.find((e) => e.type === 'clear');
  assert.equal(clear.spin, 'full');
  assert.equal(clear.lines, 2);
  assert.equal(clear.attack, 4);
  assert.equal(clearName(clear), 'T-SPIN DOUBLE');
});

test('back-to-back hard clears add one', () => {
  assert.equal(attackFor({ lines: 4, spin: null, b2b: true, combo: 0, allClear: false }), 5);
  assert.equal(attackFor({ lines: 2, spin: null, b2b: false, combo: 4, allClear: false }), 2);
});

test('outgoing attack cancels incoming garbage before it lands', () => {
  const g = new Game(flat());
  g.receiveGarbage(3, 999);
  for (let y = H - 4; y < H; y++) fillRow(g, y, [9]);
  g.piece = { type: 'I', x: 7, y: H - 6, rot: 1 };
  const out = g.step(press('hard'));
  // 4 (quad) + 10 (all clear) = 14 attack, 3 cancel, 11 go out.
  assert.equal(g.pendingLines(), 0);
  assert.equal(out.find((e) => e.type === 'attack').lines, 11);
});

test('ready garbage rises on a lock that clears nothing, holes lined up', () => {
  const g = new Game(flat());
  g.receiveGarbage(2, 0);
  g.step(press('hard'));
  const holes = [];
  for (const y of [H - 1, H - 2]) {
    let filled = 0;
    for (let x = 0; x < W; x++) {
      if (g.board[y * W + x] === GARBAGE) filled++;
      else if (!g.board[y * W + x]) holes.push(x);
    }
    assert.equal(filled, 9);
  }
  assert.equal(holes[0], holes[1]);
});

test('hold swaps once per piece', () => {
  const g = new Game(flat());
  const first = g.piece.type;
  g.step(press('hold'));
  assert.equal(g.hold, first);
  const second = g.piece.type;
  g.step(press('hold'));
  assert.equal(g.piece.type, second, 'second hold in a row does nothing');
});

test('Classic: no hold, no hard drop, one preview', () => {
  const g = new Game(modeConfig('classic', {}, null, 7));
  assert.equal(g.rules.hold, CLASSIC_RULES.hold);
  const before = g.piece.type;
  g.step(press('hold'));
  assert.equal(g.piece.type, before);
  const y = g.piece.y;
  g.step(press('hard'));
  assert.ok(g.piece.y <= y + 1);
  assert.equal(g.previews().length, 1);
});

test('Classic: a piece locks when gravity can no longer move it, then waits before the next', () => {
  const g = new Game(modeConfig('classic', { startLevel: 19 }, null, 7));
  let frames = 0;
  while (g.stats.pieces === 0 && frames < 2000) { g.step(); frames++; }
  assert.equal(g.stats.pieces, 1);
  assert.equal(g.piece, null, 'entry delay before the next piece');
  for (let i = 0; i < 10; i++) g.step();
  assert.ok(g.piece);
});

test('Sprint finishes at 40 lines; Blitz at two minutes', () => {
  const s = new Game(modeConfig('sprint', {}, undefined, 3));
  s.stats.lines = 39;
  for (let y = H - 1; y < H; y++) fillRow(s, y, [0, 1, 2, 3]);
  s.piece = { type: 'I', x: 0, y: H - 3, rot: 0 };
  s.step(press('hard'));
  assert.equal(s.result.reason, 'goal');

  const b = new Game(modeConfig('blitz', {}, undefined, 3));
  b.frame = 120 * 60 - 1;
  b.step();
  assert.equal(b.result.reason, 'time');
});

test('topping out ends the game, except in Zen', () => {
  const g = new Game(flat());
  for (let y = 2; y < H; y++) fillRow(g, y, [0]);
  g.piece = null;
  g.spawn();
  assert.ok(g.over);

  const z = new Game(modeConfig('zen', {}, undefined, 3));
  for (let y = 2; y < H; y++) fillRow(z, y, [0]);
  z.piece = null;
  z.spawn();
  assert.ok(!z.over);
  assert.ok(z.piece);
});

test('Custom starting garbage puts messy rows on the board', () => {
  const g = new Game(modeConfig('custom', { startGarbage: 6 }, undefined, 9));
  let rows = 0;
  for (let y = 0; y < H; y++) if (g.board[y * W] === GARBAGE || g.board[y * W + 1] === GARBAGE) rows++;
  assert.equal(rows, 6);
});

// ---------- finesse and board width ----------
import { shortestPath, footprintKey, placements, spawnX } from '../extension/js/engine/finesse.js';

const atTop = (type, rot, x) => footprintKey(SHAPES[type][rot].map(([cx, cy]) => [x + cx, cy]));

test('finesse: fewest inputs for known spots on a 10-wide board', () => {
  assert.deepEqual(shortestPath('T', 10, atTop('T', 0, spawnX('T', 10))), [], 'staying put is free');
  assert.deepEqual(shortestPath('T', 10, atTop('T', 0, 0)), ['DL'], 'to the left wall: one held press');
  assert.equal(shortestPath('T', 10, atTop('T', 0, 1)).length, 2, 'two columns left: two taps');
  assert.deepEqual(shortestPath('O', 10, atTop('O', 0, 8)), ['DR']);
  assert.equal(shortestPath('I', 10, atTop('I', 1, -2)).length, 2, 'I upright against the left wall: turn + DAS');
  assert.deepEqual(shortestPath('T', 10, atTop('T', 2, spawnX('T', 10))), ['180'], 'upside-down T with 180');
  assert.equal(shortestPath('T', 10, atTop('T', 2, spawnX('T', 10)), false).length, 2, 'two turns without 180');
});

test('finesse: symmetric pieces have fewer distinct spots', () => {
  assert.equal(placements('O', 10).length, 9);
  assert.equal(placements('I', 10).length, 7 + 10);
  assert.equal(placements('T', 10).length, 8 + 9 + 8 + 9);
});

// Plays a move list through the engine the way a player would press keys.
function playPath(g, path) {
  const tap = (a) => { g.step([{ action: a, down: true }]); g.step([{ action: a, down: false }]); };
  for (const m of path) {
    if (m === 'L') tap('left');
    else if (m === 'R') tap('right');
    else if (m === 'CW') tap('cw');
    else if (m === 'CCW') tap('ccw');
    else if (m === '180') tap('r180');
    else {
      const a = m === 'DL' ? 'left' : 'right';
      g.step([{ action: a, down: true }]);
      for (let i = 0; i < 30; i++) g.step();
      g.step([{ action: a, down: false }]);
    }
  }
  return g.step(press('hard'));
}

test('finesse drill: the shortest way scores, extra presses are a fault', () => {
  const g = new Game(modeConfig('finesse', { drill: 'targets', pieces: 3 }, { das: 8, arr: 0, sdf: 6 }, 77));
  for (let i = 0; i < 2; i++) {
    const path = shortestPath(g.piece.type, g.w, g.target.key);
    const judged = playPath(g, path).find((e) => e.type === 'finesse');
    assert.equal(judged.onTarget, true, `piece ${i} lands on its target`);
    assert.equal(judged.ok, true);
    assert.ok(g.board.every((v) => v === 0), 'drill board is cleared after each piece');
  }
  // Third piece: waste two presses first.
  const path = shortestPath(g.piece.type, g.w, g.target.key);
  const judged = playPath(g, ['CW', 'CCW', ...path]).find((e) => e.type === 'finesse');
  assert.equal(judged.ok, false);
  assert.equal(judged.inputs, path.length + 2);
  assert.equal(g.stats.faults, 1);
  assert.equal(g.result.reason, 'goal', 'drill ends after its piece count');
  assert.ok(Math.abs(g.accuracy() - 200 / 3) < 0.01);
});

test('finesse free play skips soft-dropped pieces', () => {
  const g = new Game(modeConfig('finesse', { drill: 'free' }, undefined, 5));
  g.step([{ action: 'soft', down: true }]);
  g.step([{ action: 'soft', down: false }]);
  const judged = g.step(press('hard')).find((e) => e.type === 'finesse');
  assert.equal(judged.skipped, true);
  assert.equal(g.stats.judged, 0);
});

test('custom board width: pieces spawn inside and lines clear at that width', () => {
  const narrow = new Game(modeConfig('custom', { width: 4, gravity: 0 }, undefined, 2));
  assert.equal(narrow.w, 4);
  assert.equal(narrow.board.length, 4 * H);
  narrow.piece = { type: 'I', x: 0, y: H - 6, rot: 0 };
  const clear = narrow.step(press('hard')).find((e) => e.type === 'clear');
  assert.equal(clear.lines, 1, 'a flat I fills a 4-wide row');

  const wide = new Game(modeConfig('custom', { width: 16 }, undefined, 2));
  assert.ok(wide.cells().every(([x]) => x >= 0 && x < 16));
  assert.equal(new Game(modeConfig('custom', { width: 99 }, undefined, 2)).w, 16, 'clamped to 16');
});
