import { h, clearable, button, iconButton, iconPair, section, openModule, debounce, fmt, plural, confirmDialog, setStatus, skeleton, stagger, flashIcon, swapText, layout, pane, reorder, icon } from '../motion.js';
import { toast } from '../toast.js';
import * as store from '../storage.js';

const NAMES = { cidr: 'Subnet', jwt: 'JWT', regex: 'Regex', transform: 'Transform', cron: 'Cron', crypto: 'Hash and password' };
let ui, held = null, ready = false;

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

function draw(animate) {
  if (!ready) return;
  const q = ui.search.value.trim().toLowerCase();
  const all = store.entries();
  const list = all.filter((e) => !q || `${e.label} ${NAMES[e.module]}`.toLowerCase().includes(q)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
  ui.lead.set(fmt(all.length), all.length === 1 ? 'saved entry' : 'saved entries');
  const pins = all.filter((e) => e.pinned).length;
  ui.lead.status('idle', pins ? `${pins} pinned` : 'On this device');
  ui.lead.say('Saved in this browser only, not encrypted.');
  if (!list.length) return ui.list.replaceChildren(h('p', { class: 'blank' }, all.length ? 'No entries match that search.' : 'No entries. Recent subnets, patterns and schedules appear here, or press Save in any tool.'));
  const ul = h('ul', { class: 'list' }, list.map((e) => {
    const pair = iconPair('pin', 'pin');
    flashIcon(pair, e.pinned);
    const pin = iconButton(pair, e.pinned ? 'Unpin' : 'Pin', () => { flashIcon(pair, !e.pinned); pin.classList.toggle('is-on', !e.pinned); setTimeout(() => store.togglePin(e.id), 200); }, e.pinned ? 'is-on' : '');
    pin.setAttribute('aria-pressed', String(e.pinned));
    return h('li', { 'data-id': e.id },
      h('button', { type: 'button', class: 'entry', title: 'Open', onclick: () => openModule(e.module, e.state) },
        icon(e.module === 'cidr' ? 'subnet' : e.module), h('span', { class: 'entry-label mono' }, e.label),
        h('span', { class: 'entry-tool' }, NAMES[e.module], e.sensitive ? h('span', { class: 'tag' }, 'Contains a secret') : null), h('span', { class: 'entry-time' }, ago(e.at))),
      pin, iconButton('trash', 'Delete', () => { const undo = store.removeEntry(e.id); if (undo) toast('history', 'Entry deleted.', { action: { label: 'Undo', run: undo } }); }));
  }));
  const heads = h('div', { class: 'entry entry-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Entry'), h('span', {}, 'Tool'), h('span', {}, 'Saved'));
  if (animate) { ui.list.replaceChildren(heads, ul); return stagger(ul); }
  reorder(ui.list, () => ui.list.replaceChildren(heads, ul));
}

/* Notes save as you type, unless they contain something that looks secret. */
const saveNotes = debounce(() => {
  const text = ui.notes.value;
  if (text.length > store.LIMITS.notes) return setStatus(ui.noteMsg, ui.notes, 'bad', 'Not saved. Notes can hold up to 100,000 characters.');
  const found = store.findSecrets(text);
  if (found.length && text !== held) {
    ui.noteAsk.hidden = false;
    return setStatus(ui.noteMsg, null, 'warn', `Not saved yet. This looks like it contains ${found.slice(0, 2).join(' and ')}. Detection is best effort only.`);
  }
  ui.noteAsk.hidden = true;
  if (store.setNotes(text)) setStatus(ui.noteMsg, ui.notes, text ? 'good' : 'idle', text ? 'Saved on this device.' : '');
  else setStatus(ui.noteMsg, ui.notes, 'bad', 'Not saved. The browser is blocking storage or it is full.');
}, 500);

function writeExport(withSecrets) {
  const { json, kept } = store.exportWorkspace(withSecrets);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = h('a', { href: url, download: `kozo-workspace-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  banner('idle', '');
  toast('export', `Exported ${plural(kept, 'entry', 'entries')} and your notes${withSecrets ? ', secrets included. Store the file somewhere safe' : ''}.`);
}
function doExport() {
  const risk = store.exportRisk();
  if (!risk.entries && !risk.notes) return writeExport(false);
  const what = [risk.entries && `${plural(risk.entries, 'entry', 'entries')}${risk.pinned ? ` (${risk.pinned} pinned)` : ''}`, risk.notes && 'your notes'].filter(Boolean).join(' and ');
  confirmDialog({
    title: 'This export contains secrets', body: [`Kozo found tokens, passwords or keys in ${what}. The file is plain text, so anyone who gets it can read them. Detection is best effort and can miss some.`],
    choices: [{ label: 'Include secrets', cls: 'danger', run: () => writeExport(true) }, { label: 'Export without secrets', cls: 'primary', run: () => writeExport(false) }],
  });
}

function finishImport(r) {
  const { added, over, saved } = store.mergeWorkspace(r);
  if (!saved) return banner('bad', 'The import is loaded but not saved. The browser is blocking storage or it is full.');
  ui.notes.value = store.notes(); held = ui.notes.value;
  banner('idle', '');
  toast('import', [`Imported ${plural(added, 'new entry', 'new entries')}.`,
    r.redacted && !r.kept && `Removed secrets from ${plural(r.redacted, 'item')}.`,
    r.rejected && `Skipped ${plural(r.rejected, 'invalid entry', 'invalid entries')}.`,
    r.stripped && `Removed ${plural(r.stripped, 'unsafe key')}.`, over && `Dropped the ${over} oldest to stay under ${store.LIMITS.entries}.`].filter(Boolean).join(' '), { life: 8000 });
}
async function doImport(file) {
  try {
    if (file.size > store.LIMITS.importBytes) throw new Error('That file is over 1 MB. Kozo exports are smaller, so check you picked the right one.');
    const text = await file.text();
    const r = store.validateWorkspace(text);
    if (!r.redacted) return finishImport(r);
    confirmDialog({
      title: 'This file contains secrets', body: [`${plural(r.redacted, 'item')} in it ${r.redacted === 1 ? 'looks' : 'look'} like tokens, passwords or keys. Importing them stores them unencrypted in this browser. Detection is best effort and can miss some.`],
      choices: [{ label: 'Import with secrets', cls: 'danger', run: () => finishImport({ ...store.validateWorkspace(text, { keepSecrets: true }), kept: true }) }, { label: 'Import without secrets', cls: 'primary', run: () => finishImport(r) }],
    });
  } catch (e) { banner('bad', e.message); }
}
function banner(kind, text) { setStatus(ui.banner, null, kind, text); }

/* Two steps: the first press arms the button for 4 seconds. */
function clearButton() {
  const label = h('span', { class: 'swap' }, h('span', {}, 'Clear history'));
  let timer, armed = false;
  const disarm = () => { armed = false; clearTimeout(timer); swapText(label, 'Clear history'); btn.classList.remove('danger'); };
  const btn = h('button', { type: 'button', class: 'btn', onclick: () => {
    if (!armed) { armed = true; swapText(label, 'Press again to clear'); btn.classList.add('danger'); timer = setTimeout(disarm, 4000); return; }
    disarm();
    const undo = store.clearHistory();
    toast('history', 'History cleared. Pinned entries kept.', { action: { label: 'Undo', run: undo } });
  } }, label);
  return btn;
}

export default {
  id: 'history', title: 'History', nav: 'History', keywords: 'notes scratchpad saved pin import export', noSave: true,
  mount(root, head) {
    const s = h('input', { class: 'input wide', type: 'text', role: 'searchbox', placeholder: 'Search saved entries…', autocomplete: 'off', oninput: () => draw(false) });
    const picker = h('input', { type: 'file', accept: '.json,application/json', class: 'sr', tabindex: '-1', 'aria-hidden': 'true', onchange: () => { const x = picker.files[0]; picker.value = ''; if (x) doImport(x); } });
    ui = { lead: head, search: s, list: h('div'), banner: h('p', { class: 'msg', role: 'status' }), noteMsg: h('p', { class: 'msg', role: 'status' }), };
    head.acts.append(button('Export', { cls: 'second', iconName: 'download', onclick: doExport }), button('Import', { cls: 'second', iconName: 'upload', onclick: () => picker.click() }), picker);
    ui.notes = h('textarea', { class: 'area notes-area', placeholder: 'Ticket numbers, hostnames, next steps…', value: store.notes(), oninput: saveNotes });
    ui.noteAsk = h('div', { class: 'row', hidden: true },
      button('Redact and save', { cls: 'primary', onclick: () => { ui.notes.value = store.redactText(ui.notes.value); saveNotes(); } }),
      button('Save with secrets', { cls: 'danger', onclick: () => { held = ui.notes.value; saveNotes(); } }));
    held = store.notes();
    layout(root, head, { field: clearable(s, () => draw(false), 'search'), label: 'Search saved entries', panes: h('div', { class: 'panes' },
      pane('main', section('Saved entries', [ui.banner, ui.list], { actions: clearButton() })),
      pane('side', section('Before you save', h('ul', { class: 'points' },
        h('li', {}, h('strong', {}, 'Do not store real tokens or passwords.'), ' Storage is not encrypted. Anyone using this browser profile can read it.'),
        h('li', {}, 'Every site under the same github.io name shares this storage. Use your own domain to keep it separate.'),
        h('li', {}, 'Secret detection and clipboard clearing are best effort. Clearing browser data deletes everything here.'))),
      section('Scratchpad', [ui.notes, ui.noteMsg, ui.noteAsk], { input: ui.notes }))) });
    setStatus(ui.noteMsg, null, 'idle', 'Saves as you type, on this device only.');
    ui.list.append(skeleton(4));
    setTimeout(() => { ready = true; draw(true); }, 160);
    store.onChange(() => { draw(false); if (document.activeElement !== ui.notes && ui.noteAsk.hidden) ui.notes.value = store.notes(); });
  },
  onShow() { draw(false); },
  restore() {}, snapshot() { return null; }, exportNow: doExport,
};
