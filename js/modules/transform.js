import { h, section, dissolveClear, segmented, tabs, tick, button, iconButton, debounce, byteLen, fmt, plural, setStatus, revealBlock, stagger, breakable, layout, pane } from '../motion.js';

const MAX = 2_000_000;
const DEPTH = 400;

/* ---------- JSON ---------- */
export class JsonError extends Error {
  constructor(message, pos) { super(message); this.pos = pos; }
}
const KIND = { '{': 'an object', '[': 'an array', '"': 'a string' };

/* True when a JavaScript number cannot hold this literal exactly, such as 90071992547409931 or 1e400. */
export function isLossy(literal) {
  const parts = (s) => {
    const m = s.match(/^-?(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
    if (!m) return s;
    const digits = `${m[1]}${m[2] || ''}`.replace(/^0+/, '');
    const kept = digits.replace(/0+$/, '');
    return kept ? `${kept}e${Number(m[3] || 0) - (m[2] || '').length + digits.length - kept.length}` : '0';
  };
  return parts(literal) !== parts(String(Number(literal)));
}

/* A strict reader that returns raw tokens. Formatting from tokens keeps big numbers and duplicate keys exactly as typed. */
export function tokenizeJson(src) {
  const toks = [];
  const dupes = [];
  let i = 0, big = 0;
  const fail = (m, p = i) => { throw new JsonError(m, p); };
  const ws = () => { while (i < src.length && ' \t\n\r'.includes(src[i])) i++; if (src[i] === '\uFEFF') fail('Remove the invisible byte order mark.'); if (src[i] === '/' && '/*'.includes(src[i + 1])) fail('JSON does not allow comments. Remove this one.'); };
  const str = () => {
    const start = i++;
    for (;;) {
      if (i >= src.length) fail('This string never closes. Add a double quote.', start);
      const c = src[i];
      if (c === '"') { i++; return src.slice(start, i); }
      if (c === '\\') {
        const e = src[i + 1];
        if (e === 'u') { if (!/^[0-9a-f]{4}$/i.test(src.slice(i + 2, i + 6))) fail('\\u needs 4 hex digits after it.'); i += 6; } else if (e && '"\\/bfnrt'.includes(e)) i += 2;
        else fail(`"\\${e ?? ''}" is not a JSON escape. Write a literal backslash as "\\\\".`);
      } else if (c < ' ') fail(c === '\n' ? 'A string cannot span lines. Close it, or write the break as \\n.' : 'Write control characters inside strings as escapes, such as \\t.');
      else i++;
    }
  };
  const value = (depth) => {
    if (depth > DEPTH) fail(`This is nested more than ${DEPTH} levels deep.`);
    ws();
    const c = src[i];
    if (c === undefined) fail('The JSON ends too early. A value is missing here.');
    if (c === '"') { toks.push(['str', str()]); return; }
    if (c === '{' || c === '[') {
      const start = i, close = c === '{' ? '}' : ']';
      const keys = new Set();
      toks.push(['p', c]); i++; ws();
      if (src[i] === close) { toks.push(['p', close]); i++; return; }
      for (;;) {
        ws();
        if (c === '{') {
          if (src[i] === undefined) fail(`This object never closes. Add "}".`, start);
          if (src[i] === "'") fail('Use double quotes around keys, not single quotes.');
          if (src[i] !== '"') fail(/[\w$]/.test(src[i]) ? 'Put double quotes around this key.' : `Expected a key in double quotes, found "${src[i]}".`);
          const k = str();
          if (keys.has(k)) dupes.push(k); keys.add(k);
          toks.push(['key', k]); ws();
          if (src[i] !== ':') fail('Add a colon between the key and its value.');
          toks.push(['p', ':']); i++;
        }
        value(depth + 1); ws();
        if (src[i] === ',') {
          const comma = i; i++; ws();
          if (src[i] === close) fail('Remove this trailing comma.', comma);
          toks.push(['p', ',']); continue;
        }
        if (src[i] === close) { toks.push(['p', close]); i++; return; }
        if (src[i] === undefined) fail(`This ${c === '{' ? 'object' : 'array'} never closes. Add "${close}".`, start);
        fail(`Expected "," or "${close}" before ${KIND[src[i]] || `"${src[i]}"`}.`);
      }
    }
    const word = src.slice(i).match(/^[^\s,:[\]{}"]+/)?.[0] ?? c;
    if (word === 'true' || word === 'false' || word === 'null') { toks.push(['lit', word]); i += word.length; return; }
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(word)) {
      if (isLossy(word)) big++;
      toks.push(['num', word]); i += word.length; return;
    }
    if (c === "'") fail('Use double quotes around strings, not single quotes.');
    if (/^-?0\d/.test(word)) fail('Numbers cannot start with a zero. Remove it, or quote the value.');
    if (/^(True|False|None|undefined|NaN|-?Infinity)$/.test(word)) fail(`"${word}" is not JSON. Use ${{ True: 'true', False: 'false' }[word] || 'null'}.`);
    fail(`"${word.slice(0, 20)}" is not a JSON value. Quote it if it is text.`);
  };
  value(0); ws();
  if (i < src.length) fail('There is extra text after the JSON ends.');
  return { toks, big, dupes };
}

/* Pieces of formatted JSON as [type, text]. Every value is the original text, never a re-serialized number. */
export function layoutJson(toks, indent) {
  if (!indent) return toks;
  const out = [];
  const gap = (s) => out.push(['p', s]);
  let d = 0;
  toks.forEach((tok, i) => {
    const [t, s] = tok;
    if (t !== 'p') return out.push(tok);
    if (s === '{' || s === '[') { const next = toks[i + 1]; gap(s); if (next[0] !== 'p' || (next[1] !== '}' && next[1] !== ']')) gap(`\n${indent.repeat(++d)}`); } else if (s === '}' || s === ']') { const prev = toks[i - 1]; if (prev[0] !== 'p' || (prev[1] !== '{' && prev[1] !== '[')) gap(`\n${indent.repeat(--d)}`); gap(s); } else if (s === ',') gap(`,\n${indent.repeat(d)}`);
    else gap(': ');
    return undefined;
  });
  return out;
}
export const printJson = (toks, indent) => layoutJson(toks, indent).map((t) => t[1]).join('');

/* The original text of each top-level value in an object. */
export function rawFields(toks) {
  const out = new Map();
  let depth = 0, key = null, value = [];
  toks.forEach(([t, s], i) => {
    const open = t === 'p' && (s === '{' || s === '['), close = t === 'p' && (s === '}' || s === ']');
    if (close) depth--;
    if (depth === 1 && t === 'key' && key === null) { key = JSON.parse(s); return; }
    if (depth === 1 && t === 'p' && s === ':' && !value.length) return;
    if (key !== null && ((depth === 1 && t === 'p' && s === ',') || (depth === 0 && i === toks.length - 1))) { out.set(key, value.join('')); key = null; value = []; } else if (key !== null) value.push(s);
    if (open) depth++;
  });
  return out;
}

/* Sorts object keys at every level while keeping each value's original text. */
export function sortTokens(toks) {
  let i = 0;
  const read = () => {
    const t = toks[i++];
    if (t[0] !== 'p') return [t];
    const items = [];
    while (!(toks[i][0] === 'p' && (toks[i][1] === '}' || toks[i][1] === ']'))) {
      if (toks[i][1] === ',' && toks[i][0] === 'p') i++;
      if (t[1] === '{') { const key = toks[i++]; const colon = toks[i++]; items.push({ name: JSON.parse(key[1]), out: [key, colon, ...read()] }); } else items.push({ out: read() });
    }
    const end = toks[i++];
    if (t[1] === '{') items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const out = [t];
    items.forEach((it, n) => { if (n) out.push(['p', ',']); for (const x of it.out) out.push(x); });
    out.push(end);
    return out;
  };
  return read();
}

export function lineCol(src, pos) {
  const before = src.slice(0, pos).split('\n');
  return { line: before.length, col: before.at(-1).length + 1 };
}

/* ---------- Base64 and URL ---------- */
export function toBase64(text, urlSafe) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const s = btoa(bin);
  return urlSafe ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s;
}
export function fromBase64(text) {
  const s = text.replace(/\s+/g, '');
  const wrong = s.match(/[^A-Za-z0-9+/_=-]/);
  if (wrong) throw new Error(`"${wrong[0]}" is not a Base64 character. Remove it and try again.`);
  if (/=[^=]/.test(s)) throw new Error('Padding (=) can only come at the end. This may be two values joined together.');
  const core = s.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (core.length % 4 === 1) throw new Error('The length is off by one, so a character is missing or extra.');
  const bytes = Uint8Array.from(atob(core), (c) => c.charCodeAt(0));
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), binary: false, size: bytes.length }; } catch {
    const hex = [];
    for (let i = 0; i < Math.min(bytes.length, 4096); i += 16) hex.push(`${i.toString(16).padStart(6, '0')}  ${[...bytes.subarray(i, i + 16)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
    return { text: hex.join('\n'), binary: true, size: bytes.length };
  }
}
export function urlDecode(text) {
  const wrong = text.search(/%(?![0-9a-f]{2})/i);
  if (wrong >= 0) throw new Error(`"${text.slice(wrong, wrong + 3)}" at character ${wrong + 1} is not a percent code. Write a literal % as %25.`);
  try { return decodeURIComponent(text); } catch { throw new Error('The percent codes are valid, but do not form UTF-8 text.'); }
}
export function parseQuery(text) {
  let s = text.trim(), hash = '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { try { new URL(s); } catch { throw new Error('This starts like a URL but is not valid. Check the host and port.'); } }
  const cut = s.indexOf('#');
  if (cut >= 0) { hash = s.slice(cut); s = s.slice(0, cut); }
  const mark = s.indexOf('?');
  const bare = mark < 0 && !/:\/\//.test(s) && s.includes('=');
  const prefix = mark >= 0 ? s.slice(0, mark) : bare ? '' : s;
  const query = mark >= 0 ? s.slice(mark + 1) : bare ? s : '';
  return { prefix, hash, params: [...new URLSearchParams(query)] };
}
export function buildQuery(prefix, params, hash) {
  const q = new URLSearchParams(params.filter(([k, v]) => k || v)).toString();
  return `${prefix}${q ? `${prefix ? '?' : ''}${q}` : ''}${hash}`;
}

/* ---------- view ---------- */
const MODES = { json: [['format', 'Format'], ['minify', 'Minify']], base64: [['encode', 'Encode'], ['decode', 'Decode']], url: [['encode', 'Encode'], ['decode', 'Decode'], ['query', 'Parameters']] };
const HINT = { json: '{"status": "ok"}…', base64: 'Text to encode, or Base64 to decode…', url: 'https://example.com/?page=2…' };
const INDENT = { 2: '  ', 4: '    ', tab: '\t' };
let ui, mode = 'json', op = 'format', urlSafe = false, indent = '2', sorted = false, output = '', first = true;

function compute(src) {
  if (mode === 'json') {
    const { toks, big, dupes } = tokenizeJson(src);
    const note = dupes.length ? `The key ${dupes[0]} repeats. Most parsers keep only the last one.` : big ? `${big === 1 ? 'One number is' : `${big} numbers are`} beyond JavaScript's number precision. ${big === 1 ? 'It is' : 'They are'} kept exactly as typed here, but other tools may round ${big === 1 ? 'it' : 'them'}.` : 'No syntax errors.';
    return { out: printJson(sorted ? sortTokens(toks) : toks, op === 'minify' ? '' : INDENT[indent]), note, warn: !!(dupes.length || big), precision: big > 0 };
  }
  if (mode === 'base64') {
    if (op === 'encode') return { out: toBase64(src, urlSafe), note: urlSafe ? 'Encoded as URL-safe Base64, without padding.' : 'Encoded as Base64.' };
    const r = fromBase64(src);
    return { out: r.text, size: r.size, note: r.binary ? `Decoded to ${fmt(r.size)} bytes that are not text, shown as hex${r.size > 4096 ? ' (first 4,096)' : ''}.` : 'Decoded as UTF-8 text.', warn: r.binary };
  }
  if (op === 'encode') return { out: encodeURIComponent(src), note: 'Encoded.' };
  if (op === 'decode') return { out: urlDecode(src), note: 'Decoded.' };
  const q = parseQuery(src);
  return { out: buildQuery(q.prefix, q.params, q.hash), query: q, note: `Found ${plural(q.params.length, 'parameter')}. Edit them and the URL rebuilds.` };
}

