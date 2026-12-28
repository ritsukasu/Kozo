import { h, clearable, copyButton, dataTable, tabs, debounce, plural, skeleton, stagger, revealText, layout, pane } from '../motion.js';
import { STATUS, PORTS, CLI } from '../referenceData.js';

const TABS = {
  status: { label: 'HTTP status', data: STATUS, cols: [['Code', 60], ['Name', 180], ['Meaning', 300], ['', 28]] },
  ports: { label: 'Ports', data: PORTS, cols: [['Port', 90], ['Transport', 80], ['Service', 180], ['Note', 240], ['', 28]] },
  cli: { label: 'Commands', data: CLI, cols: [['Task', 210], ['Command', 300], ['Runs on', 100], ['', 28]] },
};

function portHit(range, q) {
  if (!/^\d+$/.test(q)) return false;
  const [a, b = a] = range.split('-').map(Number);
  return +q >= a && +q <= b;
}
export function search(tab, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = TABS[tab].data;
  if (!words.length) return rows;
  const hit = rows.filter((r) => words.every((w) => (tab === 'ports' && portHit(r[0], w)) || (tab === 'status' && /^[1-5]xx$/.test(w) && String(r[0])[0] === w[0]) || r.join(' ').toLowerCase().includes(w)));
  /* An exact code or port comes first, so "53" shows DNS before 5353. */
  return hit.sort((a, b) => Number(portHit(String(b[0]), words[0])) - Number(portHit(String(a[0]), words[0])));
}

let ui, tab = 'status', wait;

function row(r) {
  const copy = (v, name) => h('td', { class: 'act' }, copyButton(() => v, { compact: true, name }));
  if (tab === 'status') return h('tr', {}, h('td', { class: 'mono' }, r[0]), h('td', { class: null }, r[1]), h('td', { class: 'soft text' }, r[2]), copy(`${r[0]} ${r[1]}`, `${r[0]} ${r[1]}`));
  if (tab === 'ports') return h('tr', {}, h('td', { class: 'mono' }, r[0]), h('td', { class: 'soft' }, r[1]), h('td', { class: null }, r[2]), h('td', { class: 'soft text' }, r[3]), copy(r[0], `port ${r[0]}`));
  const cmd = h('div', { class: 'cmd mono' });
  if (ui.fresh) revealText(cmd, r[2]); else cmd.textContent = r[2];
  return h('tr', {}, h('td', {}, r[1]), h('td', {}, cmd), h('td', { class: 'soft' }, r[3]), copy(r[2], `command: ${r[1]}`));
}

function draw(animate) {
  const q = ui.search.value;
  const rows = search(tab, q);
  ui.fresh = animate;
  ui.say.textContent = plural(rows.length, 'result');
  ui.head.say(q.trim() ? `${plural(rows.length, 'match', 'matches')} in ${TABS[tab].label}.` : 'Built in, so it works offline.');
  ui.head.set(String(rows.length), rows.length === 1 ? 'entry' : 'entries');
  ui.head.status(!q.trim() ? 'idle' : rows.length ? 'good' : 'warn', !q.trim() ? TABS[tab].label : rows.length ? 'Filtered' : 'No match');
  if (!rows.length) {
    const other = Object.keys(TABS).find((t) => t !== tab && search(t, q).length);
    ui.list.replaceChildren(h('div', { class: 'blank' }, h('p', {}, `Nothing in ${TABS[tab].label} matches “${q.trim().slice(0, 60)}”.`), other ? h('button', { type: 'button', class: 'btn second', onclick: () => { ui.tabs.setValue(other); tab = other; draw(true); } }, `See ${plural(search(other, q).length, 'result')} in ${TABS[other].label}`) : null));
    return;
  }
  const lines = tab !== 'cli' ? rows.map(row) : [...new Set(rows.map((r) => r[0]))].flatMap((t) => [h('tr', { class: 'group' }, h('th', { colspan: 4, scope: 'rowgroup' }, t)), ...rows.filter((r) => r[0] === t).map(row)]);
  const table = dataTable(TABS[tab].label, TABS[tab].cols, lines);
  table.classList.add('ref', `ref-${tab}`);
  ui.list.replaceChildren(table);
  if (animate) stagger(table.body);
}

function load() {
  clearTimeout(wait);
  ui.list.replaceChildren(skeleton(8));
  wait = setTimeout(() => draw(true), 160);
}

export default {
  id: 'reference', title: 'Reference', nav: 'Reference', keywords: 'http status port cli command lookup', noSave: true,
  mount(root, head) {
    const s = h('input', { class: 'input wide', type: 'text', role: 'searchbox', placeholder: '502, 5xx, dns, tls…', autocomplete: 'off', spellcheck: 'false', oninput: debounce(() => { clearTimeout(wait); draw(false); }, 60) });
    ui = { head, search: s, list: h('div'), say: h('p', { class: 'sr', role: 'status' }) };
    ui.tabs = tabs('Table', Object.entries(TABS).map(([k, t]) => [k, t.label]), tab, (v) => { tab = v; load(); }, ui.list);
    layout(root, head, { field: clearable(s, () => draw(false), 'search'), label: 'Search', side: ui.tabs, panes: h('div', { class: 'panes' }, pane('main', ui.list, ui.say)) });
    load();
  },
  restore(s) { if (Object.hasOwn(TABS, s.tab)) { tab = s.tab; ui.tabs.setValue(tab); } ui.search.value = s.query || ''; load(); },
  snapshot() { return null; },
};
