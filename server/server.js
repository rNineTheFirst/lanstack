#!/usr/bin/env node
// LanStack host: lobbies and versus rooms for players on the same network.
// One file, Node's own http, crypto and os only. Nothing is saved to disk:
// stop the server and every room is gone.
//
//   node server.js [port]          (default port 7420, or LANSTACK_PORT)
//
// Protocol: docs/PROTOCOL.md in the repo.

'use strict';

const http = require('http');
const crypto = require('crypto');
const os = require('os');

const VERSION = 1;
const APP = 'lanstack';
const PORT = Number(process.argv[2] || process.env.LANSTACK_PORT || 7420);
const HOST_NAME = (process.env.LANSTACK_NAME || os.hostname() || 'LanStack host').slice(0, 32);
const MAX_MESSAGE = 64 * 1024; // bytes, after reassembling fragments
const PING_EVERY = 15000; // ms
const MAX_PLAYERS_PER_ROOM = 16;
const MIN_WIDTH = 4;
const MAX_WIDTH = 16;
const BOARD_ROWS = 22; // rows players share: the visible 20 plus the 2 above
const MAX_ROOMS = 64;
const MAX_CLIENTS = 200;
const MESSAGES_PER_SECOND = 120;
const COUNTDOWN_MS = 3000;
const KO_CREDIT_MS = 10000;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const QUIET = process.env.LANSTACK_QUIET === '1';

// ---------------------------------------------------------------------------
// WebSocket layer (RFC 6455): handshake, framing, masking, fragments,
// ping/pong, close, and the 64 KB message cap.
// ---------------------------------------------------------------------------

const OP = { CONT: 0x0, TEXT: 0x1, BINARY: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa };

