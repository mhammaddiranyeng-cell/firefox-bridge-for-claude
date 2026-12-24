// The settings page, which also opens once after the add-on is installed.
import { el, fill, tool, confirmation, connectDialog, sure, MODES, Background } from './common.js';
import { editShortcut, planText, date } from './shortcuts.js';

const $ = id => document.getElementById(id), background = new Background('settings');
let state = null, ai = null, shortcuts = [], sites = { sites: {}, history: [] };
const say = (box, work) => async e => { e?.preventDefault?.(); box.className = 'faint'; box.textContent = 'One moment…'; try { box.textContent = await work() || ''; box.className = 'good'; } catch (x) { box.textContent = x.message; box.className = 'bad'; } };
const out = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const HOME = browser.runtime.getManifest().homepage_url;
// "Ctrl+Shift+Period" the way people know it: Ctrl+Shift+. or, on a Mac, ⇧⌘.
const KEYS = { MacCtrl: '⌃', Alt: '⌥', Shift: '⇧', Ctrl: '⌘', Command: '⌘' }, SIGNS = { Period: '.', Comma: ',' };
function keyNames(shortcut) {
  const parts = shortcut.split('+'), key = parts.pop(), sign = SIGNS[key] || key;
  return /mac/i.test(navigator.platform) ? Object.keys(KEYS).filter(k => parts.includes(k)).map(k => KEYS[k]).join('') + sign : [...parts, sign].join('+');
}

function welcome() {
  const box = $('welcome'), updated = location.hash === '#updated'; // from 0.2.0
  box.hidden = !updated && location.hash !== '#welcome';
  if (box.hidden) return;
  fill(box, el('h2', {}, updated ? 'Fox Bridge has changed a lot' : 'Welcome'),
    updated ? [el('p', {}, 'You can now chat with Claude in the sidebar, and Claude Code can do much more in Firefox. Claude no longer sees all your tabs, and it asks before it uses a site.'),
      el('p', {}, el('b', {}, 'About your passwords: '), 'in the version you had before, a password that Firefox had filled in by itself could be part of what Claude read from a page. If you used it on pages with saved passwords, consider changing those.'),
      el('p', {}, 'A few more things to know:')]
      : el('p', {}, 'Fox Bridge lets Claude use Firefox for you: read pages, click, type and fill in forms. Before you start, a few things to know:'),
    el('ul', {},
      el('li', {}, 'Claude works in a tab group of its own. It can\'t see your other tabs, and it asks before it uses a new site.'),
      el('li', {}, 'On sites you allow, it is signed in as you. What it does there counts.'),
      el('li', {}, 'What it reads and sees in those tabs is sent to Anthropic, through Claude Code or with your API key.'),
      el('li', {}, 'Claude can make mistakes, and pages can contain text that tries to mislead it. Keep it away from sites where a mistake would be serious, such as your bank.'),
      el('li', {}, 'Press Stop in the page, or in the sidebar, whenever you want it to stop.')),
    el('p', {}, 'To open the sidebar, press ', el('span', { id: 'keys' }, 'its keyboard shortcut'), ' or use the toolbar button. Then connect to Claude Code or add an API key below.'),
    el('div', { class: 'buttons' }, el('button', { class: 'main', onclick: () => connectDialog(background) }, 'Connect to Claude Code'), el('button', { onclick: () => $('key').scrollIntoView({ behavior: 'smooth' }) }, 'Use an API key')));
  browser.commands.getAll().then(all => { const c = all.find(x => x.name === '_execute_sidebar_action'); if (c?.shortcut) $('keys').textContent = keyNames(c.shortcut); });
}

function code() {
  const { sessions, paired, waiting, old } = state.link, port = el('input', { type: 'number', min: 1024, max: 65000, value: $('port')?.value || 18765, id: 'port', 'aria-label': 'Port' }), note = el('span', {});
  if ($('code').contains(document.activeElement)) return; // don't disturb typing
  fill($('code'), el('h2', {}, 'Claude Code'),
    el('p', { class: 'faint' }, 'Claude Code on this computer can use Firefox through a small bridge program. The two talk to each other only on this computer, encrypted, after you enter a code once.'),
    sessions.length ? el('p', {}, el('span', { class: 'good' }, '● Connected: '), sessions.map(s => s.name).join(', ')) : el('p', {}, waiting ? 'Claude Code is running but not connected yet.' : old ? 'An older version of the bridge is running. Restart Claude Code to update it.' : paired ? 'Paired. Claude Code isn\'t running right now, or doesn\'t have the bridge.' : 'Not connected yet.'),
    el('div', { class: 'buttons' }, el('button', { class: sessions.length ? '' : 'main', onclick: () => connectDialog(background) }, 'Connect to Claude Code'),
      paired && el('button', { onclick: async () => { if (await confirmation({ title: 'Disconnect Claude Code?', text: 'Claude Code can\'t use Firefox any more until you enter a new code.', yes: 'Disconnect' })) background.send('unpair'); } }, 'Disconnect')),
    el('details', {}, el('summary', { class: 'faint', style: 'margin-top: 12px; cursor: pointer' }, 'The bridge uses another port'),
      el('form', { class: 'row', onsubmit: say(note, async () => { await background.call('port', { port: port.value }); return 'Saved.'; }) }, port, el('button', {}, 'Save'), note),
      el('p', { class: 'faint' }, 'Only needed if you started the bridge with CLAUDE_FIREFOX_PORT. The usual port is 18765.')));
}

