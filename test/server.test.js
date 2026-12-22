// Starts the real host on a random port and plays a short versus game against it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../server/server.js', import.meta.url));
let proc;
let port;

test.before(async () => {
  proc = spawn(process.execPath, [serverPath, '0'], { env: { ...process.env, LANSTACK_QUIET: '1' } });
  port = await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/LANSTACK_READY (\d+)/);
      if (m) resolve(Number(m[1]));
    });
    proc.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
});

test.after(() => proc.kill());

class Client {
  constructor(name) {
    this.name = name;
    this.inbox = [];
    this.waiters = [];
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      this.ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        const i = this.waiters.findIndex((w) => w.type === msg.t && w.when(msg));
        if (i >= 0) this.waiters.splice(i, 1)[0].resolve(msg);
        else this.inbox.push(msg);
      };
      this.ws.onopen = () => resolve(this);
      this.ws.onerror = reject;
    });
  }
  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }
  next(type, when = () => true) {
    const i = this.inbox.findIndex((m) => m.t === type && when(m));
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { type, when, resolve };
      this.waiters.push(w);
      setTimeout(() => reject(new Error(`${this.name} waited for ${type}`)), 5000);
    });
  }
  async hello() {
    await this.open();
    this.send({ t: 'hello', name: this.name });
    this.id = (await this.next('welcome')).id;
    return this;
  }
  close() {
    this.ws.close();
  }
}

test('discovery answer says it is a LanStack host, with CORS', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/lanstack`);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = await res.json();
  assert.equal(body.app, 'lanstack');
  assert.equal(body.version, 1);
});

test('lobbies, joining, a versus game with garbage and a KO', async () => {
  const a = await new Client('Ana').hello();
  const b = await new Client('Ben').hello();

  a.send({ t: 'create', name: 'Lunch league' });
  const roomA = await a.next('room');
  assert.equal(roomA.room.name, 'Lunch league');

  const list = await b.next('lobbies', (m) => m.lobbies.some((l) => l.name === 'Lunch league'));
  const lobby = list.lobbies.find((l) => l.name === 'Lunch league');
  assert.equal(lobby.open, true);

  b.send({ t: 'join', roomId: lobby.id });
  await b.next('room', (m) => m.room.players.length === 2);

  a.send({ t: 'start' });
  const refused = await a.next('error');
  assert.match(refused.message, /ready/);

  b.send({ t: 'ready', ready: true });
  await a.next('room', (m) => m.room.players.some((p) => p.ready));
  a.send({ t: 'start' });
  const startA = await a.next('start');
  const startB = await b.next('start');
  assert.equal(startA.seed, startB.seed, 'everyone gets the same pieces');

  // A third player can't join a game in progress.
  const c = await new Client('Cy').hello();
  c.send({ t: 'join', roomId: lobby.id });
  assert.match((await c.next('error')).message, /started/);
  c.close();

  await a.next('room', (m) => m.room.state === 'playing');
  a.send({ t: 'board', cells: '0'.repeat(220), stats: { pps: 2.5, height: 3 } });
  const seen = await b.next('board');
  assert.equal(seen.id, a.id);

  a.send({ t: 'attack', lines: 4 });
  const garbage = await b.next('garbage');
  assert.equal(garbage.lines, 4);
  assert.equal(garbage.from, a.id);

  b.send({ t: 'topout' });
  const ko = await a.next('ko');
  assert.equal(ko.id, b.id);
  assert.equal(ko.by, a.id, 'KO credit to the last attacker');
  const end = await a.next('end');
  assert.equal(end.results[0].name, 'Ana');
  assert.equal(end.results[0].place, 1);
  assert.equal(end.results[1].place, 2);

  const back = await a.next('room', (m) => m.room.state === 'waiting' && m.room.players.some((p) => p.wins > 0));
  assert.equal(back.room.players.find((p) => p.id === a.id).wins, 1);
  assert.equal(back.room.players.find((p) => p.id === b.id).wins, 0);
  assert.ok(!back.room.players.some((p) => p.ready), 'ready resets after a game');

  a.close();
  b.close();
});

test('the owner leaving hands the lobby to the next player; the last one out closes it', async () => {
  const a = await new Client('Owner').hello();
  const b = await new Client('Guest').hello();
  a.send({ t: 'create', name: 'Handover' });
  const { room } = await a.next('room');
  b.send({ t: 'join', roomId: room.id });
  await b.next('room', (m) => m.room.players.length === 2);
  a.send({ t: 'leave' });
  const after = await b.next('room', (m) => m.room.players.length === 1);
  assert.equal(after.room.ownerId, b.id);
  b.send({ t: 'leave' });
  const list = await b.next('lobbies', (m) => !m.lobbies.some((l) => l.id === room.id));
  assert.ok(list);
  a.close();
  b.close();
});

// Raw socket tests for the hand-written WebSocket layer.
function rawSocket() {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => {
      const key = crypto.randomBytes(16).toString('base64');
      s.write(
        `GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
      s.once('data', (d) => {
        const expected = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        assert.match(String(d), new RegExp(`Sec-WebSocket-Accept: ${expected.replace(/[+/=]/g, '\\$&')}`));
        resolve(s);
      });
    });
  });
}

