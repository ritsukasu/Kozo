/* Shell: routing, shortcuts, save flow, settings and secret clearing. */
import { h, icon, iconPair, iconButton, button, tick, confirmDialog, nextId, flashIcon, slideTo, toolHead, openModal, showAgain, reduced } from './motion.js';
import { toast, dropSecretClipboard } from './toast.js';
import * as store from './storage.js';
import { createPalette } from './commandPalette.js';
import cidr from './modules/cidr.js';
import jwt from './modules/jwt.js';
import regex from './modules/regex.js';
import transform from './modules/transform.js';
import cron from './modules/cron.js';
import cryptoTool from './modules/crypto.js';
import reference from './modules/reference.js';
import history from './modules/history.js';

/* The order of the sidebar, and of the number keys. */
const GROUPS = [['Network', [cidr, reference]], ['Security', [jwt, cryptoTool]], ['Developer', [regex, transform, cron]], ['Saved work', [history]]];
const MODULES = GROUPS.flatMap(([, tools]) => tools);
const byId = Object.fromEntries(MODULES.map((m) => [m.id, m]));
const VERSION = '1.0.0';
const root = document.documentElement;
const $ = (id) => document.getElementById(id);
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const views = new Map();
const wide = matchMedia('(min-width: 1024px)');
let current = null;

/* ---- routing: the hash only ever holds a tool name ---- */
function show(id, state) {
  const mod = byId[id];
  if (!mod) return;
  if (current !== mod) {
    const prev = current;
    if (prev) {
      prev.onHide?.();
      views.get(prev.id).hidden = true;
      if (prev.holdsSecrets && store.settings().clearOnSwitch) prev.reset();
    }
    current = mod;
    let view = views.get(id);
    if (!view) {
      view = h('div', { class: `view view-${id}` });
      /* History only records work the person did, not the example each tool opens with. */
      const touch = (e) => { if (e.isTrusted) view.dataset.touched = 'true'; };
      for (const ev of ['input', 'change', 'click']) view.addEventListener(ev, touch, true);
      views.set(id, view);
      $('main').append(view);
      const head = toolHead(mod);
      view.append(head.el);
      mod.mount(view, head);
    }
    view.hidden = false;
    if (prev) showAgain(view.querySelectorAll('.panes:not([hidden])'));
    mod.onShow?.();
    document.title = `${mod.title}, Kozo`;
    window.scrollTo(0, 0);
    for (const a of links()) { const on = a.dataset.id === id; if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); a.tabIndex = on ? 0 : -1; }
    placeBar();
  }
  if (location.hash !== `#${id}`) window.history.pushState(null, '', `#${id}`);
  if (state) mod.restore(state);
}
const fromHash = () => { const id = location.hash.slice(1); return Object.hasOwn(byId, id) ? id : null; };
window.addEventListener('popstate', () => { const id = fromHash(); if (id) show(id); });
document.addEventListener('kozo:open', (e) => show(e.detail.module, e.detail.state));
document.addEventListener('kozo:save', () => save());
document.addEventListener('kozo:storage-failed', () => toast('storage', 'Browser storage is blocked or full. Nothing is being saved.', { kind: 'bad', life: 8000 }));

const links = () => $('nav').querySelectorAll('.tool');
/* Fades mark the side where more tools are waiting. */
function fades() {
  const nav = $('nav'), left = nav.scrollLeft, over = nav.scrollWidth - nav.clientWidth;
  nav.toggleAttribute('data-more-start', left > 2);
  nav.toggleAttribute('data-more-end', left < over - 2);
}

function placeBar() {
  const at = $('nav').querySelector('[aria-current]');
  if (!at) return;
  /* A pill that slides down the sidebar, or an underline that slides along the top bar. */
  slideTo($('nav-line'), wide.matches ? `translateY(${at.offsetTop}px)` : `translateX(${at.offsetLeft}px) scaleX(${at.offsetWidth / 100})`);
  const nav = $('nav');
  if (nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: at.offsetLeft - nav.clientWidth / 2 + at.offsetWidth / 2, behavior: reduced() ? 'auto' : 'smooth' });
  fades();
}