function key() {
  const field = el('input', { type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: false, 'aria-label': 'API key' }), note = el('p', { role: 'status' });
  const set = values => background.call('ai_set', values);
  const pick = (label, value, list, change) => el('label', { class: 'line' }, label, el('select', { onchange: e => change(e.target.value) }, list.map(([v, t]) => el('option', { value: v, selected: v === value }, t))));
  fill($('key'), el('h2', {}, 'Chat in the sidebar'),
    el('p', { class: 'faint' }, 'To chat in the sidebar without Claude Code you need your own Anthropic API key, from an account in the Claude Console. Anthropic charges that account for what you use. A longer task with many screenshots can cost a dollar or more, so set a spending limit there.'),
    el('p', { class: 'faint' }, 'Your Claude plan can\'t be used here directly; for that, connect Claude Code. But the Max, Ultra and Team plans come with ', out('https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers', 'monthly credit for API keys'), ', which you claim on claude.ai.'),
    ai.key ? [el('p', {}, el('span', { class: 'good' }, '● Key saved: '), el('code', {}, ai.key)), el('div', { class: 'buttons' }, el('button', { onclick: async () => { if (await confirmation({ title: 'Remove the API key?', text: 'It is deleted from this computer. To make it unusable everywhere, delete it in the Claude Console too.', yes: 'Remove' })) background.call('ai_key', { key: '' }); } }, 'Remove the key'))]
      : [el('p', {}, 'Create a key in the ', out('https://platform.claude.com/settings/keys', 'Claude Console'), ' and paste it here. It is stored in Firefox on this computer, unencrypted, and sent only to Anthropic.'),
        el('form', { class: 'row', onsubmit: say(note, async () => { await background.call('ai_key', { key: field.value }); return 'Saved. Open the sidebar to start.'; }) }, field, el('button', { class: 'main' }, 'Save')), note],
    pick('Model', ai.model, ai.models.map(m => [m.id, `${m.name} (${m.note})`]), model => set({ model })),
    pick('Effort', ai.effort, [['', 'Recommended for the model'], ['low', 'Low: quicker and cheaper'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Very high: slower, costs more']], effort => set({ effort })),
    el('label', { class: 'line' }, el('input', { type: 'checkbox', checked: ai.notify, onchange: e => set({ notify: e.target.checked }) }), 'Tell me when Claude is done or needs me while I look at something else'),
    el('p', { class: 'faint' }, 'Two things about the models: with Opus and Fable, Anthropic keeps your messages for 30 days, and accounts set to keep nothing can\'t use them. And if a model\'s safety checks decline a request, Anthropic lets another Claude model answer it; the chat then says so.'));
}

const RULES = { always: 'Always allowed', never: 'Blocked' };
function permissions() {
  const host = el('input', { placeholder: 'example.com', 'aria-label': 'Site' }), rule = el('select', { 'aria-label': 'Rule' }, Object.entries({ never: 'Block', always: 'Always allow' }).map(([v, t]) => el('option', { value: v }, t))), note = el('span', { role: 'status' });
  const set = async (h, r) => { await background.call('site', { host: h, rule: r }); await load(); };
  const known = Object.entries(sites.sites).sort((a, b) => a[0].localeCompare(b[0]));
  const WORDS = { ask: 'Claude asks when it first uses a site in a chat or session, and again before steps that look like paying, deleting, downloading or entering private data.', each: 'Claude also asks before every click and every entry.', skip: 'Claude uses any site without asking. It still asks before steps that look like paying, deleting, downloading or entering private data.' };
  fill($('sites'), el('h2', {}, 'Sites'),
    el('fieldset', {}, Object.entries(MODES).map(([value, label]) => el('label', {}, el('input', { type: 'radio', name: 'mode', value, checked: state.mode === value, onclick: async e => { if (value === state.mode) return; e.preventDefault(); if (await sure(value)) background.send('mode', { mode: value }); } }), el('span', {}, label, el('span', { class: 'faint', style: 'display: block' }, WORDS[value]))))),
    el('h3', {}, 'Sites you decided about'),
    known.length ? el('div', { class: 'list' }, known.map(([h, r]) => el('div', {}, el('span', { class: 'wide' }, h), el('span', { class: r.rule === 'never' ? 'bad' : 'good' }, RULES[r.rule]), tool('trash', `Forget ${h}`, () => set(h, null))))) : el('p', { class: 'faint' }, 'None yet.'),
    el('form', { class: 'row', onsubmit: say(note, async () => { await set(host.value, rule.value); return ''; }) }, host, rule, el('button', {}, 'Add'), note),
    el('p', { class: 'faint' }, 'Blocking a site also blocks everything under it, such as mail.example.com.'),
    el('h3', {}, 'What you answered'),
    sites.history.length ? [el('div', { class: 'list' }, sites.history.map(h => el('div', {}, el('span', { class: 'wide' }, `${h.host}: ${h.what}`, el('span', { class: 'faint' }, `${date(h.at)}, ${h.session}`)), el('span', { class: h.answer === 'no' ? 'bad' : 'good' }, { once: 'Allowed once', session: 'Allowed', always: 'Always', no: 'Declined' }[h.answer])))),
      el('button', { onclick: async () => { await background.call('clear_history'); load(); } }, 'Clear this list')] : el('p', { class: 'faint' }, 'Nothing yet.'));
}

function saved() {
  fill($('shortcuts'), el('h2', {}, 'Shortcuts'),
    el('p', { class: 'faint' }, 'Requests you make often. Type / in the message box to use one, or let it run on a schedule.'),
    shortcuts.length > 0 && el('div', { class: 'list' }, shortcuts.map(s => el('div', {},
      el('span', { class: 'wide' }, el('b', {}, '/' + s.name), el('span', { class: 'faint' }, s.prompt.length > 140 ? s.prompt.slice(0, 140) + '…' : s.prompt),
        s.plan && el('span', { class: 'faint' }, `${planText(s.plan)}. Next: ${date(s.next)}.`), s.last && el('span', { class: s.last.error ? 'bad' : 'faint' }, s.last.error ? `${date(s.last.at)}: did not run. ${s.last.error}` : `Last run: ${date(s.last.at)}.`)),
      el('button', { onclick: () => { browser.sidebarAction.open(); background.send('shortcut_run', { id: s.id }); } }, 'Run now'),
      el('button', { onclick: () => editShortcut(background, ai, s) }, 'Change'),
      tool('trash', `Delete /${s.name}`, async () => { if (await confirmation({ title: `Delete /${s.name}?`, text: 'This can\'t be undone.', yes: 'Delete' })) background.call('shortcut_delete', { id: s.id }); })))),
    el('button', { onclick: () => editShortcut(background, ai) }, 'New shortcut'));
}

function privacy() {
  const note = el('span', { role: 'status' });
  fill($('privacy'), el('h2', {}, 'Your data'),
    el('p', {}, 'Fox Bridge has no server and sends nothing to its author. What Claude reads and sees in the tabs of its group, and what you write to it, goes to Anthropic: from Claude Code under the terms of your Claude account, and from the sidebar with your API key.'),
    el('p', {}, 'Chats, settings and the API key are stored in Firefox on this computer. The 15 latest chats are kept whole, with the pictures and page text Claude used; of older ones only the visible text is kept, up to 100 chats.'),
    el('div', { class: 'row' }, el('button', { onclick: async () => { if (await confirmation({ title: 'Delete all chats?', text: 'All chats in the sidebar are removed from this computer. This can\'t be undone.', yes: 'Delete all' })) say(note, async () => { await background.call('chat_delete_all'); return 'Deleted.'; })(); } }, 'Delete all chats'), note),
    el('p', {}, out(HOME, 'Source code and help'), ' · ', out(HOME + '/blob/main/PRIVACY.md', 'Privacy policy'), ' · ', out(HOME + '/issues', 'Report a problem')));
}

async function load() { sites = await background.call('sites'); permissions(); }
let first = true;
background
  .on('state', m => { const mode = state?.mode; state = m.state; $('version').textContent = `Version ${state.version}.`; code(); if (mode !== undefined && mode !== state.mode) permissions(); })
  .on('ai', m => { ai = m.ai; key(); })
  .on('shortcuts', m => { shortcuts = m.list; saved(); })
  .on('connected', async () => {
    [ai, shortcuts] = await Promise.all([background.call('ai'), background.call('shortcuts')]);
    welcome(); key(); saved(); privacy(); await load();
    if (first && location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    first = false;
  });
addEventListener('hashchange', () => { welcome(); document.getElementById(location.hash.slice(1))?.scrollIntoView(); });
