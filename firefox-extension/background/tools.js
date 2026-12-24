// The browser tools, as Claude calls them. Claude Code and the sidebar chat both come through here.
import { pause, frameFor, Gone } from './engine.js';
import { hostOf, plainName, weighty } from './permissions.js';
import { makeGif } from './gif.js';

const STOPPED = 'The user pressed Stop in Firefox. Don\'t use the browser until they press Resume there or ask you to go on.';
const say = (...lines) => ({ content: [{ type: 'text', text: lines.flat().filter(Boolean).join('\n') }] });
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const CORNER = { x: 0, y: 0, sx: 1, sy: 1 };
const pageHost = tab => { try { return new URL(tab.url).hostname; } catch { return undefined; } };
// Claude's own explanation of a step, marked as such, because a page may have talked Claude into it.
const reason = input => (input.action_summary ? `Claude says: ${cut(String(input.action_summary), 300)}` : '');

const WHY = {
  NS_ERROR_UNKNOWN_HOST: 'there is no site at that address', NS_ERROR_CONNECTION_REFUSED: 'the connection was refused, so the server is probably not running',
  NS_ERROR_NET_TIMEOUT: 'the site took too long to answer', NS_ERROR_NET_RESET: 'the connection was broken off', NS_ERROR_OFFLINE: 'Firefox is offline',
  NS_ERROR_REDIRECT_LOOP: 'the site keeps redirecting in circles', NS_ERROR_MALFORMED_URI: 'the address is not valid',
};
const why = e => (WHY[e] ? `${WHY[e]} (${e})` : /SEC_ERROR|SSL_ERROR|PKIX|CERT/i.test(e) ? `Firefox doesn't trust the site's certificate (${e})` : e);

