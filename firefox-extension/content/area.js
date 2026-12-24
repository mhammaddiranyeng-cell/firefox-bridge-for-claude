// Lets the user draw a rectangle on the page. The result is a promise for it, or for null if they change their mind.
new Promise(resolve => {
  const css = (e, styles) => { for (const [k, v] of Object.entries(styles)) e.style.setProperty(k, v, 'important'); return e; };
  const box = css(document.createElement('div'), { all: 'initial', position: 'fixed', inset: '0', 'z-index': '2147483647', cursor: 'crosshair', background: '#0006', 'touch-action': 'none' });
  const frame = css(document.createElement('div'), { position: 'absolute', border: '2px solid #d97757', background: '#ffffff40', display: 'none', 'box-sizing': 'border-box' });
  const tip = css(Object.assign(document.createElement('div'), { textContent: 'Drag over what you want to show Claude. Press Esc to cancel.' }),
    { position: 'absolute', top: '16px', left: '50%', transform: 'translateX(-50%)', padding: '8px 14px', 'border-radius': '999px', background: '#262624', color: '#fff', font: '14px/1.4 system-ui, sans-serif', 'white-space': 'nowrap' });
  box.attachShadow({ mode: 'closed' }).append(frame, tip);
  let from = null;
  const rect = e => ({ left: Math.min(from.x, e.clientX), top: Math.min(from.y, e.clientY), width: Math.abs(e.clientX - from.x), height: Math.abs(e.clientY - from.y) });
  const done = r => {
    clearTimeout(timer); window.removeEventListener('keydown', key, true); box.remove();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(r))); // so that the picture doesn't show this layer
  };
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(null); } };
  const timer = setTimeout(done, 60000, null);
  box.addEventListener('pointerdown', e => { if (e.button !== 0) return done(null); from = { x: e.clientX, y: e.clientY }; box.setPointerCapture(e.pointerId); tip.remove(); });
  box.addEventListener('pointermove', e => { if (!from) return; const r = rect(e); css(frame, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); });
  box.addEventListener('pointerup', e => { if (!from) return; const r = rect(e); done(r.width < 5 || r.height < 5 ? null : { x: scrollX + r.left, y: scrollY + r.top, width: r.width, height: r.height }); });
  box.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('keydown', key, true);
  document.documentElement.append(box);
  window.focus();
});
