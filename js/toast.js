/* Stacked toasts with pause-on-hover, plus clipboard writes and optional clipboard auto-clear. */
import { drawCheck, toastIn, toastOut, play, flip, icon, h } from './motion.js';
import { settings } from './storage.js';

const MAX = 2;
const live = new Map();

/* On phones, moves the stack to the top when the bottom would cover a control. Wider screens keep one fixed corner (base.css). */
const PLACES = ['right', 'center', 'left', 'top'];
function covered(host) {
  const a = host.getBoundingClientRect();
  let score = 0;
  for (const el of document.querySelectorAll('.view:not([hidden]) :is(button, input, select, textarea, a), footer button')) {
    const b = el.getBoundingClientRect();
    if (b.width && b.left < a.right + 8 && b.right > a.left - 8 && b.top < a.bottom + 8 && b.bottom > a.top - 8) score += el.matches('.primary, .act .btn') ? 5 : 1;
  }
  /* The headers sit above notices, so a notice behind one would be hidden. */
  for (const el of document.querySelectorAll('.bar, .view:not([hidden]) .head')) {
    const b = el.getBoundingClientRect();
    if (b.top < a.bottom && b.bottom > a.top) score += 50;
  }
  return score;
}
function settle() {
  const host = document.getElementById('toasts');
  if (!host.childElementCount) return;
  const was = host.dataset.at;
  if (was && !covered(host)) return;
  let best = PLACES[0], least = Infinity;
  for (const place of PLACES) {
    host.dataset.at = place;
    const n = covered(host);
    if (n < least) { best = place; least = n; }
    if (!n) break;
  }
  host.dataset.at = best;
  if (was && was !== best) play(host, 'place', [{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
}
if (typeof window !== 'undefined') {
  let wait;
  const later = () => { clearTimeout(wait); wait = setTimeout(settle, 120); };
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  window.addEventListener('hashchange', later);
  new ResizeObserver(later).observe(document.body);
}

/* Every toast has a key. Showing a key that is already on screen rewrites that toast and restarts its timer in place. */
export function toast(key, message, { kind = 'good', life = 4000, action } = {}) {
  let t = live.get(key);
  if (!t) {
    const host = document.getElementById('toasts');
    if (!live.size) delete host.dataset.at;
    t = create(key);
    /* Toasts already on screen glide up to make room. */
    flip(host.children, () => {
      if (live.size >= MAX) live.values().next().value.drop();
      live.set(key, t);
      host.append(t.el);
      t.update(message, { kind, life, action });
    });
    toastIn(t.el);
  } else t.update(message, { kind, life, action });
  settle();
  return t.close;
}

function create(key) {
  const mark = h('span', { class: 't-icon' });
  const text = h('p');
  const act = h('button', { type: 'button', class: 'btn' });
  const bar = h('div', { class: 'toast-timer' });
  const el = h('div', { class: 'toast' }, mark, text, act, h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Dismiss', onclick: () => close() }, icon('x')), bar);
  let timer = null, onAct = null;
  const leave = () => { timer?.cancel(); if (live.get(key)?.el === el) live.delete(key); };
  const close = () => { if (live.get(key)?.el !== el) return; leave(); toastOut(el); };
  act.addEventListener('click', () => { const run = onAct; close(); run?.(); });
  el.addEventListener('pointerenter', () => timer?.pause());
  el.addEventListener('pointerleave', () => { if (timer?.playState === 'paused') timer.play(); });
  return {
    el, close, drop() { leave(); el.remove(); },
    update(message, { kind, life, action }) {
      el.className = `toast ${kind}`;
      if (kind === 'bad') el.setAttribute('role', 'alert'); else el.removeAttribute('role');
      mark.replaceChildren(kind === 'good' ? drawCheck() : icon('warn'));
      text.textContent = message;
      act.hidden = !action;
      act.textContent = action?.label ?? '';
      onAct = action?.run;
      /* The hairline is the clock: when it runs out, the toast closes. */
      timer?.cancel();
      timer = bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: life, fill: 'forwards' });
      timer.onfinish = close;
      if (el.matches(':hover')) timer.pause();
    },
  };
}

const say = (t) => { const el = document.getElementById('live'); el.textContent = ''; setTimeout(() => { el.textContent = t; }, 30); };

let closeClip;
/* Goes up on every copy made in this page. A wipe carries the number it was scheduled with and does nothing once that is stale. */
let clipboardGenerationId = 0;
let secret = null; /* { id, text } while a copied secret may still be on the clipboard */
let wentAway = false; /* the person may have copied something in another app or tab */

if (typeof window !== 'undefined') {
  const manual = () => { clipboardGenerationId++; secret = null; closeClip?.(); };
  document.addEventListener('copy', manual);
  document.addEventListener('cut', manual);
  window.addEventListener('blur', () => { wentAway = true; });
}

export async function copyText(text, { secret: isSecret = false } = {}) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast('copy', 'Clipboard blocked. Select the text and copy it by hand.', { kind: 'bad' });
    return false;
  }
  const id = ++clipboardGenerationId;
  secret = isSecret ? { id, text } : null;
  wentAway = false;
  say('Copied');
  const seconds = settings().clipboardSeconds;
  /* A second secret updates the toast in place; anything else retires it. */
  if (!isSecret || seconds <= 0) { closeClip?.(); closeClip = null; return true; }
  closeClip = toast('copy-secret', `Secret copied. Clears in ${seconds} s.`, { life: seconds * 1000, action: { label: 'Keep', run: () => { if (clipboardGenerationId === id) { clipboardGenerationId++; secret = null; } } } });
  /* Separate from the toast, so hovering or dismissing it never postpones the wipe. */
  setTimeout(() => wipeClipboard(id), seconds * 1000);
  return true;
}

/* true, false, or null when the browser will not say without a prompt. */
async function clipboardStillHolds(text) {
  try {
    if ((await navigator.permissions.query({ name: 'clipboard-read' })).state !== 'granted') return null;
    return (await navigator.clipboard.readText()) === text;
  } catch { return null; }
}

async function wipeClipboard(id, { force = false } = {}) {
  if (id !== clipboardGenerationId || !secret) return false;
  /* Browsers only allow clipboard access from a focused page, so finish on return. */
  if (!document.hasFocus() && !force) { window.addEventListener('focus', () => wipeClipboard(id), { once: true }); return false; }
  if (wentAway) {
    const same = await clipboardStillHolds(secret.text);
    if (id !== clipboardGenerationId) return false;
    if (same === false) { secret = null; return false; }
    if (same === null && !force) {
      toast('copy-secret', 'A copied secret may still be on the clipboard.', { kind: 'warn', life: 12000, action: { label: 'Clear', run: () => wipeClipboard(id, { force: true }) } });
      return false;
    }
  }
  try { await navigator.clipboard.writeText(''); } catch { return false; }
  if (id === clipboardGenerationId) { clipboardGenerationId++; secret = null; }
  if (!force) toast('copy-secret', 'Clipboard cleared.'); else closeClip?.();
  return true;
}

/* Used by "Wipe inputs". Touches the clipboard only while it may hold a secret copied from Kozo. */
export const dropSecretClipboard = () => (secret ? wipeClipboard(secret.id, { force: true }) : Promise.resolve(false));
