// Finds Claude Code sessions on this computer and keeps an encrypted connection to each.
// Every session runs its own bridge program on the first free port from the base port up.
import { handshake, pairing, randomHex } from './secure.js';

const PORTS = 16;
const FAST = 3000, SLOW = 8000, CALM_AFTER = 15 * 60 * 1000;
const wait = ms => new Promise(r => setTimeout(r, ms));

class Bridge {
  constructor(link, port, sid, channel, process) {
    Object.assign(this, { link, port, sid, channel, id: process, info: { name: 'Claude Code', client: '' }, calls: new Map(), alive: true });
  }
  async post(path, message, ms) {
    const r = await this.link.request(this.port, path, { method: 'POST', headers: { 'X-Fox-Bridge': this.sid }, body: await this.channel.pack(message) }, ms);
    if (r.status === 200) return this.channel.unpack(await r.arrayBuffer());
    if (r.status === 204) return null;
    throw new Error('bridge answered ' + r.status);
  }
  send(message) { return this.post('/v2/send', message, 30000).catch(() => this.close()); }
  async run() {
    try {
      while (this.alive) {
        const batch = await this.post('/v2/poll', {}, 40000);
        if (batch) for (const m of batch.messages) this.receive(m);
      }
    } catch { /* the bridge has gone */ }
    this.close();
  }
  receive(m) {
    if (m.type === 'session') { this.info = { name: String(m.name || 'Claude Code'), client: String(m.client || ''), version: String(m.bridge || '') }; this.link.changed(); }
    else if (m.type === 'call') this.answer(m);
    else if (m.type === 'cancel') this.calls.get(m.id)?.abort();
    else if (m.type === 'bye') this.close();
    else this.link.onMessage(this, m);
  }
  async answer({ id, action, args }) {
    const stop = new AbortController();
    this.calls.set(id, stop);
    let reply;
    try { reply = { type: 'result', id, ok: true, result: await this.link.onCall(this, action, args || {}, stop.signal) }; }
    catch (e) { reply = { type: 'result', id, ok: false, error: String(e?.message || e) }; }
    this.calls.delete(id);
    if (this.alive) await this.send(reply);
  }
  close() {
    if (!this.alive) return;
    this.alive = false;
    for (const c of this.calls.values()) c.abort();
    this.link.bridges.delete(this.port);
    this.link.onClosed(this);
    this.link.changed();
  }
}

export class Link {
  // store: { get(), set(values) } holding { token, port, device }. The rest are callbacks.
  constructor({ store, browserName, version, onCall, onMessage = () => {}, onClosed = () => {}, onChange = () => {}, fetch = globalThis.fetch.bind(globalThis) }) {
    Object.assign(this, { store, browserName, version, onCall, onMessage, onClosed, onChange, fetch });
    this.bridges = new Map();  // port -> Bridge
    this.found = new Map();    // port -> 'unpaired' | 'refused' | 'old'
    this.busy = new Set();
    this.lastBridge = Date.now();
  }
  changed() { this.onChange(this.status()); }
  status() {
    const problems = [...this.found.values()];
    return {
      sessions: [...this.bridges.values()].map(b => ({ id: b.id, port: b.port, ...b.info })),
      paired: !!this.token,
      waiting: problems.includes('unpaired') || problems.includes('refused'), // a session is running that we can't use yet
      refused: problems.includes('refused'),
      old: problems.includes('old'),
    };
  }
  // A port nobody listens on refuses at once, so the limit only matters on a very busy computer.
  async request(port, path, options = {}, ms = 10000) {
    const stop = AbortSignal.timeout(ms);
    return this.fetch(`http://127.0.0.1:${port}${path}`, { ...options, headers: { 'X-Fox-Bridge': '1', ...options.headers }, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: stop });
  }
  async load() {
    const s = await this.store.get();
    this.token = String(s.token || '').trim();
    this.base = Number(s.port) || 18765;
    this.device = s.device;
    if (!this.device) { this.device = 'fox-' + randomHex(12); await this.store.set({ device: this.device }); }
  }
  async start() {
    const turn = this.turn = {}; // a new start replaces the old one
    await this.load();
    while (this.turn === turn) {
      await this.scan();
      if (this.bridges.size) this.lastBridge = Date.now();
      await wait(Date.now() - this.lastBridge > CALM_AFTER ? SLOW : FAST);
    }
  }
  stop() { this.turn = null; for (const b of [...this.bridges.values()]) b.close(); }
  ports() { return Array.from({ length: PORTS }, (_, i) => this.base + i); }
  async scan() {
    await Promise.all(this.ports().filter(p => !this.bridges.has(p) && !this.busy.has(p)).map(async port => {
      const before = this.found.get(port);
      this.busy.add(port);
      const now = await this.tryPort(port).catch(() => undefined);
      this.busy.delete(port);
      if (now) this.found.set(port, now); else this.found.delete(port);
      if (now !== before || this.bridges.has(port)) this.changed();
    }));
  }
  async hello(port) {
    const r = await this.request(port, '/v2/hello');
    if (r.status === 403 && (await r.text()) === 'forbidden') return 'old';
    if (r.status !== 200) return undefined;
    const h = await r.json();
    return h?.app === 'fox-bridge' && h.protocol === 2 ? h : undefined;
  }
  // Connects, or says what stands in the way.
  async tryPort(port) {
    const { turn } = this, h = await this.hello(port);
    if (!h || h === 'old') return h;
    if (!this.token) return 'unpaired';
    const about = { bridge: h.bridge, nonce: h.nonce, client: randomHex(16), device: this.device };
    const proof = await handshake(this.token, about);
    const r = await this.request(port, '/v2/open', { method: 'POST', body: JSON.stringify({ nonce: about.nonce, client: about.client, device: about.device, mac: proof.client }) });
    if (r.status === 403) return 'refused';
    if (r.status !== 200) return undefined;
    const { mac, sid } = await r.json();
    if (mac !== proof.server) return 'refused'; // not the bridge we were paired with
    const bridge = new Bridge(this, port, sid, proof.channel, h.bridge);
    await bridge.post('/v2/send', { type: 'browser', name: this.browserName, version: this.version }, 10000);
    if (this.turn !== turn) return undefined; // the user disconnected or changed the port just now
    this.bridges.set(port, bridge);
    bridge.run();
    return undefined;
  }
  // The code belongs to one of the running sessions; try each. True if one accepted it.
  async pair(input) {
    const code = String(input).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) return false;
    const there = await Promise.all(this.ports().map(async port => [port, await this.hello(port).catch(() => undefined)]));
    for (const [port, h] of there) {
      if (!h || h === 'old') continue;
      try {
        const about = { bridge: h.bridge, nonce: h.nonce, client: randomHex(16) };
        const p = await pairing(code, about);
        const r = await this.request(port, '/v2/pair', { method: 'POST', body: JSON.stringify({ nonce: about.nonce, client: about.client, mac: p.mac }) }, 20000);
        if (r.status !== 200) continue;
        this.token = await p.open((await r.json()).box);
        await this.store.set({ token: this.token });
        await this.scan();
        return true;
      } catch { /* nothing there, or not ours: try the next one */ }
    }
    return false;
  }
}
