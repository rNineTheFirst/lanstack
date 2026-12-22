// Canvas drawing: the play field (hold, board, queue, stats, effects) and opponents' mini boards.

import { W, H, TOP } from '../engine/game.js';
import { SHAPES, ID_TYPE, GARBAGE } from '../engine/pieces.js';

// LanStack's own piece colors.
export const COLORS = {
  I: '#ff6b9a',
  O: '#ffd166',
  T: '#4cc9f0',
  S: '#f78c3b',
  Z: '#8b7bff',
  J: '#3ee8a0',
  L: '#d7f25a',
  G: '#4b5466',
};

const colorFor = (v) => (v === GARBAGE ? COLORS.G : COLORS[ID_TYPE[v]]);

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + (amt > 0 ? (255 - c) * amt : c * amt))));
  const r = f(n >> 16);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `rgb(${r},${g},${b})`;
}

const tileCache = new Map();

/** A pre-drawn block tile: rounded "LED" square with a lit top edge and a port dot. */
function tile(color, size, alpha = 1) {
  const key = `${color}|${size}|${alpha}`;
  let c = tileCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = Math.max(2, size * 0.16);
  const inset = Math.max(1, Math.round(size * 0.04));
  g.globalAlpha = alpha;
  const path = (x, y, w, hh, rad) => {
    g.beginPath();
    g.roundRect(x, y, w, hh, rad);
  };
  // body
  const grad = g.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, shade(color, 0.18));
  grad.addColorStop(1, shade(color, -0.22));
  path(inset, inset, size - inset * 2, size - inset * 2, r);
  g.fillStyle = grad;
  g.fill();
  // lit top edge
  path(inset + size * 0.1, inset + size * 0.08, size - inset * 2 - size * 0.2, size * 0.12, size * 0.06);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fill();
  // port dot
  g.beginPath();
  g.arc(size / 2, size * 0.56, size * 0.09, 0, Math.PI * 2);
  g.fillStyle = 'rgba(0,0,0,0.22)';
  g.fill();
  tileCache.set(key, c);
  return c;
}

/** Layout in cell units, for a board `cols` wide. */
function layoutFor(cols) {
  const boardX = 5.7;
  const queueX = boardX + cols + 0.8;
  return { holdX: 0, meterX: 5.0, boardX, queueX, width: queueX + 4.6, top: 2.6, height: 2.6 + 20 + 0.6 };
}

