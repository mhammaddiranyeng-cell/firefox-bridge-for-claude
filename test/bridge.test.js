// Runs the real bridge program against the add-on's real link code. No browser needed.
// Usage: npm test   (Node 22.7 or later)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');

const ROOT = path.join(__dirname, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-test-'));
const BASE = 28765;
const TOKEN = path.join(HOME, '.claude-firefox-token');
let Link;
const open = [];

class Claude { // a minimal MCP client
  constructor(port = BASE) {
    this.p = spawn(process.execPath, [path.join(ROOT, 'mcp-server/server.js')], { env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_FIREFOX_PORT: String(port) }, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    this.waiting = new Map(); this.notes = []; this.n = 0; this.err = '';
    let buf = '';
    this.p.stdout.on('data', d => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id != null && this.waiting.has(m.id)) { this.waiting.get(m.id)(m); this.waiting.delete(m.id); } else this.notes.push(m); } });
    this.p.stderr.on('data', d => { this.err += d; });
    open.push(this);
  }
  ask(method, params, id = ++this.n) { return new Promise(r => { this.waiting.set(id, r); this.note({ id, method, params }); }); }
  note(m) { this.p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); }
  async tool(name, args = {}) { return (await this.ask('tools/call', { name, arguments: args })).result; }
  async ready() { await until(() => /127\.0\.0\.1:(\d+)/.test(this.err)); this.port = Number(/127\.0\.0\.1:(\d+)/.exec(this.err)[1]); return this; }
  stop() { this.p.stdin.end(); }
}
const until = async (f, ms = 15000) => { for (const t = Date.now(); ;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out: ' + f); await new Promise(r => setTimeout(r, 25)); } };
const memory = (s = {}) => ({ s, async get() { return { ...s }; }, async set(v) { Object.assign(s, v); } });
const text = r => r.content.map(c => c.text ?? `<${c.type}>`).join('\n');
const say = t => ({ content: [{ type: 'text', text: t }] });
function addon(store, onCall, extra = {}) { const l = new Link({ store, browserName: 'Test Firefox', version: '0.3.0', onCall, ...extra }); open.push({ stop: () => l.stop() }); return l; }
const raw = (port, opts, body) => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, ...opts }, res => { let s = ''; res.on('data', d => { s += d; }); res.on('end', () => ok({ status: res.statusCode, body: s, headers: res.headers })); }); r.on('error', no); r.end(body); });

let claude, store, link, calls = [];
before(async () => {
  ({ Link } = await import(path.join(ROOT, 'firefox-extension/background/link.js')));
  claude = await new Claude().ready();
});
after(() => { for (const o of open) o.stop(); setTimeout(() => { fs.rmSync(HOME, { recursive: true, force: true }); process.exit(); }, 600); });

test('speaks MCP and only promises versions it knows', async () => {
  const init = v => claude.ask('initialize', { protocolVersion: v, clientInfo: { name: 'test-client' } });
  assert.equal((await init('2025-06-18')).result.protocolVersion, '2025-06-18');
  const r = (await init('2099-01-01')).result;
  assert.equal(r.protocolVersion, '2025-11-25');
  assert.ok(r.capabilities.experimental['claude/channel']);
  const names = (await claude.ask('tools/list')).result.tools.map(t => t.name);
  for (const n of ['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'computer', 'browser_batch', 'read_page', 'find', 'form_input', 'get_page_text', 'javascript_tool', 'file_upload', 'upload_image', 'read_console_messages', 'read_network_requests', 'resize_window', 'gif_creator', 'list_connected_browsers', 'select_browser', 'switch_browser']) assert.ok(names.includes(n), n);
  claude.p.stdin.write('this is not json\n');
  await until(() => claude.notes.find(n => n.error?.code === -32700));
  assert.equal((await claude.ask('no/such')).error.code, -32601);
});

test('pairs with the code shown to the user, and with nothing else', async () => {
  const code = /code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text(await claude.tool('list_connected_browsers')))[1];
  store = memory({ port: BASE });
  link = addon(store, async (bridge, action, args, signal) => {
    calls.push({ action, args });
    if (args.name === 'computer' && args.input.action === 'wait') return new Promise((_, no) => signal.addEventListener('abort', () => { calls.push('aborted'); no(new Error('stopped')); }));
    if (args.name === 'find') throw new Error('nothing like that');
    if (args.name === 'gif_creator') return { ...say('Exported.'), file: { name: '../../evil/../demo.gif', data: Buffer.from('GIF89a').toString('base64') } };
    if (args.name === 'computer') return { content: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }] };
    return say(`${args.name || action} done`);
  });
  await link.load(); await link.scan();
  assert.deepEqual([link.status().waiting, link.status().paired], [true, false]);
  assert.equal(await link.pair('AAAA-AAAA'), false);
  assert.equal(await link.pair(code.toLowerCase().replace('-', ' ')), true);
  assert.equal(store.s.token, fs.readFileSync(TOKEN, 'utf8').trim());
  assert.equal(fs.statSync(TOKEN).mode & 0o777, 0o600);
  await until(() => link.status().sessions.length === 1);
  await until(() => link.status().sessions[0].client === 'test-client');
  assert.equal(await link.pair(code), false, 'a code works once');
});

