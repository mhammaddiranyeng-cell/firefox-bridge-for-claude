// The local link to the Firefox add-on: HTTP on 127.0.0.1, long-polled by the add-on.
// Protocol 2 is authenticated and encrypted (see secure.js). /poll and /result keep
// version 0.2.0 of the add-on working until people have updated.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { PairingCode, Channel, handshake, same } = require('./secure');

const PORTS = 16;            // sessions that can run side by side
const POLL_MS = 25000;       // how long a poll is held open
const GONE_MS = 40000;       // no poll for this long: Firefox has gone
const MAX_BODY = 64 * 1024 * 1024;

const id = (n = 16) => crypto.randomBytes(n).toString('hex');

class Device extends EventEmitter {
  constructor(link, info) {
    super();
    Object.assign(this, { link, queue: [], polls: [], pending: new Map(), nextId: 1, lastSeen: Date.now() }, info);
  }
  get connected() { return !this.closed && (this.polls.length > 0 || Date.now() - this.lastSeen < GONE_MS); }

  push(message) { this.queue.push(message); this.flush(); }
  flush() {
    while (this.queue.length && this.polls.length) {
      const { res, timer } = this.polls.shift();
      clearTimeout(timer);
      if (this.legacy) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(this.queue.shift()));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(this.channel.pack({ messages: this.queue.splice(0) }));
      }
    }
  }
  poll(res) {
    this.lastSeen = Date.now();
    const entry = { res };
    const drop = () => { const i = this.polls.indexOf(entry); if (i >= 0) this.polls.splice(i, 1); return i >= 0; };
    entry.timer = setTimeout(() => { if (drop()) { this.lastSeen = Date.now(); res.writeHead(204); res.end(); } }, POLL_MS);
    res.on('close', () => { clearTimeout(entry.timer); drop(); });
    this.polls.push(entry);
    this.flush();
  }
  // Ask the add-on to do something and wait for its answer.
  call(action, args, { timeout = 330000, signal } = {}) {
    return new Promise((resolve, reject) => {
      const callId = this.nextId++;
      const done = (fn, value) => {
        clearTimeout(timer); clearInterval(watch); this.pending.delete(callId);
        if (signal) signal.removeEventListener('abort', cancel);
        fn(value);
      };
      const cancel = () => { this.legacy || this.push({ type: 'cancel', id: callId }); done(reject, new Error('Cancelled.')); };
      const timer = setTimeout(() => { this.legacy || this.push({ type: 'cancel', id: callId }); done(reject, new Error('Firefox took too long to answer.')); }, timeout);
      const watch = setInterval(() => { if (!this.connected) done(reject, new Error('Firefox disconnected before it answered. It may have been closed.')); }, 1000);
      this.pending.set(callId, { resolve: v => done(resolve, v), reject: e => done(reject, e) });
      if (signal) { if (signal.aborted) return cancel(); signal.addEventListener('abort', cancel); }
      this.push(this.legacy ? { id: callId, action, args } : { type: 'call', id: callId, action, args });
    });
  }
  receive(message) {
    this.lastSeen = Date.now();
    if (message.type === 'result' || this.legacy) {
      const p = this.pending.get(message.id);
      if (p) message.ok ? p.resolve(message.result) : p.reject(new Error(message.error || 'Failed.'));
    } else {
      this.link.emit('message', this, message);
    }
  }
  close(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const p of [...this.pending.values()]) p.reject(new Error(reason));
    for (const { res, timer } of this.polls.splice(0)) { clearTimeout(timer); res.writeHead(410); res.end(); }
    if (this.sid) this.link.sessions.delete(this.sid);
    if (this.link.devices.get(this.id) === this) this.link.devices.delete(this.id);
    this.link.emit('devices');
  }
}

class Link extends EventEmitter {
  constructor({ token, basePort, describe }) {
    super();
    Object.assign(this, { token, basePort, describe });
    this.bridge = id();
    this.pairing = new PairingCode();
    this.nonces = new Map();
    this.devices = new Map();   // connected add-ons by device id
    this.sessions = new Map();  // open encrypted channels
    this.lastHello = 0;
  }

