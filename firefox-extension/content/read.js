// Reading the page: roles, names, the accessibility tree, finding elements, and page text.
(() => {
  'use strict';
  if (globalThis.fox) return;
  const fox = globalThis.fox = {};

  // ---------- references ----------
  // Kept in the add-on's own memory; nothing is written into the page.
  const byNumber = new Map(), numbers = new WeakMap();
  let last = 0;
  fox.prefix = '';
  // Numbers keep rising from page to page, so an old reference can never mean a new element.
  fox.startAt = n => { last = Math.max(last, n); };
  fox.lastRef = () => last;
  fox.refOf = el => {
    let n = numbers.get(el);
    if (!n) { n = ++last; numbers.set(el, n); byNumber.set(n, new WeakRef(el)); }
    return `ref_${fox.prefix}${n}`;
  };
  fox.byRef = ref => {
    const el = byNumber.get(Number(/(\d+)$/.exec(ref)?.[1]))?.deref();
    if (!el || !el.isConnected) throw new Error(`${ref} is no longer on the page. Read the page again for current references.`);
    return el;
  };

  // ---------- walking the page, shadow roots included ----------
  const CAN_HOST = /^(article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$|-/;
  const shadowOf = fox.shadowOf = el => (CAN_HOST.test(el.localName) ? el.openOrClosedShadowRoot : null);
  const kidsOf = el => {
    const root = shadowOf(el);
    if (root) return root.childNodes;
    if (el.localName === 'slot') { const given = el.assignedNodes({ flatten: true }); if (given.length) return given; }
    return el.childNodes;
  };
  fox.parentOf = el => el.assignedSlot || el.parentElement || el.getRootNode().host || null;
  fox.closest = (el, test) => { for (; el; el = fox.parentOf(el)) if (typeof test === 'string' ? el.matches(test) : test(el)) return el; return null; };
  fox.contains = (outer, el) => { for (; el; el = fox.parentOf(el)) if (el === outer) return true; return false; };

  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'link', 'meta', 'title', 'base', 'param', 'source', 'track']);
  const styleOf = el => getComputedStyle(el);
  // 0 hidden, 1 shown, 2 no box of its own but its children show (display: contents)
  const visibility = el => {
    if (SKIP.has(el.localName)) return 0;
    if (el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) {
      if (!el.checkVisibility({ opacityProperty: true, checkOpacity: true }) && !/^(input|select|textarea|label|button|a)$/.test(el.localName)) return 0;
      return 1;
    }
    const s = styleOf(el);
    if (s?.display === 'contents') return 2;
    return s && s.display !== 'none' && s.visibility !== 'visible' && el.checkVisibility() ? 2 : 0; // hidden itself, but children may opt back in
  };
  const rectOf = el => el.getBoundingClientRect();
  fox.onScreen = el => { const r = rectOf(el); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };

  // ---------- roles, names, states ----------
  const TAG_ROLE = {
    button: 'button', summary: 'button', textarea: 'textbox', option: 'option', optgroup: 'group', img: 'image', svg: 'image', canvas: 'canvas', video: 'video', audio: 'audio',
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', nav: 'navigation', main: 'main', aside: 'complementary',
    form: 'form', article: 'article', ul: 'list', ol: 'list', li: 'listitem', dl: 'list', dt: 'term', dd: 'definition', table: 'table', tr: 'row', td: 'cell', th: 'columnheader',
    dialog: 'dialog', fieldset: 'group', iframe: 'iframe', frame: 'iframe', progress: 'progressbar', meter: 'meter', details: 'group', figure: 'figure', menu: 'list', object: 'object', embed: 'object',
  };
  const INPUT_ROLE = { button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox', file: 'file field', color: 'color field', hidden: null };
  const roleOf = fox.roleOf = el => {
    const given = el.getAttribute('role')?.trim().split(/\s+/)[0].toLowerCase();
    if (given && given !== 'none' && given !== 'presentation' && given !== 'generic') return given === 'img' ? 'image' : given;
    const tag = el.localName;
    if (tag === 'input') return el.type in INPUT_ROLE ? INPUT_ROLE[el.type] : 'textbox';
    if (tag === 'a' || tag === 'area') return el.hasAttribute('href') ? 'link' : null;
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (given) return null;
    if (tag === 'header' || tag === 'footer') return el.parentElement?.closest('article, aside, main, nav, section') ? null : tag === 'header' ? 'banner' : 'contentinfo';
    if (tag === 'section') return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : null;
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return 'textbox';
    return TAG_ROLE[tag] || null;
  };
  const ACTS = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'listbox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem', 'file field', 'color field']);
  const NAMED_BY_TEXT = new Set(['button', 'link', 'heading', 'option', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'treeitem', 'columnheader', 'rowheader', 'cell', 'gridcell', 'tooltip', 'term']);
  const interactive = fox.interactive = (el, role = roleOf(el)) => {
    if (ACTS.has(role)) return true;
    if (el.localName === 'label') return !!el.control && !fox.onScreen(el.control);
    if (el.hasAttribute('onclick') || el.getAttribute('draggable') === 'true' || (el.hasAttribute('tabindex') && el.tabIndex >= 0 && el !== document.body)) return true;
    // Many pages make plain boxes clickable; the hand cursor gives them away. Count only the outermost.
    if (el === document.body || el === document.documentElement) return false;
    const parent = fox.parentOf(el);
    return styleOf(el)?.cursor === 'pointer' && !!parent && styleOf(parent)?.cursor !== 'pointer';
  };

  const squash = (s, max = 200) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
  // The text a person would see in an element, with picture descriptions, up to a limit.
  const textIn = fox.textIn = (el, max = 200, skip = null) => {
    let out = '';
    const walk = node => {
      if (out.length > max) return;
      if (node.nodeType === 3) { out += node.data; return; }
      if (node.nodeType !== 1 || node === skip || !visibility(node) || node.getAttribute('aria-hidden') === 'true') return;
      const label = node.getAttribute('aria-label');
      if (label) { out += ' ' + label + ' '; return; }
      if (node.localName === 'img') { out += ' ' + (node.alt || '') + ' '; return; }
      if (node.localName === 'svg') { out += ' ' + (node.querySelector('title')?.textContent || '') + ' '; return; }
      if (/^(input|select|textarea)$/.test(node.localName)) return;
      const block = !/^(a|abbr|b|bdi|cite|code|em|i|kbd|mark|q|s|small|span|strong|sub|sup|u|font|slot)$/.test(node.localName);
      if (block) out += ' ';
      for (const kid of kidsOf(node)) walk(kid);
      if (block) out += ' ';
    };
    for (const kid of kidsOf(el)) walk(kid);
    return squash(out, max);
  };
  const nameOf = fox.nameOf = (el, role = roleOf(el)) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const root = el.getRootNode();
      const text = by.split(/\s+/).map(id => root.getElementById?.(id)).filter(Boolean).map(n => n.getAttribute('aria-label') || textIn(n) || squash(n.textContent)).join(' ');
      if (text.trim()) return squash(text);
    }
    const label = el.getAttribute('aria-label');
    if (label?.trim()) return squash(label);
    const tag = el.localName;
    if (tag === 'input' && /^(button|submit|reset)$/.test(el.type)) return squash(el.value || { submit: 'Submit', reset: 'Reset' }[el.type] || el.title);
    if (el.labels?.length) { const text = [...el.labels].map(l => textIn(l, 200, el)).join(' ').trim(); if (text) return squash(text); }
    if (tag === 'img' || tag === 'area' || (tag === 'input' && el.type === 'image')) return squash(el.alt || el.title);
    if (tag === 'svg') return squash(el.querySelector('title')?.textContent);
    if (tag === 'fieldset') return squash(el.querySelector('legend')?.textContent);
    if (tag === 'table') return squash(el.caption?.textContent);
    if (tag === 'iframe' || tag === 'frame') return squash(el.title || el.name);
    if (NAMED_BY_TEXT.has(role) || tag === 'label') { const text = textIn(el); if (text) return text; }
    if (el.placeholder) return squash(el.placeholder);
    if (el.title) return squash(el.title);
    if (!role && interactive(el, role)) return textIn(el, 100);
    // Icon-only controls often say what they are in a nested title, or not at all.
    if (role === 'link' || role === 'button') return squash(el.querySelector('[title], [alt], [aria-label]')?.title || el.querySelector('svg title')?.textContent || '');
    return '';
  };

  // Passwords, card details and one-time codes never leave the page.
  const SECRET_HINT = /(^|[^a-z])(pass(word|wd|code|phrase)?|pwd|pin|cvv|cvc|csc|otp|totp|mfa|2fa|ssn|iban|secret|token|card[-_ ]?(number|num|no)|cc[-_ ]?(number|num|csc|cvc|exp)|security[-_ ]?code|verification[-_ ]?code|one[-_ ]?time|routing[-_ ]?number|account[-_ ]?number|social[-_ ]?security|mnemonic|(recovery|backup|seed)[-_ ]?(phrase|words|codes?|key)|(private|api)[-_ ]?key)([^a-z]|$)/i;
  const secretKind = fox.secretKind = el => {
    if (!el || !/^(input|textarea|select)$/.test(el.localName)) return null;
    if (el.type === 'password') return 'password';
    if (/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden|date|month)$/.test(el.type)) return null;
    const auto = el.autocomplete || el.getAttribute('autocomplete') || '';
    if (/password/.test(auto)) return 'password';
    if (/^cc-|\bcc-/.test(auto)) return 'card';
    if (/one-time-code/.test(auto)) return 'code';
    const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), ...[...(el.labels || [])].map(l => l.textContent.slice(0, 80))].join(' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    const word = SECRET_HINT.exec(hint)?.[2];
    if (!word) return null;
    return /card|^cc|cvv|cvc|csc|security[-_ ]?code|iban|routing|account/i.test(word) ? 'card' : /otp|mfa|2fa|verification|one/i.test(word) ? 'code' : /^(pass|pwd|pin)/i.test(word) ? 'password' : /ssn|social/i.test(word) ? 'private number' : 'secret';
  };

  const quote = s => '"' + s.replace(/["\\]/g, '\\$&') + '"';
  const linkOf = el => {
    try { const u = new URL(el.href, document.baseURI); if (!/^https?:|^mailto:|^tel:/.test(u.protocol)) return ''; const s = u.origin === location.origin ? u.pathname + u.search + u.hash : u.href; return s.length > 160 ? s.slice(0, 159) + '…' : s; } catch { return ''; }
  };
  const optionsOf = el => [...el.options].map(o => squash(o.label || o.text, 60));
  const lineOf = fox.lineOf = (el, role = roleOf(el), listOptions = true) => {
    const name = nameOf(el, role), bits = [`${role || el.localName}`];
    if (name) bits.push(quote(name));
    bits.push(`[${fox.refOf(el)}]`);
    const tag = el.localName;
    if (role === 'heading') bits.push(`level=${el.getAttribute('aria-level') || tag.slice(1)}`);
    if (role === 'link') { const to = linkOf(el); if (to) bits.push(`href=${quote(to)}`); }
    if (tag === 'input' && !/^(text|submit|button|checkbox|radio|file|range|number|search|color)$/.test(el.type)) bits.push(`type=${el.type}`);
    if ('placeholder' in el && el.placeholder && el.placeholder !== name) bits.push(`placeholder=${quote(squash(el.placeholder, 80))}`);
    if (tag === 'select') {
      const all = optionsOf(el);
      bits.push(`value=${quote([...el.selectedOptions].map(o => squash(o.label || o.text, 60)).join(', '))}`);
      if (listOptions) bits.push(`options=${quote(all.slice(0, 40).join(' | ') + (all.length > 40 ? ` | … ${all.length} in all` : ''))}`);
    } else if (tag === 'textarea' || (tag === 'input' && !/^(submit|button|reset|image|checkbox|radio|file|hidden)$/.test(el.type))) {
      if (el.value) bits.push(secretKind(el) ? 'value=(hidden)' : `value=${quote(squash(el.value, 300))}`);
    } else if (role === 'textbox' && el.isContentEditable) { const t = textIn(el, 300); if (t && t !== name) bits.push(`value=${quote(t)}`); }
    else if (tag === 'input' && el.type === 'file' && el.files.length) bits.push(`files=${quote([...el.files].map(f => f.name).join(', '))}`);
    const aria = k => el.getAttribute('aria-' + k);
    if (el.checked || aria('checked') === 'true') bits.push('(checked)'); else if (role === 'checkbox' || role === 'switch' || role === 'radio') bits.push(aria('checked') === 'mixed' || el.indeterminate ? '(partly checked)' : '(not checked)');
    if (aria('valuenow') && tag !== 'input') bits.push(`value=${aria('valuenow')}`);
    if (el.disabled || aria('disabled') === 'true') bits.push('(disabled)');
    if (aria('expanded')) bits.push(aria('expanded') === 'true' ? '(expanded)' : '(collapsed)');
    if (aria('selected') === 'true' || (tag === 'option' && el.selected)) bits.push('(selected)');
    if (aria('pressed') === 'true') bits.push('(pressed)');
    if (aria('current') && aria('current') !== 'false') bits.push('(current)');
    if (el.required || aria('required') === 'true') bits.push('(required)');
    if (el.readOnly && (tag === 'input' || tag === 'textarea')) bits.push('(read-only)');
    if (aria('invalid') === 'true') bits.push('(invalid)');
    if (el.getAttribute('draggable') === 'true') bits.push('(draggable)');
    if (el === fox.active()) bits.push('(focused)');
    return bits.join(' ');
  };
  // The focused element, followed into shadow roots.
  fox.active = () => { let el = document.activeElement; for (let r; el && (r = shadowOf(el)) && r.activeElement;) el = r.activeElement; return el; };

  // ---------- accessibility tree ----------
  fox.tree = ({ filter = 'all', depth = 15, ref, max = 50000 }) => {
    const lines = [], frames = [];
    const only = filter === 'interactive', everywhere = !!ref;
    let size = 0, cut = false, deeper = false;
    const add = (level, text) => { if (size > max) { cut = true; return; } const line = '  '.repeat(level) + text; lines.push(line); size += line.length + 1; };
    const visit = (el, level, quiet) => {
      if (cut) return;
      const shown = visibility(el);
      if (!shown) return;
      const role = roleOf(el), acts = shown === 1 && interactive(el, role);
      const hidden = el.getAttribute('aria-hidden') === 'true';
      if (hidden && !acts) quiet = true;
      let next = level;
      const wanted = shown === 1 && (only ? acts && (everywhere || fox.onScreen(el)) && !el.closest('[inert]') : acts || (role && !quiet));
      const isFrame = el.localName === 'iframe' || el.localName === 'frame';
      if (wanted || (isFrame && shown === 1 && fox.onScreen(el)) || (isFrame && !only && shown === 1)) {
        if (level >= depth) { deeper = true; return; }
        add(level, lineOf(el, role));
        next = level + 1;
        if (isFrame) { try { frames.push({ frameId: browser.runtime.getFrameId(el), line: lines.length, level: next }); } catch { /* not loaded */ } return; }
      }
      if (el.localName === 'select' || el.localName === 'svg' || el.localName === 'textarea') return;
      // Its text is already a name: its own, or that of the field or group it labels.
      if (wanted && NAMED_BY_TEXT.has(role)) quiet = true;
      else if (el.localName === 'legend' || (el.localName === 'label' && el.control && visibility(el.control) === 1 && !el.control.hasAttribute('aria-label'))) quiet = true;
      kids(el, next, quiet);
    };
    const kids = (el, level, quiet) => {
      let text = '';
      const flush = () => { const t = squash(text, 2000); text = ''; if (t && !only && !quiet) { if (level >= depth) deeper = true; else add(level, 'text ' + quote(t)); } };
      for (const kid of kidsOf(el)) {
        if (kid.nodeType === 3) text += kid.data;
        else if (kid.nodeType === 1) {
          // Keep plain inline markup in the sentence it belongs to.
          if (!only && !quiet && /^(b|i|em|strong|span|small|sub|sup|u|s|mark|code|kbd|abbr|br|wbr|time|q|cite|font)$/.test(kid.localName) && !kid.firstElementChild && !roleOf(kid) && visibility(kid) && !interactive(kid, null)) text += kid.localName === 'br' ? ' ' : kid.textContent;
          else { flush(); visit(kid, level, quiet); }
        }
      }
      flush();
    };
    if (ref) visit(fox.byRef(ref), 0, false); else if (document.body) visit(document.body, 0, false);
    return { lines, frames, cut, deeper };
  };

  // ---------- finding elements by description ----------
  const SAME = [
    'login signin logon', 'signup register join', 'logout signout logoff', 'cart basket bag trolley', 'buy purchase checkout order pay', 'delete remove trash discard bin', 'search find lookup query magnifier',
    'close dismiss cancel x ×', 'next forward continue proceed', 'previous back prev', 'submit send post publish', 'save apply update confirm', 'settings preferences options gear cog configuration', 'profile account user avatar me',
    'email mail', 'phone mobile telephone tel', 'add new create plus +', 'edit modify change pencil rename', 'upload attach browse', 'download export', 'menu hamburger navigation nav more', 'like heart favorite favourite star upvote',
    'price cost amount total', 'comment reply respond', 'help support faq', 'home homepage', 'share', 'filter refine', 'sort order', 'date calendar day', 'quantity qty count number', 'message chat inbox', 'notification bell alert', 'accept agree allow ok yes', 'reject decline deny refuse no', 'name fullname', 'address street', 'zip postal postcode',
  ].map(s => s.split(' '));
  const ROLE_WORDS = {
    button: 'button', btn: 'button', link: 'link', field: 'textbox searchbox combobox spinbutton', input: 'textbox searchbox combobox spinbutton', box: 'textbox searchbox combobox', textbox: 'textbox searchbox', bar: 'textbox searchbox', textarea: 'textbox',
    dropdown: 'combobox listbox', select: 'combobox listbox', picker: 'combobox listbox textbox', checkbox: 'checkbox switch', tick: 'checkbox', radio: 'radio', toggle: 'switch checkbox button', switch: 'switch checkbox', tab: 'tab', image: 'image', picture: 'image', photo: 'image', logo: 'image link', icon: 'image button link',
    heading: 'heading', title: 'heading', headline: 'heading', slider: 'slider', table: 'table grid', list: 'list listbox', form: 'form', dialog: 'dialog alertdialog', modal: 'dialog', popup: 'dialog', video: 'video', option: 'option', file: 'file field',
  };
  const STOP = new Set('a an the for to of on in at with that this all any and or which is are where my your main element page'.split(' '));
  const wordsOf = s => String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/\b(log|sign) (in|up|out|on|off)\b/g, '$1$2').split(/[^\p{L}\p{N}+×]+/u).filter(Boolean);
  const near = (a, b) => { // one typo apart
    if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
  };
  fox.find = ({ query }) => {
    const all = wordsOf(query), phrase = all.join(' ');
    const roles = new Set(all.flatMap(w => ROLE_WORDS[w]?.split(' ').flatMap(r => (r === 'file' || r === 'field' ? ['file field'] : [r])) || []));
    let words = all.filter(w => !STOP.has(w) && !(w in ROLE_WORDS));
    const onlyRole = !words.length;
    if (onlyRole) words = all.filter(w => !STOP.has(w));
    const found = [];
    const score = (el, role) => {
      const name = nameOf(el, role), lower = wordsOf(name), nameText = lower.join(' ');
      const attrs = wordsOf([el.id, el.getAttribute('name'), el.type, el.placeholder, el.title, el.alt, el.getAttribute('data-testid'), el.getAttribute('data-test'), el.getAttribute('autocomplete'), role].join(' '));
      const weak = wordsOf([typeof el.className === 'string' ? el.className : '', el.getAttribute('href')?.slice(0, 200)].join(' '));
      let total = 0, hits = 0;
      for (const w of words) {
        const alike = SAME.find(g => g.includes(w)) || [];
        const s = lower.includes(w) ? 10 : lower.some(x => x.startsWith(w) || (w.length > 3 && x.includes(w))) ? 7 : lower.some(x => alike.includes(x)) ? 6 : attrs.includes(w) ? 6 : attrs.some(x => alike.includes(x) || (w.length > 3 && x.includes(w))) ? 4 : lower.some(x => near(w, x)) ? 5 : weak.some(x => x === w || alike.includes(x)) ? 2 : 0;
        total += s; if (s) hits++;
      }
      if (onlyRole) return roles.has(role) ? 8 + (fox.onScreen(el) ? 1 : 0) : 0;
      if (!hits) return 0;
      total *= hits / words.length;
      if (nameText && nameText === words.join(' ')) total += 14; else if (nameText.includes(words.join(' '))) total += 6; else if (nameText === phrase) total += 14;
      if (roles.size) total = roles.has(role) ? total + 6 : total * 0.6;
      if (interactive(el, role)) total += 3;
      if (fox.onScreen(el)) total += 1;
      return total - Math.min(4, lower.length / 12);
    };
    const visit = el => {
      const shown = visibility(el);
      if (!shown) return;
      const role = roleOf(el);
      if (shown === 1) {
        const leaf = !role && !el.firstElementChild && el.textContent.trim();
        if ((role && role !== 'iframe') || leaf || interactive(el, role)) {
          const s = role || !leaf ? score(el, role) : Math.max(0, score(el, role), wordsOf(el.textContent).join(' ').includes(words.join(' ')) && words.length ? 7 : 0);
          if (s >= 5) found.push({ s, el, role });
        }
      }
      if (el.localName === 'svg' || el.localName === 'textarea') return;
      for (const kid of kidsOf(el)) if (kid.nodeType === 1) visit(kid);
    };
    if (document.body) visit(document.body);
    found.sort((a, b) => b.s - a.s);
    // A box and the link inside it often both match; keep the better one.
    const kept = [];
    for (const f of found) if (kept.length < 40 && !kept.some(k => (fox.contains(k.el, f.el) || fox.contains(f.el, k.el)) && nameOf(k.el) === nameOf(f.el))) kept.push(f);
    const frames = [...document.querySelectorAll('iframe, frame')].filter(f => visibility(f) === 1).map(f => { try { return browser.runtime.getFrameId(f); } catch { return -1; } }).filter(f => f > 0);
    return { total: found.length, frames, found: kept.map(({ s, el, role }) => ({ score: s, line: role ? lineOf(el, role) : `text ${quote(textIn(el, 200))} [${fox.refOf(el)}]` })) };
  };

  // ---------- page text ----------
  const hasShadow = root => { for (const el of root.querySelectorAll('*')) if (shadowOf(el)) return true; return false; };
  const plain = root => {
    if (!hasShadow(root)) return root.innerText || '';
    let out = '';
    const walk = node => {
      if (node.nodeType === 3) { out += node.data.replace(/\s+/g, ' '); return; }
      if (node.nodeType !== 1 || !visibility(node) || /^(textarea|select|iframe|video|audio|canvas)$/.test(node.localName)) return; // innerText leaves these out too
      if (node.localName === 'br') { out += '\n'; return; }
      const block = !/^(inline|contents|ruby)/.test(styleOf(node)?.display || '');
      if (block) out += '\n';
      for (const kid of kidsOf(node)) walk(kid);
      if (block) out += '\n';
    };
    walk(root);
    return out;
  };
  const tidy = s => s.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  fox.text = () => {
    const body = document.body;
    if (!body) return { text: '', from: 'body', frames: [] };
    const whole = tidy(plain(body));
    let best = null;
    for (const css of ['article', 'main, [role="main"]', '#content, #main, .post-content, .entry-content, .article-body']) {
      const list = [...document.querySelectorAll(css)].filter(el => visibility(el) === 1).map(el => ({ el, css, text: tidy(plain(el)) })).sort((a, b) => b.text.length - a.text.length);
      // One article is the page's subject; many are a feed, so take the wider area around them.
      if (list.length && (css !== 'article' || list.length < 3) && list[0].text.length > Math.max(300, whole.length * 0.25)) { best = list[0]; break; }
    }
    const frames = [...document.querySelectorAll('iframe, frame')].filter(f => { const r = rectOf(f); return visibility(f) === 1 && r.width > 250 && r.height > 150; }).map(f => { try { return browser.runtime.getFrameId(f); } catch { return -1; } }).filter(f => f > 0);
    return { text: best ? best.text : whole, from: best ? best.el.localName : 'body', frames };
  };
})();
