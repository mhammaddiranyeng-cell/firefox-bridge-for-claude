// Questions for the user. They appear in the sidebar when it is open in the window in front,
// and otherwise in a small window of their own.
// How long to wait for an answer. Claude Code gives up on a step after 5.5 minutes, so be quicker; a chat can wait.
const PATIENCE = { code: 4 * 60 * 1000, chat: 24 * 60 * 60 * 1000 };

export class Desk {
  constructor({ onChange, sidebarInFront }) {
    Object.assign(this, { onChange, sidebarInFront, open: new Map(), window: null });
    browser.windows.onRemoved.addListener(id => { if (id === this.window) { this.window = null; for (const q of [...this.open.values()]) q.done('no'); } }); // closing it means no
  }
  list() { return [...this.open.values()].map(q => q.entry); }
  answer(id, answer) { const q = this.open.get(id); if (q && q.entry.choices.includes(answer)) q.done(answer); }

  ask({ session, signal, ...question }) {
    if (signal?.aborted) return Promise.resolve('stopped');
    return new Promise(resolve => {
      const id = crypto.randomUUID();
      const quit = () => done('stopped');
      const done = answer => {
        if (!this.open.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', quit);
        if (!this.open.size && this.window !== null) { const w = this.window; this.window = null; browser.windows.remove(w).catch(() => {}); }
        this.onChange();
        resolve(answer);
      };
      const timer = setTimeout(() => done('timeout'), PATIENCE[session.kind]);
      this.open.set(id, { entry: { id, session: session.name, kindOfSession: session.kind, at: Date.now(), ...question }, done });
      signal?.addEventListener('abort', quit);
      this.onChange();
      this.show();
    });
  }
  async show() {
    if (await this.sidebarInFront()) return;
    if (this.window !== null) { browser.windows.update(this.window, { focused: true }).catch(() => {}); return; }
    if (this.opening) return;
    this.opening = true;
    try { const w = await browser.windows.create({ url: '/ui/prompt.html', type: 'popup', width: 480, height: 440 }); this.window = w.id; if (!this.open.size) { this.window = null; browser.windows.remove(w.id); } }
    finally { this.opening = false; }
  }
}
