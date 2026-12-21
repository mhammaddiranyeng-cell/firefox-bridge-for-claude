#!/usr/bin/env node
// Firefox Bridge for Claude (unofficial) - MCP bridge. Zero dependencies.
// Claude Code <-(stdio MCP)-> this server <-(localhost HTTP long-poll)-> Firefox extension
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.CLAUDE_FIREFOX_PORT || 18765);
const TOKEN_FILE = path.join(os.homedir(), '.claude-firefox-token');
let TOKEN;
try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
if (!TOKEN) { TOKEN = crypto.randomBytes(16).toString('hex'); fs.writeFileSync(TOKEN_FILE, TOKEN, { mode: 0o600 }); }

const log = (...a) => process.stderr.write('[claude-firefox] ' + a.join(' ') + '\n');

// ---------- bridge to extension ----------
const queue = [];          // commands waiting for the extension
const waiting = [];        // pending poll responses
const pending = new Map(); // id -> {resolve, reject, timer}
let lastSeen = 0;
let nextId = 1;

function flush() {
  while (queue.length && waiting.length) {
    const res = waiting.shift();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(queue.shift()));
  }
}

function sendToBrowser(action, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    if (Date.now() - lastSeen > 35000) return reject(new Error('Firefox extension is not connected. Open Firefox, make sure the "Firefox Bridge for Claude" add-on is loaded, and that its token matches ' + TOKEN_FILE));
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Timed out waiting for Firefox')); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    queue.push({ id, action, args });
    flush();
  });
}

const httpServer = http.createServer((req, res) => {
  // Custom header forces a CORS preflight that we never approve, so web pages can't talk to us.
  if (req.headers['x-claude-token'] !== TOKEN) { res.writeHead(403); return res.end('forbidden'); }
  lastSeen = Date.now();
  if (req.method === 'GET' && req.url === '/poll') {
    waiting.push(res);
    const t = setTimeout(() => {
      const i = waiting.indexOf(res);
      if (i >= 0) { waiting.splice(i, 1); res.writeHead(204); res.end(); }
    }, 25000);
    res.on('close', () => { clearTimeout(t); const i = waiting.indexOf(res); if (i >= 0) waiting.splice(i, 1); });
    return flush();
  }
  if (req.method === 'POST' && req.url === '/result') {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      try {
        const { id, ok, result, error } = JSON.parse(body);
        const p = pending.get(id);
        if (p) { clearTimeout(p.timer); pending.delete(id); ok ? p.resolve(result) : p.reject(new Error(error)); }
      } catch (e) { log('bad result', e.message); }
      res.writeHead(200); res.end('ok');
    });
    return;
  }
  res.writeHead(404); res.end();
});
httpServer.listen(PORT, '127.0.0.1', () => log(`listening on 127.0.0.1:${PORT}; token in ${TOKEN_FILE}`));
httpServer.on('error', e => log('http error:', e.message));

// ---------- MCP tools ----------
const S = (props, required = []) => ({ type: 'object', properties: props, required });
const tabId = { type: 'number', description: 'Tab id (default: active tab)' };
const TOOLS = [
  { name: 'tabs_list', description: 'List open Firefox tabs (id, url, title, active).', inputSchema: S({}) },
  { name: 'tab_create', description: 'Open a new tab, optionally at a URL.', inputSchema: S({ url: { type: 'string' } }) },
  { name: 'tab_close', description: 'Close a tab.', inputSchema: S({ tabId }, ['tabId']) },
  { name: 'tab_select', description: 'Activate (focus) a tab.', inputSchema: S({ tabId }, ['tabId']) },
  { name: 'navigate', description: 'Navigate a tab to a URL, or "back"/"forward". Waits for load.', inputSchema: S({ url: { type: 'string' }, tabId }, ['url']) },
  { name: 'get_page_text', description: 'Get the visible text of the page.', inputSchema: S({ tabId, max_chars: { type: 'number' } }) },
  { name: 'read_page', description: 'List interactive elements with ref ids (ref_N) usable by click/type.', inputSchema: S({ tabId }) },
  { name: 'find', description: 'Find elements whose text/label/role contains the query; returns refs.', inputSchema: S({ query: { type: 'string' }, tabId }, ['query']) },
  { name: 'click', description: 'Click an element by ref, CSS selector, or viewport coordinates [x,y].', inputSchema: S({ ref: { type: 'string' }, selector: { type: 'string' }, coordinate: { type: 'array', items: { type: 'number' } }, tabId }) },
  { name: 'type', description: 'Type text into an element (ref/selector) or the focused element.', inputSchema: S({ text: { type: 'string' }, ref: { type: 'string' }, selector: { type: 'string' }, clear: { type: 'boolean' }, tabId }, ['text']) },
  { name: 'press_key', description: 'Dispatch a key (e.g. "Enter", "Tab", "Escape") to the focused element.', inputSchema: S({ key: { type: 'string' }, tabId }, ['key']) },
  { name: 'scroll', description: 'Scroll the page by dy pixels (or to a ref).', inputSchema: S({ dy: { type: 'number' }, ref: { type: 'string' }, tabId }) },
  { name: 'screenshot', description: 'Screenshot the visible area of the active tab in the current window.', inputSchema: S({}) },
];

async function callTool(name, args) {
  const r = await sendToBrowser(name, args || {}, name === 'navigate' ? 60000 : 30000);
  if (name === 'screenshot') {
    const [, mime, data] = /^data:(.*?);base64,(.*)$/.exec(r);
    return [{ type: 'image', mimeType: mime, data }];
  }
  return [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r, null, 2) }];
}

// ---------- MCP stdio JSON-RPC ----------
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
let buf = '';
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line) handle(JSON.parse(line)).catch(e => log(e.stack));
  }
});
process.stdin.on('end', () => process.exit(0));

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  try {
    let result;
    if (method === 'initialize') result = { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'firefox-bridge-for-claude', version: '0.2.0' } };
    else if (method === 'tools/list') result = { tools: TOOLS };
    else if (method === 'ping') result = {};
    else if (method === 'tools/call') {
      try { result = { content: await callTool(params.name, params.arguments) }; }
      catch (e) { result = { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true }; }
    } else return send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    send({ jsonrpc: '2.0', id, result });
  } catch (e) { send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }); }
}