test('passes tool calls through, in order, and stops a batch at the first failure', async () => {
  assert.equal(text(await claude.tool('get_page_text', { tabId: '7' })), 'get_page_text done');
  assert.deepEqual(calls.at(-1).args, { name: 'get_page_text', input: { tabId: 7 } });
  const r = await claude.tool('browser_batch', { actions: [{ name: 'read_page', input: { tabId: 1 } }, { name: 'computer', input: { action: 'screenshot', tabId: 1 } }, { name: 'find', input: { tabId: 1, query: 'x' } }, { name: 'read_page', input: { tabId: 1 } }] });
  assert.equal(r.isError, true);
  assert.deepEqual(r.content.map(c => c.type), ['text', 'text', 'text', 'image', 'text', 'text', 'text']);
  assert.match(text(r), /\[3\/4\] find failed:\nnothing like that\nStopped here/);
  assert.match(text(await claude.tool('browser_batch', { actions: [{ name: 'navigate', input: { url: 'a.com' } }] })), /needs a tabId/);
  assert.match(text(await claude.tool('computer', { action: 'fly', tabId: 1 })), /must be one of/);
});

test('cancelling a request reaches the browser', async () => {
  claude.ask('tools/call', { name: 'computer', arguments: { action: 'wait', tabId: 1, duration: 5 } }, 'slow');
  await until(() => calls.at(-1).args?.input?.action === 'wait');
  claude.note({ method: 'notifications/cancelled', params: { requestId: 'slow' } });
  await until(() => calls.at(-1) === 'aborted');
});

test('saves files only inside Downloads and never over another file', async () => {
  for (const name of ['demo.gif', 'demo (1).gif']) {
    assert.match(text(await claude.tool('gif_creator', { action: 'export', tabId: 1, download: true })), new RegExp(name.replace(/[()]/g, '\\$&') + '$'));
    assert.ok(fs.existsSync(path.join(HOME, 'Downloads', name)));
  }
});

test('uploads ordinary files but never keys, links to keys, or too much', async () => {
  const f = (n, c = 'x') => { const p = path.join(HOME, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); return p; };
  const up = async (...paths) => claude.tool('file_upload', { tabId: 1, ref: 'ref_1', paths });
  const good = f('report.pdf', 'hello');
  assert.equal(text(await up(good)), 'file_upload done');
  assert.deepEqual(calls.at(-1).args.input, { tabId: 1, ref: 'ref_1', files: [{ name: 'report.pdf', path: fs.realpathSync(good), type: 'application/pdf', data: Buffer.from('hello').toString('base64') }] });
  fs.symlinkSync(f('.ssh/work', 'KEY'), path.join(HOME, 'notes.txt'));
  fs.linkSync(f('one.txt'), path.join(HOME, 'two.txt'));
  for (const [p, why] of [[f('.env'), /keys or passwords/], [f('server.pem'), /keys or passwords/], [f('wallet.dat'), /keys or passwords/], [f('.zsh_history'), /keys or passwords/], [f('prod.env'), /keys or passwords/], [f('.config/gh/hosts.yml'), /keys or passwords/], [path.join(HOME, 'notes.txt'), /keys or passwords/], [TOKEN, /keys or passwords/], [path.join(HOME, 'two.txt'), /hard link/], ['report.pdf', /absolute/], [HOME, /not a file/], [HOME + '/nope', /no file/], [f('big.bin', Buffer.alloc(11 << 20)), /10 MB/]]) {
    const r = await up(p); assert.equal(r.isError, true, p); assert.match(text(r), why);
  }
});

