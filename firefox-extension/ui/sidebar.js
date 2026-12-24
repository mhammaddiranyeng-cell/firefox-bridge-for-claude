// The sidebar: chat with Claude, answer its questions, and see and stop what Claude Code does in Firefox.
import { el, fill, soon, icon, tool, copyButton, command, confirmation, connectDialog, questionCard, sure, MODES, Background } from './common.js';
import { markdown } from './markdown.js';
import { editShortcut } from './shortcuts.js';

const $ = id => document.getElementById(id), log = $('log'), text = $('text');
const background = new Background('sidebar');
let windowId, state = null, ai = null, chats = [], shortcuts = [], tab = null;
let meta = null, items = [], nodes = []; // the chat on show
let files = [], share = true, chosen = null, sending = false;

const settings = part => browser.tabs.create({ url: `/ui/settings.html${part ? '#' + part : ''}` });
const codeSessions = () => state?.link.sessions || [];
const site = url => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } };
function problem(message) { $('problem').textContent = message || ''; $('problem').hidden = !message; }
const attempt = async work => { try { problem(); return await work(); } catch (e) { problem(e.message); return undefined; } };

// ---------- the conversation ----------
const RENDER = {
  user: i => el('div', { class: 'user' },
    (i.files?.length || i.tab) && el('div', { class: 'with' }, (i.files || []).map(f => (f.thumb ? el('img', { src: f.thumb, alt: f.name, title: f.name }) : el('span', { class: 'chip' }, f.name))), i.tab && el('span', { class: 'chip', title: i.tab.title }, i.tab.host)),
    i.text && el('p', {}, i.text),
    i.text && tool('save', 'Save as a shortcut', () => editShortcut(background, ai, { prompt: i.text }))),
  text: i => el('div', { class: 'answer' }, markdown(i.text), !i.live && i.text && copyButton(i.text)),
  think: i => i.text.trim() && (i.text.length < 220 ? el('p', { class: 'think' }, i.text) : el('details', { class: 'think' }, el('summary', {}, 'Thinking'), el('p', {}, i.text))),
  step: i => el('div', { class: `step ${i.state}` }, el('span', {}, i.text), i.note && el('small', {}, i.note)),
  file: i => el('div', { class: 'file' }, icon('file'), el('p', {}, el('b', {}, i.name), el('span', { class: 'faint' }, `${i.kind}, ${i.size < 1000 ? `${i.size} bytes` : i.size < 1e6 ? `${Math.round(i.size / 1000)} KB` : `${(i.size / 1e6).toFixed(1)} MB`}`)), el('button', { 'aria-label': `Save ${i.name}`, onclick: () => save(i) }, 'Save')),
  note: i => el('div', { class: 'note' + (i.bad ? ' error' : '') }, i.text, i.code && command(i.code),
    i.action === 'settings' ? el('div', { class: 'buttons' }, el('button', { onclick: () => settings('key') }, 'Open the settings'))
      : i.action === 'retry' && el('div', { class: 'buttons' }, el('button', { onclick: () => attempt(() => background.call('chat_retry', { id: meta.id, model: model() })) }, i.label || 'Try again'))),
  ask: (i, n) => el('section', { class: 'question' }, el('h2', {}, `Claude Code wants to use ${i.tool}`), i.text && el('p', {}, i.text), i.detail && el('pre', {}, i.detail),
    i.state === 'open' ? el('div', { class: 'buttons' }, [['allow', 'Allow'], ['deny', 'Don\'t allow']].map(([behavior, label]) => soon('button', { class: behavior === 'allow' ? 'main' : '', onclick: e => { if (e.isTrusted) attempt(() => background.call('code_answer', { id: meta.id, n, behavior })); } }, label)))
      : el('p', { class: 'faint' }, i.state === 'allow' ? 'You allowed this.' : 'You didn\'t allow this.')),
};
// Without its type, so that Firefox saves the file and never shows it as a page of this add-on.
function save({ name, data }) {
  const url = URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: 'application/octet-stream' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
const toEnd = () => { log.scrollTop = meta ? log.scrollHeight : 0; };
// Keep the end in view when a question or a longer message takes some of the room.
let following = true;
log.addEventListener('scroll', () => { following = atEnd(); });
new ResizeObserver(() => { if (following && meta) toEnd(); }).observe(log);
function put(n, item) {
  items[n] = item;
  const node = RENDER[item.k]?.(item, n) || el('span', { hidden: true });
  if (nodes[n]) nodes[n].replaceWith(node); else log.insertBefore(node, $('status'));
  nodes[n] = node;
}
function status() {
  const now = $('status'), words = meta?.running ? meta.status || 'Working' : '';
  if (!words) { now?.remove(); return; }
  if (now) now.textContent = words; else log.append(el('div', { id: 'status' }, words));
}
function show(chat) {
  if (chat.meta?.id !== meta?.id) { chosen = null; share = !chat.meta; }
  meta = chat.meta;
  items = []; nodes = [];
  log.replaceChildren();
  chat.items.forEach((item, n) => put(n, item));
  status(); start(); header(); composer(); toEnd();
}
const open = id => attempt(async () => { show(await background.call('chat_open', { id })); $('chats').hidden = true; if (id === null) text.focus(); });

// What an empty chat shows: how to get going, or a few ideas.
const IDEAS = ['Summarize this page', 'Put the prices on this page into a spreadsheet', 'Help me fill in the form on this page'];
function start() {
  if (meta || !ai || !state) return;
  const ready = ai.key || codeSessions().length;
  fill(log, el('div', { class: 'start' }, ready
    ? [el('h2', {}, 'What should Claude do?'),
      el('p', { class: 'faint' }, 'Claude reads pages, clicks, types and fills in forms in the tabs of its own tab group. Drag tabs in or out of the group to change what it can use.'),
      el('div', { class: 'ideas' }, IDEAS.map(idea => el('button', { onclick: () => { text.value = idea; grow(); text.focus(); } }, idea)), shortcuts.slice(0, 5).map(s => el('button', { onclick: () => { text.value = `/${s.name} `; grow(); text.focus(); } }, `/${s.name}`))),
      el('p', { class: 'faint' }, 'Claude can make mistakes, and pages can contain text that tries to mislead it. Watch what it does on sites that matter to you.')]
    : [el('h2', {}, 'Let Claude use Firefox'),
      el('p', { class: 'faint' }, 'An unofficial community add-on, not made or endorsed by Anthropic. There are two ways to use it, and you can use both.'),
      el('div', { class: 'option' }, el('h3', {}, 'With Claude Code'), el('p', { class: 'faint' }, 'Claude Code on this computer gets tools for using Firefox. Works with your Claude plan.'), el('button', { class: 'main', onclick: () => connectDialog(background) }, 'Connect to Claude Code')),
      el('div', { class: 'option' }, el('h3', {}, 'Here in the sidebar'), el('p', { class: 'faint' }, 'Chat with Claude next to the page. Needs an Anthropic API key, which costs money for what you use.'), el('button', { class: 'main', onclick: () => settings('key') }, 'Use an API key'))]));
}

// ---------- the parts around it ----------
function header() {
  fill($('top'), tool('menu', 'Chats', () => { $('chats').hidden = !$('chats').hidden; list(); }), el('h1', { title: meta?.title || '' }, meta?.title || 'New chat'), tool('plus', 'New chat', () => open(null)), tool('settings', 'Settings', () => settings()));
}
function list() {
  if ($('chats').hidden) return;
  const day = 86400000, today = new Date().setHours(0, 0, 0, 0), groups = new Map();
  for (const c of chats) { const name = c.at >= today ? 'Today' : c.at >= today - day ? 'Yesterday' : c.at >= today - 7 * day ? 'This week' : 'Earlier'; groups.set(name, [...(groups.get(name) || []), c]); }
  const linked = codeSessions();
  fill($('chats'), 
    el('h2', {}, 'Claude Code'),
    linked.length ? linked.map(s => el('p', { style: 'margin: 4px 8px' }, el('span', { class: 'good' }, '● '), s.name)) : el('p', { class: 'faint', style: 'margin: 4px 8px 8px' }, state?.link.paired ? 'Not running, or not using Firefox.' : 'Not connected yet.'),
    el('button', { style: 'margin: 4px 8px', onclick: () => connectDialog(background) }, 'Connect to Claude Code'),
    [...groups].map(([name, some]) => [el('h2', {}, name), some.map(c => el('div', { class: 'chat' + (c.id === meta?.id ? ' now' : '') },
      el('button', { onclick: () => open(c.id) }, el('span', {}, c.running ? '● ' : '', c.title), el('span', { class: 'faint' }, `${new Date(c.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${c.kind === 'code' ? ', Claude Code' : ''}`)),
      tool('trash', `Delete "${c.title}"`, async () => { if (await confirmation({ title: 'Delete this chat?', text: `"${c.title}" is removed from this computer. This can't be undone.`, yes: 'Delete' })) attempt(async () => { await background.call('chat_delete', { id: c.id }); if (c.id === meta?.id) show({ meta: null, items: [] }); }); })))]));
}
function notices() {
  const line = (words, label, onclick, more) => el('div', { class: 'notice' }, el('span', {}, words), label && el('button', { onclick }, label), more);
  const recording = state.recording?.windowId === windowId && state.recording;
  fill($('notices'), 
    recording && line(`Recording what you click, type and choose in this window. Steps so far: ${recording.steps}. Passwords are left out.`, 'Done', recorded, el('button', { onclick: () => background.call('record_stop') }, 'Cancel')),
    ...state.offers.map(o => line(`${o.name} asks which browser it should use.`, 'Use this Firefox', () => background.send('use_me', { id: o.id }))),
    ...state.sessions.filter(s => s.kind === 'code' && (s.stopped || s.working)).map(s => (s.stopped ? line(`You stopped ${s.name}.`, 'Resume', () => background.send('resume', { session: s.id })) : line(`${s.name} is using Firefox.`, 'Stop', () => background.send('stop', { session: s.id })))),
    ...(state.link.waiting ? [line('Claude Code is running but not connected to Firefox yet.', 'Connect to Claude Code', () => connectDialog(background))] : []),
    ...(state.link.old ? [line('An older version of the bridge is running. Restart Claude Code to update it.')] : []));
}
function questions() {
  const box = $('questions'), now = new Set(state.questions.map(q => q.id));
  for (const card of [...box.children]) if (!now.has(card.dataset.id)) card.remove();
  for (const q of state.questions) {
    if ([...box.children].some(c => c.dataset.id === q.id)) continue;
    $('chats').hidden = true; // the list of chats would cover the question
    box.append(questionCard(q, answer => background.send('answer', { id: q.id, answer })));
  }
}

// Recording a shortcut. Firefox asks the user first whether this add-on may collect what they do on pages.
const record = () => attempt(async () => {
  const allowed = await browser.permissions.request({ data_collection: ['websiteActivity'] });
  text.value = ''; grow();
  if (allowed) await background.call('record');
});
const recorded = () => attempt(async () => {
  const prompt = await background.call('record_stop');
  if (prompt) editShortcut(background, ai, { prompt }); else problem('Nothing was recorded.');
});

// ---------- the message box ----------
const who = $('choices').appendChild(el('select', { 'aria-label': 'Who to ask', title: 'Who to ask', onchange: () => { chosen = who.value; if (!meta && chosen.startsWith('api:')) background.call('ai_set', { model: chosen.slice(4) }); composer(); } }));
const mode = $('choices').appendChild(el('select', { 'aria-label': 'When Claude asks you', title: 'When Claude asks you', onchange: async () => { const want = mode.value; mode.value = state.mode; if (await sure(want)) background.send('mode', { mode: want }); } }, Object.entries(MODES).map(([value, label]) => el('option', { value }, label))));
const model = () => (who.value.startsWith('api:') ? who.value.slice(4) : undefined);
const toCode = () => who.value.startsWith('code:');
const picker = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => { attach([...picker.files]); picker.value = ''; } });
const go = el('button', { class: 'main', title: 'Send', 'aria-label': 'Send' }, icon('send'));
const halt = el('button', { type: 'button', class: 'main', title: 'Stop', 'aria-label': 'Stop', onclick: () => background.send('chat_stop', { id: meta.id }) }, icon('stop'));
$('tools').append(picker, tool('clip', 'Attach files', () => picker.click()), tool('page', 'Take a picture of the page', () => snap(false)), tool('area', 'Take a picture of a part of the page', () => snap(true)), el('span', { class: 'space' }), halt, go);

