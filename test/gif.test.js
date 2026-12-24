// Checks the GIF writer by reading its output back the way an image viewer does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Out, lzw, palette } = require('../firefox-extension/background/gif-worker.js');

function unpack(data) {
  const bits = data[0], body = [], out = [], clear = 1 << bits;
  let at = 1, pos = 0, size, table, last;
  for (; data[at]; at += data[at] + 1) body.push(...data.subarray(at + 1, at + 1 + data[at]));
  assert.equal(at, data.length - 1, 'nothing may follow the end mark');
  const read = n => { let v = 0; for (let i = 0; i < n; i++, pos++) v |= ((body[pos >> 3] >> (pos & 7)) & 1) << i; return v; };
  const restart = () => { size = bits + 1; table = Array.from({ length: clear + 2 }, (_, i) => [i]); last = null; };
  restart();
  for (;;) {
    const code = read(size);
    if (code === clear) { restart(); continue; }
    if (code === clear + 1) return out;
    const word = table[code] || [...last, last[0]];
    for (const p of word) out.push(p);
    if (last && table.length < 4096) table.push([...last, word[0]]);
    if (table.length === 1 << size && size < 12) size++;
    last = word;
  }
}

test('pixels come out of the compression as they went in', () => {
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const cases = {
    'a single pixel': [5], 'two pixels': [5, 5], 'one color': Array(60000).fill(9), 'two colors': Array.from({ length: 40000 }, (_, i) => (i % 97 < 40 ? 3 : 200)),
    noise: Array.from({ length: 60000 }, () => random(256)), 'text on white': Array.from({ length: 80000 }, (_, i) => (i % 800 < 300 && random(4) === 0 ? random(12) : 0)),
    ...Object.fromEntries([3837, 3838, 3839, 3840, 3841, 3842].map(n => [`${n} pixels, around where the table is full`, Array.from({ length: n }, () => random(256))])),
  };
  for (const [name, pixels] of Object.entries(cases)) {
    const out = new Out();
    lzw(out, Uint8Array.from(pixels), 8);
    assert.deepEqual(unpack(out.bytes()), pixels, name);
  }
});

test('a picture with few colors keeps them exactly', () => {
  const colors = [[255, 255, 255], [38, 38, 36], [217, 119, 87], [0, 96, 223]];
  const { colors: found, index } = palette(Uint8ClampedArray.from(Array.from({ length: 400 }, (_, i) => [...colors[i % 4], 255]).flat()), 1);
  for (const c of colors) assert.deepEqual(found[index(...c)], c);
});