/* ---- secrets ---- */
async function wipe() {
  for (const m of MODULES) if (views.has(m.id)) m.reset?.();
  const clip = await dropSecretClipboard();
  toast('wipe', `${clip ? 'Inputs and copied secret' : 'Inputs'} wiped.`, { life: 6000, action: { label: 'Erase history', run: eraseAll } });
}
function eraseAll() {
  const all = store.entries().length, pins = store.entries().filter((e) => e.pinned).length;
  if (!all) return toast('history', 'History is already empty.');
  confirmDialog({
    title: 'Erase saved history?', body: [`This deletes ${all} saved ${all === 1 ? 'entry' : 'entries'} from this browser${pins ? `, including ${pins} pinned` : ''}. Notes stay.`],
    choices: [pins && { label: 'Keep pinned', run: () => { store.clearHistory(); toast('history', 'Unpinned history erased.'); } }, { label: 'Erase everything', cls: 'danger', run: () => { store.clearHistory({ pinned: true }); toast('history', 'History erased.'); } }].filter(Boolean),
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && store.settings().clearOnHide) for (const m of MODULES) if (m.holdsSecrets && views.has(m.id)) m.reset();
});
/* A page restored from the back/forward cache could bring old secrets back. */
window.addEventListener('pageshow', (e) => { if (e.persisted) for (const m of MODULES) if (m.holdsSecrets && views.has(m.id)) m.reset(); });

/* ---- save, with a warning when the content looks secret ---- */
function save() {
  if (!current || current.noSave) return;
  const mod = current;
  const snap = mod.snapshot();
  if (!snap) return toast('save', 'Nothing to save yet.', { kind: 'warn' });
  const { label, state } = snap;
  const direct = store.stateSecrets(state);
  const hidden = snap.alsoCheck ? store.findSecrets(snap.alsoCheck) : [];
  const done = (l, s, sensitive) => {
    if (!store.saveEntry(mod.id, l, s, sensitive)) return toast('save', 'Not saved. Storage is blocked, or the entry is over 50,000 characters.', { kind: 'bad' });
    views.get(mod.id).querySelector('[data-save]')?.confirmSaved();
    toast('save', 'Saved to history.', { life: 3000, action: { label: 'View', run: () => show('history') } });
  };
  if (!snap.sensitive && !direct.length && !hidden.length) return done(label, state, false);

  /* Encoded text can carry a secret that pattern redaction cannot reach, so drop it whole. */
  const redacted = snap.redacted || (hidden.length && state.mode !== 'json' ? { ...state, text: '' } : store.redactState(state));
  const what = [...new Set([...direct, ...hidden])];
  const note = snap.redactedNote || (redacted.text === '' ? 'Keeps the settings. Drops the text.' : 'Replaces each secret with [redacted] and keeps the rest.');
  confirmDialog({
    title: 'This contains secrets',
    body: [`${what.length ? `Kozo found ${what.slice(0, 3).join(', ')}. ` : ''}Saved entries sit unencrypted in this browser. Anyone using this profile can read them. Detection is best effort and can miss some.`, h('div', {}, h('strong', {}, 'Save without secrets'), h('p', {}, note))],
    choices: [{ label: 'Save with secrets', cls: 'danger', run: () => done(store.redactText(label), state, true) },
      { label: 'Save without secrets', cls: 'primary', run: () => done(snap.redactedLabel || (redacted.text === '' ? mod.title : store.redactText(label)), redacted, false) }],
  });
}