function setDelta(src, bytesOut) {
  const a = byteLen(src), diff = bytesOut - a;
  ui.lead.count(`${fmt(a)} B in, ${fmt(bytesOut)} B out`, '');
  const sign = diff > 0 ? '+' : '−';
  ui.lead.set(diff ? `${sign}${fmt(Math.abs(diff))}` : '0', diff ? `bytes, ${sign}${Math.abs((diff / a) * 100).toFixed(1)}%` : 'bytes changed');
}

/* Rows own their inputs, so rebuilding the URL never steals focus. */
function drawQuery(q) {
  const rows = q.params.map(([k, v]) => [k, v]);
  const list = h('div', { class: 'gap' });
  const url = h('pre', { class: 'code wrap' });
  const rebuild = () => { output = buildQuery(q.prefix, rows, q.hash); url.replaceChildren(...breakable(output || 'No parameters left.')); setDelta(ui.input.value, byteLen(output)); };
  const row = (pair) => {
    const box = (i, name) => { const el = h('input', { class: 'input mono', type: 'text', 'aria-label': name, placeholder: name, autocomplete: 'off', spellcheck: 'false', value: pair[i], oninput: () => { pair[i] = el.value; rebuild(); } }); return el; };
    const el = h('div', { class: 'qrow' }, box(0, 'Name'), box(1, 'Value'), iconButton('trash', 'Remove parameter', () => { rows.splice(rows.indexOf(pair), 1); el.remove(); rebuild(); }));
    return el;
  };
  list.append(...rows.map(row));
  const add = button('Add parameter', { onclick: () => { const pair = ['', '']; rows.push(pair); const el = row(pair); list.append(el); stagger([el]); el.querySelector('input').focus(); rebuild(); } });
  ui.result.replaceChildren(h('div', { class: 'gap' }, url, list, h('div', {}, add)));
  rebuild();
  stagger(list);
}

