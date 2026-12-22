import { h, formatTime, formatNumber } from '../core/dom.js';
import { sfx } from '../core/audio.js';
import { loadRecords } from '../core/storage.js';
import { MODES, MODE_ORDER } from '../engine/modes.js';
import { topbar } from './home.js';

const ACCENTS = { classic: '#ffd166', sprint: '#5cf2c0', blitz: '#ff6b9a', marathon: '#4cc9f0', zen: '#3ee8a0', finesse: '#ffb648', custom: '#8b7bff' };

export function bestText(mode, record) {
  if (!record) return 'No best yet';
  if (record.kind === 'time') return formatTime(record.value);
  if (record.kind === 'percent') return `${record.value.toFixed(1)}%`;
  if (record.kind === 'lines') return `${formatNumber(record.value)} lines`;
  return formatNumber(record.value);
}

export function soloScreen(app, root) {
  const grid = h('div.grid.modes');
  const opts = app.settings.soloOptions || (app.settings.soloOptions = {});
  for (const id of ['classic', 'finesse', 'custom']) opts[id] = { ...MODES[id].options, ...(opts[id] || {}) };
  // 180° turns count in Finesse only when a key is bound to them.
  opts.finesse.use180 = app.settings.keys.r180.some(Boolean);

  loadRecords().then((records) => {
    for (const id of MODE_ORDER) {
      const mode = MODES[id];
      const extra = optionsFor(id, opts, app);
      const card = h('div.card.mode-card', {
        style: { '--accent': ACCENTS[id] },
        tabIndex: 0,
        role: 'button',
        onclick: (e) => {
          if (e.target.closest('.opts')) return;
          sfx.click();
          app.go('play', { mode: id, options: opts[id] || {} });
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' && !e.target.closest('.opts')) app.go('play', { mode: id, options: opts[id] || {} });
        },
      },
      h('h2', mode.name),
      h('p', mode.blurb),
      extra,
      h('div.best', h('span', 'Best: '), id === 'finesse' ? finesseBest(records, opts.finesse) : bestText(id, records[id])));
      grid.append(card);
    }
  });

  root.append(h('div.screen', h('div.wrap',
    topbar(app, 'Solo'),
    grid,
    h('p.note', { style: { marginTop: '18px' } },
      'In a game: ', h('kbd', 'R'), ' retry, ', h('kbd', 'Esc'), ' pause. Change keys and handling in Settings.'))));
}

function finesseBest(records, o) {
  if (o.drill === 'free' || !o.pieces) return 'Ranked in the target drill with a set length';
  return `${bestText('finesse', records[`finesse-${o.pieces}`])} (${o.pieces} pieces)`;
}

function optionsFor(id, opts, app) {
  const save = () => app.saveSettings();
  if (id === 'finesse') {
    const o = opts.finesse;
    const sel = (label, key, choices) => h('label.field', label,
      h('select', { onchange: (e) => { o[key] = /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value; save(); app.go('solo'); } },
        choices.map(([v, text]) => h('option', { value: v, selected: String(o[key]) === String(v) }, text))));
    return h('div.opts',
      sel('Drill', 'drill', [['targets', 'Target drill'], ['free', 'Free play (40 lines)']]),
      o.drill === 'free' ? null : sel('Pieces', 'pieces', [[20, '20'], [50, '50'], [100, '100'], [0, 'Endless']]),
      h('label.check', h('input', { type: 'checkbox', checked: !!o.strict, onchange: (e) => { o.strict = e.target.checked; save(); } }), 'Restart on fault'),
      h('p.note', { style: { margin: '4px 0 0', width: '100%' } },
        o.drill === 'free'
          ? 'Stack normally. Every piece is checked; soft-dropped and spun pieces are skipped.'
          : 'Put each piece on the outline with as few presses as you can. Holding left/right to slide is one press.',
        o.use180 ? ' 180° turns count as one press.' : ' Bind a key to 180° in Settings to use it here.'));
  }
  if (id === 'classic') {
    const o = opts.classic || (opts.classic = { startLevel: 0 });
    const select = h('select', { onchange: (e) => { o.startLevel = Number(e.target.value); save(); } },
      Array.from({ length: 20 }, (_, i) => h('option', { value: i, selected: i === o.startLevel }, `Level ${i}`)));
    return h('div.opts', h('label.field', 'Start level', select));
  }
  if (id === 'custom') {
    const o = opts.custom || (opts.custom = {});
    const num = (key, label, min, max, step = 1) => h('label.field', label,
      h('input', { type: 'number', min, max, step, value: o[key], style: { width: '90px' }, onchange: (e) => { o[key] = Number(e.target.value); save(); } }));
    const check = (key, label) => h('label.check',
      h('input', { type: 'checkbox', checked: !!o[key], onchange: (e) => { o[key] = e.target.checked; save(); } }), label);
    return h('div.opts',
      num('width', 'Board width (4-16)', 4, 16),
      num('gravity', 'Gravity (rows/frame)', 0, 20, 0.01),
      num('goalLines', 'Goal lines (0 = endless)', 0, 999),
      num('previews', 'Previews', 1, 6),
      num('startGarbage', 'Starting garbage rows', 0, 18),
      check('hold', 'Hold'),
      check('levelUp', 'Speed up every 10 lines'));
  }
  return null;
}