function composer() {
  if (!ai || !state) return;
  const linked = codeSessions(), code = meta?.kind === 'code', api = meta?.kind === 'api';
  const option = (value, label, disabled) => el('option', { value, disabled }, label);
  fill(who,
    ...(code ? [] : [el('optgroup', { label: ai.key ? 'With your API key' : 'Needs an API key' }, ai.models.map(m => option('api:' + m.id, `${m.name} (${m.note})`, !ai.key)))]),
    ...(api || !(linked.length || code) ? [] : [el('optgroup', { label: 'On this computer' }, code ? option('code:' + meta.bridge, linked.find(s => s.id === meta.bridge)?.name || 'Claude Code (ended)') : linked.map(s => option('code:' + s.id, s.name)))]));
  const usual = code ? 'code:' + meta.bridge : api ? 'api:' + meta.model : ai.key || !linked.length ? 'api:' + ai.model : 'code:' + linked[0].id;
  who.value = chosen && [...who.options].some(o => o.value === chosen && !o.disabled) ? chosen : usual;
  mode.value = state.mode;
  mode.classList.toggle('risky', state.mode === 'skip');
  halt.hidden = !meta?.running;
  go.hidden = !!meta?.running && !text.value.trim() && !files.length;
  go.disabled = sending;
  for (const b of $('tools').querySelectorAll('.flat')) b.disabled = toCode();
  text.placeholder = meta?.running ? (toCode() ? 'Add something' : 'Add something while Claude works') : meta ? 'Reply to Claude' : 'Ask Claude to do something. Type / for shortcuts.';
  chips();
}
// The tab in front of the user, and whether this chat can use it.
function chips() {
  const session = state.sessions.find(s => s.id === (meta?.kind === 'code' ? meta.bridge : 'chat:' + meta?.id) || (toCode() && s.id === who.value.slice(5)));
  const web = tab && /^https?:/.test(tab.url), inside = web && session && session.group !== null && tab.groupId === session.group;
  const name = web ? site(tab.url) : '';
  fill($('chips'), 
    ...(!web ? [] : inside ? [el('span', { class: 'chip on', title: 'This tab is in Claude\'s tab group' }, icon('check'), name)]
      : [el('button', { type: 'button', class: 'chip ' + (share ? 'on' : 'off'), 'aria-pressed': String(share), title: share ? 'Claude gets to use this tab. Click to leave it out.' : 'Claude can\'t see this tab. Click to let it use this tab.', onclick: () => { share = !share; chips(); } }, share ? icon('check') : icon('plus'), share ? `This tab: ${name}` : `Add this tab: ${name}`)]),
    ...files.map(f => el('span', { class: 'chip', title: f.name }, f.thumb && el('img', { src: f.thumb, alt: '' }), f.name.length > 24 ? f.name.slice(0, 14) + '…' + f.name.slice(-8) : f.name, el('button', { type: 'button', class: 'flat', style: 'padding: 0', 'aria-label': `Remove ${f.name}`, onclick: () => { files = files.filter(x => x !== f); composer(); } }, icon('close')))));
}
function grow() { text.style.height = 'auto'; text.style.height = Math.min(220, text.scrollHeight + 2) + 'px'; composer(); menu(); }

