// Keeps chats on this computer, in the add-on's own database. One record per message, so that adding
// to a long chat doesn't rewrite all of it.
//   chats     what the list shows: title, dates, model
//   items     what the sidebar shows
//   messages  what goes back to the API, exactly as it was
let db;
const done = request => new Promise((ok, no) => { request.onsuccess = () => ok(request.result); request.onerror = () => no(request.error); });
const open = () => (db ||= new Promise((ok, no) => {
  const r = indexedDB.open('fox-bridge', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('chats', { keyPath: 'id' });
    for (const name of ['items', 'messages']) r.result.createObjectStore(name, { keyPath: ['chat', 'n'] });
  };
  r.onsuccess = () => { r.result.onclose = () => { db = undefined; }; ok(r.result); };
  r.onerror = () => { db = undefined; no(r.error); }; // the next use tries again
}));
const all = chat => IDBKeyRange.bound([chat, 0], [chat, Infinity]);
async function change(stores, work) {
  const t = (await open()).transaction(stores, 'readwrite');
  work(...stores.map(name => t.objectStore(name)));
  return new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error); });
}

export const store = {
  async chats() { return done((await open()).transaction('chats').objectStore('chats').getAll()); },
  saveChat: chat => change(['chats'], chats => chats.put(chat)),
  async read(name, chat) { return (await done((await open()).transaction(name).objectStore(name).getAll(all(chat)))).map(r => r.value); },
  save: (name, chat, n, value) => change([name], s => s.put({ chat, n, value })),
  replace: (name, chat, values) => change([name], s => { s.delete(all(chat)); values.forEach((value, n) => s.put({ chat, n, value })); }),
  remove: chat => change(['chats', 'items', 'messages'], (chats, items, messages) => { chats.delete(chat); items.delete(all(chat)); messages.delete(all(chat)); }),
  clear: () => change(['chats', 'items', 'messages'], (...s) => s.forEach(x => x.clear())),
};
