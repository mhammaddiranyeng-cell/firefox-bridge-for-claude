// Turns Claude's Markdown into page elements. Nothing is ever read as HTML, and pictures become links,
// so an answer can't load or send anything by itself.
import { el, copyButton } from './common.js';

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*]*[^\s*])\*|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*[^\s_])_(?![\p{L}\p{N}_])|!?\[([^\]]{0,500})\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>"`]*[^\s<>"`.,:;!?'*_)\]])|\\([!-/:-@[-`{-~])/gu;

function link(label, address) {
  let url;
  try { url = new URL(address); } catch { return label; }
  return /^(https?|mailto):$/.test(url.protocol) ? el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer', title: url.href }, label) : label;
}
function inline(text) {
  if (text.length > 10000) return [text]; // not worth the time
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [, ticks, code, bold, gone, star, under, label, address, bare, escaped] = m;
    if (ticks) out.push(el('code', {}, code.trim()));
    else if (bold) out.push(el('strong', {}, inline(bold)));
    else if (gone) out.push(el('s', {}, inline(gone)));
    else if (star || under) out.push(el('em', {}, inline(star || under)));
    else if (address) out.push(link(label ? inline(label) : address, address));
    else if (bare) out.push(link(bare, bare));
    else out.push(escaped);
  }
  out.push(text.slice(at));
  return out.flat().filter(x => x !== '');
}
const cells = row => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).slice(0, 50).map(c => inline(c.trim().replace(/\\\|/g, '|')));

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/, RULE = /^\s*([-*_])(\s*\1){2,}\s*$/, FENCE = /^\s*(```+|~~~+)/, HEAD = /^\s{0,3}(#{1,6})\s+(\S.*)$/, QUOTE = /^\s*>\s?/;
// These two are written out, because as patterns they could take minutes on odd text.
const underTableHead = line => line.length < 2000 && line.trim().replace(/^\||\|$/g, '').split('|').every(cell => /^:?-+:?$/.test(cell.trim()));
function heading(words) { // without the closing #s
  const t = words.trimEnd();
  let n = t.length;
  while (t[n - 1] === '#') n--;
  return n === 0 || /\s/.test(t[n - 1]) ? t.slice(0, n).trimEnd() : t;
}
const indent = line => line.match(/^\s*/)[0].length;

export function markdown(text, depth = 0) {
  if (depth > 8) return [el('p', {}, text)];
  const lines = String(text).replace(/\r/g, '').split('\n'), out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    let m;
    if (!line.trim()) i++;
    else if ((m = FENCE.exec(line))) {
      const code = [], end = m[1];
      for (i++; i < lines.length && !lines[i].trim().startsWith(end); i++) code.push(lines[i]);
      i++;
      out.push(el('div', { class: 'code-block' }, el('pre', {}, el('code', {}, code.join('\n'))), copyButton(code.join('\n'))));
    } else if ((m = HEAD.exec(line))) { out.push(el(m[1].length < 3 ? 'h2' : 'h3', {}, inline(heading(m[2])))); i++; }
    else if (RULE.test(line)) { out.push(el('hr', {})); i++; }
    else if (QUOTE.test(line)) {
      const quote = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) quote.push(lines[i].replace(QUOTE, ''));
      out.push(el('blockquote', {}, markdown(quote.join('\n'), depth + 1)));
    } else if (line.includes('|') && lines[i + 1]?.includes('-') && underTableHead(lines[i + 1])) {
      const rows = [];
      const head = cells(line);
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      out.push(el('div', { class: 'table' }, el('table', {}, el('thead', {}, el('tr', {}, head.map(c => el('th', {}, c)))), el('tbody', {}, rows.map(r => el('tr', {}, r.map(c => el('td', {}, c))))))));
    } else if ((m = ITEM.exec(line))) {
      const base = indent(line), numbered = /\d/.test(m[2]), items = [];
      for (; i < lines.length; i++) {
        const next = ITEM.exec(lines[i]);
        if (next && indent(lines[i]) <= base + 1) { if (/\d/.test(next[2]) !== numbered) break; items.push([next[3]]); }
        else if (!lines[i].trim()) { const after = lines[i + 1]; if (!after?.trim() || (indent(after) <= base && !ITEM.test(after))) break; items.at(-1).push(''); }
        else if (indent(lines[i]) > base || !(FENCE.test(lines[i]) || HEAD.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]))) items.at(-1).push(lines[i].slice(Math.min(indent(lines[i]), base + 2)));
        else break;
      }
      out.push(el(numbered ? 'ol' : 'ul', numbered ? { start: parseInt(m[2], 10) } : {}, items.map(item => {
        const inside = markdown(item.join('\n').replace(/^\[ \]\s/, '☐ ').replace(/^\[x\]\s/i, '☑ '), depth + 1);
        return el('li', {}, inside[0]?.localName === 'p' ? [...inside[0].childNodes, ...inside.slice(1)] : inside); // no paragraph around a single line
      })));
    } else {
      const words = [line];
      for (i++; i < lines.length && lines[i].trim() && ![FENCE, HEAD, RULE, QUOTE, ITEM].some(r => r.test(lines[i])); i++) words.push(lines[i]);
      out.push(el('p', {}, words.flatMap((w, n) => (n ? [el('br', {}), ...inline(w.trim())] : inline(w.trim())))));
    }
  }
  return out;
}
