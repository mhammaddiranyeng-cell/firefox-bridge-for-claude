// Records what the user does in one window and turns it into the text of a shortcut. Nothing is sent
// anywhere; the text becomes part of a message to Claude only when the user runs the shortcut.
import { plainUrl } from './logs.js';

const SOON = 2500; // a page that opens this quickly after a step is the result of that step
const MOST = 100;

export class Recorder {
  constructor({ onChange }) {
    Object.assign(this, { onChange, now: null });
    this.updated = (id, change, tab) => {
      if (tab.windowId !== this.now?.windowId || !tab.active) return;
      if (change.url) this.page(tab);
      if (change.status) this.watch(tab);
    };
    this.activated = async ({ tabId, windowId }) => { const tab = await browser.tabs.get(tabId).catch(() => null); if (tab && windowId === this.now?.windowId) { this.page(tab, 'Go to the tab with'); this.watch(tab); } };
  }
  state() { return this.now && { windowId: this.now.windowId, steps: this.now.steps.length }; }
  async start(windowId) {
    if (this.now) this.stop();
    this.now = { windowId, steps: [], last: 0 };
    browser.tabs.onUpdated.addListener(this.updated, { properties: ['url', 'status'] });
    browser.tabs.onActivated.addListener(this.activated);
    const [tab] = await browser.tabs.query({ windowId, active: true });
    this.page(tab);
    await this.watch(tab);
    this.onChange();
  }
  async watch(tab) {
    if (!/^(https?|file):/.test(tab.url)) return;
    for (const file of ['/content/read.js', '/content/record.js']) await browser.tabs.executeScript(tab.id, { file, allFrames: true, matchAboutBlank: true, runAt: 'document_start' }).catch(() => {}); // a page Firefox protects
  }
  page(tab, how = 'Open') { if (/^https?:/.test(tab.url) && Date.now() - this.now.last > SOON) this.note(`${how} ${plainUrl(tab.url).slice(0, 1000)}`); }
  note(step) {
    const { steps } = this.now;
    if (steps.at(-1) !== step && steps.length < MOST) steps.push(step);
    this.now.last = Date.now();
    this.onChange();
  }
  // From the page. Tells it whether to go on watching.
  add(tab, step) { if (tab.windowId !== this.now?.windowId) return false; this.note(String(step).slice(0, 1200)); return true; }
  stop() {
    const steps = this.now?.steps || [];
    this.now = null;
    browser.tabs.onUpdated.removeListener(this.updated);
    browser.tabs.onActivated.removeListener(this.activated);
    this.onChange();
    return steps.length ? `Do these steps, which I recorded. If a page looks different now, do what comes closest:\n\n${steps.map((s, i) => `${i + 1}. ${s}.`).join('\n')}` : '';
  }
}
