// Tries a pattern on console messages and answers with the numbers of those that match. See logs.js.
'use strict';
onmessage = ({ data: { pattern, lines } }) => {
  let re;
  try { re = new RegExp(pattern, 'i'); } catch { postMessage({}); return; }
  postMessage({ found: lines.flatMap((line, i) => (re.test(line) ? [i] : [])) });
};
