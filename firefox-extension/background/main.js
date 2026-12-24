// Puts the parts together: bridges to Claude Code, the sidebar chat, and the browser tools they share.
import { Link } from './link.js';
import { Logs } from './logs.js';
import { Engine } from './engine.js';
import { Sessions } from './sessions.js';
import { Permissions, hostOf } from './permissions.js';
import { Tools } from './tools.js';
import { Desk } from './desk.js';
import { Chats } from './chat.js';
import { Schedule } from './schedule.js';
import { picture } from './picture.js';
import { Recorder } from './recorder.js';

const local = browser.storage.local;
const part = (...names) => ({ get: () => local.get(names), set: values => local.set(values) });
const version = browser.runtime.getManifest().version;
const IDLE = 8000; // how long after a step the marker stays

const logs = new Logs(), engine = new Engine(logs);
const sessions = new Sessions({ onChange: () => changed(), onTab: id => logs.watch(id) });
const uis = new Set(); // connected pages of the add-on: { port, kind, windowId }
const desk = new Desk({ onChange: () => changed(), sidebarInFront: async () => {
  const front = await browser.windows.getLastFocused().catch(() => null);
  return !!front && [...uis].some(u => u.kind === 'sidebar' && u.windowId === front.id);
} });
const permissions = new Permissions({ store: part('mode', 'sites', 'history'), ask: q => desk.ask(q) });
engine.blocked = logs.blocked = host => permissions.ruleFor(hostOf('https://' + host)) === 'never';
const tools = new Tools({ engine, sessions, permissions, logs, onActivity: session => { changed(); paint(session); } });
const recorder = new Recorder({ onChange: () => changed() });
const offers = new Map(); // sessions that ask "which browser?": bridge id -> bridge

// ---------- marker on the pages in use ----------
async function paint(session) {
  clearTimeout(session.fade);
  const active = session.working > 0 || Date.now() - session.last < IDLE;
  if (active && !session.working) session.fade = setTimeout(() => { paint(session); changed(); }, IDLE);
  if (session.group === null) return;
  const mode = session.stopped ? 'stopped' : active ? 'on' : '', others = [...sessions.all.values()].filter(s => s.group !== null).length > 1;
  for (const t of await browser.tabs.query({ groupId: session.group })) {
    if (permissions.allows(session, t.url) && (mode || engine.state(t.id).marker)) engine.mark(t.id, mode, others ? `${session.name} is using this tab` : 'Claude is using this tab');
  }
}
function stop(session) { sessions.halt(session); chats.stopped(session); paint(session); }
function resume(session) { sessions.resume(session); session.last = 0; paint(session); }

// ---------- Claude Code ----------
const ending = new Map();
function sessionOf(bridge) {
  clearTimeout(ending.get(bridge.id)); ending.delete(bridge.id);
  const s = sessions.get(bridge.id) || sessions.add(bridge.id, 'code', bridge.info.name);
  s.name = bridge.info.name;
  return s;
}
const link = new Link({
  store: part('token', 'port', 'device'), browserName: 'Firefox', version,
  onCall: async (bridge, action, args, signal) => {
    const session = sessionOf(bridge);
    switch (action) {
      case 'tool': return tools.run(session, String(args.name), args.input || {}, signal);
      case 'js_begin': return tools.beginScript(session, args, signal);
      case 'js_end': return tools.endScript(session, args);
      case 'chat_reply': return chats.fromCode(bridge, args);
      default: throw new Error('This version of Fox Bridge does not know how to do that. Update the add-on.');
    }
  },
  onMessage: (bridge, m) => {
    if (m.type === 'offer') { if (m.on) offers.set(bridge.id, bridge); else offers.delete(bridge.id); changed(); }
    else if (m.type === 'channel_permission') chats.permissionFromCode(bridge, m);
  },
  // The connection can break for a moment, for example when the computer sleeps, so keep the session a while.
  onClosed: bridge => { offers.delete(bridge.id); ending.set(bridge.id, setTimeout(() => { ending.delete(bridge.id); endSession(bridge.id); }, 90000)); },
  onChange: () => changed(),
});
async function endSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  s.working = 0; s.last = 0; s.stopped = false;
  await paint(s);
  sessions.end(id);
}

// ---------- messages from pages Claude uses ----------
browser.runtime.onMessage.addListener((m, sender) => {
  if (sender.id !== browser.runtime.id || !sender.tab || !/^(https?|about|blob|data):/.test(sender.url || '')) return undefined;
  if (m?.type === 'record') return Promise.resolve(recorder.add(sender.tab, m.step));
  return (async () => {
    const session = await sessions.ofTab(sender.tab.id);
    if (!session) return false;
    switch (m?.type) {
      case 'early': return true;
      case 'console': if (Array.isArray(m.entries) && permissions.ruleFor(hostOf(sender.url)) !== 'never') logs.addConsole(sender.tab.id, m.entries); return true;
      case 'late':
        engine.state(sender.tab.id).dialogs.push(...(m.dialogs || []).slice(0, 10).map(d => ({ kind: String(d.kind), message: String(d.message).slice(0, 1000), accepted: !!d.accepted })));
        tools.openTabs(session, sender.tab.id, (m.opened || []).map(String).filter(u => /^https?:/.test(u)));
        return true;
      case 'stop': if (sender.frameId === 0) stop(session); return true;
      case 'resume': if (sender.frameId === 0) resume(session); return true;
      default: return false;
    }
  })();
});
// A tab the user takes out of the group is no longer Claude's business.
browser.tabs.onUpdated.addListener(async (id, change, tab) => {
  if (!logs.watching.has(id) && !sessions.ofGroup(tab.groupId)) return;
  const session = sessions.ofGroup(tab.groupId);
  if (session) { logs.watch(id); if (change.status === 'complete') paint(session); } else { logs.forget(id); if (engine.state(id).marker) engine.mark(id, ''); }
});

