// Encryption for the local link to the bridge. The bridge's half is mcp-server/secure.js.
const enc = new TextEncoder(), dec = new TextDecoder();
const subtle = globalThis.crypto.subtle;
const TO_ADDON = 1, TO_BRIDGE = 2;
const PBKDF2_ROUNDS = 310000;

export const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));

async function hmac(key, text) {
  const k = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', k, enc.encode(text)));
}
const aes = key => subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);

function iv(direction, counter) {
  const b = new Uint8Array(12), v = new DataView(b.buffer);
  v.setUint32(0, direction);
  v.setBigUint64(4, BigInt(counter));
  return b;
}

// Prove that we know the token, and learn what the bridge must answer to prove the same.
export async function handshake(token, { bridge, nonce, client, device }) {
  const key = await hmac(enc.encode(token), 'fox-bridge v2');
  const about = [bridge, nonce, client, device].join('|');
  return {
    client: hex(await hmac(key, 'client|' + about)),
    server: hex(await hmac(key, 'server|' + about)),
    channel: new Channel(await aes(await hmac(key, 'session|' + about))),
  };
}

// First connection: the code the user typed proves both sides to each other.
export async function pairing(code, { bridge, nonce, client }) {
  const base = await subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const key = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('fox-bridge pair|' + nonce), iterations: PBKDF2_ROUNDS }, base, 256));
  const about = [bridge, nonce, client].join('|');
  return {
    mac: hex(await hmac(key, 'client|' + about)),
    async open(box) {
      const data = Uint8Array.from(atob(box), c => c.charCodeAt(0));
      const k = await aes(await hmac(key, 'box|' + about));
      return dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, k, data.subarray(12)));
    },
  };
}

export class Channel {
  constructor(key) { this.key = key; this.sent = 0; this.seen = new Set(); this.highest = 0; }
  async pack(message) {
    const v = iv(TO_BRIDGE, ++this.sent);
    const body = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: v }, this.key, enc.encode(JSON.stringify(message))));
    const out = new Uint8Array(12 + body.length);
    out.set(v); out.set(body, 12);
    return out;
  }
  async unpack(buffer) {
    const data = new Uint8Array(buffer);
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.length < 28 || v.getUint32(0) !== TO_ADDON) throw new Error('bad message');
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, this.key, data.subarray(12));
    const counter = Number(v.getBigUint64(4));
    if (this.seen.has(counter) || counter <= this.highest - 2000) throw new Error('replayed message');
    this.seen.add(counter);
    if (counter > this.highest) this.highest = counter;
    if (this.seen.size > 4000) for (const n of this.seen) if (n <= this.highest - 2000) this.seen.delete(n);
    return JSON.parse(dec.decode(plain));
  }
}
