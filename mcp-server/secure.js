// Shared secret, one-time pairing code and message encryption for the link to Firefox.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOKEN_FILE = path.join(os.homedir(), '.claude-firefox-token');

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

// The token is shared by every bridge this user runs, so Firefox only has to be paired once.
function loadToken() {
  const read = () => fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  try {
    const token = read();
    if (token.length >= 16) {
      if (process.platform !== 'win32' && fs.statSync(TOKEN_FILE).mode & 0o077) fs.chmodSync(TOKEN_FILE, 0o600);
      return token;
    }
    fs.unlinkSync(TOKEN_FILE);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const token = crypto.randomBytes(32).toString('hex');
  try {
    // 'wx' fails if another session created the file a moment ago; use that one then.
    fs.writeFileSync(TOKEN_FILE, token + '\n', { mode: 0o600, flag: 'wx' });
    return token;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return read();
  }
}

// ---------- pairing code ----------
// The user reads the code in Claude and types it into Firefox. It proves both sides to each other,
// after which the bridge hands over the token, encrypted.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_LIFE = 10 * 60 * 1000;
const PBKDF2_ROUNDS = 310000;

class PairingCode {
  constructor() { this.code = null; }
  current() {
    if (!this.code || Date.now() > this.expires || this.tries >= 5) {
      this.code = Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
      this.expires = Date.now() + CODE_LIFE;
      this.tries = 0;
    }
    return this.code.slice(0, 4) + '-' + this.code.slice(4);
  }
  // Returns the encrypted token, or null if the code was wrong, used up or never shown.
  async redeem({ bridge, nonce, client, mac }, token) {
    if (!this.code || Date.now() > this.expires || this.tries >= 5) return null;
    this.tries++;
    const code = this.code;
    const key = await new Promise((ok, no) =>
      crypto.pbkdf2(code, 'fox-bridge pair|' + nonce, PBKDF2_ROUNDS, 32, 'sha256', (e, k) => (e ? no(e) : ok(k))));
    const about = [bridge, nonce, client].join('|');
    if (!same(hmac(key, 'client|' + about), Buffer.from(String(mac), 'hex'))) return null;
    if (this.code !== code) return null; // redeemed by a parallel request
    this.code = null;
    return seal(hmac(key, 'box|' + about), 1, 1, Buffer.from(token)).toString('base64');
  }
}

// ---------- encrypted messages ----------
// AES-256-GCM. The 12-byte IV is the direction (4 bytes) and a counter (8 bytes), sent in front.
function seal(key, direction, counter, plain) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(direction, 0);
  iv.writeBigUInt64BE(BigInt(counter), 4);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
}
function unseal(key, direction, data) {
  if (data.length < 28 || data.readUInt32BE(0) !== direction) throw new Error('bad message');
  const d = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(12, data.length - 16)), d.final()]);
  return { counter: Number(data.readBigUInt64BE(4)), plain };
}

// One authenticated conversation with one Firefox add-on.
const TO_ADDON = 1, TO_BRIDGE = 2;
class Channel {
  constructor(key) { this.key = key; this.sent = 0; this.seen = new Set(); this.highest = 0; }
  pack(message) { return seal(this.key, TO_ADDON, ++this.sent, Buffer.from(JSON.stringify(message))); }
  unpack(data) {
    const { counter, plain } = unseal(this.key, TO_BRIDGE, data);
    // Requests can overtake each other, so accept any unused counter that isn't far behind.
    if (this.seen.has(counter) || counter <= this.highest - 2000) throw new Error('replayed message');
    this.seen.add(counter);
    if (counter > this.highest) this.highest = counter;
    if (this.seen.size > 4000) for (const n of this.seen) if (n <= this.highest - 2000) this.seen.delete(n);
    return JSON.parse(plain.toString('utf8'));
  }
}

// Mutual proof that both sides know the token. Neither side ever sends it.
function handshake(token, { bridge, nonce, client, device }) {
  const key = hmac(token, 'fox-bridge v2');
  const about = [bridge, nonce, client, device].join('|');
  return {
    client: hmac(key, 'client|' + about),
    server: hmac(key, 'server|' + about),
    session: hmac(key, 'session|' + about),
  };
}

module.exports = { TOKEN_FILE, loadToken, PairingCode, Channel, handshake, same };