// ---------- the add-on's own pages ----------
function state() {
  return {
    version, link: link.status(), mode: permissions.mode, questions: desk.list(), recording: recorder.state(),
    sessions: [...sessions.all.values()].map(s => ({ id: s.id, kind: s.kind, name: s.name, stopped: s.stopped, working: s.working > 0 || Date.now() - s.last < 1500, group: s.group })),
    offers: [...offers.values()].map(b => ({ id: b.id, name: b.info.name })),
  };
}
let pending = false;
function changed() {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    const now = state();
    for (const u of uis) u.port.postMessage({ type: 'state', state: now });
    const ask = now.questions.length, busy = now.sessions.some(s => s.working);
    browser.browserAction.setBadgeText({ text: ask ? '?' : busy ? '•' : '' });
    browser.browserAction.setBadgeBackgroundColor({ color: ask ? '#c0392b' : '#d97757' });
  }, 30);
}
// To the pages that show this chat, or to all of them.
const tell = (m, chat) => { for (const u of uis) if (u.kind !== 'prompt' && (!chat || u.chat === chat)) u.port.postMessage(m); };
const chats = new Chats({ local, sessions, tools, link, sessionOf, endSession, halt: stop, resume, tell, viewers: chat => [...uis].filter(u => u.chat === chat) });
const schedule = new Schedule({ local, chats, tell });

const HANDLERS = {
  answer: m => desk.answer(String(m.id), String(m.answer)),
  pair: async m => ({ ok: await link.pair(m.code) }),
  unpair: async () => { link.stop(); await local.remove('token'); link.start(); },
  port: async m => { const n = Number(m.port); if (!(n >= 1024 && n <= 65000)) throw new Error('The port must be between 1024 and 65000.'); link.stop(); await local.set({ port: n }); link.start(); },
  stop: m => { const s = sessions.get(m.session); if (s) stop(s); },
  resume: m => { const s = sessions.get(m.session); if (s) resume(s); },
  use_me: m => offers.get(m.id)?.send({ type: 'use_me' }),
  mode: m => permissions.setMode(m.mode).then(changed),
  sites: () => ({ sites: permissions.sites, history: permissions.history }),
  site: async m => { const name = String(m.host).trim(), host = hostOf(/^https?:/i.test(name) ? name : 'https://' + name); if (!host) throw new Error('That is not a site name.'); await permissions.setSite(host, m.rule); if (m.rule !== 'always') for (const s of sessions.all.values()) s.grants.delete(host); },
  picture: (m, ui) => picture(engine, ui.windowId, !!m.area),
  record: (m, ui) => recorder.start(ui.windowId),
  record_stop: () => recorder.stop(),
  clear_history: async () => { permissions.history = []; await permissions.save(); },
};
browser.runtime.onConnect.addListener(port => {
  const url = port.sender?.url || '', base = browser.runtime.getURL('ui/');
  if (port.sender?.id !== browser.runtime.id || !url.startsWith(base)) { port.disconnect(); return; } // only the add-on's own pages
  const ui = { port, kind: url.slice(base.length).split('.')[0], windowId: null, chat: null };
  uis.add(ui);
  port.onDisconnect.addListener(() => { uis.delete(ui); if (desk.open.size) desk.show(); });
  port.onMessage.addListener(async m => {
    try {
      if (m.type === 'hello') { ui.windowId = m.windowId; port.postMessage({ type: 'state', state: state() }); return; }
      const handler = Object.hasOwn(HANDLERS, m.type) ? HANDLERS[m.type] : chats.handles(m.type) ? x => chats.handle(ui, x) : schedule.handles(m.type) ? x => schedule.handle(ui, x) : null;
      if (!handler) throw new Error('Unknown request.');
      const result = await handler(m, ui);
      if (m.call) port.postMessage({ type: 'reply', call: m.call, ok: true, result });
    } catch (e) { if (m.call) port.postMessage({ type: 'reply', call: m.call, ok: false, error: String(e?.message || e) }); }
  });
});
browser.browserAction.onClicked.addListener(() => browser.sidebarAction.toggle());
browser.notifications.onClicked.addListener(id => { if (id.startsWith('chat:')) chats.reveal(id.slice(5)); });
// Right-click on selected text: ask about it in the sidebar.
browser.menus.removeAll().then(() => browser.menus.create({ id: 'ask', title: 'Ask Claude about "%s"', contexts: ['selection'] })); // after an update, the old one may still be there
browser.menus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'ask' || !tab) return;
  browser.sidebarAction.open();
  chats.draft(tab.windowId, `About this text:\n\n${String(info.selectionText || '').slice(0, 20000)}\n\n`);
});
// Firefox installs updates by restarting the add-on. Wait until nothing is going on.
browser.runtime.onUpdateAvailable.addListener(() => setInterval(() => {
  const busy = desk.open.size || chats.running() || [...sessions.all.values()].some(s => s.working || Date.now() - s.last < 60000);
  if (!busy) browser.runtime.reload();
}, 5000));
browser.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  const page = reason === 'install' ? 'welcome' : reason === 'update' && /^0\.[12]\./.test(previousVersion) ? 'updated' : null; // 0.3.0 works very differently
  if (page) browser.tabs.create({ url: `/ui/settings.html#${page}` });
});

await permissions.load();
await chats.load();
schedule.start();
link.start();
