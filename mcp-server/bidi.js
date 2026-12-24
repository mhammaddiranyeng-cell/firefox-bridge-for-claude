// Optional: runs JavaScript through Firefox's own remote protocol (WebDriver BiDi).
// Add-ons may not run code they receive, so this works only when the user has started
// Firefox with --remote-debugging-port. The add-on still decides whether a site is allowed.
'use strict';
const crypto = require('crypto');
const http = require('http');
const vm = require('vm');

const PORT = Number(process.env.FOX_BRIDGE_REMOTE_PORT || 9222);

const HOW = `JavaScript is off. Mozilla doesn't let add-ons run code they receive, so this needs Firefox's own remote-control port. The user can turn it on by quitting Firefox and starting it again with that port open:
- macOS: open -a Firefox --args --remote-debugging-port=${PORT}
- Windows and Linux: firefox --remote-debugging-port=${PORT}
While it is on, websites can tell that the browser is automated, and any program on the computer can control it, so it should only be used when needed. Most tasks work without it: try read_page, find, get_page_text, form_input or read_console_messages first.`;

// A small WebSocket client (text messages only), so the bridge needs no packages.
function connect(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, timeout: 4000, headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': 13, 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') } });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('response', res => { res.resume(); reject(new Error('Firefox refused the connection (' + res.statusCode + ').')); });
    req.on('upgrade', (res, socket, head) => {
      socket.setTimeout(0);
      const ws = { onmessage: null, onclose: null };
      const frame = (op, data) => {
        const mask = crypto.randomBytes(4), n = data.length;
        const h = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | op, 0xfe, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 0xff]), Buffer.alloc(8)]);
        if (n >= 65536) h.writeBigUInt64BE(BigInt(n), 2);
        socket.write(Buffer.concat([h, mask, Buffer.from(data.map((b, i) => b ^ mask[i & 3]))]));
      };
      ws.send = s => frame(1, Buffer.from(s));
      ws.close = () => socket.destroy();
      let buf = head, parts = [];
      const read = () => {
        for (;;) {
          if (buf.length < 2) return;
          let n = buf[1] & 127, at = 2;
          if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
          else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
          if (buf.length < at + n) return;
          const op = buf[0] & 15, fin = buf[0] & 128, data = buf.subarray(at, at + n);
          buf = buf.subarray(at + n);
          if (op === 9) frame(10, data);
          else if (op === 8) return socket.destroy();
          else if (op < 3) { parts.push(data); if (fin) { const all = Buffer.concat(parts).toString('utf8'); parts = []; ws.onmessage && ws.onmessage(all); } }
        }
      };
      socket.on('data', d => { buf = Buffer.concat([buf, d]); read(); });
      socket.on('error', () => {});
      socket.on('close', () => ws.onclose && ws.onclose());
      resolve(ws);
      read();
    });
    req.end();
  });
}

// Firefox allows one remote session at a time, so open one per call and end it straight after.
async function withFirefox(work) {
  let ws;
  try { ws = await connect(PORT, '/session'); } catch { throw new Error(HOW); }
  const pending = new Map(); let next = 1;
  ws.onmessage = s => { const m = JSON.parse(s), p = pending.get(m.id); if (p) { pending.delete(m.id); m.type === 'error' ? p.no(new Error(m.message || m.error)) : p.ok(m.result); } };
  ws.onclose = () => { for (const p of pending.values()) p.no(new Error('Firefox closed the remote connection.')); pending.clear(); };
  const send = (method, params) => new Promise((ok, no) => { const id = next++; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
  try {
    try { await send('session.new', { capabilities: {} }); }
    catch (e) { throw new Error('Another program is already controlling this Firefox: ' + e.message); }
    try { return await work(send); } finally { await Promise.race([send('session.end', {}).catch(() => {}), new Promise(r => setTimeout(r, 1000))]); }
  } finally { ws.close(); }
}

// Turn the code into a function body that returns the value of its last expression.
// Candidates are only compiled here to test their syntax; nothing runs in Node.
function lastExpression(code) {
  const compiles = body => { try { new vm.Script(`(async () => {${body}\n})`); return true; } catch { return false; } };
  const source = code.trim().replace(/[;\s]+$/, '');
  if (compiles(`return (${source}\n)`)) return `return (${source}\n)`;
  for (let i = source.length - 1, tries = 0; i > 0 && tries < 400; i--) {
    if (source[i] !== ';' && source[i] !== '\n' && source[i] !== '}') continue;
    tries++;
    const body = `${source.slice(0, i + 1)}\nreturn (${source.slice(i + 1)}\n)`;
    if (source.slice(i + 1).trim() && compiles(body)) return body;
  }
  return code;
}

// Runs in the page: show a value as text.
const SHOW = `v => {
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return v;
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint' || v instanceof Error) return String(v);
  if (v instanceof Element) return v.outerHTML;
  const seen = new WeakSet();
  return JSON.stringify(v, (k, x) => {
    if (typeof x === 'bigint') return String(x);
    if (typeof x === 'function') return '[function]';
    if (x && typeof x === 'object') {
      if (seen.has(x)) return '[seen above]';
      seen.add(x);
      if (x instanceof Node) return '[' + x.nodeName.toLowerCase() + ']';
      if (x instanceof Map || x instanceof Set) return [...x];
    }
    return x;
  }, 2) ?? String(v);
}`;

async function runInTab({ url, mark }, code) {
  const body = lastExpression(code);
  return withFirefox(async send => {
    const evaluate = async (context, expression) => {
      const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true });
      if (r.type === 'exception') throw new Error(r.exceptionDetails.text || 'The code failed.');
      return r.result.value;
    };
    // The add-on has put a one-time mark on the page, which tells us which tab is the right one.
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    contexts.sort((a, b) => (b.url === url) - (a.url === url));
    for (const c of contexts) {
      if (!/^(https?|about:blank)/.test(c.url)) continue;
      const found = await evaluate(c.context, `document.documentElement && document.documentElement.getAttribute('data-fox-bridge')`).catch(() => null);
      if (found !== mark) continue;
      const limit = new Promise((_, no) => setTimeout(() => no(new Error('The code did not finish within 30 seconds.')), 30000).unref());
      return Promise.race([evaluate(c.context, `(async () => { const show = ${SHOW}; return show(await (async () => {${body}\n})()); })()`), limit]);
    }
    throw new Error('Could not find that tab through the remote-control port. Is another Firefox using it?');
  });
}

module.exports = { runInTab, lastExpression };
