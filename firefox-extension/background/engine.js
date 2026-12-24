// Runs commands inside web pages: puts the page scripts in, finds the right frame, follows page loads,
// and takes screenshots.
const SCRIPTS = ['early', 'read', 'input', 'page'].map(n => `/content/${n}.js`);
const LONGEST = 1568, MOST_PIXELS = 1400000; // larger pictures would only be shrunk before Claude sees them

export const pause = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) return no(new Error('Stopped.'));
  const quit = () => { clearTimeout(timer); no(new Error('Stopped.')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', quit); ok(); }, ms);
  signal?.addEventListener('abort', quit, { once: true });
});
export const frameFor = (w, h) => {
  const scale = Math.min(1, LONGEST / Math.max(w, h), Math.sqrt(MOST_PIXELS / (w * h)));
  return { scale, width: Math.round(w * scale), height: Math.round(h * scale) };
};
export class Gone extends Error {}

export class Engine {
  constructor(logs) {
    this.logs = logs;
    this.tabs = new Map();
    this.early = new Map(); // host -> { script, acting, timer }
    this.blocked = () => false; // set by main.js: whether the user has blocked a site
    logs.onFrame = (tabId, d) => {
      const s = this.state(tabId);
      if (d.type === 'main_frame') s.started = Date.now();
      this.prepare(d.url, Date.now() - s.acted < 2000);
    };
    browser.tabs.onUpdated.addListener((id, change) => {
      if (!this.tabs.has(id)) return;
      const s = this.state(id);
      if (change.status === 'loading') s.started = Date.now();
      if (change.url !== undefined) s.committed = Date.now();
      if (change.url !== undefined && change.status) s.replaced = Date.now(); // a new page, not only another place in the same one
      if (change.status === 'loading' || change.url !== undefined) s.marker = '';
    });
    browser.tabs.onRemoved.addListener(id => { this.tabs.delete(id); logs.forget(id); });
  }
  state(tabId) {
    let s = this.tabs.get(tabId);
    if (!s) this.tabs.set(tabId, s = { last: 0, frames: new Map([[0, { index: 0, parent: 0 }]]), nextFrame: 1, focus: 0, view: null, started: 0, committed: 0, replaced: 0, acted: 0, marker: '', dialogs: [] });
    return s;
  }

