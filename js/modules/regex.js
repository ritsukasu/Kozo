import { h, counted, overLimit, swapText, flip, clearable, section, words, dataTable, tick, debounce, fmt, plural, setStatus, stagger, layout, pane, menu } from '../motion.js';
import { autoSave } from '../storage.js';

const MAX_TEXT = 200_000;
const MAX_PATTERN = 2000;
const MAX_MATCHES = 2000;
const TIMEOUT = 1000;
const FLAGS = [['g', 'All matches'], ['i', 'Ignore case'], ['m', '^ and $ match each line'], ['s', '. matches a newline'], ['u', 'Unicode']];

/* This file is also its own worker: matching runs off the main thread, so a runaway pattern can be killed. */
export function findMatches(pattern, flags, text) {
  const re = new RegExp(pattern, `${flags}d`);
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push({ index: m.index, text: m[0], groups: m.slice(1), names: m.groups ? { ...m.groups } : null, spans: m.indices.slice(1) });
    if (!flags.includes('g')) break;
    if (out.length >= MAX_MATCHES) return { matches: out, capped: true };
    if (m[0] === '') re.lastIndex += flags.includes('u') && text.codePointAt(re.lastIndex) > 0xffff ? 2 : 1;
  }
  return { matches: out, capped: false };
}
if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = ({ data }) => self.postMessage({ id: data.id, ...findMatches(data.pattern, data.flags, data.text) });
  self.postMessage({ ready: true });
}

const O = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
export const PRESETS = [
  { name: 'IPv4 address', pattern: `\\b(?:${O}\\.){3}${O}\\b`, flags: 'g', text: 'Accepted publickey for deploy from 10.4.12.8 port 52144 ssh2\nFailed password for root from 203.0.113.77 port 40022 ssh2\nNot an address: 999.10.1.300' },
  { name: 'MAC address', pattern: '\\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\\b', flags: 'gi', text: 'eth0 link/ether 52:54:00:ab:cd:ef brd ff:ff:ff:ff:ff:ff\nWindows style: 00-1A-2B-3C-4D-5E' },
  { name: 'Access log', pattern: '^(?<ip>\\S+) \\S+ (?<user>\\S+) \\[(?<time>[^\\]]+)\\] "(?<method>[A-Z]+) (?<path>\\S+) [^"]*" (?<status>\\d{3}) (?<bytes>\\d+|-)', flags: 'gm', text: '10.4.12.8 - - [24/Dec/2026:08:14:02 +0000] "GET /api/items HTTP/1.1" 200 5120\n203.0.113.77 - alice [24/Dec/2026:08:14:03 +0000] "POST /login HTTP/1.1" 401 312\n198.51.100.4 - - [24/Dec/2026:08:14:09 +0000] "GET /health HTTP/2.0" 503 -' },
  { name: 'Syslog', pattern: '^(?<time>[A-Z][a-z]{2} [ \\d]\\d \\d{2}:\\d{2}:\\d{2}) (?<host>\\S+) (?<app>[^\\s:\\[]+)(?:\\[(?<pid>\\d+)\\])?: (?<message>.*)$', flags: 'gm', text: 'Dec 24 08:14:02 web01 sshd[2114]: Accepted publickey for deploy from 10.4.12.8\nDec 24 08:14:07 web01 kernel: eth0: link up, 1000 Mbps\nDec  4 09:00:00 db02 systemd[1]: Started PostgreSQL 16.' },
  { name: 'ISO timestamp', pattern: '\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?', flags: 'g', text: '2026-12-24T08:14:02.118Z INFO started\n2026-12-24 16:14:05+08:00 WARN slow query, 812 ms' },
  { name: 'Log level', pattern: '\\b(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\\b', flags: 'g', text: '08:14:02 INFO  pool ready, 8 workers\n08:14:09 WARN  retry 1 of 3\n08:14:12 ERROR upstream timed out after 30s' },
  { name: 'key=value pairs', pattern: '(?<key>[\\w.-]+)=(?<value>"[^"]*"|\\S+)', flags: 'g', text: 'level=info method=GET path=/api/items status=200 duration=12.4ms msg="request done"' },
  { name: 'UUID', pattern: '\\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\b', flags: 'gi', text: 'trace=3f2b8c1e-9a4d-4f6b-8e21-7c5d0a9b6e13 span=17\nnot-a-uuid=1234-5678' },
];

