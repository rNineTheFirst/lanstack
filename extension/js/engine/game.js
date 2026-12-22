// The LanStack game engine: pure, deterministic, 60 steps per second.
// Same seed + same config + same inputs on the same frames = the same game.
// Solo modes, LAN versus and replays all run on this.

import { SHAPES, SIZE, TYPE_ID, GARBAGE, kicks } from './pieces.js';
import { Rng, bagRandomizer, rerollRandomizer } from './rng.js';
import { attackFor, scoreFor, classicScoreFor } from './scoring.js';
import { footprintKey, shortestPath, placements } from './finesse.js';

export const W = 10; // default board width
export const MIN_WIDTH = 4;
export const MAX_WIDTH = 16;

export function clampWidth(w) {
  const n = Math.round(Number(w));
  return Number.isFinite(n) ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n)) : W;
}
export const H = 40;
export const VISIBLE = 20;
export const TOP = H - VISIBLE; // first visible row (20)
export const FPS = 60;

/** Input actions, in a fixed order so replays can store them as numbers. */
export const ACTIONS = ['left', 'right', 'soft', 'hard', 'cw', 'ccw', 'r180', 'hold'];

export const MODERN_RULES = {
  previews: 5,
  hold: true,
  hardDrop: true,
  ghost: true,
  kicks: true,
  randomizer: 'bag',
  lockDelay: 30,
  lockResets: 15,
  classicLock: false,
  are: 0,
  lineAre: 0,
  spins: true,
  classicScoring: false,
  garbageCap: 8,
  garbageDelay: 20,
  topoutResets: false,
  fixedHandling: null,
  finesse: false, // judge every piece's inputs against the fewest possible
  finesse180: true, // count 180° turns as one input in that judgement
  drill: false, // finesse target drill: a target per piece, board cleared after each
};

export const CLASSIC_RULES = {
  ...MODERN_RULES,
  previews: 1,
  hold: false,
  hardDrop: false,
  ghost: false,
  kicks: false,
  randomizer: 'reroll',
  lockDelay: 0,
  lockResets: 0,
  classicLock: true,
  are: 10,
  lineAre: 20,
  spins: false,
  classicScoring: true,
  fixedHandling: { das: 16, arr: 6, sdf: 0 },
};

export const DEFAULT_HANDLING = { das: 10, arr: 2, sdf: 6 };

export class Game {
  /**
   * @param {object} config
   * @param {number} config.seed
   * @param {object} config.rules        MODERN_RULES or CLASSIC_RULES, possibly tweaked
   * @param {(game: Game) => number} config.gravity  cells per frame
   * @param {(game: Game) => number} [config.level]  level from game state
   * @param {{lines?: number, frames?: number}} [config.goal]
   * @param {{das: number, arr: number, sdf: number}} [config.handling]
   * @param {number} [config.startGarbage] rows of garbage on the board at the start
   * @param {number} [config.width] columns, 4-16 (default 10)
   */
  constructor(config) {
    this.config = config;
    this.rules = { ...MODERN_RULES, ...config.rules };
    this.handling = this.rules.fixedHandling || { ...DEFAULT_HANDLING, ...config.handling };
    this.goal = config.goal || {};
    this.w = clampWidth(config.width ?? W);

    this.board = new Uint8Array(this.w * H);
    this.pieceRng = new Rng(config.seed);
    this.garbageRng = new Rng((config.seed ^ 0x9e3779b9) >>> 0);
    this.targetRng = new Rng((config.seed ^ 0x5bd1e995) >>> 0);
    this.target = null; // finesse drill: { rot, x, cells, key }
    this.pieceInputs = 0;
    this.pieceSoft = false;
    this.lastFinesse = null;
    this.nextType = this.rules.randomizer === 'reroll' ? rerollRandomizer(this.pieceRng) : bagRandomizer(this.pieceRng);
    this.queue = [];
    this.fillQueue();

    this.frame = 0;
    this.piece = null;
    this.hold = null;
    this.holdUsed = false;
    this.are = 0;
    this.clearingRows = [];

    this.held = { left: false, right: false, soft: false };
    this.dir = 0;
    this.dasTimer = 0;
    this.arrTimer = 0;
    this.gravityAcc = 0;
    this.lockTimer = 0;
    this.lockResetsUsed = 0;
    this.lowestY = -1;
    this.lastAction = null;
    this.lastKick = 0;

    this.pending = []; // incoming garbage: { lines, readyAt }
    this.combo = -1;
    this.b2b = -1;
    this.stats = {
      pieces: 0, lines: 0, score: 0, attack: 0, sent: 0, received: 0,
      garbageCleared: 0, singles: 0, doubles: 0, triples: 0, quads: 0,
      spins: 0, allClears: 0, maxCombo: 0, maxB2b: 0, inputs: 0,
      judged: 0, finesseOk: 0, faults: 0, streak: 0, maxStreak: 0,
    };
    this.level = config.level ? config.level(this) : 1;
    this.over = false;
    this.result = null;
    this.out = [];

    if (config.startGarbage) this.addCheese(config.startGarbage);
    this.spawn();
  }

