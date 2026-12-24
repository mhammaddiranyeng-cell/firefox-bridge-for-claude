// Console messages and network requests of the tabs Claude uses. Kept in memory only.
const LIMIT = 1000;
const SECRET_PARAM = /^(.*[-_.])?(access|refresh|id|auth|api|session|csrf|xsrf)?[-_.]?(token|key|apikey|secret|password|passwd|pwd|signature|sig|sid|session|credential|code|otp|jwt|assertion)$/i;

// An address without the parts that are keys to something.
export function plainUrl(url) {
  try {
    const u = new URL(url);
    u.username = u.password = '';
    for (const [k, v] of [...u.searchParams]) if (SECRET_PARAM.test(k) || /^eyJ[\w-]+\./.test(v)) u.searchParams.delete(k);
    if (/(token|key|secret|code)=/i.test(u.hash)) u.hash = '';
    return u.href;
  } catch { return url; }
}
export function maskUrl(url) {
  try {
    const u = new URL(url);
    let changed = false;
    if (u.username || u.password) { u.username = u.password = ''; changed = true; }
    for (const [k, v] of [...u.searchParams]) if (v && (SECRET_PARAM.test(k) || /^eyJ[\w-]+\./.test(v))) { u.searchParams.set(k, 'HIDDEN'); changed = true; }
    if (/(token|key|secret|code)=/i.test(u.hash)) { u.hash = 'HIDDEN'; changed = true; }
    url = changed ? u.href : url;
  } catch { /* keep as it is */ }
  return url.length > 1000 ? url.slice(0, 1000) + '…' : url;
}

// Claude's search pattern is tried in a worker with a time limit, because a bad one could run for minutes and hold up
// the whole add-on, Stop button included.
function matching(pattern, lines) {
  return new Promise((ok, no) => {
    const worker = new Worker('/background/match-worker.js');
    const end = (fn, value) => { clearTimeout(timer); worker.terminate(); fn(value); };
    const timer = setTimeout(() => end(no, new Error(`The pattern "${pattern}" takes too long. Use a simpler one.`)), 3000);
    worker.onmessage = e => (e.data.found ? end(ok, new Set(e.data.found)) : end(no, new Error(`"${pattern}" is not a valid regular expression.`)));
    worker.onerror = e => end(no, new Error('The pattern could not be used: ' + e.message));
    worker.postMessage({ pattern, lines });
  });
}

const hostName = url => { try { return new URL(url).hostname; } catch { return ''; } };

export class Logs {
  constructor() { this.console = new Map(); this.network = new Map(); this.watching = new Map(); this.pages = new Map(); this.hosts = new Map(); this.onFrame = () => {}; this.blocked = () => false; }