/* ---------- backtracking analysis ---------- */
/* Which of 129 sample characters (ASCII plus one other letter) a single-character atom accepts, as a bit set. */
const SAMPLE = [...Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)), 'é'];
const ALL = (1n << 129n) - 1n;
function charset(src, flags, cache) {
  const key = `${flags}:${src}`;
  if (!cache.has(key)) {
    let bits = 0n;
    const re = new RegExp(`^(?:${src})$`, flags.replace(/[gym]/g, ''));
    SAMPLE.forEach((c, i) => { if (re.test(c)) bits |= 1n << BigInt(i); });
    cache.set(key, bits);
  }
  return cache.get(key);
}

/* A small reader for patterns the engine has already accepted. Items: { src, set, min, max, alts?, zero? }. */
function readPattern(src, flags) {
  const cache = new Map();
  let i = 0;
  const alternatives = () => {
    const alts = [[]];
    while (i < src.length && src[i] !== ')') {
      if (src[i] === '|') { i++; alts.push([]); } else alts.at(-1).push(item());
    }
    return alts;
  };
  const item = () => {
    const at = i;
    const it = { min: 1, max: 1, set: 0n, zero: false };
    if (src[i] === '(') {
      const open = src.slice(i).match(/^\((?:\?(?:<?[=!]|<[^>]*>|[a-z-]*:))?/i)[0];
      i += open.length;
      const outer = flags, mode = open.match(/^\(\?([a-z]*)(?:-([a-z]*))?:/i);
      if (mode) flags = [...new Set(outer + mode[1])].filter((f) => !(mode[2] || '').includes(f)).join('');
      it.alts = alternatives();
      flags = outer;
      i++;
      it.zero = /[=!]$/.test(open);
      it.set = it.zero ? 0n : it.alts.flat().reduce((s, x) => s | x.set, 0n);
    } else if (src[i] === '^' || src[i] === '$') { i++; it.zero = true; } else {
      if (src[i] === '\\') i += src.slice(i).match(/^\\(?:u\{[^}]*\}|u[\da-f]{4}|x[\da-f]{2}|c[a-z]|p\{[^}]*\}|k<[^>]*>|[1-9]\d*|[\s\S])/i)[0].length;
      else if (src[i] === '[') { i++; while (src[i] !== ']') i += src[i] === '\\' ? 2 : 1; i++; } else i += src.codePointAt(i) > 0xffff ? 2 : 1;
      const atom = src.slice(at, i);
      if (/^\\[bB]$/.test(atom)) it.zero = true;
      else it.set = /^\\(?:[1-9]|k<)/.test(atom) ? ALL : charset(atom, flags, cache);
    }
    const q = src.slice(i).match(/^(?:[*+?]|\{(\d+)(,?)(\d*)\})\??/);
    if (q) {
      i += q[0].length;
      const [lo, hi] = { '*': [0, Infinity], '+': [1, Infinity], '?': [0, 1] }[q[0][0]] || [+q[1], q[3] ? +q[3] : q[2] ? Infinity : +q[1]];
      it.min = lo; it.max = hi;
    }
    it.src = src.slice(at, i);
    return it;
  };
  return alternatives();
}

/* A repeat with 20 or more possible lengths behaves like an open one. */
const open = (it) => !it.zero && it.max - it.min >= 20;
const optional = (it) => it.zero || it.min === 0 || (!!it.alts && it.alts.some((a) => a.every(optional)));

/* Every way through a sequence, with plain groups opened up. Capped, because this only informs a warning. */
function paths(seq) {
  let out = [[]];
  for (const it of seq) {
    const parts = it.alts && !it.zero && it.max === 1 ? [...it.alts.flatMap(paths), ...(it.min ? [] : [[]])] : [[it]];
    out = out.flatMap((p) => parts.map((q) => [...p, ...q])).slice(0, 64);
  }
  return out;
}
const fixed = (p) => p.every((x) => !x.zero && !x.alts && x.min === x.max);

/* From this many rounds on, even a repeat with a fixed count can go wrong, as in (a?){28}a{28}. */
const MANY = 12;
const overlaps = (sets, set) => sets.every((s) => s & set);

/* The characters that one way through a group can match as a one-character text. */
function single(path) {
  return path.reduce((all, x, k) => {
    if (x.zero || x.min > 1 || x.max < 1 || !path.every((y, n) => n === k || optional(y))) return all;
    return all | (x.alts ? x.alts.flatMap(paths).reduce((s, p) => s | single(p), 0n) : x.set);
  }, 0n);
}
/* A fixed-length way as one character set per position, or null. */
function word(path) {
  if (!path.length || !fixed(path) || path.reduce((n, x) => n + x.max, 0) > 64) return null;
  return path.flatMap((x) => Array(x.max).fill(x.set));
}