const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
function drawn(picture, longest, quality) {
  const k = Math.min(1, longest / Math.max(picture.width, picture.height)), canvas = el('canvas', { width: Math.max(1, Math.round(picture.width * k)), height: Math.max(1, Math.round(picture.height * k)) }), c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
async function attach(list) {
  problem();
  for (const file of list) {
    if (files.length >= 10) { problem('You can attach up to 10 files to a message.'); break; }
    if (file.size > 20e6) { problem(`${file.name} is too big. Files can have up to 20 MB.`); continue; }
    const f = { name: file.name || 'picture.png', type: file.type, data: await base64(file) };
    const picture = /^image\//.test(file.type) && await createImageBitmap(file).catch(() => null);
    if (picture) {
      const fits = Math.max(picture.width, picture.height) <= 1900 && file.size < 3e6 && /^image\/(png|jpeg|gif|webp)$/.test(file.type);
      f.view = fits ? { type: file.type, data: f.data } : { type: 'image/jpeg', data: drawn(picture, 1568, 0.9).split(',')[1] };
      f.thumb = drawn(picture, 120, 0.8);
    } else if (file.type !== 'application/pdf') {
      try { const words = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); if (!words.includes('\0')) f.text = words.length > 200000 ? words.slice(0, 200000) + '\n(The rest of the file was left out.)' : words; } catch { /* not text: Claude can only upload it somewhere */ }
    }
    files.push(f);
  }
  composer();
}
const snap = area => attempt(async () => {
  const p = await background.call('picture', { area });
  if (p) await attach([new File([Uint8Array.from(atob(p.data), c => c.charCodeAt(0))], p.name, { type: p.type })]);
  text.focus();
});

