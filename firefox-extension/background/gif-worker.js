// A small GIF writer: draws each step, picks 255 colors per frame, stores only what changed, and
// compresses with the LZW variant that GIF uses.
'use strict';
const ACCENT = '#d97757', INK = '#262624';

class Out {
  constructor() { this.a = new Uint8Array(1 << 20); this.n = 0; }
  room(k) { if (this.n + k > this.a.length) { const b = new Uint8Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; } }
  byte(...v) { this.room(v.length); for (const b of v) this.a[this.n++] = b; }
  word(...v) { for (const w of v) this.byte(w & 255, (w >> 8) & 255); }
  text(s) { for (const c of s) this.byte(c.charCodeAt(0)); }
  bytes() { return this.a.slice(0, this.n); }
}

// Which code stands for a color after another code. Every entry also says for which round it was made, so that the
// table, which is full every few thousand pixels, doesn't have to be emptied each time.
const table = new Int32Array(1 << 20);
let round = 0;
const newRound = () => { if (++round === 1 << 19) { table.fill(0); round = 1; } };
function lzw(out, pixels, bits) {
  out.byte(bits);
  newRound();
  const clear = 1 << bits, end = clear + 1;
  let size = bits + 1, next = end + 1, acc = 0, have = 0, block = new Uint8Array(255), used = 0;
  const flush = () => { if (!used) return; out.byte(used); out.room(used); out.a.set(block.subarray(0, used), out.n); out.n += used; used = 0; };
  const put = code => { acc |= code << have; have += size; while (have >= 8) { block[used++] = acc & 255; acc >>>= 8; have -= 8; if (used === 255) flush(); } };
  put(clear);
  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const key = (prefix << 8) | pixels[i], hit = table[key];
    if (hit >> 12 === round) { prefix = hit & 4095; continue; }
    put(prefix);
    if (next < 4096) { table[key] = (round << 12) | next++; if (next - 1 === 1 << size && size < 12) size++; }
    else { put(clear); newRound(); size = bits + 1; next = end + 1; }
    prefix = pixels[i];
  }
  put(prefix); put(end);
  if (have > 0) { block[used++] = acc & 255; if (used === 255) flush(); }
  flush();
  out.byte(0);
}

// Median cut over a histogram with 5 bits per channel.
function palette(rgba, step) {
  const count = new Uint32Array(32768), sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)];
  for (let i = 0; i < rgba.length; i += 4 * step) { const k = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3); count[k]++; for (let c = 0; c < 3; c++) sum[c][k] += rgba[i + c]; }
  const bins = []; for (let k = 0; k < 32768; k++) if (count[k]) bins.push(k);
  const channel = [k => k >> 10, k => (k >> 5) & 31, k => k & 31];
  const box = list => { let best = 0, wide = -1, n = 0; for (let c = 0; c < 3; c++) { let lo = 31, hi = 0; for (const k of list) { const v = channel[c](k); if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo > wide) { wide = hi - lo; best = c; } } for (const k of list) n += count[k]; return { list, best, wide, n, worth: wide * Math.sqrt(n) }; };
  const boxes = [box(bins)];
  while (boxes.length < 255) {
    let at = -1; for (let i = 0; i < boxes.length; i++) if (boxes[i].wide > 0 && boxes[i].list.length > 1 && (at < 0 || boxes[i].worth > boxes[at].worth)) at = i;
    if (at < 0) break;
    const b = boxes[at], ch = channel[b.best]; b.list.sort((x, y) => ch(x) - ch(y));
    let half = 0, i = 0; while (i < b.list.length - 1 && half + count[b.list[i]] <= b.n / 2) half += count[b.list[i++]];
    i = Math.max(1, i);
    boxes.splice(at, 1, box(b.list.slice(0, i)), box(b.list.slice(i)));
  }
  const colors = boxes.map(b => { const s = [0, 0, 0]; for (const k of b.list) for (let c = 0; c < 3; c++) s[c] += sum[c][k]; return s.map(v => Math.round(v / b.n)); });
  const known = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => { let best = 0, least = Infinity; for (let i = 0; i < colors.length; i++) { const c = colors[i], d = (c[0] - r) ** 2 * 2 + (c[1] - g) ** 2 * 4 + (c[2] - b) ** 2 * 3; if (d < least) { least = d; best = i; } } return best; };
  return { colors, index: (r, g, b) => { const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); return known[k] >= 0 ? known[k] : (known[k] = nearest(r, g, b)); } };
}

