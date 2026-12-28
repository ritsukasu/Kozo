/* Cmd/Ctrl+K. Finds tools, actions and reference rows, and recognizes pasted values. */
import { h, icon, openModal, openModule } from './motion.js';
import { analyze } from './modules/cidr.js';
import { parseCron } from './modules/cron.js';
import { decodeJwt } from './modules/jwt.js';
import { STATUS, PORTS, CLI } from './referenceData.js';

const attempt = (fn) => { try { return fn(); } catch { return null; } };

export function recognize(q) {
  const t = q.trim();
  const out = [];
  if (/^(?:bearer\s+)?eyJ/i.test(t) && attempt(() => decodeJwt(t))) out.push({ label: 'Inspect this token', hint: 'JWT', icon: 'jwt', run: () => openModule('jwt', { token: t }) });
  if (/[.:]/.test(t) && /\d|::/.test(t)) { const n = attempt(() => analyze(t)); if (n) out.push({ label: `Calculate ${n.cidr}`, hint: 'Subnet', icon: 'subnet', run: () => openModule('cidr', { input: t }) }); }
  if ((t.split(/\s+/).length === 5 || t[0] === '@') && attempt(() => parseCron(t))) out.push({ label: `Explain ${t}`, hint: 'Cron', icon: 'cron', run: () => openModule('cron', { expr: t }) });
  if (/^[[{][\s\S]*[\]}]$/.test(t)) out.push({ label: 'Format this JSON', hint: 'JSON', icon: 'transform', run: () => openModule('transform', { mode: 'json', op: 'format', text: t }) });
  if (/^https?:\/\/\S+\?\S+/i.test(t)) out.push({ label: 'Split this URL into parameters', hint: 'URL', icon: 'transform', run: () => openModule('transform', { mode: 'url', op: 'query', text: t }) });
  return out.map((x) => ({ ...x, kind: 'found' }));
}

function references(q) {
  if (q.length < 2) return [];
  const go = (tab) => () => openModule('reference', { tab, query: q });
  const has = (r) => r.join(' ').toLowerCase().includes(q);
  return [
    ...STATUS.filter((r) => has(r.slice(0, 2))).slice(0, 4).map((r) => ({ label: `${r[0]} ${r[1]}`, hint: 'HTTP status', run: go('status') })),
    ...PORTS.filter((r) => has([r[0], r[2]])).slice(0, 4).map((r) => ({ label: `${r[0]} ${r[2]}`, hint: 'Port', run: go('ports') })),
    ...CLI.filter((r) => has(r.slice(1))).slice(0, 4).map((r) => ({ label: r[1], hint: r[3], run: go('cli') })),
  ].map((x) => ({ ...x, icon: 'reference', kind: 'reference' }));
}

export function createPalette(getCommands) {
  let items = [], at = 0;
  const list = h('div', { class: 'palette-list', role: 'listbox', id: 'palette-list', 'aria-label': 'Results' });
  const input = h('input', { class: 'palette-input', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-label': 'Search tools and references', placeholder: 'Search, or paste a value…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const box = h('dialog', { class: 'palette', 'aria-label': 'Command palette' }, input, list);
  document.body.append(box);

  const mark = () => {
    [...list.children].forEach((el, i) => { if (el.role === 'option' || el.getAttribute('role') === 'option') el.setAttribute('aria-selected', String(i === at)); });
    const el = list.children[at];
    if (items.length && el) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const pick = (i) => { const it = items[i]; if (!it) return; box.close(); it.run(); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const commands = getCommands().filter((c) => words.every((w) => `${c.label} ${c.keywords || ''}`.toLowerCase().includes(w)));
    items = [...recognize(input.value), ...commands, ...references(q)].slice(0, 24);
    at = 0;
    list.replaceChildren(...(items.length ? items.map((it, i) => h('div', { class: `palette-item${i && it.kind !== items[i - 1].kind ? ' apart' : ''}`, role: 'option', id: `p-${i}`, onclick: () => pick(i), onpointermove: () => { if (at !== i) { at = i; mark(); } } }, icon(it.icon), h('span', { class: 'p-label' }, it.label), h('span', { class: 'p-hint' }, it.hint || ''))) : [h('p', { class: 'palette-empty' }, 'No tool, action or reference matches that.')]));
    mark();
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (move && items.length) { e.preventDefault(); at = (at + move + items.length) % items.length; mark(); }
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(at); }
  });
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  /* Pasted tokens must not linger in a hidden field. */
  box.addEventListener('close', () => { input.value = ''; items = []; setTimeout(() => { if (!box.open) list.replaceChildren(); }, 240); });
  return { toggle() { if (box.open) box.close(); else { openModal(box); draw(); input.focus(); } } };
}
