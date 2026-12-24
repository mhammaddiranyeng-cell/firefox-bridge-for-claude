// Acting on the page. Add-ons can only send artificial events, and browsers leave out their own reaction
// to those (moving focus, editing text, submitting with Enter...), so that part is done here.
(() => {
  'use strict';
  const fox = globalThis.fox;
  if (!fox || fox.click) return;
  const page = window.wrappedJSObject;
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const early = () => globalThis.foxEarly || { dialogs: [], opened: [] };

  // ---------- finding what is at a point ----------
  fox.at = (x, y) => {
    const hide = fox.overlay?.style; // our own marker must not be in the way
    if (hide) hide.setProperty('visibility', 'hidden', 'important');
    let el = document.elementFromPoint(x, y);
    for (let r, inner; el && (r = fox.shadowOf(el)) && (inner = r.elementFromPoint(x, y)) && inner !== el;) el = inner;
    if (hide) hide.removeProperty('visibility');
    return el;
  };
  const scaleOf = f => { const r = f.getBoundingClientRect(); return { r, sx: f.offsetWidth ? r.width / f.offsetWidth : 1, sy: f.offsetHeight ? r.height / f.offsetHeight : 1 }; };
  const innerOrigin = f => { const { r, sx, sy } = scaleOf(f), s = getComputedStyle(f); return { x: r.left + (f.clientLeft + parseFloat(s.paddingLeft)) * sx, y: r.top + (f.clientTop + parseFloat(s.paddingTop)) * sy, sx, sy }; };
  // If the point is inside a frame, say which one and where in it.
  fox.frameAt = ({ x, y }) => {
    const el = fox.at(x, y);
    if (!el || !/^i?frame$/.test(el.localName)) return null;
    const o = innerOrigin(el);
    return { frameId: browser.runtime.getFrameId(el), x: (x - o.x) / o.sx, y: (y - o.y) / o.sy };
  };
  fox.frameOrigin = async ({ frameId, reveal }) => {
    const f = [...document.querySelectorAll('iframe, frame')].find(e => { try { return browser.runtime.getFrameId(e) === frameId; } catch { return false; } });
    if (!f) return null;
    if (reveal && !fullyVisible(f.getBoundingClientRect())) { f.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await pause(30); }
    return innerOrigin(f);
  };
  const fullyVisible = r => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;

  // Scroll an element into view and find a point on it that a click would really hit.
  fox.locate = async ({ ref }) => {
    let el = fox.byRef(ref);
    if (el.localName === 'option') el = el.closest('select') || el;
    const boxes = e => [...e.getClientRects()].filter(r => r.width > 1 && r.height > 1);
    let target = el;
    if (!boxes(el).length) { // for example a hidden checkbox drawn by its label
      target = [...(el.labels || [])].find(l => boxes(l).length) || fox.closest(el, e => boxes(e).length > 0);
      if (!target) return { x: 0, y: 0, direct: true };
    }
    const r0 = target.getBoundingClientRect();
    if (!fullyVisible(r0)) {
      target.scrollIntoView({ block: r0.height > innerHeight ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
      await pause(50);
    }
    const spots = boxes(target).slice(0, 4).flatMap(r => [[.5, .5], [.2, .5], [.8, .5], [.5, .2], [.5, .8]].map(([a, b]) => [r.left + r.width * a, r.top + r.height * b])).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    for (const [x, y] of spots) { const hit = fox.at(x, y); if (hit && (fox.contains(target, hit) || (hit.localName === 'label' && hit.control === el))) return { x, y }; }
    const [x, y] = spots[0] || [r0.left + r0.width / 2, r0.top + r0.height / 2];
    const cover = spots.length ? fox.at(x, y) : null;
    return { x, y, direct: true, covered: cover ? fox.lineOf(cover, fox.roleOf(cover), false) : undefined };
  };

  // What a step would touch, so the add-on can decide whether to ask the user first.
  fox.describe = ({ ref, x, y, focused }) => {
    const el = ref ? fox.byRef(ref) : focused ? fox.active() : fox.at(x, y);
    const host = location.hostname;
    if (!el || el === document.body || el === document.documentElement) return { empty: true, role: 'page', name: '', host };
    if (/^i?frame$/.test(el.localName) && focused) return { frameId: browser.runtime.getFrameId(el) };
    const control = fox.closest(el, e => fox.interactive(e)) || el;
    const link = fox.closest(el, 'a[href], area[href]');
    const form = el.form || el.closest?.('form') || control.form;
    const fields = form ? [...form.elements].map(e => fox.secretKind(e)).filter(Boolean) : [];
    const role = fox.roleOf(control);
    return {
      host, role: role || control.localName, name: fox.nameOf(control).slice(0, 120), secret: fox.secretKind(control),
      submits: !!form && ((control.localName === 'button' && control.type === 'submit') || (control.localName === 'input' && /^(submit|image)$/.test(control.type))),
      inForm: !!form, formHas: [...new Set(fields)], download: !!link?.hasAttribute('download'),
      href: link ? link.href.slice(0, 500) : undefined, editable: isText(control) || control.isContentEditable, clickable: fox.interactive(control),
    };
  };

  // ---------- mouse ----------
  let mouse = { x: 0, y: 0, over: null };
  const BUTTONS = [1, 4, 2];
  const send = (el, type, x, y, { button = 0, buttons = 0, detail = 0, mods = {}, related = null, bubbles = true, extra } = {}) => {
    const base = { bubbles, cancelable: bubbles, composed: true, view: window, detail, clientX: x, clientY: y, screenX: mozInnerScreenX + x, screenY: mozInnerScreenY + y, button, buttons, relatedTarget: related, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta, ...extra };
    const e = /^pointer/.test(type) || type === 'click' || type === 'contextmenu' || type === 'auxclick'
      ? new PointerEvent(type, { pointerId: 0, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: buttons ? .5 : 0, ...base })
      : new MouseEvent(type, base);
    return el.dispatchEvent(e);
  };
  const chain = el => { const out = []; for (; el; el = fox.parentOf(el)) out.push(el); return out; };
  const moveTo = (x, y, { buttons = 0, mods, target } = {}) => {
    const el = target || fox.at(x, y) || document.documentElement, old = mouse.over?.isConnected ? mouse.over : null;
    if (el !== old) {
      const now = chain(el), was = old ? chain(old) : [];
      if (old) { for (const t of ['pointerout', 'mouseout']) send(old, t, x, y, { buttons, mods, related: el }); for (const e of was) if (!now.includes(e)) for (const t of ['pointerleave', 'mouseleave']) send(e, t, x, y, { buttons, mods, related: el, bubbles: false }); }
      for (const t of ['pointerover', 'mouseover']) send(el, t, x, y, { buttons, mods, related: old });
      for (const e of now.reverse()) if (!was.includes(e)) for (const t of ['pointerenter', 'mouseenter']) send(e, t, x, y, { buttons, mods, related: old, bubbles: false });
      hoverStyles(el);
    }
    const extra = { movementX: x - mouse.x, movementY: y - mouse.y };
    send(el, 'pointermove', x, y, { buttons, mods, extra: { ...extra, button: -1 } });
    send(el, 'mousemove', x, y, { buttons, mods, extra });
    mouse = { x, y, over: el };
    return el;
  };

  // Firefox applies :hover only for the real mouse. Copy the page's :hover rules so that menus which open
  // on hover do so for Claude too.
  let hoverSheet = null, hovered = [];
  const hoverStyles = el => {
    for (const e of hovered) e.removeAttribute('data-fox-hover');
    hovered = [];
    if (!hoverSheet) {
      let css = '';
      const copy = rules => {
        for (const rule of rules) {
          if (css.length > 400000) return;
          if (rule.selectorText?.includes(':hover')) css += rule.selectorText.replaceAll(':hover', '[data-fox-hover]') + '{' + rule.style.cssText + '}\n';
          else if (rule.media && rule.cssRules && !rule.selectorText) { if (matchMedia(rule.media.mediaText).matches) copy(rule.cssRules); }
          else if (rule.cssRules && !rule.selectorText && !/keyframes/i.test(rule.constructor?.name || '')) copy(rule.cssRules);
        }
      };
      for (const sheet of document.styleSheets) { try { if (!sheet.disabled) copy(sheet.cssRules); } catch { /* another site's style sheet */ } }
      hoverSheet = document.createElement('style');
      hoverSheet.textContent = css;
    }
    if (!hoverSheet.textContent) return;
    if (!hoverSheet.isConnected) (document.head || document.documentElement).append(hoverSheet);
    for (const e of chain(el)) { e.setAttribute('data-fox-hover', ''); hovered.push(e); }
  };
  fox.unhover = () => { for (const e of hovered) e.removeAttribute('data-fox-hover'); hovered = []; hoverSheet?.remove(); hoverSheet = null; mouse.over = null; };

  // ---------- focus and text cursor ----------
  const isText = el => !!el && ((el.localName === 'input' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(el.type)) || el.localName === 'textarea');
  const editHost = el => { const e = fox.closest(el, n => n.isContentEditable); if (!e) return null; let h = e; for (let p; (p = fox.parentOf(h)) && p.isContentEditable;) h = p; return h; };
  const startValue = new WeakMap(); // to know whether a "change" event is due
  const FOCUSABLE = 'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], audio[controls], video[controls]';
  const canFocus = el => el.matches(FOCUSABLE) && !el.matches(':disabled') && !el.closest('[inert]');
  const leave = el => {
    if (!el?.isConnected || !startValue.has(el)) return;
    const before = startValue.get(el); startValue.delete(el);
    if (isText(el) && el.value !== before) el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const focusOn = el => {
    const old = fox.active();
    if (old === el) return;
    // In a window that isn't in front, Firefox moves the focus without telling the page.
    const silent = !document.hasFocus();
    leave(old);
    if (el) el.focus({ preventScroll: true }); else if (old && old !== document.body) old.blur();
    if (silent) {
      if (old && old !== document.body && old.isConnected) { old.dispatchEvent(new FocusEvent('blur', { composed: true, relatedTarget: el })); old.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: el })); }
      if (el) { el.dispatchEvent(new FocusEvent('focus', { composed: true, relatedTarget: old })); el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true, relatedTarget: old })); }
    }
    if (el && isText(el)) startValue.set(el, el.value);
  };
  const caretAt = (x, y, extend) => {
    const p = document.caretPositionFromPoint(x, y);
    if (!p?.offsetNode) return;
    const el = fox.active();
    if (isText(el) && (p.offsetNode === el || fox.contains(el, p.offsetNode))) {
      try { extend ? el.setSelectionRange(Math.min(el.selectionStart, p.offset), Math.max(el.selectionEnd, p.offset)) : el.setSelectionRange(p.offset, p.offset); } catch { /* number, email... have no cursor */ }
      return;
    }
    const s = getSelection();
    try { if (extend && s.rangeCount) s.extend(p.offsetNode, p.offset); else s.collapse(p.offsetNode, p.offset); } catch { /* inside a control such as a file field */ }
  };
  const selectAround = (x, y, clicks) => {
    const el = fox.active();
    if (isText(el)) {
      if (clicks > 2 || el.selectionStart === null) return el.select();
      const v = el.value; let a = el.selectionStart, b = a;
      while (a > 0 && /[\p{L}\p{N}_]/u.test(v[a - 1])) a--;
      while (b < v.length && /[\p{L}\p{N}_]/u.test(v[b])) b++;
      return el.setSelectionRange(a, b);
    }
    const s = getSelection(), p = document.caretPositionFromPoint(x, y);
    if (!p?.offsetNode) return;
    if (clicks > 2) { const block = fox.closest(p.offsetNode.nodeType === 1 ? p.offsetNode : p.offsetNode.parentElement, e => !/^inline/.test(getComputedStyle(e).display)); if (block) s.selectAllChildren(block); return; }
    try { s.collapse(p.offsetNode, p.offset); } catch { return; }
    s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word');
  };

  // ---------- clicking ----------
  fox.click = async ({ x, y, ref, direct, button = 0, count = 1, mods = {} }) => {
    const wanted = ref ? fox.byRef(ref) : null;
    const notes = [], result = { notes };
    const aim = () => (direct && wanted ? wanted : fox.at(x, y) || document.documentElement);
    let el = moveTo(x, y, { mods, target: direct && wanted ? wanted : undefined });
    const anchor = fox.closest(el, 'a[href], area[href]');
    const control = fox.closest(el, 'button, input, select, textarea, option, summary, label');
    if (control?.matches(':disabled')) notes.push('That control is disabled, so clicking it does nothing.');

    // A button that opens a file window: catch it, and say which field it belongs to.
    const files = e => { const t = e.composedPath()[0]; if (t?.localName === 'input' && t.type === 'file') { e.preventDefault(); result.fileField = fox.refOf(t); } };
    window.addEventListener('click', files, true);
    // Links that open a new tab: Firefox would block them, so let the add-on open the tab.
    const newTab = anchor && button !== 2 && (button === 1 || mods.ctrl || mods.meta || (anchor.target && !/^_(self|parent|top)$/i.test(anchor.target) && !document.querySelector(`iframe[name="${CSS.escape(anchor.target)}"]`)));
    const links = e => { if (newTab && !e.defaultPrevented && /^https?:/.test(anchor.href)) { e.preventDefault(); result.open = [anchor.href]; } };
    window.addEventListener(button === 1 ? 'auxclick' : 'click', links);
    try {
      for (let n = 1; n <= count; n++) {
        el = aim();
        const down = { button, buttons: BUTTONS[button], detail: n, mods }, up = { button, detail: n, mods };
        send(el, 'pointerdown', x, y, { ...down, detail: 0 });
        if (send(el, 'mousedown', x, y, down)) {
          const label = el.closest?.('label');
          const target = fox.closest(el, canFocus);
          if (n === 1 && button === 0) {
            if (target) focusOn(target); else if (!label?.control) focusOn(null);
            caretAt(x, y, mods.shift);
          } else if (button === 0) selectAround(x, y, n);
        }
        if (button === 2) send(el, 'contextmenu', x, y, { ...down, detail: 0 });
        const end = el.isConnected ? el : aim();
        send(end, 'pointerup', x, y, { ...up, detail: 0 });
        send(end, 'mouseup', x, y, up);
        if (button === 0) { send(end, 'click', x, y, up); if (n === 2) send(end, 'dblclick', x, y, up); }
        else send(end, 'auxclick', x, y, up);
        if (n < count) await pause(20);
      }
    } finally {
      await pause(0); // file windows are often opened a moment later
      window.removeEventListener('click', files, true);
      window.removeEventListener(button === 1 ? 'auxclick' : 'click', links);
    }
    const select = control?.localName === 'select' ? control : control?.localName === 'option' ? control.closest('select') : null;
    if (select) notes.push(`This is a dropdown and its list can't be opened here. Choose an option with form_input on ${fox.lineOf(select)}.`);
    if (control?.localName === 'input' && /^(date|time|datetime-local|month|week|color)$/.test(control.type)) notes.push(`Set this ${control.type} field with form_input on ${fox.refOf(control)}; its picker can't be opened here.`);
    if (result.fileField) notes.push(`This opens a file window. Use file_upload with ${result.fileField} instead.`);
    const hit = fox.closest(el, e => fox.interactive(e)) || el;
    result.what = hit === document.documentElement || hit === document.body ? 'the page' : describeShort(hit);
    return result;
  };
  const describeShort = el => { const role = fox.roleOf(el), name = fox.nameOf(el, role) || fox.textIn(el, 60); return `${role || el.localName}${name ? ` "${name.slice(0, 80)}"` : ''}`; };

  fox.hover = async ({ x, y, ref, direct, mods }) => { const el = moveTo(x, y, { mods, target: direct && ref ? fox.byRef(ref) : undefined }); await pause(60); return { what: describeShort(el), notes: [] }; };

  // ---------- dragging ----------
  // Drag data must belong to the page, or the page may not read it.
  const pageData = items => {
    const data = new page.DataTransfer();
    for (const it of items || []) if (it.file) data.items.add(new page.File(cloneInto([it.file.bytes], window), it.file.name, cloneInto({ type: it.file.type }, window))); else data.setData(it.type, it.text);
    return data;
  };
  const dragEvent = (el, type, x, y, data, mods = {}) => {
    const init = cloneInto({ bubbles: true, cancelable: type !== 'dragleave' && type !== 'dragend', composed: true, clientX: x, clientY: y, screenX: mozInnerScreenX + x, screenY: mozInnerScreenY + y, buttons: type === 'drop' || type === 'dragend' ? 0 : 1, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta }, window);
    init.dataTransfer = data;
    const e = new page.DragEvent(type, init);
    return el.wrappedJSObject.dispatchEvent(e);
  };
  fox.drag = async ({ from, to, mods = {} }) => {
    const start = moveTo(from.x, from.y, { mods }), steps = 12;
    const point = i => [from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps];
    const slider = fox.closest(start, 'input[type=range]');
    // Pages often "capture" the pointer while dragging, which fails for an artificial one.
    let holder = null;
    const proto = page.Element.prototype, real = {};
    for (const [name, fn] of [['setPointerCapture', function () { holder = this; }], ['releasePointerCapture', function () { holder = null; }], ['hasPointerCapture', function () { return holder !== null && holder === this; }]]) { real[name] = proto[name]; try { exportFunction(fn, proto, { defineAs: name }); } catch { /* locked */ } }
    try {
      send(start, 'pointerdown', from.x, from.y, { buttons: 1, mods });
      const free = send(start, 'mousedown', from.x, from.y, { buttons: 1, detail: 1, mods });
      const source = free && fox.closest(start, '[draggable="true"], a[href]:not([draggable="false"]), img:not([draggable="false"])');
      if (free && !source) { focusOn(fox.closest(start, canFocus)); caretAt(from.x, from.y, mods.shift); }
      const data = source ? pageData([]) : null;
      if (source) data.effectAllowed = 'all';
      if (source && dragEvent(source, 'dragstart', from.x, from.y, data, mods)) {
        send(start, 'pointercancel', from.x, from.y, { mods });
        let over = null, allowed = false;
        for (let i = 1; i <= steps; i++) {
          const [x, y] = point(i), el = fox.at(x, y) || document.documentElement;
          dragEvent(source, 'drag', x, y, data, mods);
          if (el !== over) { dragEvent(el, 'dragenter', x, y, data, mods); if (over?.isConnected) dragEvent(over, 'dragleave', x, y, data, mods); over = el; }
          allowed = !dragEvent(el, 'dragover', x, y, data, mods);
          await pause(16);
        }
        if (allowed) dragEvent(over, 'drop', to.x, to.y, data, mods);
        dragEvent(source.isConnected ? source : document.documentElement, 'dragend', to.x, to.y, data, mods);
        return { what: `${describeShort(source)} onto ${describeShort(over)}`, notes: allowed ? [] : ['Nothing there accepts a drop.'] };
      }
      for (let i = 1; i <= steps; i++) {
        const [x, y] = point(i);
        if (holder?.isConnected) { send(holder, 'pointermove', x, y, { buttons: 1, mods, extra: { button: -1 } }); send(holder, 'mousemove', x, y, { buttons: 1, mods }); } else moveTo(x, y, { buttons: 1, mods });
        if (free && !slider) caretAt(x, y, true);
        await pause(16);
      }
      if (slider && free) {
        const r = slider.getBoundingClientRect(), min = Number(slider.min || 0), max = Number(slider.max || 100);
        const share = Math.min(1, Math.max(0, (to.x - r.left - 8) / Math.max(1, r.width - 16)));
        setNative(slider, String(min + (getComputedStyle(slider).direction === 'rtl' ? 1 - share : share) * (max - min)));
      }
      const end = holder?.isConnected ? holder : fox.at(to.x, to.y) || document.documentElement;
      send(end, 'pointerup', to.x, to.y, { mods });
      send(end, 'mouseup', to.x, to.y, { detail: 1, mods });
      if (end === start || fox.contains(start, end)) send(start, 'click', to.x, to.y, { detail: 1, mods });
      return { what: describeShort(start), notes: slider ? [`The slider is now at ${slider.value}.`] : [] };
    } finally { for (const name in real) try { proto[name] = real[name]; } catch { /* locked */ } }
  };

  // ---------- scrolling ----------
  const scroller = (el, dx, dy) => {
    const can = e => {
      const s = getComputedStyle(e), root = e === document.scrollingElement;
      const y = dy && (root || /auto|scroll|overlay/.test(s.overflowY)) && (dy > 0 ? e.scrollTop + e.clientHeight < e.scrollHeight - 1 : e.scrollTop > 0);
      const x = dx && (root || /auto|scroll|overlay/.test(s.overflowX)) && (dx > 0 ? e.scrollLeft + e.clientWidth < e.scrollWidth - 1 : e.scrollLeft > 0);
      return x || y;
    };
    return fox.closest(el, can) || (document.scrollingElement && can(document.scrollingElement) ? document.scrollingElement : null);
  };
  const report = box => { const root = box === document.scrollingElement; return `${root ? 'The page' : describeShort(box)} is now at ${Math.round(box.scrollTop)} of ${Math.max(0, box.scrollHeight - box.clientHeight)} px down` + (box.scrollWidth > box.clientWidth + 1 ? ` and ${Math.round(box.scrollLeft)} of ${box.scrollWidth - box.clientWidth} px across.` : '.'); };
  fox.scroll = async ({ x, y, dx = 0, dy = 0 }) => {
    const el = moveTo(x, y);
    const go = el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, deltaX: dx, deltaY: dy, deltaMode: 0 }));
    if (!go) { await pause(80); return { text: 'The page handled the scroll itself.' }; }
    const box = scroller(el, dx, dy);
    if (!box) return { text: 'Nothing to scroll further in that direction.', stuck: true };
    box.scrollBy({ left: dx, top: dy, behavior: 'instant' });
    await pause(60);
    return { text: report(box) };
  };
  fox.scrollTo = async ({ ref }) => { const el = fox.byRef(ref); el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); await pause(60); return { what: describeShort(el) }; };

  // ---------- keyboard ----------
  const NAMED = { enter: 'Enter', return: 'Enter', tab: 'Tab', esc: 'Escape', escape: 'Escape', backspace: 'Backspace', delete: 'Delete', del: 'Delete', space: ' ', spacebar: ' ', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', page_up: 'PageUp', page_down: 'PageDown', insert: 'Insert', capslock: 'CapsLock', plus: '+', minus: '-', shift: 'Shift', ctrl: 'Control', control: 'Control', alt: 'Alt', option: 'Alt', cmd: 'Meta', meta: 'Meta', command: 'Meta', super: 'Meta', win: 'Meta', windows: 'Meta' };
  const CODES = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ' ': 32, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45, CapsLock: 20, Shift: 16, Control: 17, Alt: 18, Meta: 91 };
  const MARKS = { ';': ['Semicolon', 59], '=': ['Equal', 61], ',': ['Comma', 188], '-': ['Minus', 173], '.': ['Period', 190], '/': ['Slash', 191], '`': ['Backquote', 192], '[': ['BracketLeft', 219], '\\': ['Backslash', 220], ']': ['BracketRight', 221], "'": ['Quote', 222] };
  const SHIFTED = { ':': ';', '+': '=', '<': ',', '_': '-', '>': '.', '?': '/', '~': '`', '{': '[', '|': '\\', '}': ']', '"': "'", '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };
  const keyInfo = key => {
    if (key.length > 1 || key === ' ') { const f = /^F(\d+)$/.exec(key); return { key, code: key === ' ' ? 'Space' : /^(Shift|Control|Alt|Meta)$/.test(key) ? key + 'Left' : key, keyCode: f ? 111 + Number(f[1]) : CODES[key] || 0, shift: false }; }
    const base = SHIFTED[key] || key.toLowerCase(), shift = key in SHIFTED || (key !== key.toLowerCase());
    if (/^[a-z]$/.test(base)) return { key, code: 'Key' + base.toUpperCase(), keyCode: base.toUpperCase().charCodeAt(0), shift };
    if (/^\d$/.test(base)) return { key, code: 'Digit' + base, keyCode: 48 + Number(base), shift };
    const m = MARKS[base];
    return { key, code: m ? m[0] : '', keyCode: m ? m[1] : 0, shift };
  };
  const keyEvent = (el, type, info, mods, repeat) => {
    const press = type === 'keypress', code = press ? (info.key === 'Enter' ? 13 : info.key.codePointAt(0)) : 0;
    return el.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, key: info.key, code: info.code, keyCode: press ? code : info.keyCode, which: press ? code : info.keyCode, charCode: code, repeat: !!repeat, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift || info.shift, altKey: !!mods.alt, metaKey: !!mods.meta }));
  };
  const focusTarget = () => fox.active() || document.body || document.documentElement;

  const isField = el => isText(el) && !el.readOnly && !el.disabled;
  // Put text in at the cursor. The page sees normal, trusted editing events.
  const insert = text => {
    const el = focusTarget(), host = editHost(el);
    if (isField(el)) {
      if (!startValue.has(el)) startValue.set(el, el.value);
      const before = el.value;
      if (document.execCommand('insertText', false, text) && el.value !== before) return true;
      if (el.value === before) { // for example number fields, which ignore the command
        const a = el.selectionStart ?? before.length, b = el.selectionEnd ?? before.length;
        const value = before.slice(0, a) + text + before.slice(b);
        el.value = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
        return true;
      }
      return true;
    }
    if (host) {
      cursorIn(host);
      if (document.execCommand('insertText', false, text)) return true;
      if (!host.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }))) return true;
      const range = getSelection().getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      getSelection().collapse(node, text.length);
      host.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
      return true;
    }
    return false;
  };
  const cursorIn = host => { const s = getSelection(); if (!s.rangeCount || !fox.contains(host, s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)) { s.selectAllChildren(host); s.collapseToEnd(); } };
  const canEdit = () => { const el = focusTarget(); return isField(el) || !!editHost(el); };

  const submitWith = el => {
    leave(el); if (isText(el)) startValue.set(el, el.value);
    const form = el.form;
    if (!form) return;
    const button = [...form.elements].find(e => (e.localName === 'button' && e.type === 'submit') || (e.localName === 'input' && /^(submit|image)$/.test(e.type)));
    if (button) { if (!button.matches(':disabled')) { const r = button.getBoundingClientRect(); send(button, 'click', r.left + r.width / 2, r.top + r.height / 2, {}); } }
    else if ([...form.elements].filter(isText).length === 1) form.requestSubmit();
  };
  const tabStops = () => {
    const list = [];
    const walk = root => { for (const el of root.querySelectorAll('*')) { if (canFocus(el) && el.tabIndex >= 0 && el.checkVisibility({ visibilityProperty: true }) && !(el.type === 'radio' && el.name && !el.checked && el.getRootNode().querySelector(`input[type=radio][name="${CSS.escape(el.name)}"]:checked`))) list.push(el); const s = fox.shadowOf(el); if (s) walk(s); } };
    walk(document);
    return [...list.filter(e => e.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...list.filter(e => !(e.tabIndex > 0))];
  };
  const moveCaret = (el, dir, unit, extend) => {
    if (isText(el)) {
      const v = el.value; let a = el.selectionStart, b = el.selectionEnd;
      if (a === null) return false; // email and number fields keep their cursor to themselves
      const back = el.selectionDirection === 'backward'; let head = back ? a : b; const tail = back ? b : a;
      const lineStart = i => v.lastIndexOf('\n', i - 1) + 1, lineEnd = i => { const e = v.indexOf('\n', i); return e < 0 ? v.length : e; };
      if (!extend && a !== b && unit === 'character') head = dir === 'left' ? a : b;
      else if (unit === 'character') head += dir === 'left' ? -1 : 1;
      else if (unit === 'word') { if (dir === 'left') { while (head > 0 && /\s/.test(v[head - 1])) head--; while (head > 0 && /\S/.test(v[head - 1])) head--; } else { while (head < v.length && /\S/.test(v[head])) head++; while (head < v.length && /\s/.test(v[head])) head++; } }
      else if (unit === 'lineboundary') head = dir === 'left' ? lineStart(head) : lineEnd(head);
      else if (unit === 'documentboundary') head = dir === 'left' ? 0 : v.length;
      else if (unit === 'line') { const col = head - lineStart(head); if (dir === 'left') { const s = lineStart(head); head = s === 0 ? 0 : Math.min(lineStart(s - 1) + col, s - 1); } else { const e = lineEnd(head); head = e === v.length ? v.length : Math.min(e + 1 + col, lineEnd(e + 1)); } }
      head = Math.max(0, Math.min(v.length, head));
      if (extend) el.setSelectionRange(Math.min(head, tail), Math.max(head, tail), head < tail ? 'backward' : 'forward'); else el.setSelectionRange(head, head);
      return;
    }
    getSelection().modify(extend ? 'extend' : 'move', dir, unit);
  };
  const NO_CURSOR = 'The cursor can\'t be moved in this kind of field. To change its text, set the whole value with form_input.';
  const setNative = (el, value) => {
    el.value = value; // the browser's own setter, so frameworks that watch the field notice
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: String(value) }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    startValue.delete(el);
  };

  // What the browser itself does for a key, if the page did not handle it.
  const reactTo = (info, mods, ctx) => {
    const { key } = info, el = focusTarget(), edits = canEdit(), command = mods.ctrl || mods.meta;
    const role = fox.roleOf(el);
    if (command && !mods.alt) {
      const k = key.toLowerCase();
      if (k === 'a') { if (isText(el)) el.select(); else getSelection().selectAllChildren(editHost(el) || document.body); return; }
      if (k === 'c' || k === 'x') {
        const text = isText(el) ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection());
        const data = pageData([]);
        const init = cloneInto({ bubbles: true, cancelable: true, composed: true }, window); init.clipboardData = data;
        const own = !el.wrappedJSObject.dispatchEvent(new page.ClipboardEvent(k === 'c' ? 'copy' : 'cut', init));
        if (fox.secretKind(el)) { ctx.notes.push('Text in a private field can\'t be copied.'); return; }
        ctx.clipboard = own ? data.getData('text/plain') : text;
        if (k === 'x' && !own && edits) document.execCommand('delete');
        return;
      }
      if (k === 'v') {
        if (ctx.paste === undefined || ctx.paste === null) { ctx.notes.push('Nothing has been copied yet. Claude\'s clipboard is separate from the user\'s.'); return; }
        const init = cloneInto({ bubbles: true, cancelable: true, composed: true }, window); init.clipboardData = pageData([{ type: 'text/plain', text: ctx.paste }]);
        if (el.wrappedJSObject.dispatchEvent(new page.ClipboardEvent('paste', init)) && !insert(ctx.paste)) ctx.notes.push('There is no text field in focus to paste into.');
        return;
      }
      if (k === 'z') { document.execCommand(mods.shift ? 'redo' : 'undo'); return; }
      if (k === 'y') { document.execCommand('redo'); return; }
      if (edits && !isText(el) && { b: 1, i: 1, u: 1 }[k]) { document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[k]); return; }
      if (key.startsWith('Arrow') || key === 'Backspace' || key === 'Delete' || key === 'Home' || key === 'End') { /* handled below */ }
      else if (key !== 'Enter') { ctx.unhandled = true; return; }
    }
    const boundary = mods.meta || (mods.ctrl && /^(Home|End)$/.test(key));
    switch (key) {
      case 'Enter':
        if (el.localName === 'textarea' && edits) insert('\n');
        else if (isText(el)) submitWith(el);
        else if (editHost(el)) { cursorIn(editHost(el)); document.execCommand(mods.shift ? 'insertLineBreak' : 'insertParagraph') || insert('\n'); }
        else if (/^(a|button|summary)$/.test(el.localName) || (el.localName === 'input' && /^(button|submit|reset|image|file|color)$/.test(el.type))) { ctx.click = fox.refOf(el); }
        else if (el.localName === 'input' && /^(checkbox|radio)$/.test(el.type)) submitWith(el);
        return;
      case ' ':
        if (edits) insert(' ');
        else if (/^(button|summary)$/.test(el.localName) || (el.localName === 'input' && /^(button|submit|reset|checkbox|radio|file|color)$/.test(el.type))) ctx.click = fox.refOf(el);
        else if (!role || role === 'link') page_(mods.shift ? -1 : 1);
        return;
      case 'Tab': {
        const stops = tabStops(); if (!stops.length) return;
        const i = stops.indexOf(el), next = stops[(i + (mods.shift ? -1 : 1) + stops.length) % stops.length] || stops[0];
        focusOn(next); if (isText(next)) next.select?.();
        ctx.focus = fox.lineOf(next, fox.roleOf(next), false);
        return;
      }
      case 'Backspace': case 'Delete': {
        if (!edits) return;
        const back = key === 'Backspace';
        if (command || mods.alt) { const s = isText(el) ? el.selectionStart === el.selectionEnd : getSelection().isCollapsed; if (s) moveCaret(el, back ? 'left' : 'right', mods.meta ? 'lineboundary' : 'word', true); }
        const before = isText(el) ? el.value : null;
        document.execCommand(back ? 'delete' : 'forwardDelete');
        if (before && el.value === before && el.selectionStart === null) { el.value = before.slice(0, back ? -1 : undefined); el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' })); }
        return;
      }
      case 'Escape': {
        const top = [...document.querySelectorAll('dialog[open]')].filter(d => d.matches(':modal')).pop();
        if (top) { if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close(); return; }
        const pop = [...document.querySelectorAll('[popover]:popover-open')].filter(p => p.popover === 'auto').pop();
        if (pop) pop.hidePopover();
        return;
      }
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
        const dir = /Left|Up/.test(key) ? 'left' : 'right', vertical = /Up|Down/.test(key), step = dir === 'left' ? -1 : 1;
        if (el.localName === 'select' && !el.disabled) { for (let i = el.selectedIndex + step; i >= 0 && i < el.options.length; i += step) if (!el.options[i].disabled) { el.selectedIndex = i; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); break; } return; }
        if (el.localName === 'input' && /^(range|number|date|time|month|week|datetime-local)$/.test(el.type) && (vertical || el.type === 'range')) { try { (vertical ? key === 'ArrowUp' : dir === 'right') ? el.stepUp() : el.stepDown(); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } catch { /* step="any" */ } return; }
        if (el.localName === 'input' && el.type === 'radio' && el.name) { const group = [...el.getRootNode().querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)].filter(r => !r.disabled && r.form === el.form); const next = group[(group.indexOf(el) + step + group.length) % group.length]; if (next && next !== el) { focusOn(next); ctx.click = fox.refOf(next); } return; }
        if (edits) { if (moveCaret(el, dir, mods.meta ? (vertical ? 'documentboundary' : 'lineboundary') : vertical ? 'line' : mods.alt || mods.ctrl ? 'word' : 'character', mods.shift) === false) ctx.notes.push(NO_CURSOR); return; }
        const box = scroller(el, vertical ? 0 : step, vertical ? step : 0);
        if (box) box.scrollBy({ left: vertical ? 0 : step * 50, top: vertical ? step * 50 : 0, behavior: 'instant' });
        return;
      }
      case 'Home': case 'End':
        if (edits) { if (moveCaret(el, key === 'Home' ? 'left' : 'right', boundary ? 'documentboundary' : 'lineboundary', mods.shift) === false) ctx.notes.push(NO_CURSOR); }
        else { const box = scroller(el, 0, key === 'Home' ? -1 : 1); if (box) box.scrollTo({ top: key === 'Home' ? 0 : box.scrollHeight, behavior: 'instant' }); }
        return;
      case 'PageUp': case 'PageDown': page_(key === 'PageUp' ? -1 : 1); return;
      default:
        if ([...key].length === 1 && !command) { if (!insert(key)) ctx.lost = true; }
    }
  };
  const page_ = sign => { const box = scroller(focusTarget(), 0, sign); if (box) box.scrollBy({ top: sign * box.clientHeight * .9, behavior: 'instant' }); };

  const stroke = async (info, mods, ctx, repeat) => {
    const el = focusTarget();
    let go = keyEvent(el, 'keydown', info, mods, repeat);
    if (go && ([...info.key].length === 1 || info.key === 'Enter') && !(mods.ctrl || mods.meta)) go = keyEvent(focusTarget(), 'keypress', info, mods, repeat);
    if (go) reactTo(info, mods, ctx);
    keyEvent(focusTarget(), 'keyup', info, mods);
    if (ctx.click) { // Enter or Space on a button works like a click
      const target = fox.byRef(ctx.click); ctx.click = null;
      const at = await fox.locate({ ref: fox.refOf(target) });
      const files = e => { const t = e.composedPath()[0]; if (t?.localName === 'input' && t.type === 'file') { e.preventDefault(); ctx.notes.push(`This opens a file window. Use file_upload with ${fox.refOf(t)} instead.`); } };
      const links = e => { const a = fox.closest(e.composedPath()[0], 'a[href]'); if (a && !e.defaultPrevented && /^_blank$/i.test(a.target) && /^https?:/.test(a.href)) { e.preventDefault(); (ctx.open ||= []).push(a.href); } };
      window.addEventListener('click', files, true); window.addEventListener('click', links);
      try { send(target, 'click', at.x, at.y, {}); } finally { window.removeEventListener('click', files, true); window.removeEventListener('click', links); }
    }
  };
  const inFrame = () => { const el = fox.active(); return el && /^i?frame$/.test(el.localName) ? { frameId: browser.runtime.getFrameId(el) } : null; };

  fox.key = async ({ keys, repeat = 1, paste }) => {
    const inner = inFrame(); if (inner) return inner;
    const ctx = { notes: [], paste };
    for (let n = 0; n < repeat; n++) for (const combo of keys) {
      const parts = combo === '+' ? ['+'] : combo.replace(/\+\+$/, '+plus').split('+'), mods = {};
      let last = parts.pop();
      for (const p of parts) { const m = { Control: 'ctrl', Shift: 'shift', Alt: 'alt', Meta: 'meta' }[NAMED[p.toLowerCase()]]; if (!m) throw new Error(`"${combo}" is not a key combination I know.`); mods[m] = true; }
      last = NAMED[last.toLowerCase()] || (/^f\d{1,2}$/i.test(last) ? last.toUpperCase() : last);
      if ([...last].length !== 1 && !(last in CODES) && !/^F\d+$/.test(last)) throw new Error(`"${last}" is not a key I know.`);
      if (last.length === 1 && mods.shift && /[a-z]/.test(last)) last = last.toUpperCase();
      await stroke(keyInfo(last), mods, ctx, n > 0);
      if (ctx.clipboard !== undefined) ctx.paste = ctx.clipboard;
      if (keys.length * repeat > 1) await pause(4);
    }
    if (ctx.lost) ctx.notes.push('No text field is in focus, so nothing was typed. Click a field first if you meant to type.');
    return { notes: [...new Set(ctx.notes)], clipboard: ctx.clipboard, focus: ctx.focus, open: ctx.open, unhandled: ctx.unhandled };
  };

  fox.type = async ({ text }) => {
    const inner = inFrame(); if (inner) return inner;
    const el = focusTarget(), ctx = { notes: [] };
    if (isText(el) && el.readOnly) throw new Error('The field in focus is read-only.');
    const chars = [...text.replace(/\r\n?/g, '\n')];
    // Long text goes in by the line; key events for each letter would only slow the page down.
    const bulk = chars.length > 1500;
    if (bulk && canEdit()) {
      for (const [i, line] of text.replace(/\r\n?/g, '\n').split('\n').entries()) { if (i) await stroke(keyInfo('Enter'), {}, ctx); if (line) insert(line); await pause(0); }
    } else {
      for (const [i, c] of chars.entries()) {
        if (c === '\n') await stroke(keyInfo('Enter'), {}, ctx);
        else if (c === '\t') { if (!insert('\t')) ctx.lost = true; } else await stroke(keyInfo(c), {}, ctx);
        if (i % 20 === 19) await pause(0); // let the page react
      }
    }
    const now = focusTarget();
    if (ctx.lost) ctx.notes.push('No text field is in focus. The keys were sent to the page, but nothing was typed into a field. Click the field first.');
    return { notes: ctx.notes, open: ctx.open, into: ctx.lost ? null : now === document.body ? null : describeShort(now) };
  };

  // ---------- form fields ----------
  fox.fill = async ({ ref, value }) => {
    let el = fox.byRef(ref);
    if (el.localName === 'label' && el.control) el = el.control;
    if (!isText(el) && !/^(select|input)$/.test(el.localName) && !el.isContentEditable && !el.hasAttribute('role')) el = el.querySelector('input:not([type=hidden]), select, textarea, [contenteditable=""], [contenteditable="true"]') || el;
    if (el.localName === 'option') { value = el.value; el = el.closest('select') || el; }
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') throw new Error('That field is disabled.');
    if (el.readOnly && isText(el)) throw new Error('That field is read-only.');
    const role = fox.roleOf(el), said = () => ({ what: describeShort(el), value: fox.secretKind(el) ? null : el.localName === 'select' ? [...el.selectedOptions].map(o => o.text.trim()).join(', ') : 'value' in el ? String(el.value).slice(0, 200) : undefined });
    if (!fox.onScreen(el)) el.scrollIntoView({ block: 'center', behavior: 'instant' });

    if (el.localName === 'select') {
      const options = [...el.options], norm = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
      const wanted = el.multiple ? (/^\s*\[/.test(String(value)) ? JSON.parse(value) : String(value).split(/\s*,\s*/)) : [value];
      const pick = wanted.map(w => options.find(o => o.value === String(w)) || options.find(o => norm(o.text) === norm(w) || norm(o.label) === norm(w)) || (c => (c.length === 1 ? c[0] : null))(options.filter(o => norm(o.text).includes(norm(w)))));
      if (pick.includes(null) || pick.includes(undefined)) throw new Error(`There is no option "${wanted[pick.findIndex(p => !p)]}". The options are: ${options.slice(0, 100).map(o => o.text.trim()).join(' | ')}`);
      if (pick.some(o => o.disabled)) throw new Error('That option is disabled.');
      focusOn(el);
      if (el.multiple) for (const o of options) o.selected = pick.includes(o); else el.selectedIndex = pick[0].index;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      return said();
    }
    const ticks = el.localName === 'input' && /^(checkbox|radio)$/.test(el.type), looksTicked = /^(checkbox|radio|switch|menuitemcheckbox|menuitemradio)$/.test(role);
    if (ticks || looksTicked) {
      const on = () => (ticks ? el.checked : el.getAttribute('aria-checked') === 'true');
      const want = typeof value === 'boolean' ? value : /^(true|on|yes|1|checked)$/i.test(String(value)) || (ticks && el.type === 'radio' && el.value === String(value));
      if (el.type === 'radio' && !want) throw new Error('A radio button can only be turned off by choosing another one in its group.');
      if (on() !== want) { const at = await fox.locate({ ref: fox.refOf(el) }); send(el, 'click', at.x, at.y, { detail: 1 }); await pause(30); }
      if (on() !== want && ticks) { el.checked = want; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
      if (on() !== want) throw new Error('The page did not accept the change.');
      return { what: describeShort(el), value: want ? 'on' : 'off' };
    }
    if (el.localName === 'input' && el.type === 'file') throw new Error('Use file_upload for file fields.');
    if (el.localName === 'input' || el.localName === 'textarea') {
      const text = String(value), before = el.value;
      focusOn(el);
      if (isText(el) && !/^(date|time|datetime-local|month|week|number)$/.test(el.type)) {
        el.select();
        if (text ? !document.execCommand('insertText', false, text) : !document.execCommand('delete')) { /* set directly below */ }
        if (el.value !== text) setNative(el, text); else { el.dispatchEvent(new Event('change', { bubbles: true })); startValue.set(el, el.value); }
      } else setNative(el, text);
      if (text && !el.value) { setNative(el, before); throw new Error(`The field did not accept "${text}". ${{ date: 'Use the form 2026-12-31.', time: 'Use the form 14:30.', 'datetime-local': 'Use the form 2026-12-31T14:30.', month: 'Use the form 2026-12.', week: 'Use the form 2026-W52.', number: 'It takes numbers only.', color: 'Use the form #ff8800.' }[el.type] || ''}`.trim()); }
      const out = said();
      if (out.value !== null && el.value !== text) out.note = 'The page changed or shortened what was entered.';
      return out;
    }
    const host = editHost(el);
    if (host) {
      focusOn(host);
      getSelection().selectAllChildren(host);
      const lines = String(value).split('\n');
      if (!String(value)) document.execCommand('delete'); else for (const [i, line] of lines.entries()) { if (i) document.execCommand('insertParagraph'); if (line) insert(line); }
      return { what: describeShort(host), value: fox.textIn(host, 200) };
    }
    throw new Error(`That is not a form field: ${fox.lineOf(el)}`);
  };

  // ---------- uploads ----------
  fox.upload = async ({ ref, x, y, files }) => {
    let el = ref ? fox.byRef(ref) : fox.at(x, y);
    if (!el) throw new Error('There is nothing at that point.');
    const made = files.map(f => ({ name: f.name, type: f.type, bytes: Uint8Array.from(atob(f.data), c => c.charCodeAt(0)) }));
    const isFile = e => e?.localName === 'input' && e.type === 'file';
    const field = isFile(el) ? el : isFile(el.control) ? el.control : (inside => (inside.length === 1 ? inside[0] : null))([...el.querySelectorAll('input[type=file]')]);
    if (field && (ref || isFile(el))) {
      if (field.disabled) throw new Error('That file field is disabled.');
      if (made.length > 1 && !field.multiple) throw new Error('That field takes only one file.');
      const data = new DataTransfer();
      for (const f of made) data.items.add(new File([f.bytes], f.name, { type: f.type }));
      field.files = data.files;
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await pause(50);
      return { what: describeShort(field), how: 'field' };
    }
    if (ref) ({ x, y } = await fox.locate({ ref }));
    el = fox.at(x, y) || el;
    const data = pageData(made.map(file => ({ file })));
    dragEvent(el, 'dragenter', x, y, data);
    await pause(30);
    const over = fox.at(x, y) || el;
    const takes = !dragEvent(over, 'dragover', x, y, data);
    if (!takes) { dragEvent(over, 'dragleave', x, y, data); throw new Error('That part of the page does not accept files. Find the file field with find or read_page, or click the upload button to learn which field it uses.'); }
    dragEvent(over, 'drop', x, y, data);
    await pause(50);
    return { what: describeShort(over), how: 'drop' };
  };
})();