function update() {
  const src = ui.input.value;
  ui.options.replaceChildren(...(mode === 'json' ? [ui.sort, ...(op === 'format' ? [ui.indent] : [])] : mode === 'base64' && op === 'encode' ? [ui.safe] : []));
  ui.goto.hidden = true;
  output = '';
  const blank = !src.trim();
  ui.empty.hidden = !blank;
  if (blank) { ui.out.hidden = true; ui.lead.set('0', 'bytes changed'); ui.lead.count('', ''); first = true; return setStatus(ui.msg, ui.input, 'idle', ''); }
  let r;
  try {
    if (src.length > MAX) throw new Error('This is over 2 million characters. Trim it, or use a command-line tool.');
    r = compute(src);
  } catch (e) {
    ui.out.hidden = true; first = true;
    let text = e.message;
    if (e instanceof JsonError) {
      const { line, col } = lineCol(src, e.pos);
      text = `Line ${line}, column ${col}: ${e.message}`;
      ui.goto.hidden = false;
      ui.goto.onclick = () => { ui.input.focus(); ui.input.setSelectionRange(e.pos, Math.min(e.pos + 1, src.length)); ui.input.scrollTop = Math.max(0, (line - 4) * 24); };
    }
    return setStatus(ui.msg, ui.input, 'bad', text);
  }
  output = r.out;
  ui.out.hidden = false;
  setStatus(ui.msg, ui.input, r.warn ? 'warn' : 'good', r.note);
  if (r.precision) ui.lead.status('warn', 'Precision');
  if (r.query) drawQuery(r.query);
  else {
    ui.result.replaceChildren(h('pre', { class: `code ${mode === 'url' ? 'wrap' : ''}`, tabindex: '0', 'aria-label': 'Result' }, r.out.length > 300_000 ? `${r.out.slice(0, 300_000)}\n… Copy to get the rest.` : r.out));
    setDelta(src, r.size ?? byteLen(r.out));
  }
  if (first) { first = false; revealBlock(ui.out); }
}

