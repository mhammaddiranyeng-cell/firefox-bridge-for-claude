// Lets Claude use the add-on's own browser tools through Anthropic's browser toolset, which is what the
// sidebar chat uses. The permission checks are the same ones Claude Code goes through: see tools.js.
const short = (s, n) => { const t = String(s || '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const rest = text => text.split('\n').slice(1).join('\n'); // the toolset says the first line itself
const on = { enabled: true };
const PRESSES = /^(left_click|right_click|middle_click|double_click|triple_click|key|type)$/;

export const driverFor = ({ BetaAbstractBrowserToolset20260801, ToolError }) => class extends BetaAbstractBrowserToolset20260801 {
  // files: the files the user attached to this chat, name -> { name, type, data }.
  constructor({ tools, sessions, session, files }) {
    super({
      configs: { file_upload: on, read_console: on, read_network: on },
      confirm: () => true, // each step below asks the user itself, through the add-on's permission check
      filePolicy: { resolveUploadPaths: (_, paths) => { paths.forEach(p => this.file(p)); return paths; }, resolveUploadDocuments: () => { throw new ToolError('Use paths with the names of files from this chat.'); }, isPathVisible: () => false },
      browserState: () => this.state(),
    });
    Object.assign(this, { tools, sessions, session, files, line: '', acceptNext: false });
    session.changes = [];
  }
  file(name) {
    if (/^screenshot(\.\w+)?$/i.test(name)) {
      const last = [...this.session.images.values()].findLast(p => !p.region);
      if (!last) throw new ToolError('There is no screenshot yet.');
      return { name: last.mimeType === 'image/png' ? 'screenshot.png' : 'screenshot.jpg', type: last.mimeType, data: last.data };
    }
    const f = this.files.get(name);
    if (!f) throw new ToolError(`There is no file called "${short(name, 200)}" in this chat. ${this.files.size ? `Files you can upload: ${[...this.files.keys()].join(', ')}.` : 'Ask the user to attach it.'}`);
    return f;
  }

  // ---------- tabs ----------
  async tabs() {
    const tabs = await this.sessions.tabs(this.session);
    if (!tabs.some(t => t.id === this.session.current)) this.session.current = tabs.at(-1)?.id ?? null;
    return tabs.slice(-100).map(t => { const { title, url } = this.tools.about(this.session, t); return { tab_id: String(t.id), title: short(title, 200), url: short(url, 1000), active: t.id === this.session.current }; });
  }
  async state() {
    const tabs = await this.tabs(), changes = this.session.changes.splice(0).filter(c => c.type !== 'tab_opened' || tabs.some(t => t.tab_id === c.tab_id));
    return { tabs, ...(changes.length ? { state_changes: changes } : {}) };
  }
  async entry(id) { return (await this.tabs()).find(t => t.tab_id === String(id)); }
  async which({ tab_id }) {
    if (tab_id === undefined || tab_id === null) {
      await this.tabs();
      if (this.session.current === null) throw new ToolError('No tab is open in this chat yet. Open one with navigate or new_tab.');
      return this.session.current;
    }
    if (!/^\d+$/.test(tab_id)) throw new ToolError(`There is no tab "${short(tab_id, 60)}".`);
    return Number(tab_id);
  }
  ref({ target }) { if (!target?.ref) throw new ToolError('Give the field as a ref from read_page or find.'); return target.ref; }

  // One step with the add-on's tools. Resolves to what they said, as one text.
  async step(name, input) {
    if (this.acceptNext && (name === 'form_input' || (name === 'computer' && PRESSES.test(input.action)))) { this.acceptNext = false; input.accept_dialogs = true; }
    let r;
    try { r = await this.tools.run(this.session, name, input); } catch (e) { throw new ToolError(e?.message || String(e)); }
    const text = r.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
    this.line = text.split('\n')[0];
    return { text, image: r.content.find(b => b.type === 'image') };
  }
  async act(action, input, more = {}) {
    const { target } = input, at = target?.type === 'ref' ? { ref: target.ref } : target ? { coordinate: [target.x, target.y] } : {};
    return (await this.step('computer', { action, tabId: await this.which(input), ...at, ...(input.modifiers ? { modifiers: input.modifiers } : {}), ...more })).text;
  }

  async navigate(_, input) {
    let id = input.tab_id || (await this.tabs()).length ? await this.which(input) : undefined;
    const reload = /^\s*reload\s*$/i.test(input.url), t0 = Date.now();
    if (reload) await this.act('key', input, { text: 'F5' });
    else await this.step('navigate', { url: input.url, ...(id === undefined ? {} : { tabId: id }) });
    if (id === undefined) id = this.session.current = (await this.sessions.tabs(this.session))[0].id;
    const { title, url } = this.tools.about(this.session, await browser.tabs.get(id)), page = this.tools.logs.pages.get(id);
    return { url: short(url, 1000), ...(title ? { title: short(title, 200) } : {}), ...(page?.at >= t0 && page.status ? { status: page.status } : {}) };
  }
  async picture(input) { const { image } = await this.step('computer', input); return { data: image.data, mediaType: image.mimeType }; }
  async screenshot(_, input) { return this.picture({ action: 'screenshot', tabId: await this.which(input) }); }
  async zoom(_, input) { return this.picture({ action: 'zoom', tabId: await this.which(input), region: input.region }); }

  left_click(_, input) { return this.act('left_click', input); }
  right_click(_, input) { return this.act('right_click', input); }
  middle_click(_, input) { return this.act('middle_click', input); }
  double_click(_, input) { return this.act('double_click', input); }
  triple_click(_, input) { return this.act('triple_click', input); }
  hover(_, input) { return this.act('hover', input); }
  mouse_move(_, input) { return this.act('hover', input); }
  left_click_drag(_, input) { return this.act('left_click_drag', input, { start_coordinate: [input.from.x, input.from.y] }); }
  scroll(_, input) { return this.act('scroll', input, { scroll_direction: input.scroll_direction, scroll_amount: Math.min(10, Math.max(1, input.scroll_amount || 3)) }); }
  scroll_to(_, input) { return this.act('scroll_to', input); }
  type_(_, input) { return this.act('type', input, { text: input.text }); }
  async key(_, input) { return rest(await this.act('key', input, { text: input.text, repeat: Math.min(100, Math.max(1, input.repeat || 1)) })); }
  async wait(_, input) { return rest(await this.act('wait', input, { duration: Math.min(30, Math.max(0, input.duration)) })); }

  async read_page(_, input) { return (await this.step('read_page', { tabId: await this.which(input), filter: input.filter || undefined, depth: input.depth || undefined, ref_id: input.ref || undefined })).text; }
  async find(_, input) { return (await this.step('find', { tabId: await this.which(input), query: input.query })).text; }
  async get_page_text(_, input) { return (await this.step('get_page_text', { tabId: await this.which(input) })).text; }
  async read_console(_, input) { return (await this.step('read_console_messages', { tabId: await this.which(input), clear: true })).text; }
  async read_network(_, input) { return (await this.step('read_network_requests', { tabId: await this.which(input), clear: true })).text; }
  async form_input(_, input) { return (await this.step('form_input', { tabId: await this.which(input), ref: this.ref(input), value: input.value })).text; }
  async file_upload(_, input) { return (await this.step('file_upload', { tabId: await this.which(input), ref: this.ref(input), files: (input.paths || []).map(p => this.file(p)) })).text; }

  async new_tab() {
    const before = new Set((await this.tabs()).map(t => t.tab_id));
    await this.step('tabs_create_mcp', {});
    const id = (await this.sessions.tabs(this.session)).map(t => t.id).find(i => !before.has(String(i)));
    this.session.current = id;
    return this.entry(id);
  }
  list_tabs() { return this.tabs(); }
  async switch_tab(_, input) {
    const id = await this.which(input);
    let tab;
    try { tab = await this.sessions.tab(this.session, id); } catch (e) { throw new ToolError(e.message); }
    this.session.current = id;
    // Show it, unless the user is busy with a tab of their own.
    const [front] = await browser.tabs.query({ windowId: tab.windowId, active: true });
    if (front?.groupId === this.session.group) await browser.tabs.update(id, { active: true });
    return this.entry(id);
  }
  async close_tab(_, input) { await this.step('tabs_close_mcp', { tabId: await this.which(input) }); }
};
