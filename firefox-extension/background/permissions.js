// Decides whether Claude may do something on a site, asking the user when needed.
const day = 24 * 60 * 60 * 1000;
export const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '').replace(/\.$/, '') : ''; } catch { return ''; } };

export class Denied extends Error {}

// Claude gets the technical names of things on a page. The user gets to read everyday words.
const WORDS = { combobox: 'list', listbox: 'list', spinbutton: 'number field', textbox: 'text field', searchbox: 'search field', radio: 'option', menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item', treeitem: 'item', listitem: 'item', gridcell: 'cell', region: 'area' };
const TAG = /^(div|span|label|li|td|p|i|svg|section|article)$/;
export const plainName = ({ role, name }) => [TAG.test(role) ? '' : WORDS[role] || role, name && `"${name}"`].filter(Boolean).join(' ') || 'something without a name';
export const everyday = text => text.replace(/(?<=\s)([a-z]+)( (?=")|(?=\.?$))/g, (_, word, gap) => (TAG.test(word) ? (gap ? '' : 'something without a name') : (WORDS[word] || word) + gap)); // for a whole sentence

// Buttons whose effect is hard to undo. Asked about even on sites where Claude may already act.
// A guess from the button's words, so it can miss some; it is a safety net, not a guarantee.
const WEIGHTY = /(?<!\p{L})(buy|purchase|pay|place (your )?order|order now|checkout|check out|subscribe|donate|bid|book now|reserve|transfer|withdraw|send money|delete|remove account|close account|deactivate|erase|publish|unsubscribe|authori[sz]e|grant access|allow access|accept (all )?terms|i agree|agree and|confirm (order|payment|purchase|transfer|booking|deletion)|sign (the )?(contract|document)|comprar|pagar|eliminar|borrar|excluir|acheter|payer|supprimer|kaufen|bezahlen|l[öo]schen|acquista|paga|elimina|kopen|betalen|verwijderen|kup|zapłać|usuń|satın al|öde|sil|купить|оплатить|удалить|شراء|اشتر|دفع|ادفع|حذف)(?!\p{L})|购买|支付|付款|删除|購買|刪除|購入|支払|削除|구매|결제|삭제/iu;
const CONSENT = /(?<!\p{L})(i|we) (have read|agree|accept|consent|authori[sz]e|confirm)(?!\p{L})/iu;
const ENTRY = /^(textbox|searchbox|combobox|listbox|spinbutton|slider|checkbox|radio|file field|color field)$/;
const FIELD = { password: 'a password field', card: 'a field for card or bank details', code: 'a one-time code field', 'private number': 'a private number field', secret: 'a field for something secret' };
// how: what the step does to the thing described. typing: enters text; pressing: clicks or activates it;
// enter: presses Enter in it, which submits its form.
export function weighty(what, { typing = false, pressing = !typing, enter = false } = {}) {
  if (!what) return null;
  if (typing && what.secret) return `type into ${FIELD[what.secret]}`;
  if (what.formHas?.includes('card') && ((what.submits && pressing) || (what.editable && enter))) return 'submit a payment form';
  if (!pressing) return null;
  if (what.download) return 'download a file';
  const button = /^(button|link|menuitem|tab|switch)$/.test(what.role) || (what.clickable && !ENTRY.test(what.role) && what.name.length <= 60); // or a box made to work like one
  if (button && WEIGHTY.test(what.name)) return `press "${what.name}"`;
  if (what.role === 'checkbox' && CONSENT.test(what.name)) return `tick "${what.name}"`;
  return null;
}

export class Permissions {
  // store: { get(), set() } for { mode, sites, history }. ask(question) resolves to once | session | always | no.
  constructor({ store, ask }) { Object.assign(this, { store, ask, waiting: new Map() }); }
  async load() {
    const s = await this.store.get();
    this.mode = ['ask', 'each', 'skip'].includes(s.mode) ? s.mode : 'ask';
    this.sites = s.sites || {};
    this.history = (s.history || []).filter(h => Date.now() - h.at < 90 * day);
  }
  save() { return this.store.set({ mode: this.mode, sites: this.sites, history: this.history }); }
  async setMode(mode) { this.mode = mode; await this.save(); }
  async setSite(host, rule) { if (rule) this.sites[host] = { rule, at: Date.now() }; else delete this.sites[host]; await this.save(); }
  async note(session, host, what, answer) {
    this.history.unshift({ at: Date.now(), host, what: String(what).slice(0, 200), answer, session: session.name });
    this.history.length = Math.min(this.history.length, 300);
    await this.save();
  }
  ruleFor(host) {
    for (let h = host; h.includes('.') || h === host; h = h.slice(h.indexOf('.') + 1)) {
      const r = this.sites[h]?.rule;
      if (r === 'never' || (r === 'always' && h === host)) return r; // a block covers subdomains, an approval doesn't
      if (!h.includes('.')) break;
    }
    return null;
  }

  allows(session, url) {
    const host = hostOf(url);
    return !!host && this.ruleFor(host) !== 'never' && (this.mode === 'skip' || this.ruleFor(host) === 'always' || session.grants.has(host));
  }

  // Throws Denied unless this is allowed; resolves to true if the user was asked just now.
  // acts: more than looking. heavy: hard to undo or private, so ask even where Claude may already act.
  // lasting: name of a heavy kind of step that can be allowed for the whole session.
  async check(session, { url, what, acts = false, heavy = null, lasting = null, detail = '', signal }) {
    const host = hostOf(url);
    if (!host) { if (/^about:(blank|newtab|home)$/.test(url) || !url) return false; throw new Denied('Claude can only use ordinary web pages (http and https).'); }
    if (this.ruleFor(host) === 'never') throw new Denied(`The user has blocked Claude on ${host}. Don't try to get there another way.`);
    if (this.mode === 'skip' && !heavy) return false;
    if (lasting && session.grants.has(host + '|' + lasting)) heavy = null;
    const known = this.ruleFor(host) === 'always' || session.grants.has(host);
    if (known && !heavy && !(acts && this.mode === 'each')) return false;

    // Several steps can need the same site at once; ask only one question for it.
    const key = !known && !heavy ? session.id + '|' + host : null;
    if (key && this.waiting.has(key)) { await this.waiting.get(key); return this.check(session, { url, what, acts, heavy, lasting, detail, signal }); }
    const run = (async () => {
      const kind = known || heavy ? 'step' : 'site';
      const answer = await this.ask({ session, host, what: heavy || what, detail, kind, heavy: !!heavy, choices: kind === 'site' ? ['session', 'always', 'no'] : lasting ? ['once', 'session', 'no'] : ['once', 'no'], signal });
      if (answer === 'stopped') throw new Denied('The user pressed Stop. Don\'t use the browser again until they ask you to.');
      if (answer === 'timeout') throw new Denied(`Nobody answered the question in Firefox about ${host}. Ask the user to look at Firefox, then try again.`);
      await this.note(session, host, what, answer);
      if (answer === 'no') throw new Denied(`The user declined: ${heavy || what} on ${host}. Don't try it another way; ask them how to go on.`);
      if (answer === 'always') await this.setSite(host, 'always');
      if (answer === 'session' && lasting) session.grants.add(host + '|' + lasting);
      else if (answer === 'session' || answer === 'always') session.grants.add(host);
      return true;
    })();
    if (key) { this.waiting.set(key, run); run.catch(() => {}).then(() => this.waiting.delete(key)); }
    return run;
  }
}