function setMode(m, o) {
  mode = Object.hasOwn(MODES, m) ? m : 'json';
  op = MODES[mode].some(([x]) => x === o) ? o : MODES[mode][0][0];
  ui.modes.setValue(mode);
  const seg = segmented('Operation', MODES[mode], op, (v) => { op = v; first = true; update(); });
  ui.ops.replaceChildren(seg);
  ui.input.placeholder = HINT[mode];
  first = true;
  update();
}
const SAMPLE = () => (mode === 'json' ? '{"service":"inventory","replicas":3,"ports":[8080,9090],"limits":{"memory":"256Mi","cpu":"500m"},"traceId":90071992547409931}' : mode === 'base64' ? (op === 'decode' ? 'WsO8cmljaCwgMjUgwrBD' : 'Zürich, 25 °C') : 'https://api.example.com:8443/v1/items?status=in%20stock&sort=-updated&tag=caf%C3%A9');

export default {
  id: 'transform', title: 'Transform', nav: 'Transform', keywords: 'json base64 url format minify sort encode decode query base64url', copyName: 'result',
  copy: () => output,
  mount(root, head) {
    const input = h('textarea', { class: 'area fill', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', oninput: debounce(() => update(), 80) });
    ui = { input, lead: head, msg: h('p', { class: 'msg', role: 'status' }), result: h('div'), ops: h('div'), options: h('div', { class: 'row' }), goto: button('Go to error', { cls: 'second' }), panel: h('div', { class: 'panes' }) };
    ui.msg.head = head;
    ui.modes = tabs('Type', [['json', 'JSON'], ['base64', 'Base64'], ['url', 'URL']], mode, (v) => setMode(v), ui.panel);
    ui.safe = tick('URL-safe, no padding', urlSafe, (v) => { urlSafe = v; update(); });
    ui.sort = tick('Sort keys', sorted, (v) => { sorted = v; first = true; update(); });
    ui.indent = h('select', { 'aria-label': 'Indent', onchange: () => { indent = ui.indent.value; update(); } }, h('option', { value: '2' }, '2 spaces'), h('option', { value: '4' }, '4 spaces'), h('option', { value: 'tab' }, 'Tabs'));
    ui.out = h('div', { class: 'out pane main' }, section('Result', ui.result, { actions: button('Use as input', { onclick: () => { if (!output) return; input.value = output; if (mode !== 'json' && op !== 'query') setMode(mode, op === 'encode' ? 'decode' : 'encode'); else update(); } }) }));
    ui.empty = h('div', { class: 'blank' }, h('p', {}, 'Paste or type on the left. The result appears here.'), button('Use a sample', { cls: 'second', onclick: () => { input.value = SAMPLE(); if (mode === 'url') setMode('url', 'query'); else update(); } }));
    ui.panel.append(pane('main edit', section('Input', input, { input, actions: iconButton('x', 'Clear input', async () => { if (await dissolveClear(input)) update(); }) })), ui.out, ui.empty);
    layout(root, head, { field: h('div', { class: 'modes' }, ui.modes, ui.ops, ui.options), notice: [ui.msg, ui.goto], panes: ui.panel });
    setMode('json');
  },
  restore(s) { ui.input.value = s.text || ''; urlSafe = s.urlSafe === true; ui.safe.input.checked = urlSafe; sorted = s.sorted === true; ui.sort.input.checked = sorted; if (Object.hasOwn(INDENT, s.indent)) { indent = s.indent; ui.indent.value = indent; } setMode(s.mode, s.op); },
  snapshot() {
    const text = ui.input.value;
    if (!text.trim()) return null;
    /* A Base64 or URL payload can hide a secret, so check the decoded output too. */
    return { label: `${{ json: 'JSON', base64: 'Base64', url: 'URL' }[mode]}: ${text.trim().replace(/\s+/g, ' ').slice(0, 80)}`, state: { mode, op, text, urlSafe, indent, sorted }, alsoCheck: output };
  },
  reset() { ui.input.value = ''; output = ''; ui.result.replaceChildren(); update(); },
};
