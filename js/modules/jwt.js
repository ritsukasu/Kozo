import { layoutJson, printJson, rawFields, tokenizeJson } from './transform.js';
import { h, copyButton, section, dissolveClear, iconButton, iconPair, button, icon, debounce, setStatus, flashIcon, revealBlock, breakable, layout, pane, play } from '../motion.js';

const MAX = 64_000;

/* ---------- logic ---------- */
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const encodePart = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

function decodePart(part, name) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) {
    const ch = part.match(/[^A-Za-z0-9_-]/);
    throw new Error(ch ? `The ${name} contains "${ch[0]}", which base64url does not use. Check for a stray character.` : `The ${name} is empty.`);
  }
  let text;
  try {
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { throw new Error(`The ${name} is not valid base64url. The token may be cut off.`); }
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`The ${name} decodes, but is not JSON. The token may be cut off.`); }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`The ${name} should be a JSON object.`);
  return { value, ...tokenizeJson(text) };
}

export function decodeJwt(raw) {
  const token = raw.trim().replace(/^(?:authorization:\s*)?bearer\s+/i, '').replace(/^["']|["']$/g, '').replace(/\s+/g, '');
  if (!token) return null;
  if (token.length > MAX) throw new Error('This is over 64,000 characters, which is too long for a JWT.');
  const parts = token.split('.');
  if (parts.length === 5) throw new Error('This is an encrypted token (JWE). Its payload cannot be read without the key.');
  if (parts.length !== 3) throw new Error(`A JWT has 3 parts separated by dots. This has ${parts.length}.`);
  const header = decodePart(parts[0], 'header'), payload = decodePart(parts[1], 'payload');
  /* Tokens keep the original text, so large numeric claims are never rounded on screen or when copied. */
  return { header: header.value, payload: payload.value, signature: parts[2], tokens: { header: header.toks, payload: payload.toks }, lossy: header.big + payload.big, repeated: [...header.dupes, ...payload.dupes] };
}

export function duration(sec) {
  const s = Math.abs(Math.round(sec));
  const units = [[86400, 'd'], [3600, 'h'], [60, 'm'], [1, 's']];
  const out = [];
  let rest = s;
  for (const [size, u] of units) { const n = Math.floor(rest / size); rest %= size; if (n || (u === 's' && !out.length)) out.push(`${n}${u}`); }
  return out.slice(0, out[0].endsWith('d') ? 2 : 3).join(' ');
}

export function expiry(payload, now = Date.now() / 1000) {
  const { exp, nbf } = payload;
  if (typeof nbf === 'number' && nbf > now) return { kind: 'warn', text: 'Not valid yet. Starts in', left: nbf - now };
  if (exp === undefined) return { kind: 'warn', text: 'Never expires. There is no exp claim.' };
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return { kind: 'bad', text: 'exp is not a number. Most libraries reject this.' };
  if (exp > 1e11) return { kind: 'bad', text: 'exp looks like milliseconds. JWT times are in seconds.' };
  return exp > now ? { kind: 'good', text: 'Expires in', left: exp - now } : { kind: 'bad', text: 'Expired', left: now - exp, past: true };
}

export function inspect({ header, payload, signature, lossy = 0, repeated = [] }, now = Date.now() / 1000) {
  const notes = [];
  const alg = String(header.alg ?? '');
  if (!alg) notes.push('The header has no alg. Verifiers should reject it.');
  else if (alg.toLowerCase() === 'none') notes.push('alg is "none": unsigned. Servers must reject it.');
  else if (!signature) notes.push(`alg is ${alg} but the signature is empty.`);
  if (header.jku || header.x5u || header.jwk) notes.push('Header names its own key (jku, x5u or jwk). Forgery risk if the server trusts it.');
  if (typeof payload.exp === 'number' && typeof payload.iat === 'number' && payload.exp - payload.iat > 86400 * 7) notes.push(`Lifetime is ${duration(payload.exp - payload.iat)}. Long-lived tokens are harder to revoke.`);
  if (typeof payload.iat === 'number' && payload.iat > now + 60) notes.push('iat is in the future. One of the clocks involved is wrong.');
  if (lossy) notes.push(`${lossy === 1 ? 'One number is' : `${lossy} numbers are`} beyond JavaScript precision. Shown exactly as in the token, but a server that parses it in JavaScript will round it.`);
  if (repeated.length) notes.push(`The key ${repeated[0]} appears twice. Parsers disagree on which one wins.`);
  if (!payload.aud) notes.push('No aud claim. Other services trusting this issuer may accept it.');
  const risky = Object.keys(payload).filter((k) => /pass(word|wd)|secret|private|ssn|card/i.test(k));
  if (risky.length) notes.push(`The payload has "${risky[0]}". Anyone holding the token can read it.`);
  return notes;
}

/* JSON shown as text nodes with classes, never as markup. */
export const jsonNodes = (toks) => layoutJson(toks, '  ').map(([t, s]) => (t === 'key' ? h('span', { class: 'j-k' }, s) : s));

const CLAIMS = { iss: 'Issuer', sub: 'Subject', aud: 'Audience', exp: 'Expires', nbf: 'Not before', iat: 'Issued', jti: 'Token ID', scope: 'Scope', azp: 'Authorized party', auth_time: 'Signed in' };
const TIMES = new Set(['exp', 'nbf', 'iat', 'auth_time']);
const when = (v) => { const d = new Date(v * 1000); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); };
const inUtc = (v) => { const d = new Date(v * 1000); return Number.isNaN(d.getTime()) ? '' : `, ${d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`; };

/* ---------- view ---------- */
let ui, jwt = null, timer, shown = false, last = '';

const relative = (t) => { const d = t - Date.now() / 1000; return d > 0 ? `in ${duration(d)}` : `${duration(d)} ago`; };
function tickClock() {
  if (!jwt) return;
  const e = expiry(jwt.payload);
  if (e.left === undefined) ui.lead.set(jwt.payload.exp === undefined ? 'No expiry' : 'Bad expiry', jwt.payload.exp === undefined ? 'this token never expires' : '', e.kind);
  else ui.lead.set(duration(e.left), e.past ? 'since it expired' : e.kind === 'warn' ? 'until it is valid' : 'until it expires', e.past ? 'bad' : e.kind === 'warn' || e.left < 300 ? 'warn' : '');
  /* Never shown as a success: decoding a token proves nothing about it. */
  ui.lead.status(e.past || e.kind === 'bad' ? 'bad' : 'warn', e.past ? 'Expired' : e.left === undefined ? (jwt.payload.exp === undefined ? 'No expiry' : 'Bad expiry') : e.kind === 'warn' ? 'Not valid yet' : 'Unverified');
  sayLife();
  ui.claims.querySelectorAll('[data-t]').forEach((el) => { el.textContent = relative(+el.dataset.t) + inUtc(+el.dataset.t); });
}

/* From issued to expired, as one animation that runs for the token's real lifetime. The bar is always at the right place. */
let life = null;
function drawLife() {
  const { iat, nbf, exp } = jwt.payload, start = typeof iat === 'number' ? iat : nbf;
  life?.cancel(); life = null;
  const ok = typeof start === 'number' && typeof exp === 'number' && exp > start && exp - start < 1e10;
  ui.lifeSec.hidden = !ok;
  if (!ok) return;
  const total = (exp - start) * 1000;
  life = ui.lifeFill.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: total, fill: 'both' });
  life.currentTime = Math.min(total, Math.max(0, Date.now() - start * 1000));
  play(ui.lifeBar, 'grow', [{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 520 });
}
function sayLife() {
  if (ui.lifeSec.hidden) return;
  const { iat, nbf, exp } = jwt.payload, start = typeof iat === 'number' ? iat : nbf, total = exp - start;
  const used = Math.min(1, Math.max(0, (Date.now() / 1000 - start) / total));
  ui.lifeSec.dataset.tone = used >= 1 ? 'bad' : exp - Date.now() / 1000 < 300 ? 'warn' : '';
  ui.lifeText.textContent = used >= 1 ? `Lasted ${duration(total)}. All of it is used.` : `${Math.floor(used * 100)}% used of ${duration(total)}.`;
}

