/* Motion and the small set of DOM builders that use it. User text only enters the page through text nodes.
   Interruptible motion runs on the Web Animations API. Starting a new animation in a channel cancels the old one. */
import { copyText, toast } from './toast.js';
import { ICONS } from './icons.js';

/* Arriving: quick to respond, long to settle. Moving across the page: an even glide. Leaving: short and out of the way. */
const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const GLIDE = 'cubic-bezier(.32, .72, 0, 1)';
const LEAVE = 'cubic-bezier(.4, 0, 1, 1)';
const SVG = 'http://www.w3.org/2000/svg';
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const running = new WeakMap();
/* An interrupted animation hands its current position to the next one, so nothing snaps back to a start frame. */
export function play(el, channel, frames, { carry = true, ...options }) {
  const slots = running.get(el) || {};
  running.set(el, slots);
  if (carry && slots[channel]) {
    const now = getComputedStyle(el);
    const from = Object.fromEntries(Object.keys(frames[0]).map((k) => [k, now[k]]));
    frames = [from, ...frames.slice(1)];
  }
  slots[channel]?.cancel();
  /* Reduced motion keeps the fade and drops all movement. */
  const still = reduced();
  const steps = still ? frames.map(({ opacity = 1 }) => ({ opacity })) : frames;
  const anim = el.animate(steps, { easing: EASE, fill: 'backwards', ...options, ...(still ? { duration: 100, delay: 0 } : {}) });
  slots[channel] = anim;
  anim.finished.then(() => { if (slots[channel] === anim) delete slots[channel]; }, () => {});
  return anim;
}

/* True while something keeps changing, as in typing or dragging. The first change moves; the rest just update. */
const touched = new WeakMap();
export function busy(key) {
  const now = performance.now(), last = touched.get(key) ?? -Infinity;
  touched.set(key, now);
  return now - last < 450;
}

/* Runs a change, then slides the given elements from where they were to where they landed (FLIP). `max` caps the distance. */
export function flip(items, change, { max = Infinity, fade = 1 } = {}) {
  const list = [...items], before = list.map((n) => n.getBoundingClientRect().top);
  change();
  if (reduced()) return;
  list.forEach((n) => { if (n.isConnected) running.get(n)?.shift?.cancel(); });
  const moves = list.map((n, i) => (n.isConnected ? before[i] - n.getBoundingClientRect().top : 0));
  list.forEach((n, i) => {
    const dy = Math.max(-max, Math.min(max, moves[i]));
    if (dy) play(n, 'shift', [{ transform: `translateY(${dy}px)`, opacity: fade }, { transform: 'none', opacity: 1 }], { duration: 300, easing: GLIDE, carry: false });
  });
}

/* Rebuilds a list, then slides every row that is still there to its new place. Rows are matched by data-id. */
export function reorder(box, change) {
  const tops = new Map([...box.querySelectorAll('[data-id]')].map((n) => [n.dataset.id, n.getBoundingClientRect().top]));
  change();
  if (reduced() || !tops.size) return;
  for (const n of box.querySelectorAll('[data-id]')) {
    const was = tops.get(n.dataset.id);
    if (was === undefined) { play(n, 'shift', [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 260 }); continue; }
    const dy = was - n.getBoundingClientRect().top;
    if (dy) play(n, 'shift', [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 280, easing: GLIDE });
  }
}

export function setNumber(el, value) {
  const next = String(value);
  if (el.textContent === next) return;
  const old = el.textContent;
  el.textContent = next;
  el.classList.add('num');
  if (!busy(el) && old && !reduced() && el.offsetParent) roll(el, old, next);
}
/* Only the digits that changed move: up when the number grows, down when it shrinks. */
const amount = (s) => parseFloat(s.replace(/[^\d.]/g, '')) || 0;
function roll(el, old, next) {
  const from = amount(next) >= amount(old) ? '55%' : '-55%', pad = next.length - old.length;
  let last;
  el.replaceChildren(...[...next].map((ch, i) => {
    if (ch === ' ' || old[i - pad] === ch) return ch;
    const s = document.createElement('span');
    s.className = 'digit';
    s.textContent = ch;
    last = play(s, 'roll', [{ opacity: 0, transform: `translateY(${from})` }, { opacity: 1, transform: 'none' }], { duration: 320, delay: Math.min(i, 8) * 22 });
    return s;
  }));
  const tidy = () => { if (el.textContent === next) el.textContent = next; };
  last?.finished.then(tidy, () => {});
}

