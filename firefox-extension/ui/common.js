// Shared by the add-on's own pages: the connection to the background, DOM helpers, dialogs and question cards.
export function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list' && k !== 'role') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  return fill(e, kids);
}
// A button that works only after a moment, so that a click or key meant for something else can't approve anything.
export const soon = (tag, props, ...kids) => { const b = el(tag, { ...props, disabled: true }, ...kids); setTimeout(() => { b.disabled = false; }, 600); return b; };
// Replace what is in a node. Lists are unpacked, and null and false left out.
export function fill(e, ...kids) { e.replaceChildren(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== '')); return e; }

const ICONS = {
  menu: 'M4 7h16M4 12h16M4 17h16', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', send: 'M12 19V6M6 11l6-6 6 6', stop: 'M8 8h8v8H8z',
  settings: 'M4 8h9M19 8h1M4 16h1M11 16h9M13 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M5 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  clip: 'M19.5 11.5l-7.8 7.8a4.6 4.6 0 0 1-6.5-6.5l8.2-8.2a3.1 3.1 0 0 1 4.4 4.4l-8 8a1.6 1.6 0 0 1-2.3-2.3l7.2-7.2',
  area: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 12h6M12 9v6', page: 'M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 10a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7', save: 'M7 4h10v16l-5-4-5 4z', copy: 'M9 9h10v11H9zM5 15V4h10', file: 'M6.5 3.5h7.5l4 4v13H6.5zM13.5 3.5V8H18M9.5 12.5h5M9.5 16h5', check: 'M5 12.5l4.5 4.5L19 7',
};
export function icon(name) {
  const make = (tag, props) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); return e; };
  const svg = make('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
  svg.append(make('path', { d: ICONS[name] }));
  return svg;
}
// A button with only an icon.
export const tool = (name, title, onclick, props = {}) => el('button', { type: 'button', class: 'flat', title, 'aria-label': title, onclick, ...props }, icon(name));
export const copyButton = text => { const b = tool('copy', 'Copy', async () => { await navigator.clipboard.writeText(text); b.replaceChildren(icon('check')); setTimeout(() => b.replaceChildren(icon('copy')), 1500); }); return b; };
export const command = text => el('div', { class: 'command' }, el('code', {}, text), copyButton(text));

// A dialog that disappears once it is closed. make(close) returns what goes in it.
export function dialog(make) {
  const box = el('dialog', {});
  fill(box, make(() => box.close()));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}
export const confirmation = ({ title, text, yes, no = 'Cancel' }) => new Promise(resolve => {
  let answer = false;
  dialog(close => [el('h2', {}, title), [text].flat().map(t => el('p', {}, t)), el('div', { class: 'buttons' }, el('button', { class: 'main', onclick: () => { answer = true; close(); } }, yes), el('button', { onclick: close }, no))])
    .addEventListener('close', () => resolve(answer));
});
// A form in a dialog. submit() does the work; what it throws is shown in the form.
export const formDialog = ({ title, body, yes, submit, more }) => dialog(close => {
  const error = el('p', { class: 'bad', role: 'alert' }), go = el('button', { class: 'main' }, yes);
  return el('form', { onsubmit: async e => {
    e.preventDefault(); error.textContent = ''; go.disabled = true;
    try { await submit(); close(); } catch (x) { error.textContent = x.message; } finally { go.disabled = false; }
  } }, el('h2', {}, title), body, error, el('div', { class: 'buttons' }, go, el('button', { type: 'button', onclick: close }, 'Cancel'), more?.(close)));
});

export const MODES = { ask: 'Ask for new sites', each: 'Ask every step', skip: 'Don\'t ask' };
// Resolves to true if the user really wants this mode.
export const sure = async mode => mode !== 'skip' || confirmation({
  title: 'Let Claude use every site without asking?', yes: 'Don\'t ask',
  text: ['Claude could then read and use any site it opens, signed in as you. It would still ask before steps that look like paying, deleting or entering private data, but it can\'t recognise all of those.',
    'Pages can contain hidden text that tries to steer Claude. Use this only for sites you trust, and keep an eye on it.'],
});