class WsConnection {
  constructor(socket, onMessage, onClose) {
    this.socket = socket;
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.buffer = Buffer.alloc(0);
    this.fragments = null; // { op, parts: [], size }
    this.alive = true;
    this.closed = false;
    this.closeSent = false;
    this.remote = socket.remoteAddress || '';
    this.rate = { second: 0, count: 0 };

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.receive(chunk));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
    socket.on('end', () => this.finish());
  }

  receive(chunk) {
    if (this.closed) return;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    if (this.buffer.length > MAX_MESSAGE + 14 + 1024) {
      // More unparsed data than one allowed frame: refuse it.
      this.close(1009, 'message too big');
      return;
    }
    for (;;) {
      const frame = this.parseFrame();
      if (!frame) return;
      this.handleFrame(frame);
      if (this.closed) return;
    }
  }

  /** Reads one frame off the buffer, or returns null if it isn't all here yet. */
  parseFrame() {
    const buf = this.buffer;
    if (buf.length < 2) return null;
    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const rsv = b0 & 0x70;
    const op = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;

    if (rsv) return this.protocolError('reserved bits set');
    if (!masked) return this.protocolError('client frames must be masked');

    if (len === 126) {
      if (buf.length < 4) return null;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return null;
      const high = buf.readUInt32BE(2);
      const low = buf.readUInt32BE(6);
      if (high !== 0 || low > MAX_MESSAGE) {
        this.close(1009, 'message too big');
        return null;
      }
      len = low;
      offset = 10;
    }

    if (op >= 0x8) {
      if (!fin || len > 125) return this.protocolError('bad control frame');
    } else if (len > MAX_MESSAGE) {
      this.close(1009, 'message too big');
      return null;
    }

    if (buf.length < offset + 4 + len) return null;
    const mask = buf.subarray(offset, offset + 4);
    const payload = Buffer.from(buf.subarray(offset + 4, offset + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    this.buffer = buf.subarray(offset + 4 + len);
    return { fin, op, payload };
  }

  protocolError(reason) {
    this.close(1002, reason);
    return null;
  }

  handleFrame({ fin, op, payload }) {
    switch (op) {
      case OP.PING:
        this.sendFrame(OP.PONG, payload);
        return;
      case OP.PONG:
        this.alive = true;
        return;
      case OP.CLOSE: {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        this.close(code === 1005 || code === 1006 ? 1000 : code);
        return;
      }
      case OP.TEXT:
      case OP.BINARY:
        if (this.fragments) return void this.protocolError('new message inside a fragmented one');
        if (fin) return void this.deliver(op, payload);
        this.fragments = { op, parts: [payload], size: payload.length };
        return;
      case OP.CONT: {
        const f = this.fragments;
        if (!f) return void this.protocolError('continuation without a start');
        f.size += payload.length;
        if (f.size > MAX_MESSAGE) return void this.close(1009, 'message too big');
        f.parts.push(payload);
        if (fin) {
          this.fragments = null;
          this.deliver(f.op, Buffer.concat(f.parts, f.size));
        }
        return;
      }
      default:
        this.protocolError('unknown opcode');
    }
  }

  deliver(op, payload) {
    if (op === OP.BINARY) return void this.close(1003, 'text only');
    const now = Math.floor(Date.now() / 1000);
    if (this.rate.second !== now) {
      this.rate.second = now;
      this.rate.count = 0;
    }
    if (++this.rate.count > MESSAGES_PER_SECOND) return void this.close(1008, 'too many messages');
    let msg;
    try {
      msg = JSON.parse(payload.toString('utf8'));
    } catch (e) {
      return void this.close(1007, 'not JSON');
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    this.onMessage(msg);
  }

  sendFrame(op, payload) {
    if (this.closed || this.socket.destroyed) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | op, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | op;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | op;
      header[1] = 127;
      header.writeUInt32BE(0, 2);
      header.writeUInt32BE(len, 6);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  send(msg) {
    const data = Buffer.from(JSON.stringify(msg), 'utf8');
    if (data.length > MAX_MESSAGE) return; // never send what a client would refuse
    this.sendFrame(OP.TEXT, data);
  }

  ping() {
    if (!this.alive) {
      this.socket.destroy();
      this.finish();
      return;
    }
    this.alive = false;
    this.sendFrame(OP.PING, Buffer.alloc(0));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    if (!this.closeSent) {
      this.closeSent = true;
      const r = Buffer.from(String(reason).slice(0, 100), 'utf8');
      const body = Buffer.alloc(2 + r.length);
      body.writeUInt16BE(code, 0);
      r.copy(body, 2);
      this.sendFrame(OP.CLOSE, body);
    }
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 1000).unref();
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }
}

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

// ---------------------------------------------------------------------------
// Players, lobbies and rooms (all in memory).
// ---------------------------------------------------------------------------

const players = new Map(); // id -> player
const rooms = new Map(); // id -> room
const TARGETING = ['random', 'even', 'attackers', 'finisher'];
const GRAVITY = ['low', 'normal', 'high'];

const newId = () => crypto.randomBytes(4).toString('hex');
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

function log(...args) {
  if (QUIET) return;
  const time = new Date().toTimeString().slice(0, 8);
  console.log(`[${time}]`, ...args);
}

function defaultSettings() {
  return { maxPlayers: 8, gravity: 'normal', speedUp: true, attackScale: 1, width: 10 };
}

function cleanSettings(input, current) {
  const s = Object.assign({}, current);
  if (!input || typeof input !== 'object') return s;
  if (input.maxPlayers !== undefined) {
    const n = Math.round(Number(input.maxPlayers));
    if (n >= 2 && n <= MAX_PLAYERS_PER_ROOM) s.maxPlayers = n;
  }
  if (GRAVITY.indexOf(input.gravity) >= 0) s.gravity = input.gravity;
  if (input.speedUp !== undefined) s.speedUp = !!input.speedUp;
  if ([0.5, 1, 1.5, 2].indexOf(Number(input.attackScale)) >= 0) s.attackScale = Number(input.attackScale);
  if (input.width !== undefined) {
    const w = Math.round(Number(input.width));
    if (w >= MIN_WIDTH && w <= MAX_WIDTH) s.width = w;
  }
  return s;
}

function lobbySummary(room) {
  const owner = players.get(room.ownerId);
  return {
    id: room.id,
    name: room.name,
    owner: owner ? owner.name : '',
    players: room.players.length,
    maxPlayers: room.settings.maxPlayers,
    state: room.state,
    open: room.state === 'waiting' && room.players.length < room.settings.maxPlayers,
  };
}

function lobbyList() {
  return Array.from(rooms.values()).map(lobbySummary);
}

let lobbyTimer = null;
function broadcastLobbies() {
  if (lobbyTimer) return;
  lobbyTimer = setTimeout(() => {
    lobbyTimer = null;
    const msg = { t: 'lobbies', lobbies: lobbyList() };
    players.forEach((p) => {
      if (p.hello && !p.roomId) p.conn.send(msg);
    });
  }, 50);
}

function roomState(room) {
  return {
    t: 'room',
    room: {
      id: room.id,
      name: room.name,
      ownerId: room.ownerId,
      state: room.state,
      settings: room.settings,
      players: room.players.map((id) => {
        const p = players.get(id);
        return { id, name: p.name, ready: p.ready, wins: p.wins, playing: !!(room.game && room.game.alive.has(id)) };
      }),
    },
  };
}

function toRoom(room, msg, exceptId) {
  for (const id of room.players) {
    if (id === exceptId) continue;
    const p = players.get(id);
    if (p) p.conn.send(msg);
  }
}

function sendRoom(room) {
  toRoom(room, roomState(room));
  broadcastLobbies();
}

function systemChat(room, text) {
  toRoom(room, { t: 'chat', system: true, text });
}

function createRoom(player, msg) {
  if (rooms.size >= MAX_ROOMS) return player.conn.send({ t: 'error', message: 'This host has too many lobbies. Join one instead.' });
  leaveRoom(player);
  const room = {
    id: newId(),
    name: clean(msg.name, 32) || `${player.name}'s lobby`,
    ownerId: player.id,
    settings: cleanSettings(msg.settings, defaultSettings()),
    state: 'waiting',
    players: [],
    game: null,
    timer: null,
  };
  rooms.set(room.id, room);
  log(`Lobby "${room.name}" opened by ${player.name}`);
  joinRoom(player, room.id);
}

function joinRoom(player, roomId) {
  const room = rooms.get(roomId);
  if (!room) return player.conn.send({ t: 'error', message: 'That lobby is gone.' });
  if (room.players.indexOf(player.id) >= 0) return sendRoom(room);
  if (room.state !== 'waiting') return player.conn.send({ t: 'error', message: 'That game has already started.' });
  if (room.players.length >= room.settings.maxPlayers) return player.conn.send({ t: 'error', message: 'That lobby is full.' });
  leaveRoom(player);
  room.players.push(player.id);
  player.roomId = room.id;
  player.ready = false;
  player.wins = 0;
  sendRoom(room);
  systemChat(room, `${player.name} joined`);
}

function leaveRoom(player) {
  const room = player.roomId && rooms.get(player.roomId);
  player.roomId = null;
  player.ready = false;
  if (!room) return;
  room.players = room.players.filter((id) => id !== player.id);
  if (room.game && room.game.alive.has(player.id)) knockOut(room, player.id, 'left');
  if (room.players.length === 0) {
    clearTimeout(room.timer);
    rooms.delete(room.id);
    log(`Lobby "${room.name}" closed`);
    broadcastLobbies();
    return;
  }
  if (room.ownerId === player.id) room.ownerId = room.players[0];
  systemChat(room, `${player.name} left`);
  sendRoom(room);
}

function startGame(player) {
  const room = rooms.get(player.roomId);
  if (!room || room.ownerId !== player.id || room.state !== 'waiting') return;
  if (room.players.length < 2) return player.conn.send({ t: 'error', message: 'You need at least 2 players.' });
  const notReady = room.players.filter((id) => id !== room.ownerId && !players.get(id).ready);
  if (notReady.length) return player.conn.send({ t: 'error', message: 'Wait until everyone is ready.' });

  const seed = crypto.randomBytes(4).readUInt32BE(0);
  room.state = 'countdown';
  room.game = {
    seed,
    alive: new Set(room.players),
    order: room.players.slice(),
    placements: [], // filled from last place up
    received: {}, // id -> total lines received
    lastHitBy: {}, // id -> { from, at }
    attackers: {}, // id -> { attackerId: time }
    boards: {}, // id -> latest board snapshot
    stats: {}, // id -> latest stats
    kos: {},
    startedAt: 0,
  };
  for (const id of room.players) {
    room.game.received[id] = 0;
    room.game.kos[id] = 0;
    room.game.attackers[id] = {};
  }
  toRoom(room, {
    t: 'start',
    seed,
    countdownMs: COUNTDOWN_MS,
    settings: room.settings,
    players: room.players.map((id) => ({ id, name: players.get(id).name })),
  });
  sendRoom(room);
  log(`Game started in "${room.name}" with ${room.players.length} players`);
  room.timer = setTimeout(() => {
    room.state = 'playing';
    room.game.startedAt = Date.now();
    sendRoom(room);
  }, COUNTDOWN_MS);
}

function pickTargets(room, attacker, lines) {
  const g = room.game;
  const others = Array.from(g.alive).filter((id) => id !== attacker.id);
  if (!others.length) return [];
  const mode = attacker.targeting;
  if (mode === 'attackers') {
    const now = Date.now();
    const hitMe = others.filter((id) => now - (g.attackers[attacker.id][id] || 0) < KO_CREDIT_MS);
    if (hitMe.length) return splitLines(hitMe, lines);
  }
  if (mode === 'even') {
    const least = Math.min.apply(null, others.map((id) => g.received[id]));
    const pool = others.filter((id) => g.received[id] === least);
    return [[pool[Math.floor(Math.random() * pool.length)], lines]];
  }
  if (mode === 'finisher') {
    const height = (id) => (g.stats[id] && g.stats[id].height) || 0;
    const top = Math.max.apply(null, others.map(height));
    const pool = others.filter((id) => height(id) === top);
    return [[pool[Math.floor(Math.random() * pool.length)], lines]];
  }
  return [[others[Math.floor(Math.random() * others.length)], lines]];
}

function splitLines(ids, lines) {
  const each = Math.floor(lines / ids.length);
  let extra = lines - each * ids.length;
  const out = [];
  for (const id of ids) {
    const n = each + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    if (n > 0) out.push([id, n]);
  }
  return out;
}

function routeAttack(player, msg) {
  const room = rooms.get(player.roomId);
  if (!room || room.state !== 'playing' || !room.game.alive.has(player.id)) return;
  const raw = Math.round(Number(msg.lines));
  if (!(raw > 0 && raw <= 40)) return;
  const lines = Math.max(1, Math.round(raw * room.settings.attackScale));
  const g = room.game;
  const now = Date.now();
  for (const [targetId, n] of pickTargets(room, player, lines)) {
    const target = players.get(targetId);
    if (!target) continue;
    g.received[targetId] += n;
    g.lastHitBy[targetId] = { from: player.id, at: now };
    g.attackers[targetId][player.id] = now;
    target.conn.send({ t: 'garbage', lines: n, from: player.id });
    toRoom(room, { t: 'attack', from: player.id, to: targetId, lines: n }, targetId);
  }
}

function relayBoard(player, msg) {
  const room = rooms.get(player.roomId);
  if (!room || !room.game || room.state === 'waiting') return;
  const cells = typeof msg.cells === 'string' ? msg.cells.slice(0, BOARD_ROWS * room.settings.width) : '';
  if (!/^[0-8]*$/.test(cells)) return;
  const s = msg.stats && typeof msg.stats === 'object' ? msg.stats : {};
  const stats = {
    pps: num(s.pps), apm: num(s.apm), vs: num(s.vs), lines: num(s.lines),
    attack: num(s.attack), height: num(s.height), pending: num(s.pending),
  };
  room.game.boards[player.id] = cells;
  room.game.stats[player.id] = stats;
  toRoom(room, { t: 'board', id: player.id, cells, stats }, player.id);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function knockOut(room, id, why) {
  const g = room.game;
  if (!g || !g.alive.has(id)) return;
  g.alive.delete(id);
  const place = g.alive.size + 1;
  const hit = g.lastHitBy[id];
  const by = hit && Date.now() - hit.at < KO_CREDIT_MS && g.alive.has(hit.from) ? hit.from : null;
  if (by) g.kos[by]++;
  g.placements.unshift({ id, place });
  toRoom(room, { t: 'ko', id, by, place, why });
  if (g.alive.size <= 1) endGame(room);
}

function endGame(room) {
  const g = room.game;
  clearTimeout(room.timer);
  g.alive.forEach((id) => g.placements.unshift({ id, place: 1 }));
  g.alive.clear();
  const winner = g.placements.find((p) => p.place === 1);
  if (winner && players.get(winner.id)) players.get(winner.id).wins++;
  const results = g.placements.map((p) => {
    const pl = players.get(p.id);
    return {
      id: p.id,
      name: pl ? pl.name : '(left)',
      place: p.place,
      kos: g.kos[p.id] || 0,
      stats: g.stats[p.id] || {},
    };
  });
  room.state = 'waiting';
  room.game = null;
  room.players.forEach((id) => { players.get(id).ready = false; });
  toRoom(room, { t: 'end', results });
  sendRoom(room);
  log(`Game in "${room.name}" won by ${results.length ? results[0].name : 'nobody'}`);
}

function handle(player, msg) {
  switch (msg.t) {
    case 'hello':
      player.name = clean(msg.name, 20) || 'Player';
      player.hello = true;
      player.conn.send({ t: 'welcome', id: player.id, version: VERSION, host: HOST_NAME });
      player.conn.send({ t: 'lobbies', lobbies: lobbyList() });
      log(`${player.name} connected from ${player.conn.remote}`);
      return;
    case 'ping':
      player.conn.send({ t: 'pong', at: msg.at });
      return;
  }
  if (!player.hello) return;
  const room = player.roomId ? rooms.get(player.roomId) : null;
  switch (msg.t) {
    case 'lobbies':
      player.conn.send({ t: 'lobbies', lobbies: lobbyList() });
      break;
    case 'create':
      createRoom(player, msg);
      break;
    case 'join':
      joinRoom(player, String(msg.roomId || ''));
      break;
    case 'leave':
      leaveRoom(player);
      player.conn.send({ t: 'left' });
      player.conn.send({ t: 'lobbies', lobbies: lobbyList() });
      break;
    case 'ready':
      if (room && room.state === 'waiting') {
        player.ready = !!msg.ready;
        sendRoom(room);
      }
      break;
    case 'settings':
      if (room && room.ownerId === player.id && room.state === 'waiting') {
        room.settings = cleanSettings(msg.settings, room.settings);
        if (msg.name !== undefined) room.name = clean(msg.name, 32) || room.name;
        sendRoom(room);
      }
      break;
    case 'start':
      startGame(player);
      break;
    case 'chat': {
      const text = clean(msg.text, 200);
      if (room && text) toRoom(room, { t: 'chat', from: player.id, name: player.name, text });
      break;
    }
    case 'targeting':
      if (TARGETING.indexOf(msg.mode) >= 0) player.targeting = msg.mode;
      break;
    case 'board':
      relayBoard(player, msg);
      break;
    case 'attack':
      routeAttack(player, msg);
      break;
    case 'topout':
      if (room && room.game) knockOut(room, player.id, 'topout');
      break;
  }
}

// ---------------------------------------------------------------------------
// HTTP: the discovery answer, a plain status page, and the WebSocket upgrade.
// ---------------------------------------------------------------------------

function info() {
  return {
    app: APP,
    version: VERSION,
    host: HOST_NAME,
    players: players.size,
    lobbies: rooms.size,
    open: lobbyList().filter((l) => l.open).length,
  };
}

const server = http.createServer((req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Cache-Control': 'no-store',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }
  const path = (req.url || '/').split('?')[0];
  if (path === '/lanstack') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
    return res.end(JSON.stringify(info()));
  }
  if (path === '/') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors));
    const i = info();
    return res.end(`LanStack host "${i.host}" is running.\n${i.players} player(s), ${i.lobbies} lobby(ies).\nOpen LanStack in Chrome and choose LAN Versus.\n`);
  }
  res.writeHead(404, cors);
  res.end();
});