/* A generated value arrives in short groups, left to right. Every character on screen is the real one from the first frame. */
export function cascade(el, text, { size = 0, row = 0, calm = true } = {}) {
  const parts = size ? text.match(new RegExp(`.{1,${size}}`, 'gu')) || [] : breakable(text).filter((p) => typeof p === 'string');
  if (!calm || reduced()) return el.replaceChildren(...parts.flatMap((p, i) => (i ? [document.createElement('wbr'), p] : [p])));
  el.replaceChildren(...parts.map((p, i) => {
    const s = document.createElement('span');
    s.className = 'digit';
    s.textContent = p;
    play(s, 'reveal', [{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: Math.min(row, 10) * 26 + Math.min(i, 16) * 16 });
    return s;
  }));
}

/* Marks the value that was just copied, then fades. */
function flash(btn) {
  const at = btn.closest('tr, .kv > div, .list li')?.querySelector('td, dd, code');
  if (!at || reduced()) return;
  const s = document.createElement('span');
  s.className = 'flash';
  at.append(s);
  play(s, 'flash', [{ opacity: 0.3 }, { opacity: 0 }], { duration: 620, easing: 'ease-out' }).finished.finally(() => s.remove());
}

export function swapText(wrap, next) {
  const current = wrap.querySelector('span:not([data-out])');
  if (current?.textContent === next) return;
  wrap.querySelectorAll('[data-out]').forEach((n) => n.remove());
  const incoming = document.createElement('span');
  incoming.textContent = next;
  if (current) {
    current.dataset.out = '';
    current.setAttribute('aria-hidden', 'true');
    const out = play(current, 'swap', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-60%)' }], { duration: 140, easing: LEAVE, fill: 'both' });
    out.finished.then(() => current.remove(), () => current.remove());
  }
  wrap.append(incoming);
  play(incoming, 'swap', [{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: current ? 50 : 0 });
}

export function flashIcon(pair, on) { pair.classList.toggle('on', on); }

export function drawCheck() {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', class: 'check', fill: 'none', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const p = document.createElementNS(SVG, 'path');
  for (const [k, v] of Object.entries({ d: 'M3 8.5 6.5 12 13 4.5', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) p.setAttribute(k, v);
  svg.append(p);
  return svg;
}

export function shake(el) {
  if (reduced()) return;
  play(el, 'shake', [0, -4, 4, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 320, easing: 'ease-in-out', carry: false });
}

/* Typing during the dissolve cancels it and keeps the new text. */
export function dissolveClear(input) {
  if (!input.value || reduced()) { input.value = ''; input.focus(); return Promise.resolve(true); }
  input.focus();
  const anim = play(input, 'dissolve', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 140, easing: LEAVE });
  const keep = () => anim.cancel();
  input.addEventListener('beforeinput', keep, { once: true });
  return anim.finished.then(() => { input.removeEventListener('beforeinput', keep); input.value = ''; return true; }, () => false);
}

export function revealText(el, text) {
  if (el.textContent === text) return;
  const s = document.createElement('span');
  s.append(...breakable(text));
  el.classList.add('reveal');
  el.replaceChildren(s);
  if (!busy(el)) play(s, 'reveal', [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300 });
}

/* For decoded JSON and other blocks too tall to slide by their full height. */
export function revealBlock(el, delay = 0) {
  play(el, 'reveal', [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay });
}

/* 18ms per step, capped at 10 steps, so a table arrives as one wave. `key` is what stays put while its rows are rebuilt:
   while the person is typing or dragging, new rows appear in place and the wave does not repeat. Raise `from` when rows replace older ones, so the table never goes blank. */
export function stagger(items, key = items, from = 0) {
  if (busy(key)) return;
  [...(items.children || items)].slice(0, 40).forEach((el, i) => {
    play(el, 'reveal', [{ opacity: from, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: Math.min(i, 10) * 18 });
  });
}

/* Marks on a chart grow from their baseline, one row after another. */
export function wave(marks, key) {
  if (busy(key)) return;
  marks.forEach((el, i) => play(el, 'grow', [{ transform: 'scaleY(0)' }, { transform: 'none' }], { duration: 340, delay: i * 28 }));
}

/* Changing tools fades the content in place. The window around it never moves. */
export function showAgain(items) {
  for (const el of items) play(el, 'reveal', [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
}

/* Moves an element to a transform and leaves it there, without touching its style attribute. */
const places = new WeakMap();
export function slideTo(el, transform, { jump = false, ms = 260 } = {}) {
  const old = places.get(el);
  if (old?.to === transform) return;
  const from = old ? getComputedStyle(el).transform : transform;
  const anim = el.animate([{ transform: from }, { transform }], { duration: old && !jump && !reduced() && el.offsetParent ? ms : 0, easing: GLIDE, fill: 'forwards' });
  old?.anim.cancel();
  places.set(el, { anim, to: transform });
}

export function toastIn(el) {
  play(el, 'toast', [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 340 });
}
/* The toast fades out, then its neighbours glide into the gap, so no height is animated. */
export function toastOut(el) {
  const anim = play(el, 'toast', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(20px)' }], { duration: 180, easing: LEAVE, fill: 'both' });
  const done = () => flip([...(el.parentElement?.children || [])].filter((n) => n !== el), () => el.remove());
  anim.finished.then(done, done);
}

export function skeleton(rows = 8) {
  const el = document.createElement('div');
  el.className = 'sk-list';
  el.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < rows; i++) {
    const s = document.createElement('div');
    s.className = `sk ${['sk-b', 'sk-c', 'sk-d', 'sk-a'][i % 4]}`;
    el.append(s);
  }
  return el;
}

/* Status line under an input. Shakes only when a problem first appears, never on each keystroke. */
export function setStatus(msg, input, kind, text) {
  const was = msg.dataset.kind;
  if (input) {
    input.classList.toggle('is-bad', kind === 'bad');
    input.setAttribute('aria-invalid', String(kind === 'bad'));
  }
  msg.head?.status(kind);
  msg.head?.say(text, kind);
  if (was === kind && msg.dataset.text === text) return;
  /* A problem opens a strip above the content, so the content glides down to make room, and back up afterwards. */
  const strip = msg.closest('.notice'), issue = (k) => k === 'bad' || k === 'warn';
  if (was && strip && issue(was) !== issue(kind)) {
    const all = [...strip.parentElement.children];
    flip(all.slice(all.indexOf(strip) + 1).filter((n) => !n.hidden && !n.matches('.status')), () => writeStatus(msg, input, kind, text, was), { max: 48 });
    if (issue(kind)) play(strip, 'reveal', [{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
  } else writeStatus(msg, input, kind, text, was);
}
function writeStatus(msg, input, kind, text, was) {
  msg.dataset.kind = kind;
  msg.dataset.text = text;
  msg.className = msg.className.replace(/\b(idle|good|warn|bad)\b/g, '').trim() + ` ${kind}`;
  /* Still good: change the words and leave the drawn check alone. */
  if (was === 'good' && kind === 'good' && msg.lastElementChild) { msg.lastElementChild.textContent = text; return; }
  const span = document.createElement('span');
  span.textContent = text;
  msg.replaceChildren(...(kind === 'good' ? [drawCheck()] : []), span);
  if (kind === 'bad' && was !== 'bad' && input) shake(input);
}

/* ---------- DOM builders ---------- */
function glyph(name, cls) {
  const g = document.createElementNS(SVG, 'g');
  if (cls) g.setAttribute('class', cls);
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICONS[name]);
  if (name === 'check') p.setAttribute('stroke-width', '2.25');
  g.append(p);
  return g;
}
function svgIcon(cls, ...glyphs) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: cls, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  svg.append(...glyphs);
  return svg;
}
export const icon = (name) => svgIcon('ic', glyph(name));
/* Two icons in one place. Repeating a name gives an outlined and a filled version of it. */
export const iconPair = (a, b) => svgIcon('ic iswap', glyph(a), glyph(b, b === 'check' ? 'drawn' : a === b ? 'filled' : ''));

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

let uid = 0;
export const nextId = () => `k${++uid}`;

export function button(label, opts = {}) {
  const { iconName, cls = '', onclick, title } = opts;
  return h('button', { type: 'button', class: `btn ${cls}`, onclick, title }, iconName && icon(iconName), label);
}

export function iconButton(name, label, onclick, cls = 'quiet') {
  return h('button', { type: 'button', class: `btn icon ${cls}`, 'aria-label': label, title: label, onclick }, typeof name === 'string' ? icon(name) : name);
}

/* getText is called on click, so nothing sensitive is held in the button itself. */
export function copyButton(getText, { label = 'Copy', secret = false, compact = false, name = '', cls = 'quiet' } = {}) {
  const pair = iconPair('copy', 'check');
  const text = h('span', { class: 'swap', 'data-size': label.length > 6 ? label : 'Copied' }, h('span', {}, label));
  const btn = h('button', { type: 'button', class: `btn small ${cls} ${compact ? 'icon' : ''}`, 'aria-label': name ? `Copy ${name}` : null, title: name ? `Copy ${name}` : null }, pair, compact ? null : text);
  let timer;
  btn.addEventListener('click', async () => {
    const got = getText();
    const value = got?.text ?? got;
    if (!value || typeof value !== 'string') return toast('copy', 'Nothing to copy yet.', { kind: 'warn' });
    if (!(await copyText(value, { secret: got.secret ?? secret }))) return;
    flashIcon(pair, true);
    flash(btn);
    if (!compact) swapText(text, 'Copied');
    clearTimeout(timer);
    timer = setTimeout(() => { flashIcon(pair, false); if (!compact) swapText(text, label); }, 1400);
  });
  return btn;
}

export function clearable(input, onClear, name) {
  const btn = iconButton('x', `Clear ${name}`, async () => { if (await dissolveClear(input)) onClear(); });
  return h('div', { class: 'with-clear' }, input, btn);
}

/* A live "length / max" count. `el` holds the message and the count; the status bar repeats the count on wide screens. */
export function counted(input, max, msg) {
  const count = h('p', { class: 'counter mono', id: nextId() });
  const update = () => {
    const n = input.value.length;
    count.textContent = `${fmt(n)} / ${fmt(max)}`;
    count.dataset.level = n > max ? 'over' : n > max * 0.9 ? 'near' : '';
    msg?.head?.count(count.textContent, count.dataset.level);
  };
  input.addEventListener('input', update);
  input.setAttribute('aria-describedby', count.id);
  update();
  return { el: h('div', { class: 'under' }, msg, count), count, update };
}
export const overLimit = (what, n, max) => `${what} is ${fmt(n)} characters. The limit is ${fmt(max)}, so remove at least ${fmt(n - max)}.`;

/* The frame every tool shares: toolbar, field, notice, options, panes and status bar. On phones they simply stack. */
export function layout(root, head, { field, label, side, notice, opts, panes }) {
  if (field) {
    const input = field.querySelector('input, textarea');
    if (input) {
      input.id ||= nextId();
      field.prepend(icon(head.icon));
    }
    root.append(h('div', { class: 'lead' }, input && h('label', { for: input.id }, label), side, field));
  }
  root.append(...[notice && h('div', { class: 'notice' }, notice), opts && h('div', { class: 'opts' }, opts), panes, head.bar].flat().filter(Boolean));
}
export const pane = (cls, ...parts) => h(cls.includes('side') ? 'aside' : 'div', { class: `pane ${cls}` }, parts);

/* One part of a pane. With `input`, the heading is that input's label. */
export function section(title, body, { actions, input } = {}) {
  if (input) input.id ||= nextId();
  const heading = input ? h('label', { for: input.id }, title) : h('h2', {}, title);
  const el = h('section', { class: 'sec' }, h('div', { class: 'sec-top' }, heading, actions && h('div', { class: 'row' }, actions)), body);
  el.title_ = (text) => { heading.textContent = text; };
  return el;
}

/* The toolbar every tool shares, and the status bar below it. The status bar only repeats what is said elsewhere, so screen readers skip it. */
const WORDS = { idle: 'Ready', good: 'Valid', warn: 'Check', bad: 'Invalid' };
export function toolHead(mod) {
  const word = h('span', { class: 'swap' }, h('span', {}, 'Ready'));
  const sign = h('span', {});
  const state = h('p', { class: 'state idle' }, sign, word);
  const num = h('span', { class: 'num' });
  const unit = h('span', { class: 'unit' });
  const kpi = h('p', { class: 'kpi' }, num, unit);
  const acts = h('div', { class: 'acts' });
  const said = h('span', { class: 'said' }), total = h('span', { class: 'total mono' });
  const bar = h('div', { class: 'status', 'aria-hidden': 'true' }, said, total);
  const el = h('header', { class: 'head' }, h('div', { class: 'title' }, h('h1', {}, mod.title), state), kpi, acts);
  if (!mod.noSave) {
    const label = h('span', { class: 'swap', 'data-size': 'Saved' }, h('span', {}, 'Save'));
    const mark = iconPair('bookmark', 'bookmark');
    let timer;
    const btn = h('button', { type: 'button', class: 'btn second', 'data-save': '', title: 'Save to history', onclick: () => document.dispatchEvent(new CustomEvent('kozo:save')) }, mark, label);
    btn.confirmSaved = () => { swapText(label, 'Saved'); flashIcon(mark, true); clearTimeout(timer); timer = setTimeout(() => { swapText(label, 'Save'); flashIcon(mark, false); }, 1600); };
    acts.append(btn);
  }
  if (mod.copy) acts.append(copyButton(() => mod.copy(), { cls: 'primary', name: mod.copyName }));
  let last = '';
  return {
    el, acts, bar, icon: mod.id === 'cidr' ? 'subnet' : mod.id,
    set(value, text = '', tone = '') { setNumber(num, value); unit.textContent = text; kpi.dataset.tone = tone; },
    say(text, kind = 'idle') { said.textContent = text; said.dataset.kind = kind; },
    count(text, level) { total.textContent = text; total.dataset.level = level; },
    status(kind, text = WORDS[kind]) {
      if (last === kind + text) return;
      last = kind + text;
      state.className = `state ${kind}`;
      if (el.parentElement) el.parentElement.dataset.state = kind;
      sign.replaceChildren(...(kind === 'good' ? [drawCheck()] : kind === 'warn' || kind === 'bad' ? [icon('warn')] : []));
      sign.hidden = kind === 'idle';
      swapText(word, text);
    },
  };
}

export function labeled(label, control) {
  control.id ||= nextId();
  return h('div', { class: 'field' }, h('label', { for: control.id }, label), control);
}

/* Text buttons in a line, for presets and examples. */
export const words = (items, use) => h('div', { class: 'words' }, items.map(([label, value]) => h('button', { type: 'button', class: 'btn', onclick: () => use(value) }, label)));

/* A menu that runs something and goes back to its name, such as a list of examples. */
export function menu(label, items, use) {
  const el = h('select', { class: 'menu', 'aria-label': label, onchange: () => { const at = el.selectedIndex - 1; el.selectedIndex = 0; if (at >= 0) use(items[at][1]); } },
    h('option', { value: '', hidden: true }, label), items.map(([name]) => h('option', {}, name)));
  return el;
}

/* Joined switches with equal widths, so one thumb can slide between them. */
function switches(role, label, options) {
  const thumb = h('span', { class: 'thumb', 'aria-hidden': 'true' });
  const el = h('div', { class: `seg n${options.length}`, role, 'aria-label': label }, thumb);
  const list = [];
  el.add = (b) => { list.push(b); el.append(b); };
  el.list = list;
  el.point = (v) => { el.dataset.value = v; slideTo(thumb, `translateX(${list.findIndex((b) => b.dataset.v === v) * 100}%)`); };
  return el;
}
export function segmented(label, options, value, onchange) {
  const el = switches('group', label, options);
  const set = (v) => { for (const b of el.list) b.setAttribute('aria-pressed', String(b.dataset.v === v)); el.point(v); };
  for (const [v, text] of options) el.add(h('button', { type: 'button', 'data-v': v, onclick: () => { if (el.dataset.value !== v) { set(v); onchange(v); } } }, text));
  set(value);
  el.setValue = set;
  return el;
}

/* A real tablist: arrow keys move, Home and End jump, and only the open tab is in the tab order. */
export function tabs(label, options, value, onchange, panels) {
  const el = switches('tablist', label, options);
  const panelFor = (v) => (panels instanceof Node ? panels : panels[v]);
  const set = (v) => {
    for (const b of el.list) { const on = b.dataset.v === v; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on) panelFor(v).setAttribute('aria-labelledby', b.id); }
    el.point(v);
  };
  const pick = (b) => { b.focus(); if (el.dataset.value !== b.dataset.v) { set(b.dataset.v); onchange(b.dataset.v); } };
  for (const [v, text] of options) {
    const panel = panelFor(v);
    panel.id ||= nextId();
    panel.setAttribute('role', 'tabpanel');
    const b = h('button', { type: 'button', role: 'tab', id: nextId(), 'data-v': v, 'aria-controls': panel.id }, text);
    b.addEventListener('click', () => pick(b));
    el.add(b);
  }
  el.addEventListener('keydown', (e) => {
    const all = el.list, i = all.indexOf(document.activeElement);
    const to = { ArrowRight: (i + 1) % all.length, ArrowLeft: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); pick(all[to]); }
  });
  set(value);
  el.setValue = set;
  return el;
}

/* Opens a modal dialog that keeps Tab inside and returns focus to where it was. */
export function openModal(box) {
  const back = document.activeElement;
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const all = [...box.querySelectorAll('button, input, select, textarea')].filter((n) => !n.disabled && n.offsetParent);
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === edge || !box.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
  });
  box.addEventListener('close', () => { if (back?.isConnected && back.offsetParent) back.focus(); }, { once: true });
  box.showModal();
}

export function tick(label, checked, onchange) {
  const input = h('input', { type: 'checkbox', checked, onchange: () => onchange(input.checked) });
  const el = h('label', { class: 'tick' }, input, label);
  el.input = input;
  return el;
}

export function kv(rows) {
  return h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v, copy]) => h('div', {}, h('dt', {}, k), h('dd', { class: 'mono', title: v }, breakable(String(v))), copyButton(() => copy || String(v), { compact: true, name: k.toLowerCase() }))));
}

