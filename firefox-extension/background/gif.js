// Turns recorded frames into an animated GIF, in a worker so that nothing else has to wait.
const toBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });

export function makeGif(frames, options, signal) {
  return new Promise((ok, no) => {
    const worker = new Worker('/background/gif-worker.js');
    const end = (fn, value) => { worker.terminate(); signal?.removeEventListener('abort', quit); fn(value); };
    const quit = () => end(no, new Error('Cancelled.'));
    signal?.addEventListener('abort', quit);
    worker.onmessage = e => (e.data.error ? end(no, new Error('Could not make the GIF: ' + e.data.error)) : toBase64(new Blob([e.data.bytes])).then(s => end(ok, s), x => end(no, x)));
    worker.onerror = e => end(no, new Error('Could not make the GIF: ' + e.message));
    worker.postMessage({ frames, options });
  });
}
