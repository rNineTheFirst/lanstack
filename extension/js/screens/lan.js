// LAN Versus: find the host, list its lobbies, join or open one. No codes to type.

import { h, clear, toast } from '../core/dom.js';
import { sfx } from '../core/audio.js';
import { discover, probe, parseAddress, subnetOf } from '../core/net.js';
import { topbar } from './home.js';

export function lanScreen(app, root) {
  const net = app.settings.net;
  const status = h('div.scan');
  const lobbyBox = h('div.stack');
  const manualInput = h('input.text', { type: 'text', placeholder: 'e.g. 192.168.1.20', spellcheck: false, style: { width: '200px' } });
  let ctrl = null;
  let destroyed = false;
  const unsubs = [];

  function setStatus(...children) {
    clear(status).append(...children);
  }

  function progress(label, frac) {
    setStatus(
      h('div.row', h('span.dot.wait'), h('b', 'Looking for a LanStack host'), h('span.note', label)),
      h('div.bar', h('i', { style: { width: `${Math.round(frac * 100)}%` } })));
  }

  async function connectTo(info) {
    if (ctrl) ctrl.abort();
    setStatus(h('div.row', h('span.dot.wait'), h('b', `Connecting to ${info.host || info.address}…`)));
    try {
      await app.net.connect(info.address, info.port, app.playerName());
    } catch (e) {
      setStatus(h('div.row', h('span.dot'), h('b', 'Could not connect.'), h('span.note', e.message)), rescanButton());
      return;
    }
    if (destroyed) return;
    net.lastHost = info.port === net.port ? info.address : `${info.address}:${info.port}`;
    if (!net.hosts.includes(net.lastHost)) net.hosts = [net.lastHost, ...net.hosts].slice(0, 5);
    app.saveSettings();
    showConnected();
    app.net.send({ t: 'lobbies' });
  }

  function showConnected() {
    const host = app.net.host;
    setStatus(h('div.row',
      h('span.host-chip', h('span.dot.on'), h('b', app.net.hostName || 'LanStack host'), h('span.mono.note', `${host.address}:${host.port}`)),
      h('div', { style: { flex: '1' } }),
      h('button.btn.ghost', { onclick: () => { app.net.close(); scan(); } }, 'Look again')));
  }

  function rescanButton() {
    return h('div.row', h('button.btn', { onclick: scan }, 'Look again'));
  }

  async function scan() {
    clear(lobbyBox);
    app.hosts = [];
    ctrl = new AbortController();
    const known = [net.lastHost, ...net.hosts].filter(Boolean);
    const subnets = String(net.subnets || '').split(/[\s,]+/).map(subnetOf).filter(Boolean);
    progress('Checking saved hosts', 0);
    const hosts = await discover({
      port: net.port,
      known,
      subnets,
      signal: ctrl.signal,
      onFound: (info) => {
        app.hosts.push(info);
      },
      onProgress: (p) => { if (!destroyed && !app.net.open) progress(p.label, p.done / p.total); },
    });
    if (destroyed || app.net.open) return;
    if (hosts.length === 1) return connectTo(hosts[0]);
    if (hosts.length > 1) return chooseHost(hosts);
    setStatus(
      h('div.row', h('span.dot'), h('b', 'No LanStack host found on this network.')),
      h('p.note',
        'Make sure one PC is running ', h('b', 'start-server.bat'), ' and that this PC is on the same network. ',
        'If it still isn\'t found, type the address shown in the host window below.'),
      rescanButton());
  }

  function chooseHost(hosts) {
    setStatus(
      h('div.row', h('span.dot.on'), h('b', `${hosts.length} hosts found. Pick one:`)),
      h('div.stack', hosts.map((info) => h('div.lobby',
        h('div', h('div.name', info.host), h('div.sub.mono', `${info.address}:${info.port}`)),
        h('span.count', `${info.players} online`),
        h('span.count', `${info.open} open`),
        h('button.btn.primary', { onclick: () => connectTo(info) }, 'Connect')))));
  }

  async function manualConnect() {
    const addr = parseAddress(manualInput.value, net.port);
    if (!addr) return toast('Type an address like 192.168.1.20', 'err');
    setStatus(h('div.row', h('span.dot.wait'), h('b', `Checking ${addr.host}…`)));
    const info = await probe(addr.host, addr.port, 2500);
    if (!info) {
      setStatus(h('div.row', h('span.dot'), h('b', `No LanStack host answered at ${addr.host}:${addr.port}.`)),
        h('p.note', 'Check the address and port in the host window, and that its firewall allows Node.js on private networks.'),
        rescanButton());
      return;
    }
    connectTo(info);
  }

  function renderLobbies(list) {
    clear(lobbyBox);
    const nameInput = h('input.text', { type: 'text', maxLength: 32, placeholder: `${app.playerName()}'s lobby`, style: { width: '220px' } });
    const maxSel = h('select.text', Array.from({ length: 15 }, (_, i) => h('option', { value: i + 2, selected: i + 2 === 8 }, `${i + 2} players`)));
    lobbyBox.append(
      h('div.row',
        h('h2', { style: { margin: '0', fontSize: '15px', letterSpacing: '0.12em', textTransform: 'uppercase', flex: '1' } }, 'Lobbies on this host'),
        nameInput,
        maxSel,
        h('button.btn.primary', {
          onclick: () => {
            sfx.click();
            app.net.send({ t: 'create', name: nameInput.value.trim(), settings: { maxPlayers: Number(maxSel.value) } });
          },
        }, '+ Open a lobby')));
    if (!list.length) {
      lobbyBox.append(h('div.empty-state', 'No lobbies yet. Open one and the others will see it here.'));
      return;
    }
    const sorted = list.slice().sort((a, b) => Number(b.open) - Number(a.open));
    lobbyBox.append(h('div.lobby-list', sorted.map((l) => {
      const state = l.state !== 'waiting' ? ['playing', 'In game'] : l.open ? ['open', 'Open'] : ['full', 'Full'];
      return h('div.lobby',
        h('div', h('div.name', l.name), h('div.sub', `Host: ${l.owner}`)),
        h('span.count', `${l.players}/${l.maxPlayers}`),
        h(`span.badge.${state[0]}`, state[1]),
        h('button.btn.primary', {
          disabled: !l.open,
          onclick: () => { sfx.click(); app.net.send({ t: 'join', roomId: l.id }); },
        }, 'Join'));
    })));
  }

  unsubs.push(app.net.on('lobbies', (m) => renderLobbies(m.lobbies)));
  unsubs.push(app.net.on('room', (m) => {
    app.room = m.room;
    app.go('room');
  }));
  unsubs.push(app.net.on('error', (m) => toast(m.message, 'err')));
  unsubs.push(app.net.on('close', () => {
    if (destroyed) return;
    clear(lobbyBox);
    setStatus(h('div.row', h('span.dot'), h('b', 'Disconnected from the host.')), rescanButton());
  }));

  root.append(h('div.screen', h('div.wrap',
    topbar(app, 'LAN Versus'),
    h('div.stack', { style: { gap: '16px' } },
      h('div.card', status),
      lobbyBox,
      h('details.card',
        h('summary', { style: { cursor: 'pointer', color: 'var(--muted)' } }, 'Host not found? Type its address'),
        h('div.row', { style: { marginTop: '12px' } },
          manualInput,
          h('button.btn', { onclick: manualConnect }, 'Connect')),
        h('p.note', 'The host window shows its address, like 192.168.1.20. You only type it once: LanStack remembers it. ',
          'Port and extra ranges to search are in Settings → Network.'))),
    h('p.note', { style: { marginTop: '14px' } }, `Playing as `, h('b', app.playerName()), '. Change your name on the home screen.'))));

  manualInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') manualConnect(); });

  if (app.net.open) {
    showConnected();
    app.net.send({ t: 'lobbies' });
  } else {
    scan();
  }

  return () => {
    destroyed = true;
    if (ctrl) ctrl.abort();
    unsubs.forEach((u) => u());
  };
}