/* Swaps in a new list of facts. Values that differ from the last ones lift into place, so the eye goes to what changed. */
export function updateKv(box, rows) {
  const old = new Map([...box.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.title]));
  const calm = !busy(box), next = kv(rows);
  box.replaceChildren(next);
  if (!calm || !old.size) return;
  let i = 0;
  for (const dt of next.querySelectorAll('dt')) {
    const dd = dt.nextElementSibling;
    if (old.get(dt.textContent) !== dd.title) play(dd, 'reveal', [{ opacity: 0.25, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: i++ * 16 });
  }
}

/* Reads a chart under the pointer. A mouse clears it on leaving; after a touch it stays long enough to be read. */
export function scrub(el, read, clear) {
  let timer;
  const show = (e) => { clearTimeout(timer); read(e); };
  el.addEventListener('pointerdown', show);
  el.addEventListener('pointermove', show);
  el.addEventListener('pointerleave', (e) => { clearTimeout(timer); if (e.pointerType === 'mouse') clear(); else timer = setTimeout(clear, 2500); });
  return el;
}

/* cols: [label, width hint in px, 'r' for right-aligned]. Wide tables scroll inside their own box. */
export function dataTable(name, cols, rows, marker) {
  const body = h('tbody', {}, rows);
  const el = h('div', { class: 'table-wrap', role: 'region', 'aria-label': name, tabindex: '0' }, h('div', { class: 'grid' }, marker, h('table', {},
    h('colgroup', {}, cols.map(([, width]) => h('col', { width }))),
    h('thead', {}, h('tr', {}, cols.map(([label, , align]) => h('th', { class: align || null, scope: 'col' }, label || h('span', { class: 'sr' }, 'Actions'))))), body)));
  el.body = body;
  return el;
}