test('several sessions run side by side, each on its own port', async () => {
  const second = await new Claude().ready();
  assert.equal(second.port, BASE + 1);
  await link.scan();
  await until(() => link.status().sessions.length === 2);
  assert.equal(text(await second.tool('get_page_text', { tabId: 1 })), 'get_page_text done');
  second.stop();
  await until(() => link.status().sessions.length === 1);
});

test('two browsers: Claude has to choose, or the user clicks Connect', async () => {
  const other = addon(memory({ port: BASE, token: store.s.token }), async () => say('from the other one'), { browserName: 'Other Firefox', onMessage: (b, m) => { if (m.type === 'offer' && m.on) b.send({ type: 'use_me' }); } });
  await other.load(); await other.scan();
  await until(() => other.status().sessions.length === 1);
  assert.match(text(await claude.tool('read_page', { tabId: 1 })), /More than one Firefox/);
  assert.match(text(await claude.tool('switch_browser')), /Other Firefox/);
  assert.equal(text(await claude.tool('read_page', { tabId: 1 })), 'from the other one');
  assert.match(text(await claude.tool('select_browser', { deviceId: link.device })), /Test Firefox/);
  assert.equal(text(await claude.tool('read_page', { tabId: 1 })), 'read_page done');
  other.stop();
});

test('sidebar messages reach Claude Code as channel events', async () => {
  const [bridge] = link.bridges.values();
  await bridge.send({ type: 'chat', chat_id: 'c-1', text: 'hello', tab: { id: 3, url: 'https://a.example/', title: 'A' } });
  const n = await until(() => claude.notes.find(x => x.method === 'notifications/claude/channel'));
  assert.deepEqual(n.params, { content: 'hello', meta: { chat_id: 'c-1', tab_id: '3', tab_url: 'https://a.example/' } });
  await claude.tool('reply', { chat_id: 'c-1', text: 'hi' });
  assert.deepEqual(calls.at(-1), { action: 'chat_reply', args: { chat_id: 'c-1', text: 'hi' } });
});

test('web pages and rebound DNS names cannot talk to the bridge', async () => {
  const h = { 'X-Fox-Bridge': '1' };
  assert.equal((await raw(BASE, { path: '/v2/hello', headers: h })).status, 200);
  for (const headers of [{}, { ...h, Origin: 'https://evil.example' }, { ...h, Origin: 'http://127.0.0.1:' + BASE }, { ...h, Host: 'evil.example:' + BASE }]) assert.equal((await raw(BASE, { path: '/v2/hello', headers })).status, 403, JSON.stringify(headers));
  const pre = await raw(BASE, { method: 'OPTIONS', path: '/v2/hello', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Headers': 'x-fox-bridge' } });
  assert.equal(pre.headers['access-control-allow-origin'], undefined);
  assert.equal((await raw(BASE, { path: '/poll', headers: { 'X-Claude-Token': 'x'.repeat(64) } })).status, 403);
});

test('a wrong token, a replayed message and a forged one are refused', async () => {
  const bad = addon(memory({ port: BASE, token: 'f'.repeat(64) }), async () => say('no'));
  await bad.load(); await bad.scan();
  assert.deepEqual([bad.status().sessions.length, bad.status().refused], [0, true]);
  const [bridge] = link.bridges.values();
  const body = Buffer.from(await bridge.channel.pack({ type: 'nothing' }));
  const post = b => raw(BASE, { method: 'POST', path: '/v2/send', headers: { 'X-Fox-Bridge': bridge.sid } }, b);
  assert.equal((await post(body)).status, 204);
  assert.equal((await post(body)).status, 400, 'replayed');
  body[40] ^= 1; body[11] ^= 64;
  assert.equal((await post(body)).status, 400, 'forged');
  assert.equal(text(await claude.tool('read_page', { tabId: 1 })), 'read_page done', 'the real connection still works');
});

test('the add-on never tells its token to, or takes orders from, a fake bridge', async () => {
  const heard = [];
  const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { heard.push(q.url + JSON.stringify(q.headers) + b); r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(q.url === '/v2/hello' ? { app: 'fox-bridge', protocol: 2, bridge: 'a'.repeat(32), nonce: 'b'.repeat(32) } : { mac: '0'.repeat(64), sid: 'c'.repeat(32), box: 'AAAA' })); }); }).listen(BASE + 40, '127.0.0.1');
  const l = addon(memory({ port: BASE + 40, token: store.s.token }), async () => { throw new Error('obeyed a fake bridge'); });
  await l.load(); await l.scan();
  assert.equal(l.status().sessions.length, 0);
  assert.equal(l.status().refused, true);
  assert.equal(await l.pair('ABCD-EFGH'), false);
  assert.ok(heard.length >= 3 && !heard.join().includes(store.s.token) && !/ABCD-?EFGH/.test(heard.join()));
  fake.close(); fake.closeAllConnections();
});