/* ---- settings ---- */
const OPTIONS = [
  ['clearOnSwitch', 'Clear tokens and passwords when I open another tool'],
  ['clearOnHide', 'Also clear them when I leave this browser tab'],
  ['autoHistory', 'Add subnets, patterns and schedules to history automatically'],
];
function openSettings() {
  const id = nextId();
  const sel = h('select', { id, onchange: () => store.setSetting('clipboardSeconds', +sel.value) }, h('option', { value: '0' }, 'Never'), h('option', { value: '30' }, 'After 30 seconds'), h('option', { value: '60' }, 'After 60 seconds'));
  sel.value = String(store.settings().clipboardSeconds);
  const clip = h('div', { class: 'field' }, h('label', { for: id }, 'Clear the clipboard after copying a secret'), sel);
  const box = h('dialog', { 'aria-labelledby': 'set-h' }, h('div', { class: 'sheet' }, h('h2', { id: 'set-h' }, 'Privacy settings'),
    h('div', { class: 'ticks' }, OPTIONS.map(([k, label]) => tick(label, store.settings()[k], (v) => store.setSetting(k, v)))), clip,
    h('p', { class: 'hint' }, 'Kozo makes no network requests after the page loads. History and notes stay in this browser, unencrypted. Secret detection is best effort only.'),
    h('div', { class: 'row end' }, button('Done', { cls: 'primary', onclick: () => box.close() }))));
  document.body.append(box);
  box.addEventListener('close', () => box.remove());
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  openModal(box);
}

/* ---- shortcuts ---- */
function openShortcuts() {
  const cmd = mac ? '⌘' : 'Ctrl';
  const rows = [['Open a tool, in sidebar order', '1', 'to', '8'], ['Search, or paste a value', cmd, 'K'], ['Save to history', cmd, 'S'], ['Leave a field, or close a window', 'Esc'], ['Show this list', '?']];
  const box = h('dialog', { 'aria-labelledby': 'keys-h' }, h('div', { class: 'sheet' }, h('h2', { id: 'keys-h' }, 'Keyboard shortcuts'),
    h('dl', { class: 'keys' }, rows.map(([what, ...keys]) => h('div', {}, h('dt', {}, what), h('dd', {}, keys.map((k) => (k === 'to' ? ' to ' : h('kbd', {}, k))))))),
    h('div', { class: 'row end' }, h('p', { class: 'hint version' }, `Kozo ${VERSION}. MIT License.`), button('Done', { cls: 'primary', onclick: () => box.close() }))));
  document.body.append(box);
  box.addEventListener('close', () => setTimeout(() => box.remove(), 240));
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  openModal(box);
}

