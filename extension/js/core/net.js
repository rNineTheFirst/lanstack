// Finding the LanStack host on the local network, and talking to it.
//
// A Chrome extension can't listen for connections or broadcast on the network,
// so it looks for the host instead: it asks likely addresses for
// http://<address>:<port>/lanstack until one answers as a LanStack host.

export const DEFAULT_PORT = 7420;

// Common home, school and office ranges, most likely first.
const COMMON_SUBNETS = [
  '192.168.1', '192.168.0', '192.168.2', '192.168.100', '192.168.10', '192.168.50',
  '192.168.8', '192.168.11', '192.168.88', '192.168.254', '192.168.31', '192.168.3',
  '10.0.0', '10.0.1', '10.1.1', '10.10.10', '10.0.10', '172.16.0', '172.16.1',
];

/** Asks one address whether it is a LanStack host. Resolves to its info or null. */
export async function probe(host, port, timeoutMs = 900) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${port}/lanstack`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const info = await res.json();
    return info && info.app === 'lanstack' ? { ...info, address: host, port } : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** '10.12.4' or '10.12.4.0/24' or '10.12.4.31' -> '10.12.4' */
export function subnetOf(text) {
  const m = String(text || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\.\d{1,3})?(?:\/\d+)?$/);
  if (!m) return null;
  const parts = m.slice(1, 4).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts.join('.') : null;
}

/** Parses "10.12.4.31" or "10.12.4.31:7421" into { host, port }. */
export function parseAddress(text, defaultPort) {
  const m = String(text || '').trim().match(/^([a-zA-Z0-9.-]+)(?::(\d{2,5}))?$/);
  if (!m) return null;
  return { host: m[1], port: m[2] ? Number(m[2]) : defaultPort };
}

/**
 * Looks for hosts. Calls onFound for each one as soon as it answers, and onProgress
 * with what it's checking. Stops early once a whole range turns up a host.
 */
export async function discover({ port, known = [], subnets = [], onFound, onProgress, signal }) {
  const found = new Map();
  const report = (info) => {
    if (!info || found.has(info.address)) return;
    found.set(info.address, info);
    onFound && onFound(info);
  };

  // 1. Addresses we already know, and this PC itself.
  const first = Array.from(new Set([...known, '127.0.0.1'].filter(Boolean)));
  onProgress && onProgress({ label: 'Checking saved hosts', done: 0, total: 1 });
  (await Promise.all(first.map((a) => {
    const p = parseAddress(a, port);
    return p ? probe(p.host, p.port, 1200) : null;
  }))).forEach(report);
  if (found.size || signal?.aborted) return Array.from(found.values());

  // 2. Sweep likely ranges, 64 addresses at a time.
  const knownSubnets = known.map(subnetOf).filter(Boolean);
  const ranges = Array.from(new Set([...subnets, ...knownSubnets, ...COMMON_SUBNETS]));
  for (let r = 0; r < ranges.length; r++) {
    if (signal?.aborted) break;
    const base = ranges[r];
    const hosts = [];
    for (let i = 1; i < 255; i++) hosts.push(`${base}.${i}`);
    let done = 0;
    const next = () => hosts.shift();
    const worker = async () => {
      for (let h = next(); h && !signal?.aborted; h = next()) {
        report(await probe(h, port));
        done++;
        if (done % 16 === 0) onProgress && onProgress({ label: `Looking on ${base}.x`, done: r + done / 254, total: ranges.length });
      }
    };
    onProgress && onProgress({ label: `Looking on ${base}.x`, done: r, total: ranges.length });
    await Promise.all(Array.from({ length: 64 }, worker));
    if (found.size) break;
  }
  onProgress && onProgress({ label: 'Done', done: ranges.length, total: ranges.length });
  return Array.from(found.values());
}

/** The WebSocket connection to a host, with JSON messages and simple listeners. */
export class HostConnection {
  constructor() {
    this.ws = null;
    this.listeners = new Map();
    this.id = null;
    this.host = null;
    this.latency = 0;
    this.pingTimer = null;
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type).delete(fn);
  }

  emit(type, msg) {
    for (const fn of this.listeners.get(type) || []) {
      try {
        fn(msg);
      } catch (e) {
        console.error(e);
      }
    }
    for (const fn of this.listeners.get('*') || []) fn(msg);
  }

  get open() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  connect(host, port, name) {
    this.close();
    this.host = { address: host, port };
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(`ws://${host}:${port}/ws`);
      this.ws = ws;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error('The host did not answer.'));
        }
      }, 5000);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name }));
      ws.onmessage = (e) => {
        let msg;
        try {
          msg = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        if (msg.t === 'welcome') {
          this.id = msg.id;
          this.hostName = msg.host;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(msg);
          }
          this.startPing();
        }
        if (msg.t === 'pong' && msg.at) this.latency = Math.round(performance.now() - msg.at);
        this.emit(msg.t, msg);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        clearInterval(this.pingTimer);
        if (!settled) {
          settled = true;
          reject(new Error('Could not connect to the host.'));
        }
        if (this.ws === ws) {
          this.ws = null;
          this.emit('close', {});
        }
      };
      ws.onerror = () => {};
    });
  }

  startPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.send({ t: 'ping', at: performance.now() }), 4000);
  }

  send(msg) {
    if (this.open) this.ws.send(JSON.stringify(msg));
  }

  close() {
    clearInterval(this.pingTimer);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.close();
    }
  }
}