/* True when a repeated group can split the same text in more than one way. */
function ambiguous(it) {
  const ways = it.alts.flatMap(paths);
  /* A part of varying length, with nothing around it that marks where a round ends. */
  const stretchy = ways.some((p) => p.some((x, k) => {
    if (x.zero || x.max <= x.min || !p.every((y, n) => n === k || optional(y) || (y.set & x.set))) return false;
    /* (a?)+ alone is safe, because the engine rejects empty rounds. (a?){28} is not. */
    return x.max > 1 || it.min >= MANY || p.some((y, n) => n !== k && !y.zero);
  }));
  if (stretchy) return true;
  /* Two varying parts that can trade characters within one round, as in (ab{1,3}b?)*. Each round then doubles the work. */
  const varies = (x) => !x.zero && x.max > x.min;
  const trades = ways.some((p) => p.some((x, i) => varies(x) && p.some((y, k) => k > i && varies(y) && (x.set & y.set) && p.slice(i + 1, k).every((z) => optional(z) || (z.set & x.set & y.set)))));
  if (trades) return true;
  const singles = ways.map(single), words = ways.map(word);
  const anySingle = singles.reduce((a, b) => a | b, 0n);
  /* Two alternatives that accept the same text, or one that others can spell out character by character. */
  return ways.some((_, a) => {
    if (words[a]?.length > 1 && overlaps(words[a], anySingle)) return true;
    return ways.some((__, b) => b > a && ((singles[a] & singles[b]) || (words[a] && words[b]?.length === words[a].length && words[a].every((s, k) => s & words[b][k]))));
  });
}

/* Long repeats that can trade characters with each other: two side by side, or three chained as in .*a.*b.*c. */
function chain(path) {
  for (let i = 0; i < path.length; i++) {
    if (!open(path[i])) continue;
    let count = 1, touching = true;
    for (let k = i + 1; k < path.length; k++) {
      const x = path[k];
      if (x.zero) continue;
      const shared = x.set & path[i].set;
      if (open(x) && shared) {
        count++;
        const more = path.slice(k + 1).some((y) => !optional(y) || y.src === '$');
        if ((touching && count === 2) || (count >= 3 && more)) return path.slice(i, k + 1).map((y) => y.src).join('');
      } else if (!optional(x)) {
        if (!shared) break;
        touching = false;
      }
    }
  }
  return '';
}

/* 'exponential': work can double with each character. 'slow': work grows with the square of the text, or worse. */
export function regexRisk(pattern, flags = '') {
  let found = null;
  const note = (level, part) => { if (!found || (level === 'exponential' && found.level === 'slow')) found = { level, part: part.length > 48 ? `${part.slice(0, 47)}…` : part }; };
  const visit = (alts) => {
    for (const seq of alts) {
      for (const it of seq) {
        if (!it.alts) continue;
        visit(it.alts);
        if (!it.zero && it.max >= MANY && ambiguous(it)) note('exponential', it.src);
      }
      for (const p of paths(seq)) { const part = chain(p); if (part) note('slow', part); }
    }
  };
  try { visit(readPattern(pattern, flags)); } catch { return null; }
  return found;
}
const RISK_TEXT = {
  exponential: (p) => `ReDoS risk: ambiguous quantifier in ${p}`,
  slow: (p) => `Slow on long text: overlapping quantifiers in ${p}`,
};

let ui, risk = null, worker = null, ready = false, job = null, runId = 0, killer = null, matches = [], active = new Set(['g']);

function fail(text) { show([], false); setStatus(ui.msg, ui.pattern, 'bad', text); if (/^Stopped/.test(text)) ui.lead.status('bad', 'Stopped'); }
function stopWorker() { clearTimeout(killer); worker?.terminate(); worker = null; ready = false; killer = null; }