async function send() {
  const words = text.value.trim();
  if (sending || (!words && !files.length)) return;
  if (!who.value || (!ai.key && !toCode())) { problem('Connect to Claude Code or add an API key first.'); return; }
  const s = /^\/(\S+)\s*([\s\S]*)$/.exec(words), shortcut = s && shortcuts.find(x => x.name === s[1].toLowerCase());
  const message = shortcut ? [shortcut.prompt, shortcut.url && `Start on this page: ${shortcut.url}`, s[2]].filter(Boolean).join('\n\n') : words;
  sending = true; composer();
  const sent = await attempt(() => background.call('chat_send', { id: meta?.id, text: message, files, share, model: !meta && shortcut?.model ? shortcut.model : model(), to: toCode() ? who.value.slice(5) : 'api' }));
  sending = false;
  if (sent) { text.value = ''; files = []; share = false; if (sent.id !== meta?.id) { show(await background.call('chat_open', { id: sent.id })); } }
  grow(); toEnd();
}

// "/" lists the shortcuts.
let picked = 0;
function menu() {
  const m = /^\/(\S*)$/.exec(text.value), box = $('menu');
  const some = m ? shortcuts.filter(s => s.name.includes(m[1].toLowerCase())) : [];
  box.hidden = !m;
  if (!m) return;
  picked = Math.min(picked, some.length + 1);
  const choice = (label, note, act, i) => el('button', { type: 'button', role: 'option', 'aria-selected': String(i === picked), onclick: act }, label, note && el('span', { class: 'faint' }, '  ' + note));
  fill(box, ...some.map((s, i) => choice('/' + s.name, s.prompt, () => { text.value = `/${s.name} `; grow(); text.focus(); }, i)), choice('New shortcut…', '', () => { text.value = ''; grow(); editShortcut(background, ai, { name: m[1] }); }, some.length),
    choice('Record a shortcut…', 'do it yourself once', record, some.length + 1));
}
text.addEventListener('input', () => { picked = 0; grow(); });
text.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (!$('menu').hidden) {
    const all = [...$('menu').children];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); picked = (picked + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length; menu(); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); all[picked].click(); return; }
    if (e.key === 'Escape') { $('menu').hidden = true; return; }
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
$('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
text.addEventListener('paste', e => { const some = [...e.clipboardData.files]; if (some.length && !toCode()) { e.preventDefault(); attach(some); } });
for (const [type, over] of [['dragover', true], ['dragleave', false], ['drop', false]]) $('composer').addEventListener(type, e => { if (!e.dataTransfer.types.includes('Files') || toCode()) return; e.preventDefault(); $('composer').classList.toggle('over', over); if (type === 'drop') attach([...e.dataTransfer.files]); });

// ---------- news ----------
async function front() { [tab] = await browser.tabs.query({ windowId, active: true }); if (ai && state) chips(); }
browser.tabs.onActivated.addListener(i => { if (i.windowId === windowId) front(); });
browser.tabs.onUpdated.addListener((id, change, t) => { if (t.active && t.windowId === windowId && (change.url || change.groupId !== undefined)) front(); });

async function draft() { const words = await background.call('chat_draft'); if (words) { await open(null); text.value = words; grow(); text.focus(); toEnd(); } }
background
  .on('connected', async () => {
    windowId = (await browser.windows.getCurrent()).id;
    [ai, chats, shortcuts] = await Promise.all(['ai', 'chats', 'shortcuts'].map(x => background.call(x)));
    await front();
    show(await background.call('chat_open', meta ? { id: meta.id } : { last: true }).catch(() => ({ meta: null, items: [] })));
    grow(); await draft();
  })
  .on('state', m => { state = m.state; notices(); questions(); list(); start(); composer(); })
  .on('ai', m => { ai = m.ai; start(); composer(); })
  .on('chats', m => { chats = m.list; list(); })
  .on('shortcuts', m => { shortcuts = m.list; start(); menu(); })
  .on('chat', m => { if (m.chat !== meta?.id) return; const stay = atEnd(); meta = m.meta; status(); header(); composer(); if (stay) toEnd(); })
  .on('chat_item', m => { if (m.chat !== meta?.id) return; const stay = atEnd(); put(m.n, m.item); if (stay) toEnd(); })
  .on('show_chat', m => { if (m.windowId === windowId) open(m.id); })
  .on('draft', m => { if (m.windowId === windowId) draft(); });
header();