export class FieldRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cell = 28;
    this.particles = [];
    this.flashes = [];
    this.texts = [];
    this.shake = { x: 0, y: 0, power: 0 };
    this.time = 0;
    this.L = layoutFor(W);
  }

  /** Fit into a box of w x h CSS pixels, for a board `cols` wide. */
  fit(w, h, cols = W) {
    const L = (this.L = layoutFor(cols));
    const cell = Math.max(10, Math.floor(Math.min(w / L.width, h / L.height)));
    this.cell = cell;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(L.width * cell * dpr);
    this.canvas.height = Math.round(L.height * cell * dpr);
    this.canvas.style.width = `${L.width * cell}px`;
    this.canvas.style.height = `${L.height * cell}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tileCache.clear();
  }

  // ---------- effects ----------

  effects(events, game, visual) {
    const c = this.cell;
    const L = this.L;
    for (const e of events) {
      if (e.type === 'clear') {
        for (const row of e.rows) this.flashes.push({ row, life: 14 });
        if (visual.particles) {
          for (const row of e.rows) {
            for (let i = 0; i < 14; i++) {
              this.particles.push({
                x: (L.boardX + Math.random() * game.w) * c,
                y: (L.top + row - TOP + 0.5) * c,
                vx: (Math.random() - 0.5) * c * 0.5,
                vy: (Math.random() - 0.9) * c * 0.35,
                life: 30 + Math.random() * 20,
                color: Object.values(COLORS)[Math.floor(Math.random() * 7)],
              });
            }
          }
        }
        const words = [];
        const name = clearLabel(e);
        if (name) words.push({ text: name, color: e.spin ? COLORS.T : e.lines === 4 ? COLORS.I : '#e9eef7', size: 0.9 });
        if (e.b2b > 0) words.push({ text: `B2B ×${e.b2b}`, color: '#ffb648', size: 0.62 });
        if (e.combo > 0) words.push({ text: `${e.combo} COMBO`, color: '#5cf2c0', size: 0.7 });
        if (e.allClear) words.push({ text: 'ALL CLEAR', color: '#ffd166', size: 1.05 });
        if (visual.actionText) this.pushTexts(words);
        if (visual.shake && (e.lines >= 4 || e.spin === 'full' || e.allClear)) this.kick(0.35);
      } else if (e.type === 'lock' && e.spin) {
        if (visual.actionText) this.pushTexts([{ text: e.spin === 'full' ? 'T-SPIN' : 'MINI T-SPIN', color: COLORS.T, size: 0.75 }]);
      } else if (e.type === 'harddrop') {
        if (visual.shake) this.kick(0.08 + Math.min(e.dist, 20) * 0.006);
        if (visual.particles) {
          for (const [x, y] of e.cells) {
            if (y < TOP - 2) continue;
            this.particles.push({
              x: (L.boardX + x + 0.5) * c,
              y: (L.top + y - TOP + 1) * c,
              vx: (Math.random() - 0.5) * c * 0.15,
              vy: -Math.random() * c * 0.12,
              life: 14,
              color: 'rgba(233,238,247,0.7)',
            });
          }
        }
      } else if (e.type === 'garbage') {
        if (visual.shake) this.kick(0.2 + e.lines * 0.05);
      }
    }
  }

  pushTexts(words) {
    if (!words.length) return;
    this.texts = this.texts.filter((t) => t.life > 20).map((t) => ({ ...t, life: Math.min(t.life, 30) }));
    words.forEach((w, i) => this.texts.push({ ...w, line: i, life: 110 }));
  }

  kick(power) {
    this.shake.power = Math.min(1, this.shake.power + power);
  }

  tick() {
    this.time++;
    for (const p of this.particles) {
      p.x += p.vx * 0.1;
      p.y += p.vy * 0.1;
      p.vy += this.cell * 0.02;
      p.life--;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const f of this.flashes) f.life--;
    this.flashes = this.flashes.filter((f) => f.life > 0);
    for (const t of this.texts) t.life--;
    this.texts = this.texts.filter((t) => t.life > 0);
    const s = this.shake;
    if (s.power > 0.001) {
      const amp = s.power * this.cell * 0.4;
      s.x = (Math.random() - 0.5) * amp;
      s.y = (Math.random() - 0.3) * amp;
      s.power *= 0.82;
    } else {
      s.x = s.y = 0;
    }
  }

  // ---------- drawing ----------

  /**
   * @param {import('../engine/game.js').Game} game
   * @param {object} opts { visual, stats: [{label, value, big}], title, targetLabel, danger }
   */
  draw(game, opts) {
    const { ctx } = this;
    const c = this.cell;
    const L = this.L;
    const W = game.w;
    const visual = opts.visual;
    ctx.clearRect(0, 0, L.width * c, L.height * c);
    ctx.save();
    ctx.translate(this.shake.x, this.shake.y);

    const bx = L.boardX * c;
    const by = L.top * c;
    const bw = W * c;
    const bh = 20 * c;
    const height = game.stackHeight();
    const danger = !game.over && (height >= 15 || height + game.pendingLines() >= 18);

    // board well
    ctx.fillStyle = 'rgba(8, 11, 17, 0.92)';
    ctx.fillRect(bx, by, bw, bh);
    if (visual.grid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < W; x++) { ctx.moveTo(bx + x * c + 0.5, by); ctx.lineTo(bx + x * c + 0.5, by + bh); }
      for (let y = 1; y < 20; y++) { ctx.moveTo(bx, by + y * c + 0.5); ctx.lineTo(bx + bw, by + y * c + 0.5); }
      ctx.stroke();
    }
    // frame
    const pulse = danger ? 0.5 + 0.5 * Math.sin(this.time * 0.25) : 0;
    ctx.strokeStyle = danger ? `rgba(255,79,109,${0.55 + pulse * 0.45})` : '#33405a';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
    if (danger) {
      ctx.fillStyle = `rgba(255,79,109,${0.04 + pulse * 0.05})`;
      ctx.fillRect(bx, by, bw, bh);
    }

    // locked cells (including the two rows above the visible field)
    for (let y = TOP - 2; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = game.board[y * W + x];
        if (!v) continue;
        const dim = game.over ? 0.45 : 1;
        ctx.drawImage(tile(colorFor(v), c, dim), bx + x * c, by + (y - TOP) * c);
      }
    }

    // rows waiting to clear (Classic)
    for (const row of game.clearingRows || []) {
      ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.35 * Math.sin(this.time * 0.6)})`;
      ctx.fillRect(bx, by + (row - TOP) * c, bw, c);
    }

    // finesse drill target
    if (game.target && game.piece) {
      const color = COLORS[game.piece.type];
      const blink = 0.55 + 0.25 * Math.sin(this.time * 0.12);
      for (const [x, y] of game.target.cells) {
        const px = bx + x * c;
        const py = by + (y - TOP) * c;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(px + 2, py + 2, c - 4, c - 4);
        ctx.globalAlpha = blink;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash([c * 0.2, c * 0.12]);
        ctx.strokeRect(px + 2, py + 2, c - 4, c - 4);
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
    }

    // ghost + active piece
    const p = game.piece;
    if (p) {
      if (game.rules.ghost && visual.ghost > 0) {
        const gy = game.ghostY();
        ctx.globalAlpha = visual.ghost;
        for (const [x, y] of SHAPES[p.type][p.rot]) {
          const yy = gy + y - TOP;
          if (yy < -2) continue;
          ctx.drawImage(tile(COLORS[p.type], c), bx + (p.x + x) * c, by + yy * c);
        }
        ctx.globalAlpha = 1;
      }
      const lockFade = game.lockTimer > 0 && game.rules.lockDelay ? 1 - (game.lockTimer / game.rules.lockDelay) * 0.35 : 1;
      for (const [x, y] of SHAPES[p.type][p.rot]) {
        const yy = p.y + y - TOP;
        if (yy < -2) continue;
        ctx.globalAlpha = lockFade;
        ctx.drawImage(tile(COLORS[p.type], c), bx + (p.x + x) * c, by + yy * c);
      }
      ctx.globalAlpha = 1;
    }

    // line clear flashes
    for (const f of this.flashes) {
      ctx.fillStyle = `rgba(255,255,255,${(f.life / 14) * 0.7})`;
      ctx.fillRect(bx, by + (f.row - TOP) * c, bw, c);
    }

    // incoming garbage meter
    const mx = L.meterX * c;
    const mw = 0.45 * c;
    ctx.fillStyle = 'rgba(8,11,17,0.9)';
    ctx.fillRect(mx, by, mw, bh);
    let yCursor = by + bh;
    for (const g of game.pending) {
      const hpx = Math.min(g.lines, 20) * c;
      const ready = g.readyAt <= game.frame;
      ctx.fillStyle = ready ? '#ff4f6d' : '#ffb648';
      ctx.fillRect(mx + 1, yCursor - hpx + 1, mw - 2, hpx - 2);
      yCursor -= hpx;
      if (yCursor <= by) break;
    }

    // hold
    this.label('HOLD', L.holdX * c + 0.2 * c, by - 0.35 * c);
    this.box(L.holdX * c, by, 4.6 * c, 3.2 * c);
    if (game.rules.hold) {
      if (game.hold) this.miniPiece(game.hold, L.holdX * c + 2.3 * c, by + 1.6 * c, c * 0.8, game.holdUsed ? 0.3 : 1);
    } else {
      ctx.fillStyle = '#5b667c';
      ctx.font = `600 ${c * 0.4}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('NO HOLD', L.holdX * c + 2.3 * c, by + 1.75 * c);
      ctx.textAlign = 'left';
    }

    // next queue
    const previews = game.previews();
    this.label('NEXT', L.queueX * c + 0.2 * c, by - 0.35 * c);
    this.box(L.queueX * c, by, 4.6 * c, Math.max(3.2, previews.length * 2.6 + 0.6) * c);
    previews.forEach((t, i) => {
      const scale = i === 0 ? 0.85 : 0.72;
      this.miniPiece(t, L.queueX * c + 2.3 * c, by + (1.6 + i * 2.6) * c, c * scale, 1);
    });

    // stats under hold
    let sy = by + 4.4 * c;
    for (const s of opts.stats || []) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#5b667c';
      ctx.font = `700 ${c * 0.36}px ${FONT}`;
      ctx.fillText(s.label, (L.meterX - 0.3) * c, sy);
      ctx.fillStyle = s.color || '#e9eef7';
      ctx.font = `700 ${c * (s.big ? 0.95 : 0.62)}px ${MONO}`;
      ctx.fillText(s.value, (L.meterX - 0.3) * c, sy + c * (s.big ? 0.95 : 0.7));
      sy += c * (s.big ? 1.8 : 1.4);
    }
    ctx.textAlign = 'left';

    // action text, left of the board near the bottom
    for (const t of this.texts) {
      const alpha = Math.min(1, t.life / 25);
      const rise = (110 - t.life) * 0.004 * c;
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'right';
      ctx.fillStyle = t.color;
      ctx.font = `800 ${c * t.size * 0.75}px ${DISPLAY}`;
      ctx.fillText(t.text, (L.meterX - 0.3) * c, by + bh - (5.2 - t.line * 1.05) * c - rise);
      ctx.globalAlpha = 1;
    }
    ctx.textAlign = 'left';

    // particles
    for (const pt of this.particles) {
      ctx.globalAlpha = Math.min(1, pt.life / 20);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x, pt.y, c * 0.14, c * 0.14);
    }
    ctx.globalAlpha = 1;

    // title over the board (name in versus, mode in solo)
    if (opts.title) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#8a95aa';
      ctx.font = `700 ${c * 0.42}px ${FONT}`;
      ctx.fillText(opts.title, bx + bw / 2, by + bh + c * 0.5);
      ctx.textAlign = 'left';
    }

    ctx.restore();
  }

  label(text, x, y) {
    const { ctx } = this;
    ctx.fillStyle = '#5b667c';
    ctx.font = `800 ${this.cell * 0.36}px ${FONT}`;
    ctx.fillText(text, x, y);
  }

  box(x, y, w, h) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(12, 16, 24, 0.9)';
    ctx.strokeStyle = '#263044';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, this.cell * 0.2);
    ctx.fill();
    ctx.stroke();
  }

  miniPiece(type, cx, cy, size, alpha) {
    drawPieceCentered(this.ctx, type, cx, cy, Math.floor(size), alpha);
  }
}

const FONT = '"Segoe UI", system-ui, sans-serif';
const MONO = '"Cascadia Mono", Consolas, monospace';
const DISPLAY = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

export function drawPieceCentered(ctx, type, cx, cy, size, alpha = 1) {
  const cells = SHAPES[type][0];
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const w = Math.max(...xs) - Math.min(...xs) + 1;
  const h = Math.max(...ys) - Math.min(...ys) + 1;
  const ox = cx - (w * size) / 2 - Math.min(...xs) * size;
  const oy = cy - (h * size) / 2 - Math.min(...ys) * size;
  for (const [x, y] of cells) ctx.drawImage(tile(COLORS[type], size, alpha), ox + x * size, oy + y * size);
}

function clearLabel(e) {
  const words = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];
  if (e.spin === 'full') return `T-SPIN ${words[e.lines]}`;
  if (e.spin === 'mini') return `MINI T-SPIN ${words[e.lines]}`;
  return e.lines >= 2 ? words[e.lines] : '';
}

// ---------- opponents ----------

/** Encode the visible board (plus the two rows above) for the network: 22 rows of width digits. */
export function encodeBoard(game) {
  const rows = [];
  const W = game.w;
  const temp = game.board.slice((TOP - 2) * W);
  if (game.piece) {
    const id = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 }[game.piece.type];
    for (const [x, y] of game.cells()) {
      const yy = y - (TOP - 2);
      if (yy >= 0 && yy < 22) temp[yy * W + x] = id;
    }
  }
  for (let i = 0; i < temp.length; i++) rows.push(temp[i]);
  return rows.join('');
}

export class OpponentsRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.time = 0;
  }

  fit(w, h) {
    const dpr = window.devicePixelRatio || 1;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * @param {Array<{id, name, cells, stats, ko, place, hit}>} list
   * @param {Set<string>} targetIds
   * @param {number} cols   board width in the room
   * @param {number} maxCell  biggest cell size to use (your own board's)
   */
  draw(list, targetIds = new Set(), cols = W, maxCell = 26) {
    const { ctx, w, h } = this;
    this.time++;
    ctx.clearRect(0, 0, w, h);
    const n = list.length;
    if (!n) return;
    // Find the grid (columns of boards) that makes boards biggest while every one fits.
    let best = { gridCols: 1, cell: 0 };
    for (let gc = 1; gc <= n; gc++) {
      const rows = Math.ceil(n / gc);
      const cell = Math.min((w / gc - 24) / (cols + 0.8), (h / rows - 48) / 22);
      if (cell > best.cell) best = { gridCols: gc, cell };
    }
    const cell = Math.max(2, Math.min(best.cell, maxCell));
    const gridCols = best.gridCols;
    const bw = cell * cols;
    const bh = cell * 22;
    const slotW = w / gridCols;
    const slotH = bh + 46;
    const rows = Math.ceil(n / gridCols);
    const top = Math.max(0, (h - rows * slotH) / 2);

    list.forEach((o, i) => {
      const col = i % gridCols;
      const row = Math.floor(i / gridCols);
      const x = col * slotW + (slotW - bw) / 2;
      const y = top + row * slotH + 18;

      // name
      ctx.fillStyle = targetIds.has(o.id) ? '#ffb648' : '#e9eef7';
      ctx.font = `700 ${Math.max(11, Math.min(15, cell * 0.8))}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText((targetIds.has(o.id) ? '◎ ' : '') + o.name, x + bw / 2, y - 6);

      // board
      ctx.fillStyle = 'rgba(8, 11, 17, 0.92)';
      ctx.fillRect(x, y + cell * 2, bw, cell * 20);
      ctx.strokeStyle = o.hit > 0 ? `rgba(255,79,109,${o.hit / 20})` : '#263044';
      ctx.lineWidth = o.hit > 0 ? 2 : 1;
      ctx.strokeRect(x - 0.5, y + cell * 2 - 0.5, bw + 1, cell * 20 + 1);
      if (o.hit > 0) o.hit--;
      const cells = o.cells || '';
      for (let k = 0; k < cells.length && k < 22 * cols; k++) {
        const v = cells.charCodeAt(k) - 48;
        if (v <= 0) continue;
        const cx = k % cols;
        const cy = Math.floor(k / cols);
        if (cell >= 8) ctx.drawImage(tile(colorFor(v), Math.floor(cell)), x + cx * cell, y + cy * cell);
        else {
          ctx.fillStyle = colorFor(v);
          ctx.fillRect(x + cx * cell, y + cy * cell, cell - 0.5, cell - 0.5);
        }
      }
      // pending garbage
      const pending = (o.stats && o.stats.pending) || 0;
      if (pending > 0) {
        ctx.fillStyle = '#ff4f6d';
        const ph = Math.min(20, pending) * cell;
        ctx.fillRect(x - cell * 0.5 - 2, y + cell * 22 - ph, cell * 0.4, ph);
      }

      // stats line
      const s = o.stats || {};
      ctx.fillStyle = '#5b667c';
      ctx.font = `600 ${Math.max(10, Math.min(12, cell * 0.6))}px ${MONO}`;
      ctx.fillText(`${(s.pps || 0).toFixed(2)} PPS · ${Math.round(s.apm || 0)} APM`, x + bw / 2, y + bh + 14);

      if (o.ko) {
        ctx.fillStyle = 'rgba(5,7,11,0.72)';
        ctx.fillRect(x, y + cell * 2, bw, cell * 20);
        ctx.fillStyle = '#ff4f6d';
        ctx.font = `900 ${Math.max(14, cell * 1.6)}px ${DISPLAY}`;
        ctx.fillText('KO', x + bw / 2, y + cell * 11);
        if (o.place) {
          ctx.fillStyle = '#8a95aa';
          ctx.font = `700 ${Math.max(11, cell * 0.8)}px ${MONO}`;
          ctx.fillText(`#${o.place}`, x + bw / 2, y + cell * 13);
        }
      }
      ctx.textAlign = 'left';
    });
  }
}