function closeCode(s) {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 4 && (buf[0] & 0x0f) === 0x8) resolve(buf.readUInt16BE(2));
    });
  });
}

function frame(op, payload, { mask = true, fin = true } = {}) {
  const len = payload.length;
  const head = [];
  head.push((fin ? 0x80 : 0) | op);
  if (len < 126) head.push((mask ? 0x80 : 0) | len);
  else if (len < 65536) head.push((mask ? 0x80 : 0) | 126, len >> 8, len & 255);
  else head.push((mask ? 0x80 : 0) | 127, 0, 0, 0, 0, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255);
  if (!mask) return Buffer.concat([Buffer.from(head), payload]);
  const key = crypto.randomBytes(4);
  const body = Buffer.from(payload);
  for (let i = 0; i < body.length; i++) body[i] ^= key[i & 3];
  return Buffer.concat([Buffer.from(head), key, body]);
}

test('a message over 64 KB is refused with close code 1009', async () => {
  const s = await rawSocket();
  const code = closeCode(s);
  s.write(frame(0x1, Buffer.alloc(64 * 1024 + 1, 0x61)));
  assert.equal(await code, 1009);
  s.destroy();
});

test('fragments that add up to more than 64 KB are refused too', async () => {
  const s = await rawSocket();
  const code = closeCode(s);
  s.write(frame(0x1, Buffer.alloc(40 * 1024, 0x61), { fin: false }));
  s.write(frame(0x0, Buffer.alloc(40 * 1024, 0x61), { fin: true }));
  assert.equal(await code, 1009);
  s.destroy();
});

test('unmasked client frames are a protocol error (1002)', async () => {
  const s = await rawSocket();
  const code = closeCode(s);
  s.write(frame(0x1, Buffer.from('{"t":"ping"}'), { mask: false }));
  assert.equal(await code, 1002);
  s.destroy();
});

test('ping gets a pong with the same payload; fragmented text is reassembled', async () => {
  const s = await rawSocket();
  const got = [];
  const done = new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        const len = buf[1] & 0x7f;
        if (len > 125 || buf.length < 2 + len) break;
        got.push({ op: buf[0] & 0x0f, body: buf.subarray(2, 2 + len).toString() });
        buf = buf.subarray(2 + len);
      }
      if (got.some((f) => f.op === 0xa) && got.some((f) => f.op === 0x1)) resolve();
    });
  });
  s.write(frame(0x9, Buffer.from('hi')));
  s.write(frame(0x1, Buffer.from('{"t":"pi'), { fin: false }));
  s.write(frame(0x0, Buffer.from('ng","at":5}'), { fin: true }));
  await done;
  assert.equal(got.find((f) => f.op === 0xa).body, 'hi');
  assert.deepEqual(JSON.parse(got.find((f) => f.op === 0x1).body), { t: 'pong', at: 5 });
  s.destroy();
});

test('board width is a lobby setting (4-16) and boards of that width are relayed whole', async () => {
  const a = await new Client('Wide').hello();
  const b = await new Client('Mate').hello();
  a.send({ t: 'create', name: 'Wide one' });
  const { room } = await a.next('room');
  assert.equal(room.settings.width, 10);
  a.send({ t: 'settings', settings: { width: 30 } });
  a.send({ t: 'settings', settings: { width: 14 } });
  const set = await a.next('room', (m) => m.room.settings.width !== 10);
  assert.equal(set.room.settings.width, 14, 'out-of-range width ignored, 14 kept');

  b.send({ t: 'join', roomId: room.id });
  await b.next('room', (m) => m.room.players.length === 2);
  b.send({ t: 'ready', ready: true });
  await a.next('room', (m) => m.room.players.some((p) => p.ready));
  a.send({ t: 'start' });
  const start = await b.next('start');
  assert.equal(start.settings.width, 14);
  await a.next('room', (m) => m.room.state === 'playing');
  a.send({ t: 'board', cells: '1'.repeat(22 * 14 + 50), stats: {} });
  const seen = await b.next('board');
  assert.equal(seen.cells.length, 22 * 14, 'trimmed to 22 rows of 14');
  a.close();
  b.close();
});