server.on('upgrade', (req, socket, head) => {
  const path = (req.url || '/').split('?')[0];
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade || '').toLowerCase();
  if (path !== '/ws' || upgrade !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  if (players.size >= MAX_CLIENTS) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    return;
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
  );

  const player = {
    id: newId(),
    name: 'Player',
    hello: false,
    roomId: null,
    ready: false,
    wins: 0,
    targeting: 'random',
    conn: null,
  };
  player.conn = new WsConnection(
    socket,
    (msg) => {
      try {
        handle(player, msg);
      } catch (e) {
        log('Error handling a message:', e && e.message);
      }
    },
    () => {
      if (!players.has(player.id)) return;
      players.delete(player.id);
      leaveRoom(player);
      if (player.hello) log(`${player.name} disconnected`);
      printStatus();
    }
  );
  players.set(player.id, player);
  if (head && head.length) player.conn.receive(head);
});

setInterval(() => players.forEach((p) => p.conn.ping()), PING_EVERY).unref();

// ---------------------------------------------------------------------------
// Start up and print where players can find this host.
// ---------------------------------------------------------------------------

function addresses() {
  const out = [];
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach((name) => {
    (nets[name] || []).forEach((n) => {
      const v4 = n.family === 'IPv4' || n.family === 4;
      if (v4 && !n.internal) out.push({ name, address: n.address });
    });
  });
  return out;
}

let lastStatus = '';
function printStatus() {
  const s = `${players.size} player(s) connected, ${rooms.size} lobby(ies)`;
  if (s !== lastStatus) {
    lastStatus = s;
    log(s);
  }
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} is already in use. Is another LanStack host running?`);
    console.error('Close it, or start this one on another port: node server.js 7421\n');
  } else {
    console.error('Server error:', err.message);
  }
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const port = server.address().port;
  if (QUIET) {
    console.log(`LANSTACK_READY ${port}`);
    return;
  }
  const list = addresses();
  console.log('');
  console.log('  LanStack host is running');
  console.log('  ------------------------');
  console.log(`  Name: ${HOST_NAME}`);
  console.log(`  Port: ${port}`);
  if (list.length) {
    console.log('  Players find this host automatically. If they can\'t, they type one of these:');
    list.forEach((a) => console.log(`    ${a.address}   (${a.name})`));
  } else {
    console.log('  No network found. Connect this PC to the network players are on.');
  }
  console.log('');
  console.log('  Keep this window open while people play. Close it to stop the host.');
  console.log('  Nothing is saved: closing it ends every lobby.');
  console.log('');
});

module.exports = { server, acceptKey };