/* ---- theme: follows the system until the person chooses ---- */
const dark = () => (root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
let themePair, themeBtn;
function paintTheme() {
  flashIcon(themePair, dark());
  themeBtn.title = dark() ? 'Use light theme' : 'Use dark theme';
  themeBtn.setAttribute('aria-label', themeBtn.title);
  /* Phones tint the browser around the page with this. */
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = dark() ? '#28292c' : '#ebecee';
}
function toggleTheme() {
  const change = () => {
    root.dataset.theme = dark() ? 'light' : 'dark';
    store.setSetting('theme', root.dataset.theme);
    paintTheme();
  };
  if (!document.startViewTransition || reduced()) return change();
  /* One cross-fade for the whole page. Without it, each control changes color at its own speed. */
  const fade = document.startViewTransition(change);
  for (const step of [fade.ready, fade.finished, fade.updateCallbackDone]) step.catch(() => {});
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => paintTheme());

/* ---- start ---- */
function start() {
  const link = (m) => { const i = MODULES.indexOf(m); return h('a', { class: 'tool', href: `#${m.id}`, 'data-id': m.id, title: `${m.title} (${i + 1})`, 'aria-keyshortcuts': i + 1, onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); show(m.id); } }, icon(m.id === 'cidr' ? 'subnet' : m.id), h('span', {}, m.nav)); };
  $('nav').append(h('span', { class: 'nav-line', id: 'nav-line', 'aria-hidden': 'true' }), ...GROUPS.map(([name, tools]) => h('div', { class: 'group', role: 'group', 'aria-label': name }, h('span', { class: 'group-name', 'aria-hidden': 'true' }, name), tools.map(link))));
  document.querySelector('.brand').addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); show('cidr'); });
  $('foot').append(button('Wipe inputs', { iconName: 'eraser', onclick: wipe, title: 'Clears every tool and any secret you copied' }), button('Privacy', { iconName: 'shield', onclick: openSettings }), button('Shortcuts', { iconName: 'keyboard', cls: 'only-wide', onclick: openShortcuts, title: 'Keyboard shortcuts (?)' }));

  const palette = createPalette(() => [
    ...MODULES.map((m, i) => ({ label: m.title, keywords: m.keywords, hint: String(i + 1), icon: m.id === 'cidr' ? 'subnet' : m.id, kind: 'tool', run: () => show(m.id) })),
    ...(current?.noSave ? [] : [{ label: 'Save to history', hint: mac ? '⌘ S' : 'Ctrl S', icon: 'bookmark', kind: 'action', run: save }]),
    { label: 'Wipe inputs', keywords: 'clear panic lock secrets wipe clipboard', icon: 'eraser', kind: 'action', run: wipe },
    { label: 'Switch theme', keywords: 'dark light', icon: 'sun', kind: 'action', run: toggleTheme },
    { label: 'Privacy settings', keywords: 'clipboard history', icon: 'shield', kind: 'action', run: openSettings },
    { label: 'Keyboard shortcuts', keywords: 'keys help version', hint: '?', icon: 'keyboard', kind: 'action', run: openShortcuts },
    { label: 'Export workspace', keywords: 'backup json', icon: 'download', kind: 'action', run: () => { show('history'); history.exportNow(); } },
  ]);

  themePair = iconPair('moon', 'sun');
  themeBtn = iconButton(themePair, 'Switch theme', toggleTheme);
  $('zone-search').append(h('button', { type: 'button', class: 'btn search', 'aria-label': 'Search tools', onclick: () => palette.toggle() }, icon('search'), h('span', {}, 'Search'), h('kbd', {}, mac ? '⌘K' : 'Ctrl K')));
  $('zone-theme').append(themeBtn);
  window.addEventListener('resize', placeBar);
  $('nav').addEventListener('scroll', fades, { passive: true });
  /* Roving tabindex: Tab reaches the open tool, arrows move between tools, Enter opens one. */
  $('nav').addEventListener('keydown', (e) => {
    const all = [...links()], i = all.indexOf(document.activeElement);
    const to = { ArrowRight: (i + 1) % all.length, ArrowDown: (i + 1) % all.length, ArrowLeft: (i - 1 + all.length) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    all.forEach((a, n) => { a.tabIndex = n === to ? 0 : -1; });
    all[to].focus({ preventScroll: true });
    all[to].scrollIntoView({ inline: 'center', block: 'nearest' });
  });
  paintTheme();
  document.fonts.ready.then(placeBar);

  document.addEventListener('keydown', (e) => {
    const cmd = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey;
    const open = document.querySelector('dialog[open]');
    const typing = e.target.closest?.('input:not([type=checkbox], [type=range]), textarea, select');
    if (cmd && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!open || open.classList.contains('palette')) palette.toggle(); } else if (cmd && e.key.toLowerCase() === 's') { e.preventDefault(); if (!open) save(); } else if (e.key === 'Escape' && !open) { if (typing) e.target.blur(); } else if (!open && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-8]$/.test(e.key)) { e.preventDefault(); show(MODULES[e.key - 1].id); } else if (!open && !typing && e.key === '?') { e.preventDefault(); openShortcuts(); }
  });

  const id = fromHash() || 'cidr';
  $('boot').remove();
  if (location.hash && !fromHash()) window.history.replaceState(null, '', location.pathname);
  show(id);
}

const saved = store.settings().theme;
if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
/* A meta CSP cannot carry frame-ancestors, so framing is refused here. */
if (window.self !== window.top) $('boot').replaceChildren(h('p', {}, 'Kozo does not run inside another page, because that page could trick you into pasting secrets. Open it in its own tab.'));
else start();