  // ---------- queries ----------

  cells(piece = this.piece) {
    return SHAPES[piece.type][piece.rot].map(([x, y]) => [piece.x + x, piece.y + y]);
  }

  get(x, y) {
    return this.board[y * this.w + x];
  }

  fits(type, rot, px, py) {
    for (const [x, y] of SHAPES[type][rot]) {
      const bx = px + x;
      const by = py + y;
      if (bx < 0 || bx >= this.w || by >= H) return false;
      if (by >= 0 && this.board[by * this.w + bx]) return false;
    }
    return true;
  }

  canMove(dx, dy) {
    const p = this.piece;
    return !!p && this.fits(p.type, p.rot, p.x + dx, p.y + dy);
  }

  ghostY() {
    const p = this.piece;
    let y = p.y;
    while (this.fits(p.type, p.rot, p.x, y + 1)) y++;
    return y;
  }

  previews() {
    return this.queue.slice(0, this.rules.previews);
  }

  /** Highest filled row as a count of rows from the bottom (0 = empty board). */
  stackHeight() {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < this.w; x++) if (this.board[y * this.w + x]) return H - y;
    }
    return 0;
  }

  pendingLines() {
    return this.pending.reduce((n, g) => n + g.lines, 0);
  }

  seconds() {
    return this.frame / FPS;
  }

  // ---------- the step ----------

  /**
   * Advance one frame. `events` are the inputs that arrived since the last frame:
   * [{ action: 'left', down: true }, ...]. Returns what happened, for sound and effects.
   */
  step(events = []) {
    this.out = [];
    if (this.over) return this.out;

    for (const ev of events) this.input(ev.action, ev.down);

    if (this.are > 0) {
      this.are--;
      this.chargeDas();
      if (this.are === 0) {
        this.clearingRows = [];
        this.spawn();
      }
    } else if (this.piece) {
      this.autoShift();
      this.fall();
      if (this.piece && !this.rules.classicLock) this.checkLock();
    }

    this.frame++;
    if (!this.over && this.goal.frames && this.frame >= this.goal.frames) this.finish('time');
    return this.out;
  }

  input(action, down) {
    if (action === 'left' || action === 'right' || action === 'soft') {
      if (this.held[action] === down) return;
      this.held[action] = down;
    }
    if (down) this.stats.inputs++;
    const dir = action === 'left' ? -1 : action === 'right' ? 1 : 0;
    if (down && this.piece && this.are === 0) {
      if (dir || action === 'cw' || action === 'ccw' || (action === 'r180' && !this.rules.classicLock)) this.pieceInputs++;
      if (action === 'soft') this.pieceSoft = true;
    }

    if (dir) {
      if (down) {
        this.dir = dir;
        this.dasTimer = 0;
        this.arrTimer = 0;
        if (this.piece && this.are === 0) this.shift(dir);
      } else if (this.dir === dir) {
        const other = dir === -1 ? 'right' : 'left';
        this.dir = this.held[other] ? -dir : 0;
        this.dasTimer = 0;
        this.arrTimer = 0;
      }
      return;
    }
    if (!down || !this.piece || this.are > 0) return;

    switch (action) {
      case 'hard': if (this.rules.hardDrop) this.hardDrop(); break;
      case 'cw': this.rotate(1); break;
      case 'ccw': this.rotate(3); break;
      case 'r180': if (!this.rules.classicLock) this.rotate(2); break;
      case 'hold': this.doHold(); break;
    }
  }

  chargeDas() {
    if (this.dir && this.held[this.dir === -1 ? 'left' : 'right']) this.dasTimer++;
  }

  autoShift() {
    if (!this.dir || !this.held[this.dir === -1 ? 'left' : 'right']) return;
    const { das, arr } = this.handling;
    this.dasTimer++;
    if (this.dasTimer < das) return;
    if (arr === 0) {
      while (this.shift(this.dir));
      return;
    }
    if (this.dasTimer === das) {
      this.shift(this.dir);
      this.arrTimer = 0;
      return;
    }
    this.arrTimer++;
    if (this.arrTimer >= arr) {
      this.arrTimer = 0;
      this.shift(this.dir);
    }
  }

  softDropSpeed(g) {
    const { sdf } = this.handling;
    if (this.rules.classicLock) return Math.max(g, 0.5);
    if (sdf >= 41) return 40;
    return Math.max(g * sdf, sdf / 20);
  }

  fall() {
    const g = this.config.gravity(this);
    const speed = this.held.soft ? Math.max(g, this.softDropSpeed(g)) : g;
    this.gravityAcc += speed;
    let steps = 0;
    while (this.gravityAcc >= 1 && steps < H) {
      this.gravityAcc -= 1;
      steps++;
      if (this.canMove(0, 1)) {
        this.piece.y++;
        this.lastAction = 'drop';
        if (this.held.soft) this.stats.score += 1;
        this.noteLowest();
      } else {
        this.gravityAcc = 0;
        if (this.rules.classicLock) this.lock();
        break;
      }
    }
  }

  checkLock() {
    if (this.canMove(0, 1)) {
      this.lockTimer = 0;
      return;
    }
    this.lockTimer++;
    if (this.lockTimer >= this.rules.lockDelay) this.lock();
  }

  noteLowest() {
    if (this.piece.y > this.lowestY) {
      this.lowestY = this.piece.y;
      this.lockResetsUsed = 0;
    }
  }

  onGroundMove() {
    if (this.rules.classicLock) return;
    if (!this.canMove(0, 1) || this.lockTimer > 0) {
      if (this.lockResetsUsed < this.rules.lockResets) {
        this.lockTimer = 0;
        this.lockResetsUsed++;
      }
    }
  }

  // ---------- actions ----------

  shift(dir) {
    if (!this.canMove(dir, 0)) return false;
    this.piece.x += dir;
    this.lastAction = 'move';
    this.onGroundMove();
    this.out.push({ type: 'move' });
    return true;
  }

  rotate(turn) {
    const p = this.piece;
    const to = (p.rot + turn) % 4;
    const tests = this.rules.kicks ? kicks(p.type, p.rot, to) : [[0, 0]];
    for (let i = 0; i < tests.length; i++) {
      const [dx, dy] = tests[i];
      if (this.fits(p.type, to, p.x + dx, p.y + dy)) {
        p.x += dx;
        p.y += dy;
        p.rot = to;
        this.lastAction = 'rotate';
        this.lastKick = turn === 2 ? 0 : i;
        this.noteLowest();
        this.onGroundMove();
        this.out.push({ type: 'rotate', spin: this.spinType() !== null });
        return true;
      }
    }
    return false;
  }

  hardDrop() {
    const y = this.ghostY();
    const dist = y - this.piece.y;
    if (dist > 0) {
      this.piece.y = y;
      this.lastAction = 'drop';
    }
    this.stats.score += dist * 2;
    this.out.push({ type: 'harddrop', dist, cells: this.cells() });
    this.lock();
  }

  doHold() {
    if (!this.rules.hold || this.holdUsed) return;
    const current = this.piece.type;
    this.out.push({ type: 'hold' });
    if (this.hold) {
      const next = this.hold;
      this.hold = current;
      this.spawn(next);
    } else {
      this.hold = current;
      this.spawn();
    }
    this.holdUsed = true;
  }

  fillQueue() {
    while (this.queue.length < 7) this.queue.push(this.nextType());
  }

  spawn(type) {
    if (!type) {
      type = this.queue.shift();
      this.fillQueue();
      this.holdUsed = false;
    }
    const size = SIZE[type];
    const x = Math.floor((this.w - size) / 2);
    this.pieceInputs = 0;
    this.pieceSoft = false;
    if (this.rules.drill) this.target = this.makeTarget(type);
    const y = type === 'I' ? TOP - 3 : TOP - 2;
    this.piece = { type, x, y, rot: 0 };
    this.lockTimer = 0;
    this.lockResetsUsed = 0;
    this.gravityAcc = 0;
    this.lastAction = null;
    this.lastKick = 0;
    if (!this.fits(type, 0, x, y)) {
      this.topOut('blocked');
      return;
    }
    // Step into view right away if there's room.
    if (this.fits(type, 0, x, y + 1)) this.piece.y++;
    this.lowestY = this.piece.y;
  }

  /** 'full', 'mini' or null for the current T piece, by the three-corner rule. */
  spinType() {
    const p = this.piece;
    if (!this.rules.spins || !p || p.type !== 'T' || this.lastAction !== 'rotate') return null;
    const filled = ([cx, cy]) => {
      const x = p.x + cx;
      const y = p.y + cy;
      return x < 0 || x >= this.w || y >= H || (y >= 0 && this.board[y * this.w + x] !== 0);
    };
    const corners = [[0, 0], [2, 0], [2, 2], [0, 2]];
    const count = corners.filter(filled).length;
    if (count < 3) return null;
    const front = [[[0, 0], [2, 0]], [[2, 0], [2, 2]], [[2, 2], [0, 2]], [[0, 2], [0, 0]]][p.rot];
    if (front.every(filled) || this.lastKick === 4) return 'full';
    return 'mini';
  }

  lock() {
    const p = this.piece;
    const spin = this.spinType();
    const cells = this.cells();
    const id = TYPE_ID[p.type];
    for (const [x, y] of cells) if (y >= 0) this.board[y * this.w + x] = id;
    this.piece = null;
    this.stats.pieces++;
    if (this.rules.finesse) {
      this.lastFinesse = this.judgeFinesse(p.type, cells, spin);
      this.out.push({ type: 'finesse', ...this.lastFinesse });
    }

    if (cells.every(([, y]) => y < TOP)) {
      this.topOut('locked above');
      return;
    }

    // Clear full rows.
    const rows = [];
    let garbageRows = 0;
    for (let y = 0; y < H; y++) {
      let full = true;
      let garbage = false;
      for (let x = 0; x < this.w; x++) {
        const v = this.board[y * this.w + x];
        if (!v) { full = false; break; }
        if (v === GARBAGE) garbage = true;
      }
      if (full) {
        rows.push(y);
        if (garbage) garbageRows++;
      }
    }
    for (const row of rows) {
      this.board.copyWithin(this.w, 0, row * this.w);
      this.board.fill(0, 0, this.w);
    }
    const lines = rows.length;
    const allClear = lines > 0 && this.board.every((v) => v === 0);

    const prevLevel = this.level;
    const s = this.stats;
    s.lines += lines;
    s.garbageCleared += garbageRows;
    if (spin && lines > 0) s.spins++;
    if (lines === 1) s.singles++;
    else if (lines === 2) s.doubles++;
    else if (lines === 3) s.triples++;
    else if (lines === 4) s.quads++;
    if (allClear) s.allClears++;

    let attack = 0;
    if (lines > 0) {
      const hard = lines === 4 || !!spin;
      this.combo++;
      if (hard) this.b2b++;
      else this.b2b = -1;
      s.maxCombo = Math.max(s.maxCombo, this.combo);
      s.maxB2b = Math.max(s.maxB2b, this.b2b);
      attack = attackFor({ lines, spin, b2b: hard && this.b2b > 0, combo: this.combo, allClear });
    } else {
      this.combo = -1;
    }

    const level = this.level;
    if (this.rules.classicScoring) {
      s.score += classicScoreFor(lines, level);
    } else {
      s.score += scoreFor({ lines, spin, b2b: lines > 0 && (lines === 4 || !!spin) && this.b2b > 0, combo: this.combo, allClear, level });
    }

    // Outgoing attack cancels incoming garbage first.
    let left = attack;
    while (left > 0 && this.pending.length) {
      const take = Math.min(left, this.pending[0].lines);
      this.pending[0].lines -= take;
      left -= take;
      if (this.pending[0].lines === 0) this.pending.shift();
    }
    s.attack += attack;
    if (left > 0) {
      s.sent += left;
      this.out.push({ type: 'attack', lines: left });
    }

    if (lines > 0) {
      this.out.push({ type: 'clear', lines, rows, spin, b2b: this.b2b, combo: this.combo, allClear, attack });
    } else {
      this.out.push({ type: 'lock', spin, cells });
      this.applyGarbage();
      if (this.over) return;
    }

    if (this.config.level) {
      this.level = this.config.level(this);
      if (this.level !== prevLevel) this.out.push({ type: 'levelup', level: this.level });
    }

    if (this.rules.drill) {
      this.board.fill(0);
      this.pending = [];
    }

    if ((this.goal.lines && s.lines >= this.goal.lines) || (this.goal.pieces && s.pieces >= this.goal.pieces)) {
      this.finish('goal');
      return;
    }

    const are = this.rules.are + (lines > 0 ? this.rules.lineAre : 0);
    if (are > 0) {
      this.are = are;
      this.clearingRows = lines > 0 && this.rules.lineAre ? rows : [];
    } else {
      this.spawn();
    }
  }

  // ---------- finesse ----------

  /** A random spot for the next piece on the empty drill board, resting on the floor. */
  makeTarget(type) {
    const options = placements(type, this.w);
    const pick = options[this.targetRng.int(options.length)];
    const shape = SHAPES[type][pick.rot];
    const maxY = Math.max(...shape.map(([, y]) => y));
    const cells = shape.map(([cx, cy]) => [pick.x + cx, H - 1 - maxY + cy]);
    return { rot: pick.rot, x: pick.x, cells, key: footprintKey(cells) };
  }

  /** Compares this piece's presses with the fewest possible. Soft-dropped and spun pieces aren't judged. */
  judgeFinesse(type, cells, spin) {
    const inputs = this.pieceInputs;
    const target = this.rules.drill ? this.target : null;
    const onTarget = target ? footprintKey(cells) === target.key : true;
    if (!target && (this.pieceSoft || spin)) return { skipped: true, inputs, onTarget };
    const best = shortestPath(type, this.w, target ? target.key : footprintKey(cells), this.rules.finesse180);
    if (!best) return { skipped: true, inputs, onTarget };
    const ok = onTarget && inputs <= best.length;
    const s = this.stats;
    s.judged++;
    if (ok) {
      s.finesseOk++;
      s.streak++;
      s.maxStreak = Math.max(s.maxStreak, s.streak);
    } else {
      s.faults++;
      s.streak = 0;
    }
    return { skipped: false, ok, onTarget, inputs, best: best.length, path: best, pieceType: type };
  }

  accuracy() {
    const s = this.stats;
    return s.judged ? (s.finesseOk / s.judged) * 100 : 100;
  }

  // ---------- garbage ----------

  /** Queue garbage from an opponent. It lands after `delay` frames, on a lock that clears nothing. */
  receiveGarbage(lines, delay = this.rules.garbageDelay) {
    if (lines <= 0 || this.over) return;
    this.pending.push({ lines, readyAt: this.frame + delay });
    this.stats.received += lines;
    this.out.push({ type: 'incoming', lines });
  }

  applyGarbage() {
    let cap = this.rules.garbageCap;
    while (cap > 0 && this.pending.length && this.pending[0].readyAt <= this.frame) {
      const g = this.pending[0];
      const n = Math.min(cap, g.lines);
      if (g.hole === undefined) g.hole = this.garbageRng.int(this.w);
      this.addGarbageRows(n, g.hole);
      g.lines -= n;
      cap -= n;
      if (g.lines === 0) this.pending.shift();
      this.out.push({ type: 'garbage', lines: n });
      if (this.over) return;
    }
  }

  addGarbageRows(n, hole) {
    for (let i = 0; i < n * this.w; i++) {
      if (this.board[i]) {
        this.topOut('pushed out');
        return;
      }
    }
    this.board.copyWithin(0, n * this.w);
    for (let y = H - n; y < H; y++) {
      for (let x = 0; x < this.w; x++) this.board[y * this.w + x] = x === hole ? 0 : GARBAGE;
    }
  }

  /** Messy practice garbage: a new hole on every row. */
  addCheese(rows) {
    let hole = -1;
    for (let i = 0; i < rows; i++) {
      let next = this.garbageRng.int(this.w - 1);
      if (next >= hole && hole >= 0) next++;
      hole = next;
      this.addGarbageRows(1, hole);
    }
  }

  // ---------- endings ----------

  topOut(reason) {
    if (this.rules.topoutResets) {
      this.board.fill(0);
      this.pending = [];
      this.out.push({ type: 'reset' });
      if (this.piece === null || reason === 'blocked') {
        this.piece = null;
        this.spawn();
      }
      return;
    }
    this.piece = null;
    this.over = true;
    this.result = { reason: 'topout', detail: reason, frame: this.frame };
    this.out.push({ type: 'topout' });
  }

  finish(reason) {
    this.over = true;
    this.piece = null;
    this.result = { reason, frame: this.frame };
    this.out.push({ type: 'finish', reason });
  }
}
