const $ = id => document.getElementById(id);
browser.storage.local.get(['port', 'token']).then(v => { $('port').value = v.port || 18765; $('token').value = v.token || ''; });
browser.runtime.sendMessage('status').then(s => $('status').textContent = s);
$('save').onclick = async () => {
  await browser.storage.local.set({ port: Number($('port').value) || 18765, token: $('token').value.trim() });
  $('status').textContent = 'Saved – connecting…';
  setTimeout(() => browser.runtime.sendMessage('status').then(s => $('status').textContent = s), 1500);
};