  // Listen to one tab's requests, and no others.
  watch(tabId) {
    if (this.watching.has(tabId)) return;
    const live = new Map(), list = [];
    this.network.set(tabId, list);
    const filter = { urls: ['<all_urls>'], tabId };
    const start = d => {
      const before = this.hosts.get(tabId);
      if (d.type === 'main_frame' && before !== hostName(d.url)) { // another site, which may have other rules
        this.hosts.set(tabId, hostName(d.url));
        list.length = 0;
        // Firefox reports requests with a delay, so the new page may have written something already.
        this.console.set(tabId, (this.console.get(tabId) || []).filter(e => e.at >= d.timeStamp && hostName(e.url) !== before));
      }
      if (d.frameId > 0 && this.blocked(hostName(d.type === 'sub_frame' ? d.url : d.documentUrl))) return; // a part of the page that belongs to a blocked site
      const entry = { method: d.method, url: d.url, type: d.type, start: d.timeStamp, frame: d.frameId };
      live.set(d.requestId, entry); list.push(entry);
      if (list.length > LIMIT) list.splice(0, list.length - LIMIT);
      if (d.type === 'main_frame' || d.type === 'sub_frame') this.onFrame(tabId, d);
    };
    const redirect = d => { const e = live.get(d.requestId); if (e) Object.assign(e, { status: d.statusCode, end: d.timeStamp, redirect: d.redirectUrl }); live.delete(d.requestId); };
    const header = (d, name) => d.responseHeaders?.find(h => h.name.toLowerCase() === name)?.value;
    // What came back for the page itself. Known as soon as the answer starts, because a download can take minutes to finish.
    const page = (d, start = d.timeStamp, more) => {
      const was = this.pages.get(tabId);
      if (d.type !== 'main_frame' || was?.start > start) return; // or it is about an older page, such as a download that has just finished
      this.pages.set(tabId, { url: d.url, start, at: was?.start === start ? was.at : Date.now(), ...more });
    };
    const result = d => ({ status: d.statusCode, attachment: /^\s*attachment/i.test(header(d, 'content-disposition') || '') });
    const answer = d => page(d, live.get(d.requestId)?.start, result(d));
    const done = d => {
      const e = live.get(d.requestId); live.delete(d.requestId);
      if (e) Object.assign(e, { status: d.statusCode, end: d.timeStamp, mime: header(d, 'content-type')?.split(';')[0], cached: d.fromCache });
      page(d, e?.start, { ...result(d), ended: true });
    };
    const fail = d => {
      const e = live.get(d.requestId); live.delete(d.requestId);
      if (e) Object.assign(e, { error: d.error, end: d.timeStamp });
      page(d, e?.start, { error: d.error, ended: true });
    };
    const w = browser.webRequest;
    w.onBeforeRequest.addListener(start, filter); w.onBeforeRedirect.addListener(redirect, filter);
    w.onResponseStarted.addListener(answer, { ...filter, types: ['main_frame'] }, ['responseHeaders']); w.onCompleted.addListener(done, filter, ['responseHeaders']); w.onErrorOccurred.addListener(fail, filter);
    this.watching.set(tabId, () => { w.onBeforeRequest.removeListener(start); w.onBeforeRedirect.removeListener(redirect); w.onResponseStarted.removeListener(answer); w.onCompleted.removeListener(done); w.onErrorOccurred.removeListener(fail); });
  }
  forget(tabId) { this.watching.get(tabId)?.(); for (const m of [this.watching, this.console, this.network, this.pages, this.hosts]) m.delete(tabId); }

  addConsole(tabId, entries) {
    const list = this.console.get(tabId) || [];
    for (const e of entries.slice(0, 500)) list.push({ level: String(e.level), text: String(e.text).slice(0, 4000), at: Number(e.at), url: String(e.url) });
    if (list.length > LIMIT) list.splice(0, list.length - LIMIT);
    this.console.set(tabId, list);
  }

  async readConsole(tabId, { pattern, onlyErrors, clear, limit = 100 }) {
    let list = [...(this.console.get(tabId) || [])];
    const all = list.length;
    if (onlyErrors) list = list.filter(e => e.level === 'error' || e.level === 'exception');
    if (pattern) { const found = await matching(pattern, list.map(e => e.level + ' ' + e.text)); list = list.filter((_, i) => found.has(i)); }
    if (clear) this.console.delete(tabId);
    if (!list.length) return all ? `None of the ${all} console messages match.` : 'No console messages so far. Messages from other sites, or from before the tab joined Claude\'s group, are not kept; reload the page to see them.';
    const shown = list.slice(-limit);
    return (list.length > shown.length ? `The last ${shown.length} of ${list.length} messages:\n` : '') + shown.map(e => `[${new Date(e.at).toLocaleTimeString('en-GB')}] ${e.level}: ${e.text}`).join('\n');
  }
  readNetwork(tabId, { urlPattern, clear, limit = 100 }) {
    const all = this.network.get(tabId) || [], count = all.length;
    const list = all.filter(e => !urlPattern || e.url.includes(urlPattern));
    if (clear) all.length = 0;
    if (!list.length) return count ? `None of the ${count} requests match "${urlPattern}".` : 'No requests so far. Requests of other sites, or from before the tab joined Claude\'s group, are not kept; reload the page to see them.';
    const shown = list.slice(-limit);
    return (list.length > shown.length ? `The last ${shown.length} of ${list.length} requests:\n` : '') + shown.map(e => `${e.method} ${maskUrl(e.url)} ${e.error ? 'failed: ' + e.error : e.status ?? 'pending'} ${e.type.replace('_', ' ')}${e.mime ? ' ' + e.mime : ''}${e.end ? ` ${Math.round(e.end - e.start)} ms` : ''}${e.redirect ? ' -> ' + maskUrl(e.redirect) : ''}`).join('\n');
  }
}
