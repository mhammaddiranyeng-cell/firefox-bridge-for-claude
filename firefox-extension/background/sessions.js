// A session is one Claude Code window or one sidebar chat. Each has its own tab group, and can
// see and use only the tabs inside it.
const COLORS = ['orange', 'blue', 'green', 'purple', 'pink', 'cyan', 'yellow', 'red'];

export class Session {
  constructor(id, kind, name) {
    Object.assign(this, { id, kind, name, group: null, stopped: false, grants: new Set(), images: new Map(), nextImage: 1, clipboard: null, recording: null, working: 0, last: null });
    this.stop = new AbortController();
  }
}

export class Sessions {
  constructor({ onChange = () => {}, onTab = () => {} } = {}) {
    this.all = new Map();
    Object.assign(this, { onChange, onTab });
    browser.windows.onFocusChanged.addListener(async id => { const w = id > 0 && await browser.windows.get(id).catch(() => null); if (w && w.type === 'normal') this.lastWindow = id; });
  }
  add(id, kind, name) { const s = new Session(id, kind, name); this.all.set(id, s); this.onChange(); return s; }
  get(id) { return this.all.get(id); }
  end(id) { const s = this.all.get(id); if (!s) return; s.stop.abort(); this.all.delete(id); this.onChange(); return s; }
  ofGroup(group) { return group > 0 ? [...this.all.values()].find(s => s.group === group) || null : null; }
  async ofTab(tabId) { try { return this.ofGroup((await browser.tabs.get(tabId)).groupId); } catch { return null; } }

  // The user pressed Stop: end what is running and refuse more until they press Resume.
  halt(session) { session.stopped = true; session.stop.abort(); session.stop = new AbortController(); this.onChange(); }
  resume(session) { session.stopped = false; this.onChange(); }

  async tabs(session) {
    if (session.group === null) return [];
    const tabs = await browser.tabs.query({ groupId: session.group });
    if (!tabs.length) session.group = null; // the user closed the group
    for (const t of tabs) this.onTab(t.id);
    return tabs;
  }
  // The ordinary window the user looked at last, which is not always the one in front: that may be our own question.
  async window() {
    const all = (await browser.windows.getAll()).filter(x => x.type === 'normal');
    const w = all.find(x => x.focused) || all.find(x => x.id === this.lastWindow) || all.at(-1);
    return w ? w.id : (await browser.windows.create({})).id;
  }
  async addTabs(session, tabIds) {
    // Name the window. Otherwise Firefox takes the one in front, and fails if that is only just opening.
    const mine = await this.tabs(session), windowId = (mine[0] || await browser.tabs.get(tabIds[0])).windowId, createProperties = { windowId };
    if (mine.length) { await browser.tabs.group({ tabIds, groupId: session.group, createProperties }); return; }
    session.group = await browser.tabs.group({ tabIds, createProperties });
    const others = [...this.all.values()].filter(s => s !== session && s.group !== null);
    const color = COLORS.find(c => !others.some(o => o.color === c)) || COLORS[0];
    session.color = color;
    await browser.tabGroups.update(session.group, { title: others.length ? `Claude: ${session.name}`.slice(0, 40) : 'Claude', color });
    this.onChange();
  }
  async newTab(session, { url = 'about:blank', active = true, opener } = {}) {
    const mine = await this.tabs(session);
    const windowId = mine.length ? mine[0].windowId : await this.window();
    // Don't pull the user away from a tab of their own.
    const [front] = await browser.tabs.query({ windowId, active: true });
    const show = active && !session.quiet && (!mine.length || !front || front.groupId === session.group);
    const tab = await browser.tabs.create({ windowId, url, active: show, ...(opener ? { openerTabId: opener } : {}) });
    if (tab.groupId !== session.group || session.group === null) await this.addTabs(session, [tab.id]);
    this.onTab(tab.id);
    return browser.tabs.get(tab.id);
  }
  // The tab, if this session may use it.
  async tab(session, tabId) {
    const mine = await this.tabs(session);
    const tab = mine.find(t => t.id === tabId);
    if (tab) return tab;
    throw new Error(mine.length
      ? `Tab ${tabId} is not in this session's tab group. Tabs you can use: ${mine.map(t => t.id).join(', ')}.`
      : 'This session has no tabs yet. Call tabs_context_mcp with createIfEmpty: true first.');
  }
}