test('disconnecting in the middle of connecting leaves nothing connected', async () => {
  const other = await new Claude(BASE + 60).ready();
  let stopped = false;
  const late = addon(memory({ ...store.s, port: other.port }), async () => say('hi'), { fetch: async (url, options) => {
    const answer = await fetch(url, options);
    if (String(url).endsWith('/v2/send')) { late.stop(); stopped = true; } // the last step before the connection counts as open
    return answer;
  } });
  late.start();
  await until(() => stopped && !late.busy.size);
  assert.equal(late.bridges.size, 0);
});

test('guessing the pairing code is cut off after five tries', async () => {
  const shown = async () => /code: (\S+)/.exec(text(await other.tool('list_connected_browsers')))[1];
  const other = await new Claude(BASE + 60).ready();
  const code = await shown();
  const l = addon(memory({ port: BASE + 60 }), async () => say(''));
  await l.load();
  for (let i = 0; i < 5; i++) assert.equal(await l.pair('ZZZZ-ZZZ' + (i + 2)), false);
  assert.equal(await l.pair(code), false, 'even the right code is dead now');
  assert.notEqual(await shown(), code);
  other.stop();
});

test('the published 0.2.0 add-on keeps working, without leaking passwords', async () => {
  const c = await new Claude(BASE + 80).ready();
  const headers = { 'X-Claude-Token': store.s.token }, url = p => `http://127.0.0.1:${BASE + 80}${p}`;
  const answers = { tabs_list: [{ id: 5, active: true, title: 'T', url: 'https://a.example/' }], tab_select: 'ok', read_page: [{ ref: 'ref_1', tag: 'input', type: 'password', text: 'hunter2' }, { ref: 'ref_2', tag: 'button', text: 'Go' }], click: 'ok', screenshot: 'data:image/png;base64,AAAA' };
  const got = []; let on = true;
  (async () => { while (on) { const r = await fetch(url('/poll'), { headers }).catch(() => null); if (!r) break; if (r.status !== 200) continue; const m = await r.json(); got.push(m); await fetch(url('/result'), { method: 'POST', headers, body: JSON.stringify({ id: m.id, ok: true, result: answers[m.action] }) }); } })();
  assert.match(text(await c.tool('tabs_context_mcp')), /tab 5 \(active\): "T"/);
  const page = text(await c.tool('read_page', { tabId: 5 }));
  assert.match(page, /button "Go" \[ref_2\]/); assert.doesNotMatch(page, /hunter2/);
  await c.tool('computer', { action: 'left_click', tabId: 5, ref: 'ref_2' });
  assert.deepEqual(got.at(-1).args, { ref: 'ref_2' });
  assert.equal((await c.tool('computer', { action: 'screenshot', tabId: 5 })).content[0].type, 'image');
  assert.match(text(await c.tool('gif_creator', { action: 'clear', tabId: 5 })), /0\.3\.0 or later/);
  on = false; c.stop();
});