  // Take the first free port in the range, so several Claude Code sessions can run at once.
  async listen() {
    for (let port = this.basePort; port < this.basePort + PORTS; port++) {
      const server = http.createServer((req, res) => this.handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); }));
      server.keepAliveTimeout = 60000;
      const ok = await new Promise((resolve, reject) => {
        server.once('error', e => (e.code === 'EADDRINUSE' || e.code === 'EACCES' ? resolve(false) : reject(e)));
        server.listen(port, '127.0.0.1', () => resolve(true));
      });
      if (ok) { this.server = server; this.port = port; return port; }
    }
    throw new Error(`Ports ${this.basePort} to ${this.basePort + PORTS - 1} on 127.0.0.1 are all in use.`);
  }

  connected() { return [...this.devices.values()].filter(d => d.connected); }

  async handle(req, res) {
    // Web pages must not reach the bridge: they send their own Origin, and a rebound DNS name shows up in Host.
    const origin = req.headers.origin;
    if (origin && origin !== 'null' && !origin.startsWith('moz-extension://')) { res.writeHead(403); return res.end(); }
    if (!['127.0.0.1:' + this.port, 'localhost:' + this.port].includes(req.headers.host)) { res.writeHead(403); return res.end(); }

    if (req.url === '/poll' || req.url === '/result') return this.legacy(req, res);
    // This header can't be set by a web page without a CORS preflight, which is never answered.
    if (!req.headers['x-fox-bridge']) { res.writeHead(403); return res.end(); }

    if (req.method === 'GET' && req.url === '/v2/hello') {
      const nonce = id();
      this.nonces.set(nonce, Date.now());
      for (const [n, t] of this.nonces) if (Date.now() - t > 120000 || this.nonces.size > 500) this.nonces.delete(n);
      this.lastHello = Date.now();
      return json(res, 200, { app: 'fox-bridge', protocol: 2, bridge: this.bridge, nonce });
    }
    if (req.method !== 'POST') { res.writeHead(404); return res.end(); }
    const body = await readBody(req);

    if (req.url === '/v2/open' || req.url === '/v2/pair') {
      const { nonce, client, device, mac } = JSON.parse(body.toString('utf8'));
      if (![nonce, client, mac].every(v => /^[0-9a-f]{16,128}$/.test(v)) || !this.nonces.delete(nonce)) return json(res, 409, { error: 'stale' });
      if (req.url === '/v2/pair') {
        const box = await this.pairing.redeem({ bridge: this.bridge, nonce, client, mac }, this.token);
        return box ? json(res, 200, { box }) : json(res, 403, { error: 'code' });
      }
      if (!/^[\w-]{8,64}$/.test(device)) return json(res, 400, { error: 'device' });
      const proof = handshake(this.token, { bridge: this.bridge, nonce, client, device });
      if (!same(proof.client, Buffer.from(mac, 'hex'))) return json(res, 403, { error: 'token' });
      const old = this.devices.get(device);
      if (old) old.close('Firefox reconnected before this finished. Try again.');
      const sid = id();
      this.sessions.set(sid, new Device(this, { id: device, sid, channel: new Channel(proof.session), name: 'Firefox', version: '' }));
      return json(res, 200, { mac: proof.server.toString('hex'), sid });
    }

    const device = this.sessions.get(req.headers['x-fox-bridge']);
    if (!device) { res.writeHead(410); return res.end(); }
    const message = device.channel.unpack(body); // throws, and so answers 400, unless it is genuine and new
    if (!this.devices.has(device.id)) {
      // First genuine message: the add-on introduces itself.
      if (message.type !== 'browser') { res.writeHead(400); return res.end(); }
      device.name = String(message.name || 'Firefox').slice(0, 80);
      device.version = String(message.version || '').slice(0, 20);
      this.devices.set(device.id, device);
      device.push({ type: 'session', ...this.describe() });
      this.emit('devices');
      res.writeHead(204); return res.end();
    }
    if (req.url === '/v2/poll') return device.poll(res);
    if (req.url === '/v2/send') { device.receive(message); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  }

  // Tell every connected add-on something about this session.
  announce(message) { for (const d of this.connected()) if (!d.legacy) d.push(message); }

  // Add-on 0.2.0: a shared token in a header, plain JSON, one command per poll.
  async legacy(req, res) {
    const sent = Buffer.from(String(req.headers['x-claude-token'] || ''));
    if (!same(sent, Buffer.from(this.token))) { res.writeHead(403); return res.end('forbidden'); }
    let device = this.devices.get('legacy');
    if (!device) {
      device = new Device(this, { id: 'legacy', legacy: true, name: 'Firefox', version: '0.2.0' });
      this.devices.set('legacy', device);
      this.emit('devices');
    }
    if (req.method === 'GET' && req.url === '/poll') return device.poll(res);
    if (req.method === 'POST' && req.url === '/result') { device.receive(JSON.parse((await readBody(req)).toString('utf8'))); res.writeHead(204); return res.end(); }
    res.writeHead(404); res.end();
  }

  // Say goodbye so Firefox can show at once that this session ended.
  close() {
    for (const d of this.connected()) if (!d.legacy && d.polls.length) d.push({ type: 'bye' });
    if (this.server) this.server.close();
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { req.destroy(); reject(new Error('too large')); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

module.exports = { Link, PORTS };
