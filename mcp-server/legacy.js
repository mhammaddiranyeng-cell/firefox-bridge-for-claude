// Runs the current tools on version 0.2.0 of the add-on, which knows 13 simple commands and only the
// active tab. This keeps people working between updating the bridge and updating the add-on.
'use strict';

const text = t => ({ content: [{ type: 'text', text: t }] });
const NEWER = 'This needs version 0.3.0 or later of the Fox Bridge add-on. Ask the user to update it in Firefox: Add-ons and themes, gear menu, "Check for Updates".';

async function legacyTool(device, name, a, { timeout = 30000 } = {}) {
  const run = (action, args = {}) => device.call(action, args, { timeout });
  const use = tabId => run('tab_select', { tabId });
  // 0.2.0 reports what is typed in a password field as its text. Never pass that on.
  const list = items => items.map(i => `${i.role || i.tag} "${i.type === 'password' ? '' : String(i.text || '').slice(0, 120)}" [${i.ref}]${i.type ? ` type="${i.type}"` : ''}${i.href ? ` href="${i.href}"` : ''}`).join('\n') || 'Nothing found.';
  const tabs = async () => (await run('tabs_list')).map(t => `- tab ${t.id}${t.active ? ' (active)' : ''}: "${t.title}" ${t.url}`).join('\n');

  switch (name) {
    case 'tabs_context_mcp': return text('Tabs in Firefox:\n' + await tabs());
    case 'tabs_create_mcp': return text(`Opened tab ${(await run('tab_create', { url: 'about:blank' })).id}.`);
    case 'tabs_close_mcp': await run('tab_close', { tabId: a.tabId }); return text(`Closed tab ${a.tabId}.`);
    case 'navigate': {
      if (/^(back|forward)$/i.test(a.url)) throw new Error(NEWER);
      if (a.newTab) { const t = await run('tab_create', { url: a.url }); return text(`Opened tab ${t.id} at ${a.url}.`); }
      if (a.tabId) await use(a.tabId);
      const r = await run('navigate', { url: a.url });
      return text(`Now at ${r.url}, titled "${r.title}".` + (a.tabId ? '' : '\n\nTabs in Firefox:\n' + await tabs()));
    }
    case 'read_page': if (a.ref_id) throw new Error(NEWER); await use(a.tabId); return text(list(await run('read_page')));
    case 'find': await use(a.tabId); return text(list(await run('find', { query: a.query })));
    case 'get_page_text': await use(a.tabId); return text(String(await run('get_page_text')).slice(0, a.max_chars || 50000));
    case 'computer': break;
    default: throw new Error(NEWER);
  }
  await use(a.tabId);
  switch (a.action) {
    case 'left_click':
      if (a.modifiers) throw new Error(NEWER);
      await run('click', a.ref ? { ref: a.ref } : { coordinate: a.coordinate });
      return text('Clicked.');
    case 'type': await run('type', { text: a.text }); return text('Typed the text.');
    case 'key':
      for (let n = 0; n < (a.repeat || 1); n++) for (const key of a.text.trim().split(/\s+/)) {
        if (key.length > 1 && key.includes('+')) throw new Error(NEWER);
        await run('press_key', { key });
      }
      return text(`Pressed ${a.text}.`);
    case 'scroll': {
      if (/left|right/.test(a.scroll_direction)) throw new Error(NEWER);
      await run('scroll', { dy: (a.scroll_direction === 'up' ? -100 : 100) * (a.scroll_amount || 3) });
      return text('Scrolled.');
    }
    case 'scroll_to': await run('scroll', { ref: a.ref }); return text('Scrolled to it.');
    case 'wait': await new Promise(r => setTimeout(r, (a.duration || 1) * 1000)); return text(`Waited ${a.duration || 1} seconds.`);
    case 'screenshot': {
      const m = /^data:(image\/\w+);base64,(.*)$/s.exec(await run('screenshot'));
      if (!m) throw new Error('Firefox did not return a screenshot.');
      return { content: [{ type: 'image', mimeType: m[1], data: m[2] }] };
    }
    default: throw new Error(NEWER);
  }
}

module.exports = { legacyTool };
