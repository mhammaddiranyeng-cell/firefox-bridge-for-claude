// Takes commands from the add-on's background and shows the "Claude is using this tab" marker.
(() => {
  'use strict';
  const fox = globalThis.fox;
  if (!fox || fox.ready) return;
  fox.ready = true;
  const early = globalThis.foxEarly;
  const pause = ms => new Promise(r => setTimeout(r, ms));

  const READS = ['tree', 'find', 'text', 'locate', 'frameAt', 'frameOrigin', 'describe', 'unhover'];
  const ACTS = ['click', 'hover', 'drag', 'scroll', 'scrollTo', 'key', 'type', 'fill', 'upload'];

  async function run({ cmd, args = {}, prefix = '', from = 0, host, accept }) {
    fox.prefix = prefix;
    fox.startAt(from);
    if (cmd === 'state') return { url: location.href, host: location.hostname, title: document.title, ready: document.readyState, width: innerWidth, height: innerHeight, x: scrollX, y: scrollY };
    if (cmd === 'marker') return marker(args);
    if (cmd === 'veil') { if (box) box.style.setProperty('display', args.on ? 'none' : 'block', 'important'); return; }
    if (cmd === 'leave') { early.leaving = args.on; return; }
    if (cmd === 'console') return early.flush();
    if (cmd === 'mark') { args.on ? document.documentElement.setAttribute('data-fox-bridge', args.mark) : document.documentElement.removeAttribute('data-fox-bridge'); return; }
    // The page may have moved on since the user approved this site.
    if (host !== undefined && location.hostname !== host) throw new Error('The page changed to another site just now. Look at it again before going on.');
    if (READS.includes(cmd)) return fox[cmd](args);
    if (!ACTS.includes(cmd)) throw new Error('Unknown command.');
    const invalid = [], refused = e => invalid.push(e.target); // fields that keep a form from being sent
    window.addEventListener('invalid', refused, true);
    early.busy++;
    early.until = Infinity; early.accept = !!accept;
    try {
      const result = await fox[cmd](args);
      await pause(30);
      if (invalid.length) (result.notes ||= []).push(`The form was not sent. ${invalid.slice(0, 5).map(el => `${fox.nameOf(el) || el.name || el.localName}: ${el.validationMessage}`).join(' ')}`);
      return { ...result, ...early.collect() };
    } finally { window.removeEventListener('invalid', refused, true); if (!--early.busy) { early.until = Date.now() + 1500; early.accept = false; } }
  }

  browser.runtime.onMessage.addListener((m, sender) => {
    if (m?.to !== 'page' || sender.id !== browser.runtime.id) return undefined;
    return run(m).then(value => ({ value }), e => ({ error: String(e?.message || e) })).then(r => ({ ...r, last: fox.lastRef(), host: location.hostname }));
  });

  // ---------- marker ----------
  let box = null;
  const css = (el, styles) => { for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important'); return el; };
  function marker({ on, stopped, label }) {
    if (window !== window.top) return;
    if (!on) { box?.remove(); box = fox.overlay = null; return; }
    if (box) box.remove();
    box = fox.overlay = css(document.createElement('div'), { all: 'initial', position: 'fixed', inset: '0', 'z-index': '2147483647', 'pointer-events': 'none', display: 'block' });
    const root = box.attachShadow({ mode: 'closed' });
    const color = stopped ? '#8a8a8a' : '#d97757';
    root.append(css(document.createElement('div'), { position: 'absolute', inset: '0', border: `3px solid ${color}`, 'box-shadow': `inset 0 0 18px ${color}66`, 'box-sizing': 'border-box' }));
    const pill = css(document.createElement('div'), { position: 'absolute', bottom: '14px', left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: '10px', 'align-items': 'center', padding: '7px 8px 7px 14px', 'border-radius': '999px', background: '#262624', color: '#fff', font: '13px/1.4 system-ui, sans-serif', 'box-shadow': '0 2px 12px #0006', 'white-space': 'nowrap' });
    pill.append(css(Object.assign(document.createElement('span'), { textContent: stopped ? 'Claude is stopped' : label || 'Claude is using this tab' }), { color: '#fff' }));
    const button = css(Object.assign(document.createElement('button'), { textContent: stopped ? 'Resume' : 'Stop' }), { 'pointer-events': 'auto', cursor: 'pointer', border: '0', 'border-radius': '999px', padding: '4px 12px', background: stopped ? '#fff' : color, color: stopped ? '#262624' : '#fff', font: '600 13px/1.4 system-ui, sans-serif' });
    // Only a real click counts: neither the page nor Claude can press this button.
    button.addEventListener('click', e => { if (e.isTrusted) browser.runtime.sendMessage({ type: stopped ? 'resume' : 'stop' }).catch(() => {}); });
    pill.append(button);
    root.append(pill);
    (document.documentElement || document).append(box);
  }
})();