  // Have early.js run before the page's own scripts the next time this site loads.
  async prepare(url, acting) {
    let host;
    try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return; host = u.hostname; } catch { return; }
    let entry = this.early.get(host);
    if (!entry || (acting && !entry.acting)) {
      entry?.script.then(s => s?.unregister());
      clearTimeout(entry?.timer);
      const js = [...(acting ? ['/content/acting.js'] : []), '/content/early.js'].map(file => ({ file }));
      entry = { acting, script: browser.contentScripts.register({ matches: [`*://${host}/*`], js, runAt: 'document_start', allFrames: true, matchAboutBlank: true }).catch(() => null) };
      this.early.set(host, entry);
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { this.early.delete(host); entry.script.then(s => s?.unregister()); }, 40000);
    await entry.script;
  }

  async inject(tabId) {
    for (const file of SCRIPTS) {
      try { await browser.tabs.executeScript(tabId, { file, allFrames: true, matchAboutBlank: true, runAt: 'document_start' }); }
      catch (e) {
        const tab = await browser.tabs.get(tabId).catch(() => null);
        if (!tab) throw new Error('That tab has been closed.');
        throw new Error(`Firefox doesn't let add-ons read or control this page (${tab.url.slice(0, 200)}). It may be a PDF, an error page or one of Firefox's own pages. A screenshot may still work.`, { cause: e });
      }
    }
  }
  // Firefox can put a page to sleep in the middle of a step that opens another one. Its answer then never comes, and no error either.
  async reply(tabId, message, frameId) {
    const s = this.state(tabId), sent = Date.now();
    let timer;
    const asleep = new Promise((_, no) => { timer = setInterval(() => { if (s.replaced >= sent && Date.now() - s.replaced > 1000) no(new Gone('The page went away before it could answer.')); }, 200); });
    try { return await Promise.race([browser.tabs.sendMessage(tabId, message, { frameId }), asleep]); } finally { clearInterval(timer); }
  }
  // Run one command in one frame. Throws Gone if the page went away before it could answer.
  // host: the page must still be on this site, or it does nothing.
  async call(tabId, cmd, args = {}, { frame = 0, host, accept } = {}) {
    const s = this.state(tabId), index = s.frames.get(frame)?.index;
    if (index === undefined) throw new Error('That frame is no longer on the page. Read the page again.');
    const message = { to: 'page', cmd, args, prefix: index ? index + '_' : '', from: s.last, host, accept };
    let reply;
    for (let tries = 0; !reply; tries++) {
      try { reply = await this.reply(tabId, message, frame); }
      catch (e) {
        if (e instanceof Gone) throw e;
        if (!/Receiving end does not exist/i.test(e?.message)) throw new Gone('The page went away before it could answer.', { cause: e });
      }
      if (reply) break;
      if (tries === 1 && frame) throw new Error('That part of the page is in a frame that Firefox doesn\'t let add-ons use.');
      if (tries > 2) throw new Gone('The page is not answering. It may still be loading.');
      if (tries) await pause(100);
      await this.inject(tabId);
    }
    s.last = Math.max(s.last, reply.last || 0);
    if (frame && this.blocked(reply.host)) throw new Error(`That part of the page belongs to ${reply.host}, which the user has blocked.`);
    if (reply.error) throw new Error(reply.error);
    return reply.value;
  }

  // ---------- frames ----------
  addFrame(tabId, id, parent) {
    const s = this.state(tabId);
    if (!s.frames.has(id)) s.frames.set(id, { index: s.nextFrame++, parent });
    return id;
  }
  // "ref_12" is in the page itself, "ref_2_17" in its frame number 2.
  frameOfRef(tabId, ref) {
    const m = /^ref_(?:(\d+)_)?\d+$/.exec(String(ref).trim());
    if (!m) throw new Error(`"${ref}" is not an element reference. They look like ref_12 and come from read_page or find.`);
    if (!m[1]) return 0;
    for (const [id, f] of this.state(tabId).frames) if (f.index === Number(m[1])) return id;
    throw new Error(`${ref} is no longer on the page. Read the page again for current references.`);
  }
  async frameAt(tabId, x, y) {
    let frame = 0;
    for (let depth = 0; depth < 8; depth++) {
      const inner = await this.call(tabId, 'frameAt', { x, y }, { frame });
      if (!inner) break;
      this.addFrame(tabId, inner.frameId, frame);
      ({ x, y } = inner); frame = inner.frameId;
    }
    return { frame, x, y };
  }
  // Where a frame sits in the whole page: its corner and its scale.
  async place(tabId, frame, reveal) {
    const s = this.state(tabId), path = [];
    for (let f = frame; f; f = s.frames.get(f).parent) path.unshift(f);
    let t = { x: 0, y: 0, sx: 1, sy: 1 };
    for (const pass of reveal ? [true, false] : [false]) {
      t = { x: 0, y: 0, sx: 1, sy: 1 };
      for (const f of path) {
        const o = await this.call(tabId, 'frameOrigin', { frameId: f, reveal: pass }, { frame: s.frames.get(f).parent });
        if (!o) throw new Error('That frame is no longer on the page. Read the page again.');
        t = { x: t.x + o.x * t.sx, y: t.y + o.y * t.sy, sx: t.sx * o.sx, sy: t.sy * o.sy };
      }
    }
    return t;
  }

  // ---------- reading, frames included ----------
  async tree(tabId, { filter, depth = 15, ref, max = 50000 }, host) {
    let size = 0, cut = false, deeper = false;
    const read = async (frame, args, level) => {
      const r = await this.call(tabId, 'tree', { ...args, max: Math.max(500, max - size) }, { frame, host: frame ? undefined : host });
      cut ||= r.cut; deeper ||= r.deeper;
      size += r.lines.reduce((n, l) => n + l.length + 1, 0);
      const inner = [];
      for (const f of r.frames) {
        this.addFrame(tabId, f.frameId, frame);
        if (level > 5 || size > max) { inner.push([]); continue; }
        try { inner.push(await read(f.frameId, { filter, depth: Math.max(1, args.depth - f.level) }, level + 1)); }
        catch { inner.push(['text "(this frame can\'t be read)"']); }
      }
      for (let i = r.frames.length - 1; i >= 0; i--) r.lines.splice(r.frames[i].line, 0, ...inner[i].map(l => '  '.repeat(r.frames[i].level) + l));
      return r.lines;
    };
    const lines = await read(ref ? this.frameOfRef(tabId, ref) : 0, { filter, depth, ref }, 0);
    return { lines, cut, deeper };
  }
  async everyFrame(tabId, cmd, args, host) {
    const out = [];
    const visit = async (frame, level) => {
      let r;
      try { r = await this.call(tabId, cmd, args, { frame, host: frame ? undefined : host }); } catch (e) { if (!frame) throw e; return; }
      out.push(r);
      for (const f of r.frames) { this.addFrame(tabId, f, frame); if (level < 4 && out.length < 30) await visit(f, level + 1); }
    };
    await visit(0, 0);
    return out;
  }

  // ---------- page loads ----------
  // Start a page load and follow it. Resolves to { how: 'loaded' | 'usable' | 'slow' | 'same' | 'stuck' | 'failed' | 'download' }.
  async go(tabId, start, { ms = 30000, signal } = {}) {
    const s = this.state(tabId), t0 = Date.now();
    s.acted = t0;
    await start();
    return this.arrive(tabId, t0, { ms, signal });
  }
  async arrive(tabId, t0, { ms, signal }) {
    const s = this.state(tabId);
    let ready = 0, blank = 0;
    for (;;) {
      await pause(50, signal);
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab) return { how: 'closed' };
      const now = Date.now(), page = this.logs.pages.get(tabId), recent = page && page.at >= t0 ? page : null;
      const done = (how, more) => ({ how, url: tab.url, title: tab.title, status: recent?.status, ...more });
      if (s.committed >= t0) {
        if (recent?.error && recent.error !== 'NS_BINDING_ABORTED' && tab.status === 'complete') return done('failed', { error: recent.error, wanted: recent.url });
        if (tab.status === 'complete') {
          // Firefox reports requests a little later than changes of the tab, and some pages load without one. If add-ons
          // can't get in either, it is one of Firefox's error pages.
          if (!recent && /^https?:/.test(tab.url)) {
            blank ||= Date.now();
            const inside = await this.call(tabId, 'state').catch(() => null);
            if (Date.now() - blank < (!inside ? 1000 : s.started >= t0 ? 400 : 0)) continue; // a move within the page, or an address Firefox itself blocks, starts no load
            if (!inside) return done('failed', { error: 'it shows an error page instead', wanted: tab.url });
          }
          return done('loaded');
        }
        // Some pages never finish loading. Once the document is there, a few more seconds are enough.
        if (!ready) { const st = await this.call(tabId, 'state').catch(() => null); if (st && st.ready !== 'loading') ready = Date.now(); }
        else if (now - ready > 4000) return done('usable');
      } else if (tab.status === 'complete' && now - t0 > 400) {
        if (recent?.error && recent.error !== 'NS_BINDING_ABORTED') return done('failed', { error: recent.error, wanted: recent.url });
        if (recent && (recent.attachment || recent.ended || now - recent.at > 1500)) return done('download');
        if (!recent && now - t0 > (s.started >= t0 ? 2500 : 4000)) return done(s.started >= t0 ? 'same' : 'stuck'); // a busy computer may take a while to start
      }
      if (now - t0 > ms) return done('slow');
    }
  }
  // Before a step: a page that is just loading may not be all there yet.
  async ready(tabId, signal) {
    for (const end = Date.now() + 8000; Date.now() < end; await pause(80, signal)) {
      if ((await browser.tabs.get(tabId)).status === 'complete') return;
      const st = await this.call(tabId, 'state').catch(() => null);
      if (st && st.ready !== 'loading') return;
    }
  }
  // After a step: if it made the page go somewhere, wait for the new page.
  async after(tabId, t0, signal) {
    const s = this.state(tabId);
    await pause(70, signal);
    if (s.started < t0 && s.committed < t0) return null;
    const r = await this.arrive(tabId, t0, { ms: 15000, signal });
    return r.how === 'same' || r.how === 'stuck' ? null : r;
  }

  // ---------- screenshots ----------
  async view(tabId) {
    try { return await this.call(tabId, 'state'); }
    catch (e) { // a page add-ons can't enter; the picture itself is still allowed
      const tab = await browser.tabs.get(tabId).catch(() => { throw e; });
      return { width: tab.width, height: tab.height, x: 0, y: 0, host: new URL(tab.url).hostname, closed: true };
    }
  }
  // region is [left, top, right, bottom] in the coordinates of the full screenshot.
  async shoot(tabId, { scale = 1, region, format, host } = {}) {
    const s = this.state(tabId), v = await this.view(tabId), full = frameFor(v.width, v.height);
    if (host !== undefined && v.host !== host) throw new Error('The page changed to another site just now. Look at it again before going on.');
    const options = { format: format || (region ? 'png' : 'jpeg'), quality: 88 };
    if (region) {
      const [l, t, r, b] = [Math.min(region[0], region[2]), Math.min(region[1], region[3]), Math.max(region[0], region[2]), Math.max(region[1], region[3])].map((n, i) => Math.max(0, Math.min(n, i % 2 ? full.height : full.width)) / full.scale);
      if (r - l < 2 || b - t < 2) throw new Error('That region is empty or outside the page.');
      options.rect = { x: v.x + l, y: v.y + t, width: r - l, height: b - t };
      options.scale = Math.min(4, LONGEST / Math.max(r - l, b - t), Math.sqrt(MOST_PIXELS / ((r - l) * (b - t)))) * scale;
    } else {
      s.view = { width: v.width, height: v.height, scale: full.scale };
      options.scale = full.scale * scale;
    }
    if (!v.closed) await this.call(tabId, 'veil', { on: true });
    let url;
    try { url = await browser.tabs.captureTab(tabId, options); }
    finally { if (!v.closed) this.call(tabId, 'veil', { on: false }).catch(() => {}); }
    const after = await this.view(tabId);
    if (after.host !== v.host) throw new Error('The page changed to another site while the picture was taken. Try again.');
    return { data: url.slice(url.indexOf(',') + 1), mimeType: options.format === 'png' ? 'image/png' : 'image/jpeg', full, scale };
  }
  // From the coordinates of the latest screenshot to those of the page.
  async toPage(tabId, [x, y]) {
    const s = this.state(tabId), v = await this.call(tabId, 'state');
    const seen = s.view || { width: v.width, height: v.height, scale: frameFor(v.width, v.height).scale };
    if (Math.abs(seen.width - v.width) > 20 || Math.abs(seen.height - v.height) > 20) throw new Error('The window has changed size since the last screenshot. Take a new screenshot first.');
    const at = { x: x / seen.scale, y: y / seen.scale };
    if (at.x < 0 || at.y < 0 || at.x >= v.width || at.y >= v.height) throw new Error(`[${x}, ${y}] is outside the screenshot, which is ${Math.round(v.width * seen.scale)} by ${Math.round(v.height * seen.scale)}.`);
    return at;
  }

  // ---------- marker ----------
  async mark(tabId, mode, label) {
    const s = this.state(tabId), key = mode + label;
    if (s.marker === key) return;
    s.marker = key;
    try { await this.call(tabId, 'marker', { on: !!mode, stopped: mode === 'stopped', label }); } catch { s.marker = ''; }
  }
}
