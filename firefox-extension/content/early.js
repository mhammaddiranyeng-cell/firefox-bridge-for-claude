// Runs before the page's own scripts, only in tabs Claude uses. Keeps console messages, and answers
// dialogs and pop-ups that a step of Claude's causes, since nobody else could answer them.
// When the user is the one clicking, the page behaves as usual.
(() => {
  'use strict';
  if (globalThis.foxEarly) return;
  const page = window.wrappedJSObject;
  const early = globalThis.foxEarly = {
    until: globalThis.foxActing ? Date.now() + 10000 : 0, // Claude caused whatever happens before this time
    busy: 0,        // steps running now; their results carry the dialogs and pop-ups they caused
    accept: false,  // how to answer a dialog
    leaving: false, // leave without asking about unsaved changes
    off: false,     // not one of Claude's tabs after all
    dialogs: [], opened: [],
  };
  const acting = () => !early.off && Date.now() < early.until;
  browser.runtime.sendMessage({ type: 'early' }).then(mine => { early.off = !mine; }, () => {});

  // ---------- console ----------
  let queue = [], timer = 0;
  const flush = () => { timer = 0; const entries = queue; queue = []; return browser.runtime.sendMessage({ type: 'console', entries }).catch(() => {}); };
  const keep = (level, text) => {
    if (early.off) return;
    if (queue.length < 500) queue.push({ level, text: text.slice(0, 4000), at: Date.now(), url: location.href.slice(0, 500) });
    timer ||= setTimeout(flush, 250);
  };
  early.flush = () => { if (timer) { clearTimeout(timer); return flush(); } };

  const show = (value, depth = 0) => {
    try {
      if (typeof value === 'string') return depth ? JSON.stringify(value) : value;
      if (value === null || typeof value !== 'object') return typeof value === 'function' ? '[function]' : String(value);
      const v = value.wrappedJSObject || value;
      if (value instanceof Element) return '<' + value.localName + (value.id ? '#' + value.id : '') + '>';
      if (typeof v.stack === 'string' && typeof v.message === 'string') return `${v.name}: ${v.message}` + (depth ? '' : '\n' + v.stack);
      if (depth > 2) return Array.isArray(v) ? '[…]' : '{…}';
      if (Array.isArray(v)) return '[' + Array.from({ length: Math.min(v.length, 50) }, (_, i) => show(v[i], depth + 1)).join(', ') + (v.length > 50 ? ', …' : '') + ']';
      const keys = Object.keys(v);
      return '{' + keys.slice(0, 30).map(k => k + ': ' + show(v[k], depth + 1)).join(', ') + (keys.length > 30 ? ', …' : '') + '}';
    } catch { return '[object]'; }
  };

  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'assert', 'dir', 'table']) {
    try {
      exportFunction(function (...args) {
        try {
          if (level !== 'assert') keep(level, args.map(a => show(a)).join(' '));
          else if (!args[0]) keep('error', 'Assertion failed: ' + args.slice(1).map(a => show(a)).join(' '));
        } catch { /* never disturb the page */ }
        console[level](...args); // still shown in the page's console; the page's own function can't be called from here
      }, page.console, { defineAs: level });
    } catch { /* the page has locked its console */ }
  }
  window.addEventListener('error', e => {
    if (e.target && e.target !== window && e.target.localName) keep('error', `Could not load <${e.target.localName}> ${e.target.src || e.target.href || ''}`);
    else keep('exception', `${e.message} (${e.filename}:${e.lineno}:${e.colno})` + (e.error ? '\n' + show(e.error) : ''));
  }, true);
  window.addEventListener('unhandledrejection', e => keep('exception', 'Unhandled promise rejection: ' + show(e.reason)), true);

  // ---------- dialogs and pop-ups ----------
  const replace = (name, make) => {
    try { const original = page[name]; exportFunction(make((...args) => original.call(page, ...args)), page, { defineAs: name }); } catch { /* locked */ }
  };
  early.collect = () => { const out = { dialogs: early.dialogs.splice(0), opened: early.opened.splice(0) }; return out.dialogs.length || out.opened.length ? out : null; };
  const tell = () => setTimeout(() => { const late = early.busy ? null : early.collect(); if (late) browser.runtime.sendMessage({ type: 'late', ...late }).catch(() => {}); }, 0);
  const dialog = (kind, message) => { if (early.dialogs.length < 20) early.dialogs.push({ kind, message: String(message ?? '').slice(0, 1000), accepted: early.accept }); tell(); };
  replace('alert', original => function (message) { if (!acting()) return original(message); dialog('alert', message); });
  replace('confirm', original => function (message) { if (!acting()) return original(message); dialog('confirm', message); return early.accept; });
  replace('prompt', original => function (message, preset) { if (!acting()) return original(message, preset); dialog('prompt', message); return early.accept ? String(preset ?? '') : null; });
  replace('print', original => function () { if (!acting()) return original(); dialog('print', ''); });
  replace('open', original => function (url, name, features) {
    let target;
    try { target = new URL(String(url), document.baseURI).href; } catch { /* no usable address */ }
    if (!acting() || !url || !/^https?:/.test(target) || /^_(self|parent|top)$/i.test(String(name))) return original(url, name, features);
    // Firefox would block this pop-up, because the click behind it was not a physical one.
    if (early.opened.length < 5) early.opened.push(target);
    tell();
    const stub = cloneInto({}, page);
    for (const f of ['focus', 'blur', 'close', 'postMessage']) exportFunction(() => {}, stub, { defineAs: f });
    stub.closed = false;
    return stub;
  });
  window.addEventListener('beforeunload', e => { if (early.leaving) { page.onbeforeunload = null; e.stopImmediatePropagation(); } }, true);
})();
