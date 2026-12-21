// Firefox Bridge for Claude (unofficial) – background: long-polls the local MCP bridge and executes commands.
let connected = false;

browser.runtime.onMessage.addListener(m => m === 'status' ? Promise.resolve(connected ? 'Connected ✓' : 'Not connected') : undefined);

async function loop() {
  for (;;) {
    const { port = 18765, token = '' } = await browser.storage.local.get(['port', 'token']);
    const base = `http://127.0.0.1:${port}`;
    const headers = { 'X-Claude-Token': token };
    try {
      const r = await fetch(base + '/poll', { headers });
      if (r.status === 403) throw new Error('bad token');
      connected = true;
      browser.browserAction.setBadgeText({ text: '' });
      if (r.status !== 200) continue;
      const cmd = await r.json();
      let out;
      try { out = { id: cmd.id, ok: true, result: await run(cmd.action, cmd.args || {}) }; }
      catch (e) { out = { id: cmd.id, ok: false, error: String(e && e.message || e) }; }
      await fetch(base + '/result', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(out) });
    } catch (e) {
      connected = false;
      browser.browserAction.setBadgeText({ text: 'off' });
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

async function activeTabId() {
  const [t] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!t) throw new Error('No active tab');
  return t.id;
}
const tid = async a => a.tabId ?? await activeTabId();

function waitForLoad(tabId, ms = 30000) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(t); browser.tabs.onUpdated.removeListener(l); resolve(); };
    const l = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    browser.tabs.onUpdated.addListener(l);
  });
}

// Sends an action to the bundled content script (content.js), injecting it if the tab predates install.
async function inPage(tabId, action, args) {
  try { return await browser.tabs.sendMessage(tabId, { action, args }); }
  catch (e) {
    await browser.tabs.executeScript(tabId, { file: 'content.js' });
    return browser.tabs.sendMessage(tabId, { action, args });
  }
}

const actions = {
  async tabs_list() {
    return (await browser.tabs.query({})).map(t => ({ id: t.id, windowId: t.windowId, active: t.active, title: t.title, url: t.url }));
  },
  async tab_create(a) {
    const t = await browser.tabs.create({ url: a.url || 'about:blank', active: true });
    if (a.url) await waitForLoad(t.id);
    return { id: t.id };
  },
  async tab_close(a) { await browser.tabs.remove(a.tabId); return 'closed'; },
  async tab_select(a) { const t = await browser.tabs.update(a.tabId, { active: true }); await browser.windows.update(t.windowId, { focused: true }); return 'ok'; },
  async navigate(a) {
    const id = await tid(a);
    const p = waitForLoad(id);
    if (a.url === 'back') await browser.tabs.goBack(id);
    else if (a.url === 'forward') await browser.tabs.goForward(id);
    else await browser.tabs.update(id, { url: /^[a-z]+:/i.test(a.url) ? a.url : 'https://' + a.url });
    await p;
    const t = await browser.tabs.get(id);
    return { url: t.url, title: t.title };
  },
  async get_page_text(a) {
    return inPage(await tid(a), 'get_page_text', a);
  },
  async read_page(a) {
    return inPage(await tid(a), 'read_page', a);
  },
  async find(a) {
    return inPage(await tid(a), 'find', a);
  },
  async click(a) {
    return inPage(await tid(a), 'click', a);
  },
  async type(a) {
    return inPage(await tid(a), 'type', a);
  },
  async press_key(a) {
    return inPage(await tid(a), 'press_key', a);
  },
  async scroll(a) {
    return inPage(await tid(a), 'scroll', a);
  },
  async screenshot() { return browser.tabs.captureVisibleTab(undefined, { format: 'png' }); },
};

async function run(action, args) {
  const f = actions[action];
  if (!f) throw new Error('Unknown action ' + action);
  return f(args);
}

loop();
