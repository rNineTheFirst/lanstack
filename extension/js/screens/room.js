// A lobby: players, ready-up, the owner's settings, chat, and the start.

import { h, clear, toast } from '../core/dom.js';
import { sfx } from '../core/audio.js';
import { topbar } from './home.js';

const GRAVITY_LABELS = { low: 'Low', normal: 'Normal', high: 'High' };

export function roomScreen(app, root) {
  if (!app.room || !app.net.open) {
    app.go('lan');
    return;
  }
  const unsubs = [];
  const playersBox = h('div.players');
  const settingsBox = h('div.stack');
  const actions = h('div.row');
  const chatLog = h('div.chat-log', { role: 'log' });
  const chatInput = h('input.text', { type: 'text', maxLength: 200, placeholder: 'Say something…' });
  const title = h('h2', { style: { margin: '0 0 12px' } });
  let destroyed = false;

  const me = () => app.room.players.find((p) => p.id === app.net.id);
  const isOwner = () => app.room.ownerId === app.net.id;

  function render() {
    const room = app.room;
    title.textContent = room.name;

    clear(playersBox).append(...room.players.map((p) => h(`div.player${p.id === app.net.id ? '.me' : ''}`,
      h('span.crown', p.id === room.ownerId ? '♛' : ''),
      h('span', p.name, p.id === app.net.id ? h('span.note', ' (you)') : null),
      h('span.wins', p.wins ? `${p.wins} win${p.wins > 1 ? 's' : ''}` : ''),
      p.id === room.ownerId ? h('span.note', 'owner') : p.ready ? h('span.ready', 'READY') : h('span.notready', 'NOT READY'))));
    playersBox.append(h('p.note', `${room.players.length}/${room.settings.maxPlayers} players`));

    const s = room.settings;
    const owner = isOwner();
    const send = (patch) => app.net.send({ t: 'settings', settings: patch });
    const select = (value, opts, onchange) => h('select.text', { disabled: !owner, onchange }, opts.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
    clear(settingsBox).append(
      h('label.field', 'Max players', select(s.maxPlayers, Array.from({ length: 15 }, (_, i) => [i + 2, `${i + 2}`]), (e) => send({ maxPlayers: Number(e.target.value) }))),
      h('label.field', 'Board width', select(s.width || 10, Array.from({ length: 13 }, (_, i) => [i + 4, `${i + 4} columns${i + 4 === 10 ? ' (standard)' : ''}`]), (e) => send({ width: Number(e.target.value) }))),
      h('label.field', 'Gravity', select(s.gravity, Object.entries(GRAVITY_LABELS), (e) => send({ gravity: e.target.value }))),
      h('label.field', 'Attack strength', select(s.attackScale, [[0.5, '0.5×'], [1, '1×'], [1.5, '1.5×'], [2, '2×']], (e) => send({ attackScale: Number(e.target.value) }))),
      h('label.check', h('input', { type: 'checkbox', checked: s.speedUp, disabled: !owner, onchange: (e) => send({ speedUp: e.target.checked }) }), 'Speed up every 30 seconds'),
      ...(owner ? [] : [h('p.note', 'Only the lobby owner can change these.')]));

    clear(actions);
    if (owner) {
      const others = room.players.filter((p) => p.id !== room.ownerId);
      const allReady = others.length > 0 && others.every((p) => p.ready);
      actions.append(
        h('button.btn.primary.big', {
          disabled: !allReady || room.state !== 'waiting',
          onclick: () => { sfx.click(); app.net.send({ t: 'start' }); },
        }, room.state === 'waiting' ? 'Start game' : 'Starting…'),
        h('span.note', others.length === 0 ? 'Waiting for players to join…' : allReady ? 'Everyone is ready.' : 'Waiting for everyone to be ready…'));
    } else {
      const ready = me() && me().ready;
      actions.append(h(`button.btn.big${ready ? '' : '.primary'}`, {
        onclick: () => { sfx.click(); app.net.send({ t: 'ready', ready: !ready }); },
      }, ready ? 'Not ready' : "I'm ready"));
      actions.append(h('span.note', 'The owner starts the game when everyone is ready.'));
    }
  }

  function addChat(m) {
    const line = m.system ? h('div.sys', m.text) : h('div', h('b', m.name), ': ', m.text);
    chatLog.append(line);
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  (app.chatHistory || []).forEach(addChat);

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    app.net.send({ t: 'chat', text });
    chatInput.value = '';
  }
  chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });

  unsubs.push(app.net.on('room', (m) => {
    app.room = m.room;
    if (!destroyed) render();
  }));
  unsubs.push(app.net.on('chat', (m) => {
    app.chatHistory = [...(app.chatHistory || []), m].slice(-100);
    addChat(m);
  }));
  unsubs.push(app.net.on('start', (m) => app.go('play', { versus: m })));
  unsubs.push(app.net.on('error', (m) => toast(m.message, 'err')));
  unsubs.push(app.net.on('left', () => {
    app.room = null;
    app.chatHistory = [];
    app.go('lan');
  }));
  unsubs.push(app.net.on('close', () => {
    toast('Lost the connection to the host.', 'err');
    app.room = null;
    app.go('lan');
  }));

  const leave = () => app.net.send({ t: 'leave' });

  root.append(h('div.screen', h('div.wrap',
    h('div.topbar',
      h('button.back', { onclick: leave }, '← Leave lobby'),
      h('h1', 'Lobby'),
      h('div.spacer'),
      h('span.host-chip', h('span.dot.on'), app.net.hostName || 'Host', h('span.mono.note', `${app.net.latency || '<1'} ms`))),
    h('div.room',
      h('div.card', title, playersBox, h('div', { style: { marginTop: '16px' } }, actions)),
      h('div.stack', { style: { gap: '16px' } },
        h('div.card', h('h3', 'Settings'), settingsBox),
        h('div.card', h('h3', 'Chat'), h('div.chat', chatLog, h('div.row', chatInput, h('button.btn', { onclick: sendChat }, 'Send')))))))));

  render();
  if (app.lastResults) app.lastResults = null;

  return () => {
    destroyed = true;
    unsubs.forEach((u) => u());
  };
}

export { topbar };
