// While the user records a shortcut: notes what they click, type and choose in this page.
// What goes into password, card and code fields is left out.
(() => {
  'use strict';
  const fox = globalThis.fox;
  if (!fox || globalThis.foxRecord) return;
  globalThis.foxRecord = true;
  const known = new WeakMap(); // what was noted last for a field
  const cut = (s, n = 500) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const named = el => { const name = fox.nameOf(el); return name ? `"${cut(name, 80)}"` : `the ${fox.roleOf(el) || 'field'} without a name`; };
  const FIELD = 'input:not([type=button], [type=submit], [type=reset], [type=image]), select, textarea';
  const tell = step => browser.runtime.sendMessage({ type: 'record', step }).then(on => { if (!on) stop(); }, stop);

  function field(el) {
    if (fox.secretKind(el)) { if (!known.has(el)) { known.set(el, true); tell(`Stop and let me fill in ${named(el)} myself`); } return; }
    if (el.type === 'checkbox') return tell(`${el.checked ? 'Tick' : 'Untick'} ${named(el)}`);
    if (el.type === 'radio') return tell(`Choose ${named(el)}`);
    if (el.type === 'file') return tell(`Upload a file in ${named(el)}. Ask me for it`);
    const value = el.localName === 'select' ? [...el.selectedOptions].map(o => o.label).join(', ') : el.isContentEditable ? el.innerText : el.value;
    if (known.get(el) === value) return;
    known.set(el, value);
    tell(el.localName === 'select' ? `Choose "${cut(value)}" in ${named(el)}` : value.trim() ? `Type "${cut(value)}" in ${named(el)}` : `Empty ${named(el)}`);
  }
  const target = e => e.composedPath()[0];
  const on = {
    click(e) {
      if (!e.isTrusted || !(target(e) instanceof Element)) return;
      const el = fox.closest(target(e), x => fox.interactive(x));
      if (!el || el.isContentEditable || el.matches(FIELD) || el.closest('label')?.control?.matches(FIELD)) return; // fields are noted when they change
      tell(`Click the ${fox.roleOf(el) || 'element'} ${named(el)}`);
    },
    change(e) { if (e.isTrusted && target(e).matches?.(FIELD)) field(target(e)); },
    focusin(e) { const el = target(e); if (el.isContentEditable) known.set(el, el.innerText); },
    focusout(e) { const el = target(e); if (el.isContentEditable) field(el); },
    keydown(e) {
      const el = target(e);
      if (!e.isTrusted || e.isComposing || e.key !== 'Enter' || el.localName !== 'input' || !el.matches(FIELD)) return;
      if (el.value) field(el);
      tell('Press Enter');
    },
  };
  function stop() { for (const [type, f] of Object.entries(on)) window.removeEventListener(type, f, true); globalThis.foxRecord = false; }
  for (const [type, f] of Object.entries(on)) window.addEventListener(type, f, true);
})();
