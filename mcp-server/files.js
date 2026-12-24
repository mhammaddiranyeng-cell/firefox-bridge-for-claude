// Files going to and from the user's disk.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_TOTAL = 10 * 1024 * 1024;
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', xml: 'application/xml', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};
const mimeOf = name => MIME[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';

// Files that hold keys or passwords are never uploaded, whatever a page talks Claude into.
const SECRET_NAME = /^(\.env(\..+)?|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|\.htpasswd|credentials(\.json)?|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)|\.claude-firefox-token|key[34]\.db|logins\.json|cookies\.sqlite|login data|web data|local state|cookies|wallet\.dat|\..*_history|.*\.env|\.vault-token)$/i;
const SECRET_FOLDER = /[\\/](\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.azure|gcloud|anthropic|gh|1password|bitwarden|keychains|\.password-store|\.claude)[\\/]/i;

function readUploads({ paths = [], files = [] }) {
  if (!paths.length && !files.length) throw new Error('Give the files to upload in paths (or files).');
  let total = 0;
  const add = size => { total += size; if (total > MAX_TOTAL) throw new Error('The files are over 10 MB in total, which is the limit.'); };
  const out = paths.map(p => {
    if (!path.isAbsolute(p)) throw new Error(`"${p}" is not an absolute path.`);
    let fd;
    try {
      const real = fs.realpathSync(p); // judge the file a link points to, not the link
      if ([p, real].some(q => SECRET_NAME.test(path.basename(q)) || SECRET_FOLDER.test(q))) throw new Error(`"${p}" looks like it holds keys or passwords, so it can't be uploaded.`);
      fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) throw new Error(`"${p}" is not a file.`);
      if (stat.nlink > 1) throw new Error(`"${p}" has more than one name on disk (a hard link), so it can't be checked. Copy it first.`);
      add(stat.size);
      return { name: path.basename(p), path: real, type: mimeOf(p), data: fs.readFileSync(fd).toString('base64') };
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error(`There is no file at "${p}".`);
      if (e.code) throw new Error(`"${p}" can't be read (${e.code}).`);
      throw e;
    } finally { if (fd !== undefined) fs.closeSync(fd); }
  });
  for (const f of files) {
    if (!f || typeof f.name !== 'string' || typeof f.content !== 'string') throw new Error('Each entry in files needs a name and content.');
    const data = Buffer.from(f.content, f.encoding === 'base64' ? 'base64' : 'utf8');
    add(data.length);
    out.push({ name: path.basename(f.name), type: typeof f.type === 'string' ? f.type : mimeOf(f.name), data: data.toString('base64') });
  }
  return out;
}

// Write a new file without ever replacing one: "name.gif", then "name (1).gif", and so on.
function saveNew(folder, name, data) {
  fs.mkdirSync(folder, { recursive: true });
  const clean = path.basename(String(name)).replace(/[\u0000-\u001f<>:"|?*\\/]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
  const ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let i = 0; i < 1000; i++) {
    const target = path.join(folder, i ? `${stem} (${i})${ext}` : clean);
    try { fs.writeFileSync(target, data, { flag: 'wx' }); return target; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new Error('Could not find a free file name.');
}
const downloads = () => path.join(os.homedir(), 'Downloads');
let shots;
const screenshots = () => (shots ||= fs.mkdtempSync(path.join(os.tmpdir(), 'fox-bridge-')));

module.exports = { readUploads, saveNew, downloads, screenshots };