/* The clock starts once the worker has loaded, so a slow connection is never blamed on the pattern. */
function send() {
  if (!ready || !job) return;
  worker.postMessage(job);
  job = null;
  killer = setTimeout(() => {
    stopWorker();
    fail('Stopped at 1 s: too much backtracking. Simplify nested or overlapping quantifiers.');
  }, TIMEOUT);
}
function startWorker() {
  worker = new Worker(new URL('./regex.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.ready) { ready = true; return send(); }
    if (data.id !== runId) return;
    clearTimeout(killer); killer = null;
    show(data.matches, data.capped);
    if (risk) warnRisk();
    else setStatus(ui.msg, ui.pattern, data.capped ? 'warn' : 'idle', data.capped ? 'Stopped at the first 2,000 matches.' : '');
    if (!risk) { ui.lead.status('good'); if (!data.capped) ui.lead.say('JavaScript syntax. A pattern that runs for 1 second is stopped.'); }
    if (data.matches.length && ui.root.dataset.touched) remember();
  };
  worker.onerror = (e) => { e.preventDefault(); stopWorker(); fail('The matcher failed to start. Reload the page and try again.'); };
}

function warnRisk() {
  setStatus(ui.msg, ui.pattern, 'warn', RISK_TEXT[risk.level](risk.part));
  ui.lead.status('warn', risk.level === 'slow' ? 'Slow' : 'Risky');
}

function run() {
  ui.count.update(); ui.textCount.update(); fit();
  if (!ui.pattern.value) ui.lead.say('');
  const pattern = ui.pattern.value, text = ui.text.value;
  const flags = FLAGS.map(([f]) => f).filter((f) => active.has(f)).join('');
  runId++;
  remember.cancel();
  if (killer) stopWorker();
  if (!pattern) { show([], false); return setStatus(ui.msg, ui.pattern, 'idle', 'JavaScript syntax, without the slashes.'); }
  if (pattern.length > MAX_PATTERN) return fail(overLimit('The pattern', pattern.length, MAX_PATTERN));
  try { new RegExp(pattern, flags); } catch (e) { return fail(explain(e.message, pattern)); }
  if (text.length > MAX_TEXT) return fail(overLimit('The text', text.length, MAX_TEXT));
  /* Warn before running, not after. */
  risk = regexRisk(pattern, flags);
  if (risk) warnRisk();
  job = { id: runId, pattern, flags, text };
  if (!worker) startWorker();
  send();
}

export function explain(message, pattern = '') {
  if (/nothing to repeat/i.test(message) && /[*+?}]\+/.test(pattern)) return 'JavaScript has no possessive repeats such as *+ or ++. Remove the extra "+".';
  const reason = message.replace(/^Invalid regular expression:\s*/i, '').replace(/^\/[\s\S]*\/[a-z]*:\s*/i, '');
  const tips = [[/unterminated group/i, 'Add the missing ")", or write "\\(" to match a bracket.'], [/unmatched '\)'/i, 'Remove the extra ")", or write "\\)" to match one.'], [/nothing to repeat/i, 'A *, + or ? needs something before it. Write "\\*" to match the character itself.'], [/unterminated character class|missing.*\]/i, 'Add the missing "]", or write "\\[" to match one.'], [/out of order/i, 'Put the smaller value first.'], [/duplicate capture group/i, 'Give each named group its own name.'], [/\\ at end/i, 'Finish the escape, or write "\\\\" to match a backslash.']];
  const tip = tips.find(([re]) => re.test(message));
  return `${reason.slice(0, 160)}.${tip ? ` ${tip[1]}` : ''}`;
}

/* Cuts a match at its outermost capture groups, so each one can carry the color of its table column. */
const GROUP_COLORS = 4;
function groupNodes(text, m) {
  const end = m.index + m.text.length, nodes = [];
  let at = m.index;
  m.spans.map((s, g) => s && { from: s[0], to: s[1], g }).filter(Boolean).sort((a, b) => a.from - b.from || b.to - a.to).forEach(({ from, to, g }) => {
    if (from < at || to > end || to === from) return;
    if (from > at) nodes.push(text.slice(at, from));
    nodes.push(h('i', { class: `g${(g % GROUP_COLORS) + 1}`, 'data-g': g }, text.slice(from, to)));
    at = to;
  });
  nodes.push(text.slice(at, end));
  return nodes;
}