function decorate(x, w, h, { step, show, options, progress }) {
  const on = k => options[k] !== false, r = Math.max(10, w / 45);
  const dot = (p, size, alpha) => { x.globalAlpha = alpha; x.beginPath(); x.arc(p.x * w, p.y * h, size, 0, 7); };
  if (show === 'before' && step.at) {
    x.strokeStyle = x.fillStyle = ACCENT; x.lineWidth = 3;
    if (step.to && on('showDragPaths')) {
      const a = { x: step.at.x * w, y: step.at.y * h }, b = { x: step.to.x * w, y: step.to.y * h }, turn = Math.atan2(b.y - a.y, b.x - a.x);
      x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke();
      x.beginPath(); x.moveTo(b.x, b.y); for (const d of [2.6, -2.6]) x.lineTo(b.x + 14 * Math.cos(turn + d), b.y + 14 * Math.sin(turn + d)); x.fill();
      dot(step.at, r / 2, 1); x.fill();
    } else if (on('showClickIndicators') && !step.to) { dot(step.at, r, .3); x.fill(); x.globalAlpha = 1; for (let i = 0; i < (step.count || 1); i++) { dot(step.at, r + i * 5, 1); x.stroke(); } }
    x.globalAlpha = 1;
  }
  const size = Math.max(12, Math.round(w / 55)); x.font = `600 ${size}px sans-serif`; x.textBaseline = 'middle';
  if (step.label && on('showActionLabels')) {
    let s = step.label; while (s.length > 4 && x.measureText(s).width > w * .7) s = s.slice(0, -2).replace(/…?$/, '…');
    const tw = x.measureText(s).width, y = h - size * 2.6;
    x.fillStyle = INK; x.beginPath(); x.roundRect((w - tw) / 2 - 12, y, tw + 24, size * 1.9, size); x.fill();
    x.fillStyle = '#fff'; x.fillText(s, (w - tw) / 2, y + size * .97);
  }
  if (on('showWatermark')) { x.font = `600 ${size * .85}px sans-serif`; const s = 'Fox Bridge', tw = x.measureText(s).width; x.fillStyle = '#ffffffcc'; x.fillRect(w - tw - 14, 6, tw + 8, size * 1.4); x.fillStyle = ACCENT; x.fillText(s, w - tw - 10, 6 + size * .72); }
  if (on('showProgressBar')) { x.fillStyle = '#00000022'; x.fillRect(0, h - 4, w, 4); x.fillStyle = ACCENT; x.fillRect(0, h - 4, w * progress, 4); }
}

const MOST = 30e6; // bytes. The way to Claude Code takes up to 64 MB of text, and a larger GIF is of little use to anyone.
async function make({ frames, options }) {
  for (const scale of [1, .5, .25]) { const bytes = await draw(frames, options, scale); if (bytes) return bytes; }
  throw new Error('it would be too big. Record fewer steps.');
}
const picture = data => createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/jpeg' }));

// The finished GIF, or null if it gets too big.
async function draw(frames, options, scale) {
  // A step is shown twice: on the picture before it, with the click drawn in, and then with its result.
  const twice = (f, i) => f.step.kind !== 'look' && (!!f.before || i > 0);
  const total = frames.reduce((n, f, i) => n + (twice(f, i) ? 2 : 1), 0), sample = Math.max(1, Math.round((options.quality || 10) / 3));
  const out = new Out();
  let w, h, x, last = null, before = null, n = 0;
  for (const [i, f] of frames.entries()) {
    const now = await picture(f.data), shots = [{ picture: now, show: 'after', ms: i === frames.length - 1 ? 2500 : 900 }]; // decoded one by one: all at once could fill the memory
    if (twice(f, i)) shots.unshift({ picture: f.before ? await picture(f.before) : last, show: 'before', ms: f.step.at ? 800 : 500 });
    if (!i) {
      w = Math.max(1, Math.round(now.width * scale)); h = Math.max(1, Math.round(now.height * scale));
      x = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      out.text('GIF89a'); out.word(w, h); out.byte(0x70, 0, 0);
      out.byte(0x21, 0xff, 11); out.text('NETSCAPE2.0'); out.byte(3, 1); out.word(0); out.byte(0);
    }
    for (const s of shots) {
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
      const k = Math.min(w / s.picture.width, h / s.picture.height); // the window may have been resized
      x.drawImage(s.picture, 0, 0, s.picture.width * k, s.picture.height * k);
      decorate(x, w, h, { step: f.step, show: s.show, options, progress: ++n / total });
      before = add(out, x.getImageData(0, 0, w, h).data, before, w, h, s.ms, sample);
      if (out.n > MOST || (n >= 10 && out.n / n * total > 2 * MOST)) return null; // too big, or sure to be in the end
    }
    if (f.before && shots.length > 1) shots[0].picture.close();
    last?.close(); last = now;
  }
  out.byte(0x3b);
  return out.bytes();
}
// Adds one image, of which only the part that changed is stored. Returns its pixels, to compare the next one with.
function add(out, px, before, w, h, ms, sample) {
  const now = new Uint32Array(px.buffer);
  let l = 0, t = 0, r = w - 1, b = h - 1;
  if (before) {
    l = w; t = h; r = b = -1;
    for (let y = 0, i = 0; y < h; y++) for (let q = 0; q < w; q++, i++) if (now[i] !== before[i]) { if (q < l) l = q; if (q > r) r = q; if (y < t) t = y; b = y; }
    if (r < 0) { l = t = r = b = 0; }
  }
  const fw = r - l + 1, fh = b - t + 1, part = new Uint8ClampedArray(fw * fh * 4), pixels = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++) part.set(px.subarray(((y + t) * w + l) * 4, ((y + t) * w + l + fw) * 4), y * fw * 4);
  const { colors, index } = palette(part, part.length > 400000 ? sample : 1), clearIndex = 255;
  for (let y = 0, i = 0; y < fh; y++) for (let q = 0; q < fw; q++, i++) { const at = (y + t) * w + l + q; pixels[i] = before && now[at] === before[at] ? clearIndex : index(part[i * 4], part[i * 4 + 1], part[i * 4 + 2]); }
  out.byte(0x21, 0xf9, 4, before ? 0x05 : 0x04); out.word(Math.round(ms / 10)); out.byte(clearIndex, 0);
  out.byte(0x2c); out.word(l, t, fw, fh); out.byte(0x87);
  for (let i = 0; i < 256; i++) out.byte(...(colors[i] || [0, 0, 0]));
  lzw(out, pixels, 8);
  return now;
}

if (typeof self !== 'undefined' && self.postMessage) self.onmessage = e => make(e.data).then(bytes => self.postMessage({ bytes }), x => self.postMessage({ error: String(x?.message || x) }));
if (typeof module !== 'undefined') module.exports = { Out, lzw, palette };