export const INSTALL = 'claude mcp add firefox -- npx -y github:mhammaddiranyeng-cell/firefox-bridge-for-claude#main';
export function connectDialog(background) {
  const code = el('input', { placeholder: 'ABCD-EFGH', autocomplete: 'off', spellcheck: false, maxLength: 12, required: true, 'aria-label': 'Code from Claude Code', class: 'code' });
  formDialog({
    title: 'Connect to Claude Code', yes: 'Connect',
    body: el('ol', {},
      el('li', {}, 'Add the bridge to Claude Code. You need Node.js 18 or later, and you do this only once:', command(INSTALL)),
      el('li', {}, 'Start Claude Code and ask it to open a page in Firefox. It answers with a code.'),
      el('li', {}, 'Enter the code here:', code)),
    submit: async () => { if (!(await background.call('pair', { code: code.value })).ok) throw new Error('That code didn\'t work. Codes are good for 10 minutes. Ask Claude Code for a new one, and make sure it is still running.'); },
  });
  code.focus();
}

export class Background {
  constructor(kind) { this.kind = kind; this.waiting = new Map(); this.listeners = new Map(); this.next = 1; this.connect(); }
  async connect() {
    this.port = browser.runtime.connect({ name: this.kind });
    this.port.onMessage.addListener(m => {
      if (m.type === 'reply') { const w = this.waiting.get(m.call); this.waiting.delete(m.call); if (w) (m.ok ? w.ok(m.result) : w.no(new Error(m.error))); return; }
      for (const f of this.listeners.get(m.type) || []) f(m);
    });
    this.port.onDisconnect.addListener(() => { for (const w of this.waiting.values()) w.no(new Error('The add-on was restarted.')); this.waiting.clear(); setTimeout(() => this.connect(), 500); });
    const w = await browser.windows.getCurrent();
    this.port.postMessage({ type: 'hello', windowId: w.id });
    for (const f of this.listeners.get('connected') || []) f();
  }
  on(type, f) { this.listeners.set(type, [...(this.listeners.get(type) || []), f]); return this; }
  send(type, data = {}) { this.port.postMessage({ ...data, type }); }
  call(type, data = {}) { return new Promise((ok, no) => { const call = this.next++; this.waiting.set(call, { ok, no }); this.port.postMessage({ ...data, type, call }); }); }
}

const LABEL = { once: 'Allow once', session: 'Allow for this session', always: 'Always allow on this site', no: 'Don\'t allow' };
export function questionCard(q, answer) {
  const site = q.kind === 'site';
  const buttons = q.choices.map((c, i) => soon('button', { class: i === 0 ? 'main' : '', onclick: e => { if (!e.isTrusted) return; for (const b of buttons) b.disabled = true; answer(c); } }, LABEL[c]));
  return el('section', { class: 'question' + (q.heavy ? ' heavy' : ''), 'data-id': q.id, role: 'alertdialog', 'aria-label': 'Claude asks for permission' },
    el('h2', {}, site ? 'Let Claude use ' : `Let Claude ${q.what}`, site ? el('b', {}, q.host) : '', '?'),
    site ? el('p', {}, 'It can then read this site the way you see it, signed in as you, and click and type there. It asks again before steps that look like paying, deleting or entering private data.')
      : el('p', {}, 'On ', el('b', {}, q.host), '.'),
    site && q.what && el('p', { class: 'faint' }, `First step: ${q.what}`),
    q.detail && el('pre', {}, q.detail),
    el('div', { class: 'buttons' }, buttons),
    el('p', { class: 'faint' }, q.kindOfSession === 'chat' ? `In the chat "${q.session}"` : `Asked by ${q.session}`));
}