/* Pointing at the table picks out that match and that group in the text. Pointing at the text picks out the table row. */
function link(match, group) {
  ui.view.classList.toggle('linked', match !== null || group !== null);
  ui.view.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit'));
  ui.table.querySelectorAll('.peek').forEach((n) => n.classList.remove('peek'));
  if (match === null && group === null) return;
  const scope = match === null ? '' : `[data-m="${match}"]`;
  ui.view.querySelectorAll(group === null ? `mark${scope}` : `mark${scope} [data-g="${group}"]`).forEach((n) => n.classList.add('lit'));
  if (match !== null) ui.table.querySelectorAll('tbody tr')[match]?.classList.add('peek');
}
const overTable = (e) => {
  const cell = e.target.closest('td, th');
  if (!cell || e.pointerType !== 'mouse') return;
  const g = cell.cellIndex - 1, group = g >= 0 && g < cell.parentElement.cells.length - 2 ? g : null;
  link(cell.matches('td') ? cell.parentElement.sectionRowIndex : null, group);
};
const overText = (e) => { const m = e.target.closest('mark'); if (e.pointerType === 'mouse') link(m ? +m.dataset.m : null, null); };

function show(list, capped) {
  matches = list;
  const text = ui.text.value;
  ui.lead.set(capped ? '2,000+' : fmt(list.length), list.length === 1 ? 'match' : 'matches');
  const nodes = [];
  let at = 0;
  list.forEach((m, i) => {
    if (m.index > at) nodes.push(text.slice(at, m.index));
    if (m.text) nodes.push(h('mark', { class: i % 2 ? 'alt' : '', 'data-m': i }, groupNodes(text, m)));
    at = Math.max(at, m.index + m.text.length);
  });
  nodes.push(text.slice(at, MAX_TEXT));
  ui.view.classList.remove('linked');
  ui.view.replaceChildren(...nodes);
  ui.view.hidden = !text;
  ui.groups.hidden = !list.length;
  if (!list.length) return ui.table.replaceChildren();
  const some = list.slice(0, 200);
  const count = some[0].groups.length;
  const names = some[0].names ? Object.keys(some[0].names) : [];
  const heads = names.length === count ? names : Array.from({ length: count }, (_, i) => `Group ${i + 1}`);
  const cell = (v, none) => (v ? h('td', { class: `mono ${v.length > 80 ? 'long' : 'pre'}` }, v) : h('td', { class: 'soft' }, none));
  ui.groupNote.textContent = list.length > some.length ? `First ${some.length} of ${plural(list.length, 'match', 'matches')}` : '';
  ui.groupNote.hidden = !ui.groupNote.textContent;
  const table = dataTable('Matches and capture groups', [['Position', 60], ...heads.map((n, i) => [n, 100, `g${(i % GROUP_COLORS) + 1}`]), ['Full match', 220]],
    some.map((m) => h('tr', {}, h('td', { class: 'mono soft' }, fmt(m.index)), m.groups.map((g) => cell(g, g === undefined ? 'none' : 'empty')), cell(m.text, 'empty'))));
  ui.table.replaceChildren(table);
  stagger(table.body, ui.table);
}

const remember = debounce(() => autoSave('regex', `/${ui.pattern.value}/${[...active].join('')}`, { pattern: ui.pattern.value, flags: [...active].join('') }), 2000);
const soon = debounce(() => run(), 120);
function setFlags(str) { active = new Set([...str].filter((f) => FLAGS.some(([x]) => x === f))); for (const [f] of FLAGS) ui.ticks[f].input.checked = active.has(f); }