function drawMask() {
  ui.input.classList.toggle('masked', !shown);
  flashIcon(ui.eye, shown);
  const text = shown ? 'Hide token' : 'Show token';
  ui.maskBtn.setAttribute('aria-label', text); ui.maskBtn.title = text;
}

function update() {
  let next = null, error = '';
  try { next = decodeJwt(ui.input.value); } catch (e) { error = e.message; }
  jwt = next;
  ui.out.hidden = !jwt;
  ui.empty.hidden = !!jwt;
  if (!jwt) { last = ''; ui.lead.set('–', ''); return setStatus(ui.msg, ui.input, error ? 'bad' : 'idle', error || 'Stays in this tab. Cleared when you open another tool.'); }
  setStatus(ui.msg, ui.input, 'idle', 'Clears when you open another tool.');
  const print = printJson(jwt.tokens.header, '') + printJson(jwt.tokens.payload, '');
  const raw = rawFields(jwt.tokens.payload);
  if (print !== last) {
    last = print;
    ui.header.replaceChildren(...jsonNodes(jwt.tokens.header));
    ui.payload.replaceChildren(...jsonNodes(jwt.tokens.payload));
    ui.alg.textContent = `Signature not verified. Claimed alg: ${String(jwt.header.alg ?? 'none given').slice(0, 40)}`;
    const notes = [...inspect(jwt)];
    const e = expiry(jwt.payload);
    if (e.left === undefined && jwt.payload.exp !== undefined) notes.unshift(e.text);
    ui.notes.hidden = !notes.length;
    ui.noteList.replaceChildren(...notes.map((n) => h('li', { class: 'msg' }, n)));
    const known = Object.keys(CLAIMS).filter((k) => jwt.payload[k] !== undefined);
    ui.claims.replaceChildren(...known.map((k) => {
      const v = jwt.payload[k];
      const time = TIMES.has(k) && typeof v === 'number';
      const text = time ? when(v) : typeof v === 'string' ? v : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(', ') : raw.get(k);
      return h('div', {}, h('dt', {}, CLAIMS[k]), h('dd', { class: 'mono', title: `${k}: ${text}` }, breakable(text), time ? h('div', { class: 'soft', 'data-t': v }) : null), copyButton(() => (time ? raw.get(k) : text), { compact: true, secret: true, name: CLAIMS[k].toLowerCase() }));
    }));
    ui.claimSec.hidden = !known.length;
    revealBlock(ui.out);
    drawLife();
  }
  tickClock();
}

