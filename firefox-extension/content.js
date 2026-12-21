// Bundled page script: performs DOM actions requested by the background script. Runs no code from outside.
if (!window.__claudeBridge) {
  window.__claudeBridge = true;
  const REF = 'data-claude-ref';
  let n = 0;
  const refOf = el => { if (!el.hasAttribute(REF)) el.setAttribute(REF, 'ref_' + (++n)); return el.getAttribute(REF); };
  const byRef = r => { const el = document.querySelector('[' + REF + '="' + CSS.escape(r) + '"]'); if (!el) throw new Error('No element ' + r + ' (call read_page again)'); return el; };
  const visible = el => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const describe = el => { const b = el.getBoundingClientRect(); return { ref: refOf(el), tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || undefined, type: el.type || undefined, text: label(el), href: el.href || undefined, x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; };
  const INTERACTIVE = 'a,button,input,select,textarea,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[contenteditable=true],[onclick],summary';
  const target = a => a.ref ? byRef(a.ref) : a.selector ? document.querySelector(a.selector) : a.coordinate ? document.elementFromPoint(a.coordinate[0], a.coordinate[1]) : document.activeElement;

  const actions = {
    get_page_text: ({ max_chars }) => {
      const root = document.querySelector('main, article') || document.body;
      return (document.title + '\n' + location.href + '\n\n' + root.innerText).slice(0, max_chars || 50000);
    },
    read_page: () => [...document.querySelectorAll(INTERACTIVE)].filter(visible).slice(0, 400).map(describe),
    find: ({ query }) => {
      const q = query.toLowerCase();
      return [...document.querySelectorAll(INTERACTIVE + ',h1,h2,h3,label,p,span,div')]
        .filter(el => visible(el) && (label(el) + ' ' + (el.getAttribute('role') || '') + ' ' + el.tagName).toLowerCase().includes(q))
        .filter((el, _, arr) => !arr.some(o => o !== el && el.contains(o)))
        .slice(0, 20).map(describe);
    },
    click: a => {
      const el = target(a); if (!el) throw new Error('Element not found');
      el.scrollIntoView({ block: 'center' });
      const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o));
      if (el.focus) el.focus();
      el.click();
      return 'clicked ' + label(el);
    },
    type: a => {
      const el = target(a); if (!el) throw new Error('Element not found');
      el.focus();
      if (el.isContentEditable) { if (a.clear) el.textContent = ''; document.execCommand('insertText', false, a.text); }
      else {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, (a.clear ? '' : el.value) + a.text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return 'typed';
    },
    press_key: ({ key }) => {
      const el = document.activeElement || document.body;
      const o = { key, code: key, bubbles: true, cancelable: true, keyCode: { Enter: 13, Tab: 9, Escape: 27, Backspace: 8 }[key] || 0 };
      for (const t of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(t, o));
      if (key === 'Enter' && el.form) el.form.requestSubmit();
      return 'pressed ' + key;
    },
    scroll: a => {
      if (a.ref) byRef(a.ref).scrollIntoView({ block: 'center' }); else window.scrollBy(0, a.dy ?? 600);
      return { scrollY, height: document.documentElement.scrollHeight };
    },
  };

  browser.runtime.onMessage.addListener(({ action, args }) => {
    const f = actions[action];
    if (!f) return Promise.reject(new Error('Unknown page action ' + action));
    try { return Promise.resolve(f(args || {})); } catch (e) { return Promise.reject(e); }
  });
}