/* The field is a one-line textarea, so expanding it keeps the caret and undo history. Line breaks become \n. */
const oneLine = (s) => s.replace(/\r\n?/g, '\n').replace(/\n+$/, '').replace(/\n/g, '\\n');
/* Types text at the caret the way a person would, so Ctrl+Z still works. Assigning .value would erase the undo history. */
let undoStep = null;
function typeInto(el, text) {
  if (!text || document.execCommand('insertText', false, text)) return;
  /* For a browser without that command: keep one step of our own. */
  const before = { value: el.value, start: el.selectionStart, end: el.selectionEnd };
  el.setRangeText(text, before.start, before.end, 'end');
  undoStep = { ...before, after: el.value };
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const patternEvents = {
  onpaste: (e) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    typeInto(e.currentTarget, oneLine(text));
  },
  onbeforeinput: (e) => { if (/^insert(LineBreak|Paragraph)$/.test(e.inputType)) e.preventDefault(); },
  onkeydown: (e) => {
    const el = e.currentTarget;
    if (!undoStep || undoStep.after !== el.value || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
    e.preventDefault();
    const { value, start, end } = undoStep;
    undoStep = null;
    el.setRangeText(value, 0, el.value.length);
    el.setSelectionRange(start, end);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  },
  oninput: (e) => {
    const el = e.currentTarget;
    /* Dropped text skips the paste event. */
    if (/[\r\n]/.test(el.value)) { const text = oneLine(el.value); el.focus(); el.select(); return typeInto(el, text); }
    fit();
    soon();
  },
};

/* Sizes the open field to its text. A hidden field has no size to measure, so it is left alone until it shows again. */
function fit() {
  const el = ui.pattern;
  if (!el.clientWidth) return;
  el.rows = 1;
  if (!el.classList.contains('open')) return;
  while (el.rows < 12 && el.scrollHeight > el.clientHeight + 1) el.rows++;
}
function setExpanded(on) {
  const lead = ui.pattern.closest('.lead'), all = [...ui.root.children];
  flip(all.slice(all.indexOf(lead) + 1).filter((n) => !n.hidden && !n.matches('.status')), () => { ui.pattern.classList.toggle('open', on); fit(); }, { max: 10, fade: 0.3 });
  ui.expand.setAttribute('aria-expanded', String(on));
  swapText(ui.expandText, on ? 'Collapse' : 'Expand');
}

export default {
  id: 'regex', title: 'Regex tester', nav: 'Regex', keywords: 'pattern log match grep capture', copyName: 'matches',
  copy: () => matches.map((m) => m.text).join('\n'),
  mount(root, head) {
    const pattern = h('textarea', { class: 'input mono pattern wide', rows: '1', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder: '(?<ip>\\S+) .*', ...patternEvents });
    const text = h('textarea', { class: 'area fill', spellcheck: 'false', autocomplete: 'off', placeholder: 'Paste log lines or any text…', oninput: soon });
    ui = { root, lead: head, pattern, text, msg: h('p', { class: 'msg', role: 'status' }), view: h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Highlighted matches' }), table: h('div'), groupNote: h('p', { class: 'msg' }), ticks: {} };
    ui.msg.head = head;
    ui.count = counted(pattern, MAX_PATTERN, ui.msg);
    ui.textCount = counted(text, MAX_TEXT);
    ui.expandText = h('span', { class: 'swap', 'data-size': 'Collapse' }, h('span', {}, 'Expand'));
    ui.expand = h('button', { type: 'button', class: 'btn second expand', 'aria-expanded': 'false', onclick: () => setExpanded(!pattern.classList.contains('open')) }, ui.expandText);
    for (const [f, label] of FLAGS) ui.ticks[f] = tick(h('span', {}, h('code', {}, f), label), active.has(f), (on) => { if (on) active.add(f); else active.delete(f); run(); });
    ui.table.addEventListener('pointerover', overTable);
    ui.table.addEventListener('pointerleave', () => link(null, null));
    ui.view.addEventListener('pointerover', overText);
    ui.view.addEventListener('pointerleave', () => link(null, null));
    ui.groups = section('Capture groups', [ui.table, ui.groupNote]);
    const usePreset = (p) => { pattern.value = p.pattern; text.value = p.text; setFlags(p.flags); run(); };
    ui.groups.classList.add('groups');
    layout(root, head, { field: clearable(pattern, run, 'pattern'), label: 'Pattern', side: ui.expand, notice: ui.count.el,
      opts: [h('div', { class: 'flags', role: 'group', 'aria-label': 'Flags' }, Object.values(ui.ticks)), menu('Examples', PRESETS.map((p) => [p.name, p]), usePreset)],
      panes: h('div', { class: 'panes' }, pane('main edit', section('Text', text, { input: text, actions: ui.textCount.count })), pane('main view-out', section('Matches', ui.view)), pane('main groups-pane', ui.groups)) });
    usePreset(PRESETS[2]);
    /* Refit when the field's width changes, which includes the tool being shown again. Height changes are our own. */
    let width = 0;
    new ResizeObserver(([entry]) => {
      const now = Math.round(entry.contentRect.width);
      if (!now || now === width) return;
      width = now;
      if (pattern.classList.contains('open')) requestAnimationFrame(fit);
    }).observe(pattern.parentElement);
  },
  restore(s) { ui.pattern.value = oneLine(s.pattern || ''); setFlags(s.flags || ''); if (typeof s.text === 'string') ui.text.value = s.text; run(); },
  snapshot() { const p = ui.pattern.value; return p ? { label: `/${p}/${[...active].join('')}`, state: { pattern: p, flags: [...active].join(''), text: ui.text.value } } : null; },
  reset() { ui.text.value = ''; ui.pattern.value = ''; run(); },
};
