// Makes files from what Claude writes in the chat, for the user to save: tables as real spreadsheets, and text.
const KINDS = {
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Spreadsheet'], csv: ['text/csv', 'Table'],
  html: ['text/html', 'Web page'], md: ['text/markdown', 'Text'], txt: ['text/plain', 'Text'], json: ['application/json', 'Data'], ics: ['text/calendar', 'Calendar'], vcf: ['text/vcard', 'Contacts'],
};
const ALIAS = { xls: 'xlsx', htm: 'html', markdown: 'md' };
const utf8 = text => new TextEncoder().encode(text);

// Anything a computer might run when it is opened gets .txt at the end.
function nameOf(name, taken) {
  const clean = name.split(/[/\\]/).pop().replace(/[\p{C}<>:"|?*]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  const m = /^(.+)\.([a-z\d]+)$/i.exec(clean), given = m?.[2].toLowerCase(), ext = ALIAS[given] || given, known = Object.hasOwn(KINDS, ext);
  const stem = ((known ? m[1] : clean).slice(0, 80).trim() || 'file'), end = known ? ext : 'txt';
  let full = `${stem}.${end}`;
  for (let i = 2; taken.has(full); i++) full = `${stem} ${i}.${end}`;
  return { name: full, ext: end };
}

export function makeFile(name, content, taken = new Map()) {
  const { name: full, ext } = nameOf(name, taken), [type, kind] = KINDS[ext], file = { name: full, type, kind, odd: [] };
  const text = content.replace(/^\uFEFF/, '');
  if (ext === 'xlsx') file.bytes = spreadsheet(rowsOf(text), file.odd);
  else if (ext === 'csv') file.bytes = utf8('\uFEFF' + table(rowsOf(text), file.odd)); // without this mark, Excel gets letters such as é or € wrong
  else file.bytes = utf8(ext === 'html' ? page(text) : text);
  return file;
}

// The text may come from pages Claude has read, so a report must not run, load, send or open anything by itself.
function page(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html'), rules = doc.createElement('meta'), charset = doc.createElement('meta');
  for (const x of doc.querySelectorAll('script, noscript, template, link, base, iframe, object, embed, meta[http-equiv], meta[charset]')) x.remove();
  rules.httpEquiv = 'Content-Security-Policy';
  rules.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";
  charset.setAttribute('charset', 'utf-8');
  doc.head.prepend(charset, rules);
  return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
}

// ---------- tables ----------
export function rowsOf(csv) {
  const rows = [];
  let row = [];
  for (const [, quoted, bare, end] of csv.replace(/\r\n?/g, '\n').replace(/\n+$/, '').matchAll(/(?:"((?:[^"]|"")*)"|([^,\n]*))(,|\n|$)/g)) {
    row.push(quoted === undefined ? bare : quoted.replaceAll('""', '"'));
    if (end !== ',') { rows.push(row); row = []; }
    if (!end) break;
  }
  return rows;
}

// Only simple formulas: a mistake in one would make Excel call the whole file damaged, and others can fetch things from the web.
const CELL = '\\$?[A-Z]{1,2}\\$?[1-9]\\d{0,5}', PLAIN = '\\d+(?:\\.\\d+)?%?', PART = `(?:${CELL}(?::${CELL})?|${PLAIN})`;
const FUNCTIONS = {
  SUM: n => n.reduce((a, b) => a + b, 0), PRODUCT: n => n.reduce((a, b) => a * b, 1), AVERAGE: n => FUNCTIONS.SUM(n) / n.length,
  MIN: n => n.reduce((a, b) => Math.min(a, b), n[0] ?? 0), MAX: n => n.reduce((a, b) => Math.max(a, b), n[0] ?? 0),
  MEDIAN: n => { const s = n.toSorted((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  COUNT: n => n.length, COUNTA: (_, all) => all.length,
};
const VALUE = `(?:(?:${Object.keys(FUNCTIONS).join('|')})\\(${PART}(?:,${PART})*\\)|${CELL}|${PLAIN})`, SUM = `-?${VALUE}(?:[-+*/]${VALUE})*`, GROUP = `(?:${VALUE}|\\(${SUM}\\))`;
const FORMULA = new RegExp(`^-?${GROUP}(?:[-+*/]${GROUP})*$`);
const formulaIn = text => { const f = text[0] === '=' ? text.slice(1).replace(/\s+/g, '').toUpperCase() : ''; return f.length < 500 && FORMULA.test(f) ? f : ''; };
// Would a spreadsheet program take this for a formula, and is it none of the simple ones? "+41 (0)79" and "- 2 loaves" are fine.
const live = text => { const t = text.trim(); return t[0] === '=' ? !formulaIn(t) : /^[-+@].*(?:[a-z]\s?\(|\|)/is.test(t); };
const isNumber = text => /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) && text.replace(/\D/g, '').length <= 15; // 007 or +41 79 are not amounts, and stay as they are written
const dayOf = text => { // the way spreadsheets count days, or 0 if it isn't a date
  const ms = /^\d{4}-\d\d-\d\d$/.test(text) ? Date.parse(text) : NaN, day = ms / 864e5 + 25569;
  return day > 60 && new Date(ms).toISOString().startsWith(text) ? day : 0;
};

// A cell such as =IMAGE("https://…"&A2), which may come from a page, would send the table's content away. With ' in front it is only text.
function table(rows, odd) {
  const cell = text => { if (live(text)) { odd.push(text.trim()); text = `'${text}`; } return /[",\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
  return rows.map(row => row.map(cell).join(',') + '\r\n').join('');
}

const STYLE = { head: 1, cents: 2, date: 3 }; // places in the list of cellXfs below
const letters = n => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26);
const place = cell => { const [, col, row] = /^([A-Z]+)(\d+)$/.exec(cell); return [[...col].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1, row - 1]; };
const xml = text => text.replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

// Works out the formulas, because previews, and Excel with files from the web, show only results that are in the file.
// Resolves a cell to a number, text, or undefined if it is empty; NaN stands for "can't say".
function calculator(rows) {
  const known = rows.map(() => []), widest = rows.reduce((n, r) => Math.max(n, r.length), 0);
  let depth = 0, looks = 0;
  const cell = (c, r) => {
    if (rows[r]?.[c] === undefined || c in known[r]) return known[r]?.[c];
    const text = rows[r][c].trim(), formula = formulaIn(text);
    known[r][c] = formula ? NaN : text === '' ? undefined : isNumber(text) ? Number(text) : dayOf(text) || text; // NaN until it is worked out, for a formula that leads back to itself
    if (formula && depth < 100) { depth++; known[r][c] = result(formula); depth--; }
    return known[r][c];
  };
  const result = formula => {
    const parts = formula.replaceAll('$', '').match(/\d+(?:\.\d+)?%?|[A-Z]+\d+|[A-Z]+|./g);
    const take = p => parts[0] === p && parts.shift(), plain = p => (p.endsWith('%') ? parseFloat(p) / 100 : Number(p));
    const range = () => {
      const p = parts.shift();
      if (/^\d/.test(p)) return [plain(p)];
      const [a, b] = place(p), [c, d] = take(':') ? place(parts.shift()) : [a, b], out = [];
      for (let y = Math.min(b, d); y <= Math.max(b, d) && y < rows.length; y++) for (let x = Math.min(a, c); x <= Math.max(a, c) && x < widest; x++) { if (++looks > 1e6) return [NaN]; out.push(cell(x, y)); }
      return out;
    };
    const value = () => {
      if (take('-')) return -value();
      if (take('(')) { const v = sum(); take(')'); return v; }
      const p = parts.shift();
      if (FUNCTIONS[p]) { const all = []; do { parts.shift(); all.push(...range()); } while (parts[0] === ','); take(')'); return FUNCTIONS[p](all.filter(v => typeof v === 'number'), all.filter(v => v !== undefined)); }
      const v = /^\d/.test(p) ? plain(p) : cell(...place(p));
      return typeof v === 'string' ? NaN : v ?? 0;
    };
    const product = () => { let v = value(); for (;;) if (take('*')) v *= value(); else if (take('/')) v /= value(); else return v; };
    const sum = () => { let v = product(); for (;;) if (take('+')) v += product(); else if (take('-')) v -= product(); else return v; };
    return sum();
  };
  return cell;
}

// odd: takes the formulas that had to stay text.
function spreadsheet(rows, odd) {
  const widths = [], cents = {}, valueAt = calculator(rows); // cents: the columns with amounts such as 5.80
  const cell = (text, c, r) => {
    if (text === '') return '';
    const col = letters(c), at = `<c r="${col}${r}"`, styled = s => (s ? ` s="${s}"` : '');
    widths[c] = Math.max(widths[c] || 0, ...text.split('\n').slice(0, 20).map(l => l.length));
    if (r > 1) {
      const t = text.trim(), day = dayOf(t), formula = formulaIn(t);
      if (isNumber(t)) { cents[col] = /\.\d\d$/.test(t); return `${at}${styled(cents[col] && STYLE.cents)}><v>${t}</v></c>`; }
      if (day) return `${at}${styled(STYLE.date)}><v>${day}</v></c>`;
      if (formula) {
        const amount = !formula.includes('COUNT') && [...formula.matchAll(/([A-Z]+)\$?\d/g)].some(m => cents[m[1]]), v = valueAt(c, r - 1);
        cents[col] ||= amount;
        return `${at}${styled(amount && STYLE.cents)}><f>${formula}</f>${Number.isFinite(v) ? `<v>${Number(v.toPrecision(15))}</v>` : ''}</c>`;
      }
      if (t[0] === '=') odd.push(t);
    }
    return `${at}${styled(r === 1 && STYLE.head)} t="inlineStr"><is><t xml:space="preserve">${xml(text.slice(0, 32767))}</t></is></c>`;
  };
  const data = rows.slice(0, 1048576).map((row, i) => `<row r="${i + 1}">${row.slice(0, 16384).map((text, c) => cell(text, c, i + 1)).join('')}</row>`).join('');
  const cols = Array.from(widths, (w = 0, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, w)) + 2}" customWidth="1"/>`).join('');
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', links = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pack = 'http://schemas.openxmlformats.org/package/2006', types = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const part = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`, to = (n, what, file) => `<Relationship Id="rId${n}" Type="${links}/${what}" Target="${file}"/>`;
  return zip({
    '[Content_Types].xml': part(`<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${types}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${types}.styles+xml"/></Types>`),
    '_rels/.rels': part(`<Relationships xmlns="${pack}/relationships">${to(1, 'officeDocument', 'xl/workbook.xml')}</Relationships>`),
    'xl/workbook.xml': part(`<workbook xmlns="${main}" xmlns:r="${links}"><bookViews><workbookView/></bookViews><sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`),
    'xl/_rels/workbook.xml.rels': part(`<Relationships xmlns="${pack}/relationships">${to(1, 'worksheet', 'worksheets/sheet1.xml')}${to(2, 'styles', 'styles.xml')}</Relationships>`),
    'xl/styles.xml': part(`<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    'xl/worksheets/sheet1.xml': part(`<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols && `<cols>${cols}</cols>`}<sheetData>${data}</sheetData></worksheet>`),
  });
}

// ---------- a zip archive, which is what a spreadsheet file is, without compression ----------
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const checksum = bytes => { let c = ~0; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
function numbers(...list) { // [bytes, value], little-endian
  const out = [];
  for (const [bytes, value] of list) for (let i = 0; i < bytes; i++) out.push((value >>> (8 * i)) & 255);
  return Uint8Array.from(out);
}
function zip(files) {
  const body = [], index = [], size = list => list.reduce((n, b) => n + b.length, 0), entries = Object.entries(files);
  for (const [name, text] of entries) {
    const title = utf8(name), data = utf8(text), facts = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 33], [4, checksum(data)], [4, data.length], [4, data.length], [2, title.length], [2, 0]];
    index.push(numbers([4, 0x02014b50], [2, 20], ...facts, [2, 0], [2, 0], [2, 0], [4, 0], [4, size(body)]), title);
    body.push(numbers([4, 0x04034b50], ...facts), title, data);
  }
  const all = [...body, ...index, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size(index)], [4, size(body)], [2, 0])];
  const out = new Uint8Array(size(all));
  let at = 0;
  for (const b of all) { out.set(b, at); at += b.length; }
  return out;
}
