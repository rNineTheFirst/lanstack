import { h, clear, formatTime, formatNumber } from '../core/dom.js';
import { loadRecords, loadReplays, deleteReplay } from '../core/storage.js';
import { MODES, MODE_ORDER } from '../engine/modes.js';
import { bestText } from './solo.js';
import { topbar } from './home.js';

export function recordsScreen(app, root) {
  const bests = h('div.card');
  const replays = h('div.card');

  async function render() {
    const [records, list] = await Promise.all([loadRecords(), loadReplays()]);
    const totals = records._totals || { games: 0, pieces: 0, lines: 0, frames: 0 };

    clear(bests).append(
      h('h2', 'Personal bests'),
      h('table.data',
        h('thead', h('tr', h('th', 'Mode'), h('th', 'Best'), h('th', 'Date'), h('th', ''))),
        h('tbody', MODE_ORDER.filter((m) => m !== 'custom').flatMap((m) => (m === 'finesse' ? [20, 50, 100].map((n) => [m, `finesse-${n}`, `Finesse (${n})`]) : [[m, m, MODES[m].name]])).map(([m, key, label]) => {
          const r = records[key];
          const replay = r && list.find((x) => x.id === r.replayId);
          return h('tr',
            h('td', label),
            h('td.num', bestText(m, r)),
            h('td', r ? new Date(r.date).toLocaleDateString() : ''),
            h('td', replay ? h('button.btn', { onclick: () => app.go('play', { replay }) }, 'Watch') : ''));
        }))),
      h('p.note', { style: { marginTop: '12px' } },
        `${formatNumber(totals.games)} games · ${formatNumber(totals.pieces)} pieces · ${formatNumber(totals.lines)} lines · ${formatTime(totals.frames)} played`));

    clear(replays).append(h('h2', 'Recent replays'));
    if (!list.length) {
      replays.append(h('p', 'Play a solo game and its replay shows up here.'));
      return;
    }
    replays.append(h('table.data',
      h('thead', h('tr', h('th', 'Mode'), h('th', 'Result'), h('th', 'Pieces'), h('th', 'When'), h('th', ''))),
      h('tbody', list.map((r) => h('tr',
        h('td', MODES[r.mode] ? MODES[r.mode].name : r.mode),
        h('td.num', summary(r)),
        h('td.num', r.summary.pieces),
        h('td', new Date(r.date).toLocaleString()),
        h('td', h('div.row',
          h('button.btn', { onclick: () => app.go('play', { replay: r }) }, 'Watch'),
          h('button.btn.ghost', { onclick: async () => { await deleteReplay(r.id); render(); } }, 'Delete'))))))));
  }

  root.append(h('div.screen', h('div.wrap', topbar(app, 'Records'), h('div.stack', { style: { gap: '16px' } }, bests, replays))));
  render();
}

function summary(r) {
  const s = r.summary;
  const def = MODES[r.mode];
  if (!def) return '';
  if (def.result === 'time') return s.reason === 'goal' ? formatTime(s.frames) : `${s.lines}/40 lines`;
  if (def.result === 'lines') return `${s.lines} lines`;
  if (def.result === 'percent') return r.summary.accuracy !== undefined ? `${r.summary.accuracy.toFixed(1)}%` : '';
  return formatNumber(s.score);
}
