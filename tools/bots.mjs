// Fake players for trying LAN versus alone. They join a lobby, get ready, stack
// random rows, attack now and then, and top out eventually. Needs Node 22+.
//
//   node tools/bots.mjs [count] [host[:port]] [lobby name]
//   node tools/bots.mjs 2                    -> 2 bots join the first open lobby on 127.0.0.1:7420
//   node tools/bots.mjs 7 192.168.1.20 "Lab" -> 7 bots join the lobby named "Lab"

const count = Number(process.argv[2] || 2);
const [host, port = '7420'] = (process.argv[3] || '127.0.0.1').split(':');
const lobbyName = process.argv[4] || '';
const COLS_DEFAULT = 10;

function bot(n) {
  const name = `Bot ${n}`;
  const ws = new WebSocket(`ws://${host}:${port}/ws`);
  let me = null;
  let room = null;
  let joined = false;
  let timer = null;
  let height = 0;
  let cols = COLS_DEFAULT;
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

  function board() {
    const rows = [];
    for (let r = 0; r < 22; r++) {
      const fromBottom = 22 - r;
      if (fromBottom > height) rows.push('0'.repeat(cols));
      else {
        const hole = (r * 7 + n) % cols;
        rows.push(Array.from({ length: cols }, (_, x) => (x === hole ? '0' : String(1 + ((x + r) % 8)))).join(''));
      }
    }
    return rows.join('');
  }

  function play() {
    height = 0;
    clearInterval(timer);
    timer = setInterval(() => {
      if (Math.random() < 0.35) height++;
      if (Math.random() < 0.15) send({ t: 'attack', lines: 1 + Math.floor(Math.random() * 4) });
      send({ t: 'board', cells: board(), stats: { pps: 1 + Math.random() * 2, apm: Math.random() * 60, height, pending: 0 } });
      if (height >= 20) {
        clearInterval(timer);
        send({ t: 'topout' });
      }
    }, 350);
  }

  ws.onopen = () => send({ t: 'hello', name });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') me = m.id;
    if (m.t === 'lobbies' && !joined) {
      const l = m.lobbies.find((x) => x.open && (!lobbyName || x.name === lobbyName));
      if (l) {
        joined = true;
        send({ t: 'join', roomId: l.id });
      }
    }
    if (m.t === 'room') {
      room = m.room;
      cols = room.settings.width || COLS_DEFAULT;
      const mine = room.players.find((p) => p.id === me);
      if (room.state === 'waiting' && mine && !mine.ready && room.ownerId !== me) send({ t: 'ready', ready: true });
    }
    if (m.t === 'start') setTimeout(play, m.countdownMs);
    if (m.t === 'garbage') height += m.lines;
    if (m.t === 'end') clearInterval(timer);
    if (m.t === 'error') console.log(`${name}: ${m.message}`);
  };
  ws.onclose = () => {
    clearInterval(timer);
    console.log(`${name} disconnected`);
  };
}

for (let i = 1; i <= count; i++) setTimeout(() => bot(i), i * 150);
console.log(`${count} bot(s) looking for ${lobbyName ? `lobby "${lobbyName}"` : 'an open lobby'} on ${host}:${port}. Ctrl+C to stop.`);