// Turn what Claude wrote into an address add-ons can open.
export function address(text) {
  let url = String(text).trim();
  if (/^about:blank$/i.test(url)) return 'about:blank';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^[\w.-]+:\d+(\/|$)/.test(url)) url = (/^(localhost|127\.|10\.|192\.168\.|\[::1\])/i.test(url) ? 'http://' : 'https://') + url.replace(/^\/\//, '');
  let u;
  try { u = new URL(url); } catch { throw new Error(`"${cut(String(text), 200)}" is not a web address.`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error(`Only http and https addresses can be opened, not ${u.protocol}`);
  return u.href;
}

// Shortcuts that belong to Firefox itself, which a page never sees.
function firefoxKey(combo) {
  const k = combo.toLowerCase().replace(/command|meta/g, 'cmd').replace(/control/g, 'ctrl').replace(/arrow/g, '');
  if (/^(f5|(ctrl|cmd)\+(shift\+)?r|ctrl\+f5)$/.test(k)) return 'reload';
  if (/^(alt\+left|cmd\+\[)$/.test(k)) return 'back';
  if (/^(alt\+right|cmd\+\])$/.test(k)) return 'forward';
  if (/^(ctrl|cmd)\+(shift\+)?(t|w|n|q|l|tab|plus|minus|\+|-|=|0)$/.test(k) || /^(f11|f12)$/.test(k)) return 'none';
  return null;
}
const pressing = combo => /^(enter|return|space|spacebar)$/i.test(combo.split('+').pop());

export class Tools {
  constructor({ engine, sessions, permissions, logs, onActivity = () => {} }) {
    Object.assign(this, { engine, sessions, permissions, logs, onActivity });
    this.locks = new Map();
  }

  async run(session, name, input, signal) {
    const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
    if (!tool) throw new Error(`There is no browser tool called ${name}.`);
    if (session.stopped) throw new Error(STOPPED);
    const c = { session, input, signal: AbortSignal.any([signal, session.stop.signal].filter(Boolean)) };
    session.working++; this.onActivity(session);
    try {
      const work = () => { if (c.signal.aborted) throw new Error('Cancelled.'); return tool.call(this, c); };
      return await (input.tabId === undefined ? work() : this.inTurn(input.tabId, work));
    } catch (e) {
      if (session.stopped) throw new Error(STOPPED);
      if (e instanceof Gone) throw new Error(e.message + ' Take a screenshot to see where things stand.');
      throw e;
    } finally { session.working--; session.last = Date.now(); this.onActivity(session); }
  }
  // One step at a time in each tab.
  async inTurn(tabId, work) {
    const before = this.locks.get(tabId) || Promise.resolve();
    let free;
    const mine = before.then(() => new Promise(r => { free = r; }));
    this.locks.set(tabId, mine);
    await before;
    try { return await work(); } finally { free(); if (this.locks.get(tabId) === mine) this.locks.delete(tabId); }
  }

  // ---------- common parts ----------
  // The tab a step is for, provided it is this session's and the user lets Claude use its site.
  async enter(c, what) {
    const tab = await this.sessions.tab(c.session, c.input.tabId);
    await this.permissions.check(c.session, { url: tab.url, what, detail: reason(c.input), signal: c.signal });
    const now = await browser.tabs.get(tab.id);
    if (hostOf(now.url) !== hostOf(tab.url)) throw new Error('The tab went to another site in the meantime. Look at it again before going on.');
    if (now.status === 'loading') await this.engine.ready(now.id, c.signal);
    return now;
  }
  async target(tab, { ref, coordinate }) {
    const e = this.engine;
    if (ref) {
      const frame = e.frameOfRef(tab.id, ref), t = frame ? await e.place(tab.id, frame, true) : CORNER;
      const at = await e.call(tab.id, 'locate', { ref }, { frame });
      return { frame, ref, ...at, top: { x: t.x + at.x * t.sx, y: t.y + at.y * t.sy } };
    }
    if (!coordinate) throw new Error('Give ref or coordinate.');
    const top = await e.toPage(tab.id, coordinate);
    return { ...await e.frameAt(tab.id, top.x, top.y), top };
  }
  // The field the keyboard would go to, which may be inside a frame.
  async focused(tab) {
    const e = this.engine, s = e.state(tab.id);
    const from = async frame => {
      for (;;) {
        const what = await e.call(tab.id, 'describe', { focused: true }, { frame });
        if (!what.frameId) return { frame, focused: true, empty: what.empty };
        frame = e.addFrame(tab.id, what.frameId, frame);
      }
    };
    if (s.focus && s.frames.has(s.focus)) { try { const at = await from(s.focus); if (!at.empty) return at; } catch { /* that frame has gone */ } }
    return from(0);
  }
  // Ask the user first when a step is hard to undo or private, or when they want to approve every step.
  async approve(c, tab, at, verb, { how, heavy, detail } = {}) {
    const look = () => this.engine.call(tab.id, 'describe', at.focused ? { focused: true } : { ref: at.ref, x: at.x, y: at.y }, { frame: at.frame });
    const what = await look();
    if (!at.frame && what.host !== pageHost(tab)) throw new Error('The page changed to another site just now. Look at it again before going on.');
    const name = what.empty ? 'the page' : `${what.role}${what.name ? ` "${what.name}"` : ''}`, shown = what.empty ? 'the page' : plainName(what); // for Claude, and for the user
    if (c.input.accept_dialogs) heavy = `${verb} ${shown} and answer OK to what the page then asks`;
    const asked = await this.permissions.check(c.session, { url: tab.url, what: `${verb} ${shown}`, acts: true, heavy: heavy || weighty(what, how), detail: [reason(c.input), what.secret ? '' : detail].filter(Boolean).join('\n'), signal: c.signal });
    if (asked) {
      const now = await look();
      if (now.role !== what.role || now.name !== what.name || now.href !== what.href || now.host !== what.host) throw new Error('The page changed while the user was deciding. Look at it again.');
    }
    at.host = what.host; at.name = name;
    return what;
  }
  async act(c, tab, cmd, args, at) {
    this.engine.state(tab.id).acted = Date.now();
    try { return await this.engine.call(tab.id, cmd, args, { frame: at.frame, host: at.host, accept: !!c.input.accept_dialogs }); }
    catch (e) { if (e instanceof Gone) return { notes: [], what: at.name, gone: true }; throw e; } // it worked so well that the page is gone
  }
  // What came of a step: new tabs, a new page, dialogs.
  async finish(c, tab, t0, r, lines, step) {
    const s = this.engine.state(tab.id), out = [...lines, ...(r.notes || [])];
    await this.openTabs(c.session, tab.id, [...(r.open || []), ...(r.opened || [])]);
    const went = await this.engine.after(tab.id, t0, c.signal);
    if (went) out.push(this.arrival(c.session, went));
    for (const id of s.newTabs?.splice(0) || []) {
      const t = await browser.tabs.get(id).catch(() => null);
      if (t && c.session.changes) c.session.changes.push({ type: 'tab_opened', tab_id: String(t.id) });
      else if (t) out.push(`It opened a new tab: tabId ${t.id}, ${cut(this.about(c.session, t.url === 'about:blank' && s.lastOpened ? { url: s.lastOpened } : t).url, 300)}`);
    }
    out.push(...this.dialogs(c.session, tab.id, r.dialogs));
    if (step) await this.record(c.session, tab.id, step);
    return say(out);
  }
  async openTabs(session, from, urls) {
    const s = this.engine.state(from);
    for (const url of urls) {
      if (!hostOf(url) || this.permissions.ruleFor(hostOf(url)) === 'never') continue;
      s.pops = (s.pops || []).filter(at => Date.now() - at < 10000);
      if (s.pops.length >= 5) return; // the page would go on and on
      s.pops.push(Date.now());
      await this.engine.prepare(url, true);
      const t = await this.sessions.newTab(session, { opener: from });
      s.lastOpened = url;
      (s.newTabs ||= []).push(t.id);
      await this.engine.go(t.id, () => browser.tabs.update(t.id, { url }), { ms: 10000 }).catch(() => {});
    }
  }
  // What the page asked or announced in a small window. The sidebar chat has its own way to tell Claude: session.changes.
  dialogs(session, tabId, more = []) {
    const s = this.engine.state(tabId), all = [...s.dialogs.splice(0), ...(more || [])].slice(-10), lines = [];
    for (const d of all) {
      if (session.changes && !d.accepted && d.kind !== 'print') session.changes.push({ type: 'dialog_dismissed', kind: d.kind, message: d.message });
      else lines.push(d.kind === 'alert' ? `The page showed a message, which was closed: "${d.message}"` : d.kind === 'print' ? 'The page wanted to print. That was skipped.'
        : `The page asked "${d.message}". The answer given was ${d.accepted ? 'OK' : 'Cancel. To answer OK, repeat the step with accept_dialogs: true'}.`);
    }
    return lines;
  }
  // Say where a page load ended up. Of a site the user hasn't allowed yet, only which one it is.
  arrival(session, p) {
    const known = url => !hostOf(url || '') || this.permissions.allows(session, url), where = url => (known(url) ? cut(url, 500) : new URL(url).origin);
    if (p.how === 'closed') return 'The tab has closed.';
    if (p.how === 'failed') return `Firefox could not open ${where(p.wanted || p.url)}: ${why(p.error)}.`;
    if (p.how === 'download') return 'That address is a file, which Firefox downloads. The page stayed the same.';
    return `The page is now ${where(p.url)}${known(p.url) ? (p.title ? ` - "${cut(p.title, 200)}"` : '') : ', a site the user has not allowed yet'}${p.status >= 400 ? ` (the server answered ${p.status})` : ''}${p.how === 'slow' ? ', still loading' : ''}.`;
  }
  // What Claude may know about a tab. Of a site the user hasn't allowed yet, only which one it is.
  about(session, tab) {
    const host = hostOf(tab.url);
    return !host || this.permissions.allows(session, tab.url) ? { title: tab.title || '', url: tab.url } : { title: '', url: new URL(tab.url).origin };
  }
  async list(session) {
    const tabs = await this.sessions.tabs(session);
    return tabs.length ? ['Tabs in this session\'s group:', ...tabs.map(t => { const { title, url } = this.about(session, t); return `- tabId ${t.id}${t.active ? ' (in front)' : ''}: ${title ? `"${cut(title, 120)}" ` : ''}${cut(url, 300)}`; })] : ['This session has no tabs yet. Call tabs_context_mcp with createIfEmpty: true to open one.'];
  }

  // ---------- mouse and keyboard ----------
  async click(c, verb, done, { button = 0, count = 1 } = {}) {
    const tab = await this.enter(c, 'click on this page'), at = await this.target(tab, c.input);
    await this.approve(c, tab, at, verb);
    const mods = {};
    for (const m of String(c.input.modifiers || '').toLowerCase().split('+').map(s => s.trim()).filter(Boolean)) {
      const k = { ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', option: 'alt', cmd: 'meta', meta: 'meta', command: 'meta', win: 'meta', windows: 'meta' }[m];
      if (!k) throw new Error(`"${m}" is not a modifier key. Use ctrl, shift, alt or cmd.`);
      mods[k] = true;
    }
    const before = await this.snap(c.session, tab.id), t0 = Date.now(), r = await this.act(c, tab, 'click', { x: at.x, y: at.y, ref: at.ref, direct: at.direct, button, count, mods }, at);
    this.engine.state(tab.id).focus = at.frame;
    return this.finish(c, tab, t0, r, [`${done} ${r.what}.`, at.covered && `It was behind ${at.covered}, so the click was sent straight to it. If nothing happened, deal with what covers it first.`], { kind: 'click', ...at.top, before, count, label: `${verb} ${at.name}` });
  }
  async press(c) {
    const text = c.input.text;
    if (text === undefined) throw new Error('text is required for key.');
    const once = text.trim() ? text.trim().split(/\s+/) : ['space'], times = Math.round(c.input.repeat || 1);
    const tab = await this.enter(c, 'use the keyboard on this page');
    const own = once.map(firefoxKey);
    if (own.some(Boolean)) {
      if (once.length > 1) throw new Error('Send Firefox\'s own shortcuts one at a time.');
      if (own[0] === 'none') throw new Error(`${once[0]} is a shortcut of Firefox itself, which can't be used here. For tabs, use the tab tools.`);
      const went = await this.engine.go(tab.id, () => (own[0] === 'reload' ? browser.tabs.reload(tab.id, { bypassCache: /shift|ctrl\+f5/i.test(once[0]) }) : own[0] === 'back' ? browser.tabs.goBack(tab.id) : browser.tabs.goForward(tab.id)), { signal: c.signal });
      return say(went.how === 'stuck' ? 'Nothing happened: there may be no page to go to.' : this.arrival(c.session, went), this.dialogs(c.session, tab.id));
    }
    const keys = Array.from({ length: times }, () => once).flat();
    // Enter and Space can press a button, so look at what has the focus before each of them.
    const parts = [];
    for (const k of keys) if (pressing(k) || !parts.length || pressing(parts.at(-1)[0])) parts.push([k]); else parts.at(-1).push(k);
    const t0 = Date.now(), notes = new Set(), all = { open: [], opened: [], dialogs: [] };
    let focus;
    for (const part of parts) {
      if (c.signal.aborted) throw new Error('Cancelled.');
      const at = await this.focused(tab);
      const typing = part.some(k => [...k].length === 1 || /^(ctrl|cmd|meta|control|command)\+v$/i.test(k));
      await this.approve(c, tab, at, `press ${cut(part.join(' '), 60)} in`, { how: { typing, pressing: pressing(part[0]), enter: /^(enter|return)$/i.test(part[0]) } });
      const r = await this.act(c, tab, 'key', { keys: part, paste: c.session.clipboard }, at);
      if (r.clipboard !== undefined) c.session.clipboard = r.clipboard;
      for (const n of r.notes || []) notes.add(n);
      for (const k of ['open', 'opened', 'dialogs']) all[k].push(...(r[k] || []));
      if (r.unhandled) notes.add('The page did nothing with that shortcut. Shortcuts of Firefox itself are not available here.');
      focus = r.focus || focus;
      if (r.gone) break;
    }
    return this.finish(c, tab, t0, { ...all, notes: [...notes] }, [`Pressed ${cut(once.join(' '), 100)}${times > 1 ? ` ${times} times` : ''}.`, focus && `Now in focus: ${focus}`], { kind: 'key', label: `press ${cut(once.join(' '), 40)}` });
  }
  async type(c) {
    const { text } = c.input;
    if (text === undefined) throw new Error('text is required for type.');
    const tab = await this.enter(c, 'type on this page'), at = await this.focused(tab);
    const what = await this.approve(c, tab, at, 'type in', { how: { typing: true, pressing: /[\n ]/.test(text), enter: /\n/.test(text) }, detail: `Text: ${cut(text, 300)}` });
    const t0 = Date.now(), r = await this.act(c, tab, 'type', { text }, at);
    return this.finish(c, tab, t0, r, [r.into ? `Typed ${[...text].length} characters into ${r.into}.` : r.gone ? 'Typed the text.' : ''], { kind: 'type', label: what.secret ? 'type (hidden)' : `type "${cut(text, 40)}"` });
  }
  async scroll(c) {
    const { scroll_direction: way, scroll_amount = 3, coordinate, ref } = c.input;
    if (!way) throw new Error('scroll_direction is required for scroll.');
    const tab = await this.enter(c, 'scroll this page'), e = this.engine;
    let at;
    if (ref || coordinate) at = await this.target(tab, { ref, coordinate });
    else { const v = await e.call(tab.id, 'state'); at = { ...await e.frameAt(tab.id, v.width / 2, v.height / 2), top: { x: v.width / 2, y: v.height / 2 } }; }
    const by = scroll_amount * 100, d = { dx: way === 'left' ? -by : way === 'right' ? by : 0, dy: way === 'up' ? -by : way === 'down' ? by : 0 };
    let r = await e.call(tab.id, 'scroll', { x: at.x, y: at.y, ...d }, { frame: at.frame });
    if (r.stuck && at.frame) r = await e.call(tab.id, 'scroll', { ...at.top, ...d }); // the frame is at its end: go on in the page
    await this.record(c.session, tab.id, { kind: 'scroll', label: `scroll ${way}` });
    return say(r.text, this.dialogs(c.session, tab.id, r.dialogs));
  }
  async drag(c) {
    const { start_coordinate: from, coordinate: to } = c.input;
    if (!from || !to) throw new Error('left_click_drag needs start_coordinate and coordinate.');
    const tab = await this.enter(c, 'drag on this page'), e = this.engine;
    const at = await this.target(tab, { coordinate: from }), end = await e.toPage(tab.id, to);
    await this.approve(c, tab, at, 'drag');
    const before = await this.snap(c.session, tab.id), t = at.frame ? await e.place(tab.id, at.frame) : CORNER, t0 = Date.now();
    const r = await this.act(c, tab, 'drag', { from: { x: at.x, y: at.y }, to: { x: (end.x - t.x) / t.sx, y: (end.y - t.y) / t.sy } }, at);
    return this.finish(c, tab, t0, r, [`Dragged ${r.what}.`], { kind: 'drag', ...at.top, before, to: end, label: `drag ${at.name}` });
  }
  async picture(c, region) {
    const { session, input } = c, tab = await this.enter(c, 'look at this page');
    const p = await this.engine.shoot(tab.id, { scale: input.scale || 1, region, host: pageHost(tab) });
    const id = `ss_${session.nextImage++}`;
    session.images.set(id, { ...p, region: !!region });
    if (session.images.size > 20) session.images.delete(session.images.keys().next().value);
    if (!region) await this.record(session, tab.id, { kind: 'look', label: '' });
    const text = region ? `Zoomed picture ${id}. Coordinates still refer to the full screenshot.` : `Screenshot ${id}, ${p.full.width} by ${p.full.height}${input.scale && input.scale < 1 ? `, shown at ${Math.round(input.scale * 100)}%. Coordinates still refer to the full size` : ''}.`;
    return { content: [{ type: 'image', data: p.data, mimeType: p.mimeType }, ...say(text, this.dialogs(c.session, tab.id)).content] };
  }

  // ---------- JavaScript, which the bridge runs through Firefox's remote-control port ----------
  async beginScript(session, { tabId, code }, signal) {
    if (session.stopped) throw new Error(STOPPED);
    const c = { session, input: { tabId }, signal: AbortSignal.any([signal, session.stop.signal]) };
    const tab = await this.enter(c, 'run JavaScript on this page');
    await this.permissions.check(session, { url: tab.url, what: 'run JavaScript', acts: true, heavy: 'run JavaScript on this page', lasting: 'js', detail: cut(String(code), 4000), signal: c.signal });
    const mark = crypto.randomUUID();
    await this.engine.call(tab.id, 'mark', { on: true, mark }, { host: new URL(tab.url).hostname });
    return { url: (await browser.tabs.get(tab.id)).url, mark };
  }
  async endScript(session, { tabId }) {
    const tab = await this.sessions.tab(session, tabId);
    await this.engine.call(tab.id, 'mark', { on: false }).catch(() => {});
    return {};
  }

  // ---------- recording ----------
  // One picture for the recording, if there is one going on.
  async snap(session, tabId) {
    if (!session.recording?.on || session.recording.frames.length >= 200) return undefined;
    try { const v = await this.engine.view(tabId); return (await this.engine.shoot(tabId, { scale: Math.min(1, 800 / frameFor(v.width, v.height).width) })).data; }
    catch { return undefined; } // a missing picture is no reason to fail the step
  }
  async record(session, tabId, step) {
    const data = await this.snap(session, tabId), r = session.recording;
    if (data && r) {
      const v = this.engine.state(tabId).view;
      const share = q => q && { x: q.x / v.width, y: q.y / v.height };
      r.frames.push({ data, before: step.before, step: { kind: step.kind, label: step.label, count: step.count, at: step.x === undefined ? null : share(step), to: share(step.to) } });
    }
  }
}

const TOOLS = {
  async tabs_context_mcp(c) {
    if (c.input.createIfEmpty && !(await this.sessions.tabs(c.session)).length) await this.sessions.newTab(c.session);
    return say(await this.list(c.session));
  },
  async tabs_create_mcp(c) { const t = await this.sessions.newTab(c.session); return say(`Opened tabId ${t.id}.`, await this.list(c.session)); },
  async tabs_close_mcp(c) {
    const tab = await this.sessions.tab(c.session, c.input.tabId);
    await browser.tabs.remove(tab.id);
    return say('Closed the tab.', await this.list(c.session));
  },

  async navigate(c) {
    const { session, input } = c, { force } = input, e = this.engine, way = /^\s*(back|forward)\s*$/i.exec(input.url)?.[1].toLowerCase();
    if (way) {
      if (input.tabId === undefined) throw new Error(`tabId is required to go ${way}.`);
      const tab = await this.enter(c, `go ${way}`);
      if (force) await e.call(tab.id, 'leave', { on: true }).catch(() => {});
      const went = await e.go(tab.id, () => (way === 'back' ? browser.tabs.goBack(tab.id) : browser.tabs.goForward(tab.id)), { signal: c.signal });
      if (went.how === 'stuck' || went.how === 'same') return say(`The page did not change. There may be nothing to go ${way} to.`, this.dialogs(c.session, tab.id));
      await this.record(session, tab.id, { kind: 'open', label: `go ${way}` });
      return say(this.arrival(session, went), this.dialogs(c.session, tab.id));
    }
    const url = address(input.url);
    let tab = input.tabId !== undefined && !input.newTab ? await this.sessions.tab(session, input.tabId) : null;
    await this.permissions.check(session, { url, what: `open ${cut(url, 200)}`, signal: c.signal });
    if (!tab) tab = (!input.newTab && (await this.sessions.tabs(session))[0]) || await this.sessions.newTab(session);
    if (force) await e.call(tab.id, 'leave', { on: true }).catch(() => {});
    await e.prepare(url, true);
    const went = await e.go(tab.id, () => browser.tabs.update(tab.id, { url }), { signal: c.signal });
    const list = input.tabId === undefined || input.newTab ? [`It is in tabId ${tab.id}.`, ...await this.list(session)] : [];
    if (went.how === 'failed') throw new Error(this.arrival(session, went));
    if (went.how === 'stuck') throw new Error('Firefox has not left the page. It is probably asking the user whether to leave, because of unsaved changes. Ask the user, or use force: true to leave and lose those changes.');
    await this.record(session, tab.id, { kind: 'open', label: `open ${cut(hostOf(url) || url, 40)}` });
    return say(went.how === 'same' ? `The page is at ${cut(this.about(session, went).url, 500)}.` : this.arrival(session, went), this.dialogs(c.session, tab.id), list);
  },

  async computer(c) {
    const { action } = c.input;
    switch (action) {
      case 'left_click': return this.click(c, 'click', 'Clicked');
      case 'right_click': return this.click(c, 'right-click', 'Right-clicked', { button: 2 });
      case 'middle_click': return this.click(c, 'middle-click', 'Middle-clicked', { button: 1 });
      case 'double_click': return this.click(c, 'double-click', 'Double-clicked', { count: 2 });
      case 'triple_click': return this.click(c, 'triple-click', 'Triple-clicked', { count: 3 });
      case 'left_click_drag': return this.drag(c);
      case 'type': return this.type(c);
      case 'key': return this.press(c);
      case 'scroll': return this.scroll(c);
      case 'screenshot': return this.picture(c);
      case 'zoom': if (!c.input.region) throw new Error('region is required for zoom.'); return this.picture(c, c.input.region);
      case 'wait': {
        const tab = await this.sessions.tab(c.session, c.input.tabId);
        if (c.input.duration === undefined) throw new Error('duration is required for wait.');
        await pause(c.input.duration * 1000, c.signal);
        return say(`Waited ${c.input.duration} seconds.`, this.dialogs(c.session, tab.id));
      }
      case 'hover': {
        const tab = await this.enter(c, 'move the mouse over this page'), at = await this.target(tab, c.input), before = await this.snap(c.session, tab.id), t0 = Date.now();
        const r = await this.act(c, tab, 'hover', { x: at.x, y: at.y, ref: at.ref, direct: at.direct }, at);
        return this.finish(c, tab, t0, r, [`The mouse is over ${r.what}.`], { kind: 'hover', ...at.top, before, label: `hover over ${r.what}` });
      }
      case 'scroll_to': {
        if (!c.input.ref) throw new Error('ref is required for scroll_to.');
        const tab = await this.enter(c, 'scroll this page'), frame = this.engine.frameOfRef(tab.id, c.input.ref);
        if (frame) await this.engine.place(tab.id, frame, true);
        const r = await this.engine.call(tab.id, 'scrollTo', { ref: c.input.ref }, { frame });
        await this.record(c.session, tab.id, { kind: 'scroll', label: `scroll to ${r.what}` });
        return say(`Scrolled to ${r.what}.`);
      }
      default: throw new Error(`Unknown action "${action}".`);
    }
  },

  async read_page(c) {
    const tab = await this.enter(c, 'read this page'), { filter, depth, ref_id, max_chars = 50000 } = c.input;
    const r = await this.engine.tree(tab.id, { filter, depth, ref: ref_id, max: max_chars }, pageHost(tab));
    const v = await this.engine.call(tab.id, 'state');
    return say(r.lines.length ? r.lines : filter === 'interactive' ? 'There are no links, buttons or fields on screen. Scroll, or read the page with filter "all".' : 'The page is empty.',
      r.cut && `(Cut at ${max_chars} characters. For the rest, use ref_id to read one part, filter "interactive", a smaller depth, or a larger max_chars.)`,
      r.deeper && !r.cut && '(Some parts go deeper than the depth limit. Use ref_id or a larger depth to see them.)', `Page area: ${v.width} by ${v.height}`, this.dialogs(c.session, tab.id));
  },
  async find(c) {
    const tab = await this.enter(c, 'search this page');
    const all = await this.engine.everyFrame(tab.id, 'find', { query: c.input.query }, pageHost(tab)), found = all.flatMap(r => r.found).sort((a, b) => b.score - a.score);
    if (!found.length) return say(`Nothing on the page matches "${cut(c.input.query, 200)}". Try other words, or use read_page.`);
    const total = all.reduce((n, r) => n + r.total, 0);
    return say(found.slice(0, 20).map(f => f.line), total > 20 && `(${total} matches in all. Use a more precise description to narrow them down.)`);
  },
  async get_page_text(c) {
    const tab = await this.enter(c, 'read this page'), max = c.input.max_chars || 50000;
    const parts = await this.engine.everyFrame(tab.id, 'text', {}, pageHost(tab)), now = await browser.tabs.get(tab.id);
    let text = parts.map((p, i) => (i && p.text ? `[Frame ${i}]\n${p.text}` : p.text)).filter(Boolean).join('\n\n'), short = false;
    if (text.length > max) { const end = text.lastIndexOf('\n', max); text = text.slice(0, end > max / 2 ? end : max); short = true; }
    const { title, url } = this.about(c.session, now);
    return say(`Title: ${title}`, `Address: ${cut(url, 500)}`, `Taken from: <${parts[0].from}>`, '---', text || '(no text)', short && `(Cut at ${max} characters. Use a larger max_chars for more.)`);
  },
  async form_input(c) {
    const { ref, value } = c.input, tab = await this.enter(c, 'fill in fields on this page'), frame = this.engine.frameOfRef(tab.id, ref), at = { frame, ref };
    const what = await this.approve(c, tab, at, 'fill in', { how: { typing: true, pressing: true }, detail: `Value: ${cut(String(value), 300)}` });
    const t0 = Date.now(), r = await this.act(c, tab, 'fill', { ref, value }, at);
    this.engine.state(tab.id).focus = frame;
    return this.finish(c, tab, t0, r, [r.value === null ? `Filled in ${r.what}.` : `Set ${r.what || at.name} to "${r.value ?? cut(String(value), 200)}".`, r.note], { kind: 'type', label: `fill in ${what.secret ? 'a private field' : at.name}` });
  },

  async file_upload(c) { return upload.call(this, c, c.input.files || []); },
  async upload_image(c) {
    const image = c.session.images.get(c.input.imageId);
    if (!image) throw new Error(`There is no picture ${c.input.imageId}. ${c.session.images.size ? `Pictures kept: ${[...c.session.images.keys()].join(', ')}.` : 'Take a screenshot first.'}`);
    if (!c.input.ref === !c.input.coordinate) throw new Error('Give either ref or coordinate.');
    const ext = image.mimeType === 'image/png' ? 'png' : 'jpg';
    return upload.call(this, c, [{ name: c.input.filename || `image.${ext}`, type: image.mimeType, data: image.data }]);
  },

  async read_console_messages(c) {
    const tab = await this.enter(c, 'read this page\'s console');
    await this.engine.call(tab.id, 'console').catch(() => {});
    return say(await this.logs.readConsole(tab.id, c.input));
  },
  async read_network_requests(c) { const tab = await this.enter(c, 'read this page\'s network requests'); return say(this.logs.readNetwork(tab.id, c.input)); },

  async resize_window(c) {
    const tab = await this.sessions.tab(c.session, c.input.tabId), size = { width: Math.round(c.input.width), height: Math.round(c.input.height) };
    const w = await browser.windows.get(tab.windowId);
    if (w.state !== 'normal') await browser.windows.update(tab.windowId, { state: 'normal' });
    await browser.windows.update(tab.windowId, size);
    await pause(250, c.signal);
    const now = await browser.windows.get(tab.windowId), t = await browser.tabs.get(tab.id);
    return say(`The window is now ${now.width} by ${now.height}, and the page area in it ${t.width} by ${t.height}.`, (Math.abs(now.width - size.width) > 2 || Math.abs(now.height - size.height) > 2) && 'That is as close as the screen and Firefox allow.');
  },
  async gif_creator(c) {
    const { session, input } = c, r = session.recording;
    const tab = await this.enter(c, 'record this tab');
    switch (input.action) {
      case 'start_recording': session.recording = { on: true, frames: [] }; await this.record(session, tab.id, { kind: 'look', label: '' }); return say('Recording. Every step in this session\'s tabs is captured until stop_recording.');
      case 'stop_recording': if (!r?.on) throw new Error('Nothing is being recorded.'); r.on = false; return say(`Stopped, with ${r.frames.length} frames. Use export to get the GIF.`);
      case 'clear': session.recording = null; return say('The recorded frames are gone.');
      case 'export': {
        if (!r?.frames.length) throw new Error('There is nothing to export. Use start_recording first.');
        const data = await makeGif(r.frames, input.options || {}, c.signal), size = Math.round(data.length * 3 / 4 / 1024);
        const name = String(input.filename || `recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`).replace(/\.gif$/i, '') + '.gif';
        return { ...say(`Made a GIF of ${r.frames.length} frames, ${size} KB.`), file: { name, data } };
      }
      default: throw new Error(`Unknown action "${input.action}".`);
    }
  },
};

async function upload(c, files) {
  if (!files.length) throw new Error('There are no files to upload.');
  const tab = await this.enter(c, 'upload files to this page'), at = await this.target(tab, c.input);
  await this.approve(c, tab, at, 'upload to', { heavy: `upload ${files.length === 1 ? `the file "${files[0].name}"` : `${files.length} files`}`, detail: files.map(f => f.path || f.name).join('\n') });
  const t0 = Date.now(), r = await this.act(c, tab, 'upload', { ref: at.ref, x: at.x, y: at.y, files: files.map(({ name, type, data }) => ({ name, type, data })) }, at);
  return this.finish(c, tab, t0, r, [r.how === 'drop' ? `Dropped ${files.map(f => f.name).join(', ')} on ${r.what}.` : `Put ${files.map(f => f.name).join(', ')} into ${r.what || at.name}.`], { kind: 'click', ...at.top, label: 'upload' });
}
