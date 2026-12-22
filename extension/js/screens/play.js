// The play view: solo games, replays and LAN versus all run here.

import { h, formatTime, formatNumber, toast } from '../core/dom.js';
import { sfx } from '../core/audio.js';
import { Keyboard } from '../core/input.js';
import { FieldRenderer, OpponentsRenderer, encodeBoard } from '../core/render.js';
import { submitRecord, saveReplay } from '../core/storage.js';
import { Game, ACTIONS, FPS } from '../engine/game.js';
import { MODES, modeConfig, versusConfig } from '../engine/modes.js';
import { randomSeed } from '../engine/rng.js';
import { describe } from '../engine/finesse.js';

const FRAME_MS = 1000 / FPS;
const TARGETING = [
  { id: 'random', label: 'Random' },
  { id: 'even', label: 'Even' },
  { id: 'attackers', label: 'Attackers' },
  { id: 'finisher', label: 'Finisher' },
];

/**
 * params:
 *   solo:   { mode, options }
 *   replay: { replay }
 *   versus: { versus: { seed, settings, players, countdownMs } }
 */
export function playScreen(app, root, params) {
  const kind = params.versus ? 'versus' : params.replay ? 'replay' : 'solo';
  const visual = app.settings.visual;

  const fieldCanvas = h('canvas', { 'aria-label': 'Your board' });
  const fieldWrap = h('div.field-wrap', fieldCanvas);
  const view = h(`div.play${params.versus ? '.versus' : ''}`);
  const hud = h('div.hud-top');
  view.append(hud, fieldWrap);
  root.append(view);
  const field = new FieldRenderer(fieldCanvas);

  let oppCanvas = null;
  let opps = null;
  let oppWrap = null;
  if (kind === 'versus') {
    oppCanvas = h('canvas', { 'aria-label': 'Opponents' });
    oppWrap = h('div.opponents', oppCanvas);
    view.append(oppWrap);
    opps = new OpponentsRenderer(oppCanvas);
  }

  // ---------- state ----------
  let game = null;
  let mode = params.mode;
  let options = params.options || {};
  let seed = 0;
  let events = []; // replay recording: [frame, actionIndex, down]
  let running = false;
  let paused = false;
  let overlay = null;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let replaySpeed = 1;
  let replayCursor = 0;
  let destroyed = false;
  const unsubs = [];

  // versus
  const vs = kind === 'versus' ? {
    me: app.net.id,
    players: new Map(), // id -> { id, name, cells, stats, ko, place, hit }
    targeting: app.settings.targeting || 'random',
    lastBoardSent: 0,
    lastAttackFrom: new Map(),
    myPlace: 0,
    knockedOut: false,
    ended: false,
  } : null;

  const keyboard = new Keyboard(() => app.settings.keys, onCommand);

  // ---------- layout ----------
  function layout() {
    const cs = getComputedStyle(view);
    const w = view.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const hgt = view.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const cols = game ? game.w : 10;
    if (kind === 'versus') {
      const n = Math.max(1, vs.players.size - 1);
      const fieldShare = n === 1 ? 0.5 : n <= 3 ? 0.46 : 0.4;
      field.fit(w * fieldShare, hgt, cols);
      // Size the opponents from the space the page really gives them, so none spill off screen.
      opps.fit(0, 0);
      opps.fit(Math.max(120, oppWrap.clientWidth), Math.max(120, oppWrap.clientHeight));
    } else {
      field.fit(w, hgt, cols);
    }
  }
  let resizeQueued = false;
  const onResize = () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (!destroyed) { layout(); render(); }
    });
  };
  const resizeObserver = new ResizeObserver(onResize);
  resizeObserver.observe(view);

  // ---------- start ----------
  function newGame() {
    events = [];
    replayCursor = 0;
    acc = 0;
    if (kind === 'replay') {
      const r = params.replay;
      mode = r.mode;
      options = r.options;
      seed = r.seed;
      game = new Game(modeConfig(r.mode, r.options, r.handling, r.seed));
    } else if (kind === 'versus') {
      seed = params.versus.seed;
      game = new Game(versusConfig(params.versus.settings, app.settings.handling, seed));
    } else {
      seed = randomSeed();
      game = new Game(modeConfig(mode, options, app.settings.handling, seed));
    }
    field.particles = [];
    field.texts = [];
    field.flashes = [];
  }

  function countdown(ms, then) {
    const box = h('div.countdown');
    view.append(box);
    const steps = kind === 'versus' ? ['3', '2', '1', 'GO'] : ['READY', 'GO'];
    const each = ms / steps.length;
    steps.forEach((s, i) => {
      setTimeout(() => {
        if (destroyed) return;
        box.replaceChildren(h(`span${s === 'GO' ? '.go' : ''}`, s));
        if (s === 'GO') sfx.go(); else sfx.countdown();
      }, i * each);
    });
    setTimeout(() => {
      if (destroyed) return;
      then();
      setTimeout(() => box.remove(), 350);
    }, ms - each * 0.4);
  }

  function begin() {
    closeOverlay();
    newGame();
    layout();
    render();
    running = false;
    keyboard.drain();
    const go = () => {
      running = true;
      last = performance.now();
      acc = 0;
    };
    if (kind === 'replay') go();
    else countdown(kind === 'versus' ? params.versus.countdownMs || 3000 : 1100, go);
  }

  // ---------- loop ----------
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (running && !paused) {
      const speed = kind === 'replay' ? replaySpeed : 1;
      acc += Math.min(250, now - last) * speed;
      let steps = 0;
      while (acc >= FRAME_MS && steps < 20) {
        acc -= FRAME_MS;
        steps++;
        stepOnce();
        if (!running) break;
      }
    }
    last = now;
    field.tick();
    render();
  }

  function stepOnce() {
    let input;
    if (kind === 'replay') {
      input = [];
      const r = params.replay.events;
      while (replayCursor < r.length && r[replayCursor][0] <= game.frame) {
        const [, a, d] = r[replayCursor++];
        input.push({ action: ACTIONS[a], down: !!d });
      }
    } else {
      input = keyboard.drain();
      for (const ev of input) events.push([game.frame, ACTIONS.indexOf(ev.action), ev.down ? 1 : 0]);
    }
    const out = game.step(input);
    if (out.length) handleOut(out);
    if (kind === 'versus') maybeSendBoard(out);
    if (game.over && running) end();
  }

  function handleOut(out) {
    field.effects(out, game, visual);
    for (const e of out) {
      switch (e.type) {
        case 'finesse':
          if (e.skipped) break;
          if (e.ok) {
            if (visual.actionText && game.stats.streak > 0 && game.stats.streak % 10 === 0) {
              field.pushTexts([{ text: `${game.stats.streak} CLEAN`, color: '#5cf2c0', size: 0.8 }]);
            }
          } else {
            sfx.fault();
            field.pushTexts([
              { text: e.onTarget ? 'FINESSE FAULT' : 'MISSED TARGET', color: '#ff4f6d', size: 0.8 },
              { text: `${e.inputs} → ${e.best}`, color: '#e9eef7', size: 0.7 },
              { text: describe(e.path) || 'no input', color: '#ffb648', size: 0.66 },
            ]);
            if (kind === 'solo' && options.strict) {
              running = false;
              setTimeout(() => { if (!destroyed) begin(); }, 700);
            }
          }
          break;
        case 'move': sfx.move(); break;
        case 'rotate': if (e.spin) sfx.spinRotate(); else sfx.rotate(); break;
        case 'hold': sfx.hold(); break;
        case 'harddrop': sfx.hardDrop(); break;
        case 'lock': sfx.lock(); break;
        case 'clear':
          if (e.allClear) sfx.allClear();
          else if (e.lines === 4) sfx.quad();
          else sfx.clear(e.lines, e.combo, !!e.spin);
          if (e.b2b > 0) sfx.b2b();
          break;
        case 'garbage': sfx.garbageRise(); break;
        case 'levelup': sfx.levelUp(); break;
        case 'attack':
          if (kind === 'versus') app.net.send({ t: 'attack', lines: e.lines });
          break;
        case 'topout': sfx.topOut(); break;
        case 'finish': sfx.finish(); break;
      }
    }
  }

  // ---------- HUD stats ----------
  function stats() {
    const s = game.stats;
    const secs = Math.max(game.seconds(), 0.001);
    const pps = (s.pieces / secs).toFixed(2);
    const apm = ((s.attack / secs) * 60).toFixed(1);
    const time = formatTime(game.frame);
    switch (kind === 'versus' ? 'versus' : mode) {
      case 'sprint':
        return [
          { label: 'TIME', value: time, big: true, color: '#5cf2c0' },
          { label: 'LINES', value: `${Math.min(s.lines, 40)}/40` },
          { label: 'PIECES', value: `${s.pieces}, ${pps}/s` },
        ];
      case 'blitz':
        return [
          { label: 'SCORE', value: formatNumber(s.score), big: true, color: '#ff6b9a' },
          { label: 'TIME LEFT', value: formatTime(Math.max(0, 120 * FPS - game.frame)) },
          { label: 'LEVEL', value: String(game.level) },
          { label: 'PPS', value: pps },
        ];
      case 'marathon':
        return [
          { label: 'SCORE', value: formatNumber(s.score), big: true, color: '#4cc9f0' },
          { label: 'LINES', value: `${s.lines}/150` },
          { label: 'LEVEL', value: String(game.level) },
          { label: 'TIME', value: time },
        ];
      case 'classic':
        return [
          { label: 'SCORE', value: formatNumber(s.score), big: true, color: '#ffd166' },
          { label: 'LEVEL', value: String(game.level) },
          { label: 'LINES', value: String(s.lines) },
          { label: 'TIME', value: time },
        ];
      case 'zen':
        return [
          { label: 'LINES', value: String(s.lines), big: true, color: '#3ee8a0' },
          { label: 'PPS', value: pps },
          { label: 'TIME', value: time },
        ];
      case 'finesse': {
        const last = game.lastFinesse;
        const lastText = !last ? '—' : last.skipped ? 'not judged' : last.ok ? `${last.inputs}/${last.best} ✓` : `${last.inputs}/${last.best} ✗`;
        const goal = game.goal.pieces;
        return [
          { label: 'ACCURACY', value: `${game.accuracy().toFixed(1)}%`, big: true, color: '#5cf2c0' },
          { label: 'LAST PIECE', value: lastText, color: last && !last.skipped && !last.ok ? '#ff4f6d' : '#e9eef7' },
          { label: 'STREAK', value: String(s.streak) },
          { label: 'FAULTS', value: String(s.faults) },
          { label: goal ? 'PIECES' : 'LINES', value: goal ? `${s.pieces}/${goal}` : game.goal.lines ? `${s.lines}/${game.goal.lines}` : String(s.pieces) },
        ];
      }
      case 'versus':
        return [
          { label: 'APM', value: apm, big: true, color: '#ffb648' },
          { label: 'PPS', value: pps },
          { label: 'SENT', value: String(s.sent) },
          { label: 'TIME', value: time },
        ];
      default: {
        const goal = game.goal.lines;
        return [
          { label: 'LINES', value: goal ? `${s.lines}/${goal}` : String(s.lines), big: true, color: '#8b7bff' },
          { label: 'PPS', value: pps },
          { label: 'TIME', value: time },
        ];
      }
    }
  }

  function render() {
    if (!game) return;
    const title = kind === 'versus' ? app.playerName() : kind === 'replay' ? `Replay · ${MODES[mode].name}` : MODES[mode].name;
    field.draw(game, { visual, stats: stats(), title });
    if (opps) {
      const list = Array.from(vs.players.values()).filter((p) => p.id !== vs.me);
      opps.draw(list, new Set(), game.w, Math.max(6, Math.floor(field.cell * 0.9)));
    }
  }

  // ---------- ending (solo / replay) ----------
  async function end() {
    running = false;
    if (kind === 'versus') return versusTopOut();
    if (kind === 'replay') return showReplayEnd();
    const r = game.result;
    const s = game.stats;
    const def = MODES[mode];
    const cleared = r.reason === 'goal' || r.reason === 'time' || def.result !== 'time';
    let record = null;
    const rankable = mode !== 'custom' && !(mode === 'finesse' && (options.drill === 'free' || !options.pieces || r.reason !== 'goal'));
    if (rankable && cleared) {
      const kindOf = def.result;
      const value = kindOf === 'time' ? game.frame : kindOf === 'lines' ? s.lines : kindOf === 'percent' ? Math.round(game.accuracy() * 10) / 10 : s.score;
      record = { kind: kindOf, value, date: Date.now(), pieces: s.pieces, lines: s.lines, frames: game.frame };
    }
    const replay = {
      id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
      v: 1,
      mode,
      options,
      handling: { ...game.handling },
      seed,
      events,
      date: Date.now(),
      summary: { reason: r.reason, frames: game.frame, lines: s.lines, score: s.score, pieces: s.pieces, accuracy: mode === 'finesse' ? game.accuracy() : undefined },
    };
    let isBest = false;
    if (record) {
      record.replayId = replay.id;
      isBest = await submitRecord(mode === 'finesse' ? `finesse-${options.pieces}` : mode, record);
    }
    await saveReplay(replay);
    if (destroyed) return;
    showResults(record, isBest, replay);
  }

  function statGrid(extra = []) {
    const s = game.stats;
    if (mode === 'finesse') {
      const cells = [
        ['Accuracy', `${game.accuracy().toFixed(1)}%`],
        ['Clean pieces', s.finesseOk],
        ['Faults', s.faults],
        ['Best streak', s.maxStreak],
        ['Time', formatTime(game.frame)],
        ['Inputs/piece', s.pieces ? (s.inputs / s.pieces).toFixed(2) : '0'],
      ];
      return h('div.stats-grid', cells.map(([k, v]) => h('div', h('b', String(v)), h('span', k))));
    }
    const secs = Math.max(game.seconds(), 0.001);
    const cells = [
      ['Time', formatTime(game.frame)],
      ['Pieces', s.pieces],
      ['PPS', (s.pieces / secs).toFixed(2)],
      ['Lines', s.lines],
      ['Quads', s.quads],
      ['T-spins', s.spins],
      ['Max combo', Math.max(0, s.maxCombo)],
      ['All clears', s.allClears],
      ['Inputs/piece', s.pieces ? (s.inputs / s.pieces).toFixed(2) : '0'],
      ...extra,
    ];
    return h('div.stats-grid', cells.map(([k, v]) => h('div', h('b', String(v)), h('span', k))));
  }

  function showResults(record, isBest, replay) {
    const def = MODES[mode];
    const r = game.result;
    let headline;
    let big;
    if (def.result === 'time') {
      headline = r.reason === 'goal' ? 'Finished' : 'Topped out';
      big = r.reason === 'goal' ? formatTime(game.frame) : `${game.stats.lines}/40`;
    } else if (def.result === 'percent') {
      headline = r.reason === 'goal' ? 'Drill done' : r.reason === 'topout' ? 'Topped out' : 'Finished';
      big = `${game.accuracy().toFixed(1)}%`;
    } else if (def.result === 'lines') {
      headline = r.reason === 'goal' ? 'Finished' : 'Game over';
      big = `${game.stats.lines} lines`;
    } else {
      headline = r.reason === 'topout' ? 'Game over' : r.reason === 'time' ? "Time's up" : 'Finished';
      big = formatNumber(game.stats.score);
    }
    openOverlay(
      h('h2', headline),
      isBest ? h('div.newbest', 'NEW PERSONAL BEST') : null,
      h('div.big-num', big),
      statGrid(),
      h('div.row', { style: { justifyContent: 'center' } },
        h('button.btn.primary.big', { onclick: begin }, 'Retry  (R)'),
        h('button.btn', { onclick: () => app.go('play', { replay }) }, 'Watch replay'),
        h('button.btn.ghost', { onclick: () => app.go('solo') }, 'Back')));
  }

  function showReplayEnd() {
    openOverlay(
      h('h2', 'Replay finished'),
      statGrid(),
      h('div.row', { style: { justifyContent: 'center' } },
        h('button.btn.primary', { onclick: begin }, 'Watch again'),
        h('button.btn.ghost', { onclick: () => app.go('records') }, 'Back')));
  }

  // ---------- overlays ----------
  function openOverlay(...children) {
    closeOverlay();
    overlay = h('div.overlay', h('div.panel', ...children));
    view.append(overlay);
    const primary = overlay.querySelector('.btn.primary');
    if (primary) primary.focus();
  }

  function closeOverlay() {
    if (overlay) overlay.remove();
    overlay = null;
  }

  function pause() {
    if (kind !== 'solo' || !running || game.over) return;
    paused = true;
    openOverlay(
      h('h2', 'Paused'),
      h('div.row', { style: { justifyContent: 'center' } },
        h('button.btn.primary.big', { onclick: resume }, 'Resume'),
        h('button.btn', { onclick: begin }, 'Retry'),
        h('button.btn.ghost', { onclick: () => app.go('solo') }, 'Quit')));
  }

  function resume() {
    closeOverlay();
    paused = false;
    last = performance.now();
    keyboard.releaseAll();
    keyboard.drain();
    for (const k of ['left', 'right', 'soft']) if (game.held[k]) game.input(k, false);
  }

  function onCommand(name) {
    if (name === 'pause') {
      if (kind === 'solo') {
        if (paused) resume();
        else if (running) pause();
        else if (overlay) app.go('solo');
      } else if (kind === 'replay') {
        app.go('records');
      } else if (vs && (vs.knockedOut || vs.ended)) {
        // nothing: results decide when to leave
      }
      return;
    }
    if (name === 'retry' && kind === 'solo' && !paused) {
      begin();
      return;
    }
    if (kind === 'versus' && name.startsWith('Digit')) {
      const t = TARGETING[Number(name.slice(5)) - 1];
      if (t) setTargeting(t.id);
    }
  }

  // ---------- replay HUD ----------
  if (kind === 'replay') {
    const speeds = [0.5, 1, 2, 4];
    const speedBtns = speeds.map((s) => h('button.btn', {
      onclick: () => {
        replaySpeed = s;
        speedBtns.forEach((b, i) => b.classList.toggle('primary', speeds[i] === s));
      },
    }, `${s}×`));
    speedBtns[1].classList.add('primary');
    hud.append(
      h('button.back', { onclick: () => app.go('records') }, '← Records'),
      h('div.spacer'),
      h('span.hud-hint', 'Speed'),
      ...speedBtns,
      h('button.btn', { onclick: () => { paused = !paused; last = performance.now(); } }, 'Pause'));
  } else if (kind === 'solo') {
    hud.append(h('div.spacer'), h('span.hud-hint', h('kbd', 'R'), ' retry  ', h('kbd', 'Esc'), ' pause'));
  }

  // ---------- versus ----------
  let targetBar = null;
  function setTargeting(id) {
    vs.targeting = id;
    app.settings.targeting = id;
    app.saveSettings();
    app.net.send({ t: 'targeting', mode: id });
    if (targetBar) {
      for (const b of targetBar.children) b.classList.toggle('on', b.dataset.id === id);
    }
  }

  function maybeSendBoard(out) {
    const now = performance.now();
    const locked = out.some((e) => e.type === 'lock' || e.type === 'clear' || e.type === 'garbage' || e.type === 'incoming');
    if (!locked && now - vs.lastBoardSent < 200) return;
    vs.lastBoardSent = now;
    sendBoard();
  }

  function sendBoard() {
    const s = game.stats;
    const secs = Math.max(game.seconds(), 0.001);
    app.net.send({
      t: 'board',
      cells: encodeBoard(game),
      stats: {
        pps: s.pieces / secs,
        apm: (s.attack / secs) * 60,
        lines: s.lines,
        attack: s.attack,
        height: game.stackHeight(),
        pending: game.pendingLines(),
      },
    });
  }

  function versusTopOut() {
    vs.knockedOut = true;
    app.net.send({ t: 'topout' });
    sendBoard();
    if (!vs.ended) {
      const note = h('div.countdown', h('span', { style: { fontSize: '54px', color: '#ff4f6d' } }, 'KNOCKED OUT'));
      view.append(note);
      setTimeout(() => note.remove(), 2200);
    }
  }

  function showVersusResults(results) {
    vs.ended = true;
    running = false;
    const mine = results.find((r) => r.id === vs.me);
    if (mine && mine.place === 1) sfx.win();
    openOverlay(
      h('h2', mine && mine.place === 1 ? 'You win!' : mine ? `You placed #${mine.place}` : 'Game over'),
      h('div.results', results.map((r) => h(`div.r${r.id === vs.me ? '.me' : ''}`,
        h('span.place', `#${r.place}`),
        h('span', r.name),
        h('span.s', `${r.kos} KO`),
        h('span.s', `${(r.stats.apm || 0).toFixed(1)} APM · ${(r.stats.pps || 0).toFixed(2)} PPS`)))),
      h('div.row', { style: { justifyContent: 'center' } },
        h('button.btn.primary.big', { onclick: () => app.go('room') }, 'Back to lobby')));
  }

  if (kind === 'versus') {
    for (const p of params.versus.players) {
      vs.players.set(p.id, { id: p.id, name: p.name, cells: '', stats: {}, ko: false, place: 0, hit: 0 });
    }
    targetBar = h('div.targeting', { title: 'Who your attacks go to (keys 1-4)' },
      TARGETING.map((t, i) => h('button', {
        'data-id': t.id,
        class: t.id === vs.targeting ? 'on' : '',
        onclick: () => setTargeting(t.id),
      }, `${i + 1} ${t.label}`)));
    hud.append(h('span.hud-hint', 'Target'), targetBar, h('div.spacer'),
      h('span.hud-hint', `${params.versus.players.length} players`));
    app.net.send({ t: 'targeting', mode: vs.targeting });

    unsubs.push(app.net.on('garbage', (m) => {
      if (!game || game.over) return;
      game.receiveGarbage(m.lines);
      sfx.incoming();
    }));
    unsubs.push(app.net.on('board', (m) => {
      const p = vs.players.get(m.id);
      if (p) {
        p.cells = m.cells;
        p.stats = m.stats;
      }
    }));
    unsubs.push(app.net.on('attack', (m) => {
      const p = vs.players.get(m.to);
      if (p) p.hit = 20;
    }));
    unsubs.push(app.net.on('ko', (m) => {
      const p = vs.players.get(m.id);
      if (p) {
        p.ko = true;
        p.place = m.place;
      }
      if (m.by === vs.me && m.id !== vs.me) {
        sfx.ko();
        field.pushTexts([{ text: `KO! ${p ? p.name : ''}`, color: '#ffb648', size: 0.9 }]);
      }
      if (m.id === vs.me) vs.myPlace = m.place;
    }));
    unsubs.push(app.net.on('end', (m) => {
      app.lastResults = m.results;
      showVersusResults(m.results);
    }));
    unsubs.push(app.net.on('room', (m) => { app.room = m.room; }));
    unsubs.push(app.net.on('close', () => {
      running = false;
      openOverlay(
        h('h2', 'Lost the host'),
        h('p.note', 'The connection to the LanStack host closed. It may have been stopped, or this PC left the network.'),
        h('button.btn.primary', { onclick: () => app.go('lan') }, 'Back to LAN'));
    }));
  }

  // ---------- go ----------
  keyboard.attach();
  layout();
  begin();
  raf = requestAnimationFrame(frame);

  return () => {
    destroyed = true;
    cancelAnimationFrame(raf);
    keyboard.detach();
    resizeObserver.disconnect();
    unsubs.forEach((u) => u());
    if (kind === 'versus' && !vs.ended && !vs.knockedOut && game && !game.over) {
      // Leaving mid-game counts as a top out.
      app.net.send({ t: 'topout' });
    }
  };
}

export { toast };
