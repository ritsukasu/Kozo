import { h, copyButton, section, labeled, tabs, tick, button, iconButton, iconPair, debounce, byteLen, plural, fmt, setStatus, flashIcon, range, layout, pane, busy, cascade, slideTo } from '../motion.js';

const ALGS = ['SHA-256', 'SHA-384', 'SHA-512'];
const MAX_FILE = 512 * 1024 * 1024;

/* ---------- logic ---------- */
export const SETS = { lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789', symbols: '!@#$%^&*()-_=+[]{};:,.?/' };
const LOOKALIKE = /[Il1O0o|]/g;
export const pools = (sets, clean) => sets.map((s) => (clean ? SETS[s].replace(LOOKALIKE, '') : SETS[s]));

/* Rejection sampling, so every character is equally likely. */
export function randomIndex(n) {
  const limit = 256 - (256 % n);
  const b = new Uint8Array(1);
  do crypto.getRandomValues(b); while (b[0] >= limit);
  return b[0] % n;
}
/* Redraws the whole password until each chosen set appears, which keeps all valid passwords equally likely. */
export function makePassword(length, groups) {
  const all = groups.join('');
  for (;;) {
    let s = '';
    for (let i = 0; i < length; i++) s += all[randomIndex(all.length)];
    if (groups.every((g) => [...s].some((c) => g.includes(c)))) return s;
  }
}
/* Exact entropy: counts only passwords that contain every chosen set (inclusion-exclusion). */
export function passwordBits(length, groups) {
  const total = groups.reduce((a, g) => a + g.length, 0);
  let count = 0n;
  for (let mask = 0; mask < 1 << groups.length; mask++) {
    let left = total, odd = false;
    groups.forEach((g, i) => { if (mask & (1 << i)) { left -= g.length; odd = !odd; } });
    count += (odd ? -1n : 1n) * BigInt(left) ** BigInt(length);
  }
  if (count <= 0n) return 0;
  const bin = count.toString(2);
  return bin.length - 53 > 0 ? bin.length - 53 + Math.log2(parseInt(bin.slice(0, 53), 2)) : Math.log2(Number(count));
}
export async function digest(alg, bytes) {
  return [...new Uint8Array(await crypto.subtle.digest(alg, bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- view ---------- */
let ui, tab = 'hash', file = null, hashes = {}, uuids = [], passwords = [], shown = false, job = 0, size = 0, verdict = '';
const opts = { count: 3, length: 20, sets: ['lower', 'upper', 'digits', 'symbols'], clean: true, uuidCount: 5, upper: false };
const secure = () => typeof crypto !== 'undefined' && !!crypto.subtle;

function drawLead() {
  ui.lead.say(tab !== 'hash' ? 'Made in this tab with the browser\'s secure random generator.' : size ? 'Hashed in this tab with the browser\'s own Web Crypto.' : 'These are the hashes of empty text.');
  if (tab === 'hash') ui.lead.status({ yes: 'good', no: 'bad' }[verdict] || 'idle', { yes: 'Match', no: 'Mismatch' }[verdict] || 'Ready');
  if (tab === 'uuid') ui.lead.status('good', 'Version 4');
  if (tab === 'hash') return ui.lead.set(fmt(size), size === 1 ? 'byte hashed' : 'bytes hashed');
  if (tab === 'uuid') return ui.lead.set(fmt(uuids.length), uuids.length === 1 ? 'random UUID' : 'random UUIDs');
  const bits = passwords.length ? passwordBits(opts.length, pools(opts.sets, opts.clean)) : 0;
  ui.meter.dataset.tone = bits < 50 ? 'bad' : bits < 75 ? 'warn' : 'good';
  slideTo(ui.meterFill, `scaleX(${Math.min(1, Math.max(0.01, bits / 128)).toFixed(3)})`);
  ui.lead.set(bits.toFixed(0), 'bits of entropy');
  ui.lead.status(!bits ? 'idle' : bits < 50 ? 'bad' : bits < 75 ? 'warn' : 'good', !bits ? 'Cleared' : bits < 50 ? 'Weak' : bits < 75 ? 'Fair' : 'Strong');
}

async function hash() {
  const id = ++job;
  const expected = ui.expect.value.trim().toLowerCase();
  let bytes;
  if (file) {
    ui.source.textContent = `Reading ${file.name}…`;
    try { bytes = await file.arrayBuffer(); } catch { file = null; ui.source.textContent = ''; return setStatus(ui.msg, null, 'bad', 'The browser could not read that file. Choose it again.'); }
  } else bytes = new TextEncoder().encode(ui.text.value);
  const res = {};
  for (const a of ALGS) res[a] = await digest(a, bytes);
  if (id !== job || (tab !== 'hash' && !expected && !bytes.byteLength)) return;
  hashes = res;
  size = bytes.byteLength;
  ui.source.textContent = file ? file.name : '';
  if (tab === 'hash') drawLead();
  const calm = !busy(ui.digest);
  ALGS.forEach((a, row) => { if (ui.digest[a].textContent !== res[a]) cascade(ui.digest[a], res[a], { calm, row: row * 3 }); });
  verdict = '';
  if (!expected) { setStatus(ui.msg, ui.expect, 'idle', ''); return drawLead(); }
  const hit = ALGS.find((a) => res[a] === expected);
  verdict = hit ? 'yes' : 'no';
  drawLead();
  if (hit) setStatus(ui.msg, ui.expect, 'good', `Matches the ${hit} hash.`);
  else setStatus(ui.msg, ui.expect, 'bad', [64, 96, 128].includes(expected.length) && /^[0-9a-f]+$/.test(expected) ? 'Does not match. The content differs from what the checksum describes.' : 'Not SHA-256, 384 or 512 (64, 96 or 128 hex digits).');
}

const uuidText = () => uuids.map((u) => (opts.upper ? u.toUpperCase() : u));
function makeUuids() { uuids = Array.from({ length: opts.uuidCount }, () => crypto.randomUUID()); drawUuids(); }
function drawUuids() {
  const calm = !busy(ui.uuidList);
  ui.uuidList.replaceChildren(...uuidText().map((u, row) => { const code = h('code'); cascade(code, u, { row, calm: calm && row < 24 }); return h('li', {}, code, copyButton(() => u, { compact: true, name: 'UUID' })); }));
  drawLead();
}

function makePasswords() {
  passwords = Array.from({ length: opts.count }, () => makePassword(opts.length, pools(opts.sets, opts.clean)));
  drawPasswords();
}
function drawPasswords() {
  const calm = !busy(ui.pwList);
  ui.pwList.replaceChildren(...passwords.map((p, row) => {
    const code = h('code', { class: shown ? '' : 'hiddenpw', 'aria-label': shown ? null : 'Hidden password' });
    cascade(code, shown ? p : '•'.repeat(p.length), { size: 4, row, calm: calm && row < 24 });
    return h('li', {}, code, copyButton(() => p, { compact: true, secret: true, name: 'password' }));
  }));
  flashIcon(ui.eye, shown);
  const text = shown ? 'Hide passwords' : 'Show passwords';
  ui.show.setAttribute('aria-label', text); ui.show.title = text;
  drawLead();
}

const count = (value, max, onchange) => { const el = h('input', { class: 'input mono count', type: 'number', 'aria-label': 'How many', min: 1, max, value, inputmode: 'numeric', onchange: () => { const n = Math.min(max, Math.max(1, Math.round(+el.value) || 1)); el.value = n; onchange(n); } }); return el; };

function setTab(t) {
  tab = Object.hasOwn(ui.panels, t) ? t : 'hash';
  ui.tabs.setValue(tab);
  for (const [k, p] of Object.entries(ui.panels)) p.hidden = k !== tab;
  if (tab === 'uuid' && !uuids.length) makeUuids();
  if (tab === 'password' && !passwords.length) makePasswords();
  if (tab === 'hash' && !hashes['SHA-256']) hash();
  drawLead();
}
const setLength = (n) => { opts.length = n; ui.len.set(n); ui.lenOut.textContent = n; };

export default {
  id: 'crypto', title: 'Hash and password', nav: 'Hash and password', keywords: 'crypto hash sha256 sha512 checksum uuid guid password secret entropy random generate', holdsSecrets: true, copyName: 'result',
  copy: () => (tab === 'hash' ? { text: hashes['SHA-256'], secret: true } : tab === 'uuid' ? uuidText().join('\n') : { text: passwords.join('\n'), secret: true }),
  mount(root, head) {
    if (!secure()) { head.status('bad', 'Needs HTTPS'); root.append(section('Not available here', h('p', { class: 'msg bad' }, 'Browsers only allow Web Crypto on HTTPS or localhost. Open Kozo over HTTPS to use this tool.'))); return; }
    ui = { lead: head };
    ui.text = h('textarea', { class: 'area fill', placeholder: 'Text to hash…', spellcheck: 'false', autocomplete: 'off', oninput: debounce(() => { file = null; hash(); }, 80) });
    const picker = h('input', { type: 'file', class: 'sr', tabindex: '-1', 'aria-hidden': 'true', onchange: () => { const x = picker.files[0]; picker.value = ''; if (!x) return; if (x.size > MAX_FILE) return setStatus(ui.msg, null, 'bad', 'That file is over 512 MB. Use sha256sum in a terminal instead.'); file = x; ui.text.value = ''; hash(); } });
    ui.expect = h('input', { class: 'input mono', type: 'text', placeholder: 'ba7816bf8f01cfea…', autocomplete: 'off', spellcheck: 'false', oninput: debounce(() => hash(), 80) });
    ui.msg = h('p', { class: 'msg', role: 'status' });
    ui.source = h('p', { class: 'msg' });
    ui.digest = Object.fromEntries(ALGS.map((a) => [a, h('dd', { class: 'mono digest' })]));
    ui.uuidList = h('ul', { class: 'list' });
    ui.pwList = h('ul', { class: 'list' });
    ui.eye = iconPair('eye', 'eyeOff');
    ui.show = iconButton(ui.eye, 'Show passwords', () => { shown = !shown; drawPasswords(); });
    ui.lenOut = h('span', { class: 'num mono' });
    ui.meterFill = h('i'); ui.meter = h('div', { class: 'meter', 'aria-hidden': 'true' }, ui.meterFill);
    ui.len = range({ min: 8, max: 64, 'aria-label': 'Password length', oninput: () => { setLength(+ui.len.input.value); makePasswords(); } });
    ui.setTicks = Object.entries({ lower: 'Lowercase', upper: 'Uppercase', digits: 'Digits', symbols: 'Symbols' }).map(([k, label]) => {
      const t = tick(label, opts.sets.includes(k), (on) => {
        const next = on ? [...opts.sets, k] : opts.sets.filter((x) => x !== k);
        if (!next.length) { t.input.checked = true; return; }
        opts.sets = next; makePasswords();
      });
      t.dataset.k = k;
      return t;
    });
    ui.clean = tick(h('span', {}, 'No look-alikes, such as ', h('code', {}, 'I l 1 O 0')), opts.clean, (v) => { opts.clean = v; makePasswords(); });
    ui.panels = {
      hash: h('div', { class: 'panes' }, pane('main edit', section('Text', [ui.text, picker], { input: ui.text, actions: [ui.source, button('Choose a file', { cls: 'link', onclick: () => picker.click() })] })),
        pane('side', section('Hashes', h('dl', { class: 'kv tall' }, ALGS.map((a) => h('div', {}, h('dt', {}, a), ui.digest[a], copyButton(() => hashes[a], { compact: true, secret: true, name: a }))))),
          section('Compare with a published checksum', [ui.expect, ui.msg], { input: ui.expect }))),
      uuid: h('div', { class: 'panes' }, pane('main', section('UUIDs', ui.uuidList, { actions: button('Generate', { cls: 'go', onclick: makeUuids }) })),
        pane('side', section('Options', [labeled('How many, up to 500', count(opts.uuidCount, 500, (n) => { opts.uuidCount = n; makeUuids(); })), tick('Uppercase', opts.upper, (v) => { opts.upper = v; drawUuids(); })]))),
      password: h('div', { class: 'panes' }, pane('main', section('Passwords', ui.pwList, { actions: [ui.show, button('Generate', { cls: 'go', onclick: makePasswords })] })),
        pane('side', section('Length', [ui.len.el, ui.meter], { actions: h('span', { class: 'soft' }, ui.lenOut, ' characters') }), section('Characters', h('div', { class: 'ticks' }, ui.setTicks, ui.clean)), section('How many, up to 50', count(opts.count, 50, (n) => { opts.count = n; makePasswords(); })))),
    };
    ui.tabs = tabs('Generator', [['hash', 'Hash'], ['uuid', 'UUID'], ['password', 'Password']], tab, setTab, ui.panels);
    layout(root, head, { field: h('div', { class: 'modes' }, ui.tabs), panes: Object.values(ui.panels) });
    setLength(opts.length);
    setTab('hash');
    hash();
  },
  onShow() { if (ui) setTab(tab); },
  restore(s) {
    if (!ui) return;
    if (Number.isInteger(s.length)) setLength(Math.min(64, Math.max(8, s.length)));
    if (typeof s.clean === 'boolean') { opts.clean = s.clean; ui.clean.input.checked = s.clean; }
    if (typeof s.sets === 'string') { const k = s.sets.split(',').filter((x) => Object.hasOwn(SETS, x)); if (k.length) { opts.sets = k; ui.setTicks.forEach((t) => { t.input.checked = k.includes(t.dataset.k); }); } }
    if (s.tab === 'password') { if (s.output) { passwords = s.output.split('\n').slice(0, 50); drawPasswords(); } else makePasswords(); }
    if (s.tab === 'uuid' && s.output) { uuids = s.output.split('\n').slice(0, 500); drawUuids(); }
    if (s.tab === 'hash') { file = null; ui.text.value = s.text || ''; hash(); }
    setTab(s.tab);
  },
  snapshot() {
    if (!ui) return null;
    if (tab === 'uuid') return uuids.length ? { label: plural(uuids.length, 'UUID'), state: { tab, output: uuids.join('\n') } } : null;
    if (tab === 'password') {
      const conf = { tab, length: opts.length, sets: opts.sets.join(','), clean: opts.clean };
      return passwords.length ? { label: `${plural(passwords.length, 'password')}, ${opts.length} characters`, state: { ...conf, output: passwords.join('\n') }, sensitive: true, redacted: conf, redactedLabel: `Password settings, ${opts.length} characters`, redactedNote: 'Keeps the length and character settings. Drops the passwords.' } : null;
    }
    if (file || !ui.text.value) return null;
    return { label: `Hash of ${plural(byteLen(ui.text.value), 'byte')} of text`, state: { tab, text: ui.text.value, output: ALGS.map((a) => hashes[a]).join('\n') }, sensitive: true, redacted: { tab }, redactedNote: 'Keeps only a shortcut to the hash tool. Drops the text and its hashes.' };
  },
  reset() {
    if (!ui) return;
    file = null; hashes = {}; passwords = []; shown = false;
    ui.text.value = ''; ui.expect.value = '';
    drawPasswords(); hash();
  },
};
