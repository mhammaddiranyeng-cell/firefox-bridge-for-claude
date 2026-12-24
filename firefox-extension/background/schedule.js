// Saved prompts, called shortcuts. They are typed as /name in the sidebar and can run on a schedule while Firefox is open.
const LATE = 12 * 60 * 60 * 1000; // a run missed because Firefox was closed is made up for this long
const EVERY = ['day', 'weekday', 'week', 'month'];

// When a plan is next due. plan: { every, time: 'HH:MM', day: weekday 0-6 for week, date 1-31 for month }
export function nextRun(plan, from = Date.now()) {
  const [hour, minute] = plan.time.split(':').map(Number), start = new Date(from);
  for (let i = 0; i < 40; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, hour, minute);
    if (d <= start) continue;
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (plan.every === 'day' || (plan.every === 'weekday' && d.getDay() % 6 !== 0) || (plan.every === 'week' && d.getDay() === plan.day)
      || (plan.every === 'month' && d.getDate() === Math.min(plan.day, lastDay))) return d.getTime();
  }
  return null;
}

function checked(s, others) {
  const name = String(s.name || '').trim().toLowerCase().replace(/^\//, '').replace(/\s+/g, '-');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,39}$/u.test(name)) throw new Error('Give it a short name of letters, digits and dashes.');
  if (others.some(o => o.name === name)) throw new Error(`There is already a shortcut called /${name}.`);
  const prompt = String(s.prompt || '').trim();
  if (!prompt) throw new Error('Write what Claude should do.');
  let url = String(s.url || '').trim();
  if (url) { try { url = new URL(/^https?:/i.test(url) ? url : 'https://' + url).href; } catch { throw new Error('The start page is not a web address.'); } }
  let plan = null;
  if (s.plan) {
    plan = { every: s.plan.every, time: s.plan.time, day: Number(s.plan.day) };
    if (!EVERY.includes(plan.every) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) throw new Error('Choose when it should run.');
    if ((plan.every === 'week' && !(plan.day >= 0 && plan.day <= 6)) || (plan.every === 'month' && !(plan.day >= 1 && plan.day <= 31))) throw new Error('Choose the day it should run.');
  }
  return { id: s.id || crypto.randomUUID(), name, prompt: prompt.slice(0, 20000), url, model: String(s.model || ''), plan };
}

export class Schedule {
  constructor({ local, chats, tell }) { Object.assign(this, { local, chats, tell, list: [], line: Promise.resolve() }); }
  async start() {
    this.list = (await this.local.get('shortcuts')).shortcuts || [];
    browser.alarms.onAlarm.addListener(a => { if (a.name.startsWith('shortcut:')) this.due(a.name.slice(9)); });
    for (const s of this.list) {
      if (s.plan && s.next && s.next < Date.now()) {
        if (Date.now() - s.next < LATE) this.run(s); else s.last = { at: s.next, error: 'Firefox was closed.' };
        s.next = null;
      }
      this.plan(s);
    }
    await this.save();
  }
  async save() { await this.local.set({ shortcuts: this.list }); this.tell({ type: 'shortcuts', list: this.list }); }
  plan(s) {
    browser.alarms.clear('shortcut:' + s.id);
    s.next = s.plan ? (s.next > Date.now() ? s.next : nextRun(s.plan)) : null;
    if (s.next) browser.alarms.create('shortcut:' + s.id, { when: s.next });
  }
  due(id) {
    const s = this.list.find(x => x.id === id);
    if (!s?.plan) return;
    s.next = null;
    this.plan(s);
    this.run(s);
    this.save();
  }
  // One after the other, so that they don't get in each other's way.
  run(s, onStart = () => {}) {
    return (this.line = this.line.then(async () => {
      try {
        const { id, done } = await this.chats.start({ text: s.prompt + (s.url ? `\n\nStart on this page: ${s.url}` : ''), title: s.name, model: s.model, scheduled: !!s.plan });
        s.last = { at: Date.now(), chat: id };
        onStart(id);
        await this.save();
        await done;
      } catch (e) {
        s.last = { at: Date.now(), error: e.message };
        await this.save();
        browser.notifications.create('shortcut:' + s.id, { type: 'basic', iconUrl: browser.runtime.getURL('icon-128.png'), title: `/${s.name} could not run`, message: e.message });
      }
    }));
  }
  handles(type) { return Object.hasOwn(REQUESTS, type); }
  handle(ui, m) { return REQUESTS[m.type].call(this, m, ui); }
}

const REQUESTS = {
  shortcuts() { return this.list; },
  async shortcut_save({ shortcut }) {
    const s = checked(shortcut, this.list.filter(o => o.id !== shortcut.id)), at = this.list.findIndex(o => o.id === s.id);
    if (at < 0) this.list.push(s); else this.list[at] = { ...s, last: this.list[at].last };
    this.plan(this.list.at(at < 0 ? -1 : at));
    await this.save();
  },
  async shortcut_delete({ id }) { browser.alarms.clear('shortcut:' + id); this.list = this.list.filter(s => s.id !== id); await this.save(); },
  shortcut_run({ id }, ui) {
    const s = this.list.find(x => x.id === id);
    if (s) this.run(s, chat => this.chats.reveal(chat, ui.windowId));
  },
};