function sample() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://auth.example.com', sub: 'user_4821', aud: 'inventory-api', scope: 'read:items write:items', iat: now - 60, exp: now + 900 };
  ui.input.value = [encodePart({ alg: 'RS256', typ: 'JWT', kid: 'demo-1' }), encodePart(payload), b64url(new TextEncoder().encode('sample signature, not real'))].join('.');
  update();
}

export default {
  id: 'jwt', title: 'JWT inspector', nav: 'JWT', keywords: 'token bearer decode claims exp', holdsSecrets: true, copyName: 'payload',
  copy: () => jwt && { text: printJson(jwt.tokens.payload, '  '), secret: true },
  mount(root, head) {
    const input = h('textarea', { class: 'area fill', placeholder: 'eyJhbGciOi…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', oninput: debounce(() => update(), 60) });
    ui = { input, lead: head, msg: h('p', { class: 'msg', role: 'status' }), header: h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Header' }), payload: h('pre', { class: 'code', tabindex: '0', 'aria-label': 'Payload' }), alg: h('span'), noteList: h('ul', { class: 'points' }), claims: h('dl', { class: 'kv' }), eye: iconPair('eye', 'eyeOff') };
    ui.msg.head = head;
    ui.maskBtn = iconButton(ui.eye, 'Show token', () => { shown = !shown; drawMask(); });
    ui.empty = h('div', { class: 'blank' }, h('p', {}, 'Paste a token to read its claims. Nothing leaves this page.'), button('Use a sample', { cls: 'second', onclick: sample }));
    ui.lifeFill = h('i'); ui.lifeBar = h('div', { class: 'meter', 'aria-hidden': 'true' }, ui.lifeFill); ui.lifeText = h('p', { class: 'soft' });
    ui.lifeSec = section('Lifetime', [ui.lifeBar, ui.lifeText]);
    ui.notes = section('Worth checking', ui.noteList);
    ui.claimSec = section('Claims', ui.claims);
    ui.out = h('div', { class: 'out', hidden: true },
      pane('main', h('p', { class: 'msg warn banner' }, icon('warn'), ui.alg), section('Payload', ui.payload), section('Header', ui.header, { actions: copyButton(() => jwt && printJson(jwt.tokens.header, '  '), { compact: true, name: 'header' }) })),
      pane('side', ui.lifeSec, ui.claimSec, ui.notes));
    const token = section('Token', [input], { input, actions: [ui.maskBtn, iconButton('x', 'Clear token', async () => { if (await dissolveClear(input)) update(); })] });
    layout(root, head, { notice: ui.msg, panes: h('div', { class: 'panes' }, pane('main edit', token), ui.out, ui.empty) });
    drawMask(); update();
  },
  onShow() { clearInterval(timer); timer = setInterval(tickClock, 1000); tickClock(); },
  onHide() { clearInterval(timer); },
  restore(s) { if (typeof s.token === 'string') ui.input.value = s.token; update(); },
  snapshot() {
    if (!jwt) return null;
    const { payload, header } = jwt;
    const times = Object.fromEntries(['iat', 'nbf', 'exp'].filter((k) => typeof payload[k] === 'number').map((k) => [k, payload[k]]));
    return { label: `JWT, ${String(header.alg ?? 'no alg').slice(0, 20)}`, state: { token: ui.input.value.trim() }, sensitive: true, redacted: { token: `${encodePart({ alg: header.alg, typ: header.typ })}.${encodePart(times)}.redacted` }, redactedNote: 'Keeps the algorithm and the issued and expiry times. Drops the signature and every other claim.' };
  },
  reset() { ui.input.value = ''; jwt = null; shown = false; life?.cancel(); life = null; ui.lifeText.textContent = ''; drawMask(); for (const el of [ui.header, ui.payload, ui.claims, ui.noteList]) el.replaceChildren(); update(); },
};
