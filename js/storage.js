/* The only file that touches localStorage. Everything written or imported passes through here. */
const KEY = 'kozo_workspace_v1';
const SCHEMA = 'kozo.workspace';
export const LIMITS = { importBytes: 1_000_000, entries: 500, auto: 100, text: 50_000, depth: 8, label: 200, notes: 100_000 };

/* Allowed state keys per module, with their types. Anything else is dropped on import. */
const STATE = {
  cidr: { input: 'string', split: 'number' },
  jwt: { token: 'string' },
  regex: { pattern: 'string', flags: 'string', text: 'string' },
  transform: { mode: 'string', op: 'string', text: 'string', urlSafe: 'boolean', indent: 'string', sorted: 'boolean' },
  cron: { expr: 'string', zone: 'string' },
  crypto: { tab: 'string', text: 'string', count: 'number', length: 'number', sets: 'string', clean: 'boolean', output: 'string' },
};
export const MODULE_IDS = Object.keys(STATE);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

const DEFAULTS = { theme: '', clearOnSwitch: true, clearOnHide: false, clipboardSeconds: 30, autoHistory: true };

const SECRET_PATTERNS = [
  [/eyJ[\w-]{4,}\.[\w-]{2,}\.(?!redacted\b)[\w-]*/g, 'a JWT'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, 'a private key'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, 'an AWS key ID'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g, 'a GitHub token'],
  [/\bxox[abprs]-[\w-]{10,}/g, 'a Slack token'],
  [/\b(?:sk|rk|pk)[-_](?:live|test|proj|ant)[-_][\w-]{10,}/g, 'an API key'],
  [/\bAIza[\w-]{35}/g, 'a Google API key'],
  [/\b(?:Bearer|Basic)\s+[\w.~+/=-]{12,}/gi, 'an authorization header'],
  [/["']?\b[\w-]*(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\b["']?\s*[:=]\s*(?!\[redacted\])(?:"[^"]+"|'[^']+'|[^\s,;&"'}]{3,})/gi, 'a password or key field'],
  [/\b(?:[a-f0-9]{128}|[a-f0-9]{96}|[a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{32})\b/gi, 'a hash'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi, 'a URL with a password'],
];

export function findSecrets(text) {
  const found = new Set();
  for (const [re, name] of SECRET_PATTERNS) { re.lastIndex = 0; if (re.test(text)) found.add(name); }
  return [...found];
}
export function redactText(text) {
  return SECRET_PATTERNS.reduce((t, [re]) => t.replace(re, '[redacted]'), text);
}
const mapStrings = (state, fn) => Object.fromEntries(Object.entries(state).map(([k, v]) => [k, typeof v === 'string' ? fn(v) : v]));
export const redactState = (state) => mapStrings(state, redactText);
export const stateSecrets = (state) => findSecrets(Object.values(state).filter((v) => typeof v === 'string').join('\n'));

/* JSON.parse that removes keys used for prototype pollution, at any depth. */
export function safeParse(text) {
  let stripped = 0;
  const value = JSON.parse(text, function (key, val) {
    if (FORBIDDEN.has(key)) { stripped++; return undefined; }
    return val;
  });
  return { value, stripped };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanState(module, raw) {
  const spec = STATE[module];
  if (!spec || !isObj(raw)) return null;
  const out = {};
  for (const [k, type] of Object.entries(spec)) {
    if (!Object.hasOwn(raw, k)) continue;
    const v = raw[k];
    if (typeof v !== type) return null;
    if (type === 'string' && v.length > LIMITS.text) return null;
    if (type === 'number' && !Number.isFinite(v)) return null;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function cleanEntry(raw) {
  if (!isObj(raw) || !Object.hasOwn(STATE, raw.module)) return null;
  const state = cleanState(raw.module, raw.state);
  if (!state || typeof raw.label !== 'string') return null;
  const at = Number(raw.at);
  return {
    id: typeof raw.id === 'string' && /^[\w-]{8,64}$/.test(raw.id) ? raw.id : newId(),
    module: raw.module, label: raw.label.slice(0, LIMITS.label), state,
    pinned: raw.pinned === true, sensitive: raw.sensitive === true, auto: raw.auto === true,
    at: Number.isFinite(at) && at > 0 && at < 8.64e15 ? at : Date.now(),
  };
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* Counts nesting before parsing, ignoring brackets inside strings. */
export function jsonDepth(text) {
  let depth = 0, max = 0, inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) { if (c === '\\') i++; else if (c === '"') inString = false; } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') max = Math.max(max, ++depth);
    else if (c === '}' || c === ']') depth--;
  }
  return max;
}

/* Throws an Error with a message meant for the person importing. */
export function validateWorkspace(text, { keepSecrets = false } = {}) {
  if (new TextEncoder().encode(text).length > LIMITS.importBytes) throw new Error('That file is over 1 MB. Kozo exports are smaller, so check you picked the right one.');
  if (jsonDepth(text) > LIMITS.depth) throw new Error(`That file is nested more than ${LIMITS.depth} levels deep, which Kozo exports never are.`);
  let parsed;
  try { parsed = safeParse(text); } catch { throw new Error('That file is not valid JSON.'); }
  const { value: ws, stripped } = parsed;
  if (!isObj(ws) || ws.schema !== SCHEMA || ws.version !== 1) throw new Error('That is not a Kozo workspace. The file needs schema "kozo.workspace", version 1.');
  if (!Array.isArray(ws.entries)) throw new Error('The workspace has no entries list.');
  if (ws.entries.length > LIMITS.entries) throw new Error(`The workspace has ${ws.entries.length} entries. The limit is ${LIMITS.entries}.`);
  if (ws.notes !== undefined && (typeof ws.notes !== 'string' || ws.notes.length > LIMITS.notes)) throw new Error('The notes are not text, or are over 100,000 characters.');
  let redacted = 0, rejected = 0;
  const entries = [];
  for (const raw of ws.entries) {
    const e = cleanEntry(raw);
    if (!e) { rejected++; continue; }
    if (stateSecrets(e.state).length || findSecrets(e.label).length) {
      redacted++;
      if (!keepSecrets) { e.state = redactState(e.state); e.label = redactText(e.label); }
      e.sensitive = keepSecrets;
    } else if (e.sensitive) { redacted++; if (!keepSecrets) continue; }
    entries.push(e);
  }
  let notes = ws.notes || '';
  if (findSecrets(notes).length) { if (!keepSecrets) notes = redactText(notes); redacted++; }
  return { entries, notes, stripped, redacted, rejected };
}

/* ---- live workspace ---- */
let ws = null;
let failed = false;
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);

function load() {
  ws = { entries: [], notes: '', settings: { ...DEFAULTS } };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const { value } = safeParse(raw);
    if (!isObj(value)) return;
    if (Array.isArray(value.entries)) ws.entries = value.entries.map(cleanEntry).filter(Boolean).slice(0, LIMITS.entries);
    if (typeof value.notes === 'string') ws.notes = value.notes.slice(0, LIMITS.notes);
    if (isObj(value.settings)) for (const k of Object.keys(DEFAULTS)) if (typeof value.settings[k] === typeof DEFAULTS[k]) ws.settings[k] = value.settings[k];
  } catch { /* corrupt or blocked storage: start empty */ }
}
const get = () => { if (!ws) load(); return ws; };

/* Another tab may have written since this one loaded. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { load(); listeners.forEach((fn) => fn()); } });
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ schema: SCHEMA, version: 1, ...ws }));
    failed = false;
  } catch {
    if (!failed) document.dispatchEvent(new CustomEvent('kozo:storage-failed'));
    failed = true;
  }
  listeners.forEach((fn) => fn());
  return !failed;
}

export const settings = () => get().settings;
export function setSetting(key, value) { get().settings[key] = value; persist(); }
export const entries = () => get().entries;
export const notes = () => get().notes;
export function setNotes(text) { get().notes = text.slice(0, LIMITS.notes); return persist(); }

function insert(entry) {
  const list = get().entries;
  const key = JSON.stringify(entry.state);
  const twin = list.findIndex((e) => e.module === entry.module && JSON.stringify(e.state) === key);
  if (twin >= 0) {
    const [old] = list.splice(twin, 1);
    entry = { ...entry, id: old.id, pinned: old.pinned, auto: old.auto && entry.auto };
  }
  list.unshift(entry);
  let autos = 0;
  ws.entries = list.filter((e) => e.pinned || !e.auto || ++autos <= LIMITS.auto).slice(0, LIMITS.entries);
}

/* Automatic history. Refuses anything that looks secret; the caller is never told, by design. */
export function autoSave(module, label, state) {
  if (!settings().autoHistory || module === 'jwt' || module === 'crypto') return;
  if (stateSecrets(state).length || findSecrets(label).length) return;
  const clean = cleanState(module, state);
  if (!clean) return;
  insert({ id: newId(), module, label: label.slice(0, LIMITS.label), state: clean, pinned: false, sensitive: false, auto: true, at: Date.now() });
  persist();
}

export function saveEntry(module, label, state, sensitive) {
  const clean = cleanState(module, state);
  if (!clean) return false;
  insert({ id: newId(), module, label: label.slice(0, LIMITS.label), state: clean, pinned: false, sensitive, auto: false, at: Date.now() });
  return persist();
}
export function togglePin(id) { const e = get().entries.find((x) => x.id === id); if (e) { e.pinned = !e.pinned; persist(); } }
export function removeEntry(id) {
  const i = get().entries.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [gone] = ws.entries.splice(i, 1);
  persist();
  return () => { ws.entries.splice(Math.min(i, ws.entries.length), 0, gone); persist(); };
}
export function clearHistory({ pinned = false } = {}) {
  const before = get().entries;
  ws.entries = pinned ? [] : before.filter((e) => e.pinned);
  persist();
  return () => { ws.entries = before; persist(); };
}

/* What an export would expose, so the person can decide before the file is written. */
export function exportRisk() {
  const risky = get().entries.filter((e) => e.sensitive || stateSecrets(e.state).length);
  return { entries: risky.length, pinned: risky.filter((e) => e.pinned).length, notes: findSecrets(ws.notes).length > 0 };
}
export function exportWorkspace(includeSecrets = false) {
  const risky = (e) => e.sensitive || stateSecrets(e.state).length > 0;
  const list = get().entries.filter((e) => includeSecrets || !risky(e));
  const body = { schema: SCHEMA, version: 1, exportedAt: new Date().toISOString(), notes: includeSecrets ? ws.notes : redactText(ws.notes), entries: list };
  return { json: JSON.stringify(body, null, 2), kept: list.length };
}

export function mergeWorkspace({ entries: incoming, notes: text }) {
  get();
  const ids = new Set(ws.entries.map((e) => e.id));
  let added = 0;
  for (const e of incoming) if (!ids.has(e.id)) { ids.add(e.id); ws.entries.push(e); added++; }
  ws.entries.sort((a, b) => b.at - a.at);
  const over = Math.max(0, ws.entries.length - LIMITS.entries);
  ws.entries = ws.entries.slice(0, LIMITS.entries);
  if (text && !ws.notes.includes(text)) ws.notes = (ws.notes ? `${ws.notes}\n\n${text}` : text).slice(0, LIMITS.notes);
  const saved = persist();
  return { added, over, saved };
}