export function confirmDialog({ title, body, choices }) {
  const id = nextId();
  const box = h('dialog', { 'aria-labelledby': id }, h('div', { class: 'sheet' }, h('h2', { id }, title), body.map((b) => (b instanceof Node ? b : h('p', {}, b))),
    h('div', { class: 'row end' }, button('Cancel', { cls: 'quiet', onclick: () => box.close() }), choices.map((c) => button(c.label, { cls: c.cls, onclick: () => { box.close(); c.run(); } })))));
  document.body.append(box);
  /* Stays in the page long enough to fade out. */
  box.addEventListener('close', () => setTimeout(() => box.remove(), 240));
  openModal(box);
  box.querySelector('.primary')?.focus();
}

/* Text with invisible break points after separators, so long values wrap between groups and copy unchanged. */
export function breakable(text) {
  /* Dates and sentences already have spaces to wrap at. */
  if (/\s/.test(text) && !/\S{25,}/.test(text)) return [text];
  const parts = /^[0-9a-f]{40,}$/i.test(text) ? text.match(/.{1,8}/g) : text.split(/(?<=[:./?&=,_-])/);
  return parts.flatMap((p, i) => (i ? [document.createElement('wbr'), p] : [p]));
}

/* A range input over an SVG line. The filled part is an SVG attribute, so no inline style is needed. */
export function range(props) {
  const input = h('input', { type: 'range', ...props });
  const svg = document.createElementNS(SVG, 'svg');
  const bar = (cls, width) => { const r = document.createElementNS(SVG, 'rect'); for (const [k, v] of Object.entries({ class: cls, width, height: 1 })) r.setAttribute(k, v); svg.append(r); return r; };
  for (const [k, v] of Object.entries({ viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  bar('track', 1);
  const fill = bar('fill', 0);
  return { el: h('div', { class: 'range' }, svg, input), input, set(value, max = +input.max, min = +input.min) { input.max = max; input.value = value; fill.setAttribute('width', (value - min) / (max - min)); } };
}

export const debounce = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; f.cancel = () => clearTimeout(t); return f; };
export const openModule = (module, state) => document.dispatchEvent(new CustomEvent('kozo:open', { detail: { module, state } }));
export const fmt = (n) => (typeof n === 'bigint' ? n : Number(n)).toLocaleString('en-US');
export const byteLen = (s) => new TextEncoder().encode(s).length;
export function plural(n, one, many = `${one}s`) { return `${fmt(n)} ${Number(n) === 1 ? one : many}`; }
