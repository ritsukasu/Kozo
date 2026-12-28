import { h, counted, overLimit, clearable, copyButton, section, button, words, debounce, plural, fmt, dataTable, setNumber, setStatus, stagger, play, range, layout, pane, slideTo, busy, updateKv, scrub, menu } from '../motion.js';
import { autoSave } from '../storage.js';

const MAX_ROWS = 256;
const MAX_INPUT = 100;

/* ---------- logic ---------- */
class CidrError extends Error {}
const bad = (m) => { throw new CidrError(m); };

export function parseIPv4(text) {
  const parts = text.split('.');
  if (parts.length !== 4) bad(`An IPv4 address has 4 octets. This has ${parts.length}.`);
  return parts.reduce((acc, p, i) => {
    if (!/^\d{1,3}$/.test(p)) bad(`Octet ${i + 1} is "${p.slice(0, 12)}". Use a number from 0 to 255.`);
    if (p.length > 1 && p[0] === '0') bad(`Octet ${i + 1} is "${p}". Drop the leading zero, because some tools read it as octal.`);
    if (+p > 255) bad(`Octet ${i + 1} is ${p}. The highest value is 255.`);
    return (acc << 8n) | BigInt(p);
  }, 0n);
}

export function parseIPv6(text) {
  if (text.includes('%')) bad('Remove the zone index (the part from %). It only has meaning on one host.');
  let s = text;
  const lastColon = s.lastIndexOf(':');
  if (s.includes('.')) {
    const v4 = parseIPv4(s.slice(lastColon + 1));
    s = `${s.slice(0, lastColon + 1)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) bad('"::" can appear only once in an IPv6 address.');
  const groups = (p) => (p === '' ? [] : p.split(':'));
  const left = groups(halves[0]);
  const right = halves.length === 2 ? groups(halves[1]) : [];
  const count = left.length + right.length;
  if (halves.length === 1 && count !== 8) bad(`An IPv6 address has 8 groups. This has ${count}. Use "::" to shorten a run of zeros.`);
  if (halves.length === 2 && count > 7) bad('"::" must replace at least one group.');
  const all = halves.length === 2 ? [...left, ...Array(8 - count).fill('0'), ...right] : left;
  return all.reduce((acc, g) => {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) bad(`"${g.slice(0, 12)}" is not a valid group. Use 1 to 4 hex digits.`);
    return (acc << 16n) | BigInt(`0x${g}`);
  }, 0n);
}

export const v4str = (n) => [24n, 16n, 8n, 0n].map((s) => (n >> s) & 255n).join('.');
export const v6groups = (n) => Array.from({ length: 8 }, (_, i) => ((n >> BigInt(112 - i * 16)) & 0xffffn).toString(16));
export const v6full = (n) => v6groups(n).map((g) => g.padStart(4, '0')).join(':');
/* RFC 5952: lowercase, no leading zeros, "::" for the first longest run of two or more zero groups,
   and dotted-quad form for IPv4-mapped addresses (section 5). */
export function v6str(n) {
  if (n >> 32n === 0xffffn) return `::ffff:${v4str(n & 0xffffffffn)}`;
  const g = v6groups(n);
  let best = [-1, 1];
  for (let i = 0; i < 8; i++) {
    let j = i;
    while (j < 8 && g[j] === '0') j++;
    if (j - i > best[1]) best = [i, j - i];
    if (j > i) i = j;
  }
  if (best[0] < 0) return g.join(':');
  return `${g.slice(0, best[0]).join(':')}::${g.slice(best[0] + best[1]).join(':')}`;
}

const R4 = [
  ['0.0.0.0/8', 'This network', 'RFC 791'], ['10.0.0.0/8', 'Private', 'RFC 1918'], ['100.64.0.0/10', 'Carrier-grade NAT', 'RFC 6598'],
  ['127.0.0.0/8', 'Loopback', 'RFC 1122'], ['169.254.0.0/16', 'Link-local', 'RFC 3927'], ['172.16.0.0/12', 'Private', 'RFC 1918'],
  ['192.0.0.0/24', 'IETF protocol assignments', 'RFC 6890'], ['192.0.2.0/24', 'Documentation', 'RFC 5737'], ['192.168.0.0/16', 'Private', 'RFC 1918'],
  ['198.18.0.0/15', 'Benchmarking', 'RFC 2544'], ['198.51.100.0/24', 'Documentation', 'RFC 5737'], ['203.0.113.0/24', 'Documentation', 'RFC 5737'],
  ['224.0.0.0/4', 'Multicast', 'RFC 5771'], ['255.255.255.255/32', 'Limited broadcast', 'RFC 919'], ['240.0.0.0/4', 'Reserved', 'RFC 1112'],
];
const R6 = [
  ['::/128', 'Unspecified', 'RFC 4291'], ['::1/128', 'Loopback', 'RFC 4291'], ['::ffff:0:0/96', 'IPv4-mapped', 'RFC 4291'],
  ['64:ff9b::/96', 'NAT64', 'RFC 6052'], ['100::/64', 'Discard-only', 'RFC 6666'], ['2001:db8::/32', 'Documentation', 'RFC 3849'], ['3fff::/20', 'Documentation', 'RFC 9637'],
  ['2001::/32', 'Teredo', 'RFC 4380'], ['2002::/16', '6to4', 'RFC 3056'], ['fc00::/7', 'Unique local', 'RFC 4193'], ['fe80::/10', 'Link-local', 'RFC 4291'],
  ['ff00::/8', 'Multicast', 'RFC 4291'], ['2000::/3', 'Global unicast', 'RFC 4291'],
];
const toRange = (v6) => ([cidr, name, rfc]) => {
  const [a, p] = cidr.split('/');
  const bits = v6 ? 128n : 32n;
  const lo = v6 ? parseIPv6(a) : parseIPv4(a);
  return { lo, hi: lo + (1n << (bits - BigInt(p))) - 1n, name, rfc };
};
const RANGES = { 4: R4.map(toRange(false)), 6: R6.map(toRange(true)) };

function classify(ver, lo, hi) {
  const inside = RANGES[ver].find((r) => lo >= r.lo && hi <= r.hi);
  if (inside) return `${inside.name} (${inside.rfc})`;
  const touch = [...new Set(RANGES[ver].filter((r) => lo <= r.hi && hi >= r.lo).map((r) => r.name.toLowerCase()))];
  if (touch.length) return `Mixed, includes ${touch.slice(0, 3).join(', ')}${touch.length > 3 ? ' and more' : ''} space`;
  return ver === 4 ? 'Public' : 'Unassigned';
}

function maskToPrefix(n) {
  const inv = ~n & 0xffffffffn;
  if ((inv & (inv + 1n)) !== 0n) return -1;
  return 32 - (inv === 0n ? 0 : inv.toString(2).length);
}

export function analyze(raw) {
  const text = raw.trim();
  if (raw.length > MAX_INPUT) bad(overLimit('This address', raw.length, MAX_INPUT));
  if (!text) return null;
  const m = text.match(/^([^\s/]+)(?:\s*\/\s*|\s+)?([^\s/]*)$/);
  if (!m) bad('Enter one address with one prefix, such as 10.0.0.0/22.');
  const [, addr, suffix] = m;
  const ver = addr.includes(':') ? 6 : 4;
  const bits = ver === 6 ? 128 : 32;
  const ip = ver === 6 ? parseIPv6(addr) : parseIPv4(addr);
  let prefix = bits;
  if (suffix) {
    if (ver === 4 && suffix.includes('.')) {
      const mask = parseIPv4(suffix);
      prefix = maskToPrefix(mask);
      if (prefix < 0) prefix = maskToPrefix(~mask & 0xffffffffn);
      if (prefix < 0) bad(`${suffix} is not a subnet mask. Its 1 bits must be contiguous, as in 255.255.252.0.`);
    } else {
      if (!/^\d{1,3}$/.test(suffix)) bad(`"/${suffix.slice(0, 12)}" is not a prefix. Use a number from 0 to ${bits}.`);
      prefix = +suffix;
      if (prefix > bits) bad(`/${prefix} is too long. IPv${ver} prefixes go up to /${bits}.`);
    }
  } else if (text.includes('/')) bad(`Add the prefix length after the slash, from 0 to ${bits}.`);
  return describe(ver, ip, prefix);
}

export function describe(ver, ip, prefix) {
  const bits = ver === 6 ? 128 : 32;
  const size = 1n << BigInt(bits - prefix);
  const network = ip & ~(size - 1n);
  const last = network + size - 1n;
  const str = ver === 6 ? v6str : v4str;
  let first = network, end = last, usable = size;
  if (ver === 4 && prefix < 31) { first = network + 1n; end = last - 1n; usable = size - 2n; }
  return { ver, bits, ip, prefix, size, network, last, first, end, usable, str, kind: classify(ver, network, last), cidr: `${str(network)}/${prefix}` };
}

export function splitSubnet(net, newPrefix, limit = MAX_ROWS) {
  const total = 1n << BigInt(newPrefix - net.prefix);
  const step = 1n << BigInt(net.bits - newPrefix);
  const n = total > BigInt(limit) ? limit : Number(total);
  return { total, rows: Array.from({ length: n }, (_, i) => describe(net.ver, net.network + step * BigInt(i), newPrefix)) };
}

export function reverseZone(net) {
  if (net.ver === 4) {
    const o = v4str(net.ip).split('.');
    return `${o.reverse().join('.')}.in-addr.arpa`;
  }
  return `${[...v6full(net.ip).replace(/:/g, '')].reverse().join('.')}.ip6.arpa`;
}

export const compactCount = (n) => (n < 1_000_000_000_000n ? fmt(n) : Number(n).toExponential(2).replace(/e\+(\d+)/, ' × 10^$1'));

/* The 32 cells of the inspector, taken from the same masked integers as every other output.
   IPv4 cells are bits. IPv6 cells are hex nibbles, four bits each. */
export function inspectCells(net) {
  const per = net.ver === 4 ? 1 : 4;
  const row = (n) => (net.ver === 4 ? n.toString(2).padStart(32, '0') : n.toString(16).padStart(32, '0'));
  const address = row(net.ip), network = row(net.network);
  return Array.from({ length: 32 }, (_, i) => {
    const start = i * per;
    const bits = Math.min(per, Math.max(0, net.prefix - start));
    return { address: address[i], network: network[i], bits, state: bits === per ? 'net' : bits === 0 ? 'host' : 'part', end: start + per };
  });
}

/* ---------- view ---------- */
let ui, net, split = null, picked = false, full = false;

/* Cells stay in the page between updates, so a prefix change ripples outward from the old edge. */
function drawCells(n) {
  const v4 = n.ver === 4, per = v4 ? 1 : 4, size = v4 ? 8 : 4;
  if (ui.insp.dataset.ver !== String(n.ver)) {
    ui.insp.dataset.ver = n.ver;
    ui.insp.className = `insp v${n.ver}`;
    ui.inspSec.title_(v4 ? 'Address bits' : 'Address digits');
    ui.edge = 0;
  }
  const edge = n.prefix / per;
  const from = edge > ui.edge ? ui.edge : ui.edge - 1;
  const calm = !busy(ui.insp);
  inspectCells(n).forEach((c, i) => {
    for (const [row, digit] of [[ui.rowA, c.address], [ui.rowN, c.network]]) {
      const el = row.children[i];
      const was = el.dataset.on === '1', on = c.bits > 0;
      el.className = `cell ${c.state}${c.state === 'part' ? ` q${c.bits}` : ''}${i % size ? '' : ' first'}`;
      Object.assign(el.dataset, { i, p: c.end, on: on ? '1' : '0' });
      const turn = calm && el.lastChild.textContent && el.lastChild.textContent !== digit;
      el.lastChild.textContent = digit;
      if (turn) play(el.lastChild, 'roll', [{ opacity: 0, transform: `translateY(${digit > el.dataset.was ? 45 : -45}%)` }, { opacity: 1, transform: 'none' }], { duration: 260, delay: i * 7 });
      el.dataset.was = digit;
      if (was !== on) play(el.firstChild, 'fill', [{ transform: on ? 'scaleY(0)' : 'none' }, { transform: on ? 'none' : 'scaleY(0)' }], { duration: 240, delay: Math.min(Math.abs(i - from) * 12, 160) });
    }
  });
  ui.names.replaceChildren(...(v4 ? v4str(n.ip).split('.') : v6groups(n.ip)).map((s) => h('span', {}, s)));
  ui.edge = edge;
  inspect(null);
}

const bin4 = (hex) => parseInt(hex, 16).toString(2).padStart(4, '0');
function inspect(cell) {
  if (!net) return;
  const cells = inspectCells(net);
  const at = cell ? +cell.dataset.i : cells.findIndex((c) => c.state === 'part');
  if (at < 0) { ui.info.textContent = net.prefix === net.bits ? 'No host bits. Both rows match.' : `Drag the handle, or select a ${net.ver === 4 ? 'bit' : 'digit'}, to move the prefix.`; return; }
  const c = cells[at];
  if (net.ver === 4) { ui.info.textContent = `Bit ${at + 1} of 32, octet ${Math.floor(at / 8) + 1}, worth ${2 ** (7 - (at % 8))}. ${c.bits ? 'Network bit, kept.' : `Host bit, ${c.address} becomes 0.`}`; return; }
  const span = `Nibble ${at + 1} of 32, bits ${at * 4 + 1} to ${at * 4 + 4}.`;
  ui.info.textContent = c.state === 'part' ? `The prefix ends inside nibble ${at + 1}: ${c.address} (${bin4(c.address)}) keeps ${c.bits} ${c.bits === 1 ? 'bit' : 'bits'} and becomes ${c.network} (${bin4(c.network)}).`
    : `${span} ${c.state === 'net' ? `Network, ${c.address} (${bin4(c.address)}) is kept.` : `Host, ${c.address} (${bin4(c.address)}) becomes 0.`}`;
}

/* The part of an address that differs between the subnets on the map: the last octet or two, or the last IPv6 group. */
function shortName(r) {
  const v4 = r.ver === 4, per = v4 ? 8 : 16;
  const parts = v4 ? v4str(r.network).split('.') : v6groups(r.network);
  return (v4 ? '.' : ':') + parts.slice(Math.floor(net.prefix / per), Math.floor((split - 1) / per) + 1).join(v4 ? '.' : ':');
}

/* The whole network as one bar. The marker sits on the subnet that holds the address and slides when either changes. */
function drawMap(total, rows, home) {
  const n = Number(total), cells = n <= 64 ? n : 0;
  if (ui.cells.childElementCount !== cells) {
    ui.cells.replaceChildren(...Array.from({ length: cells }, () => h('span')));
    stagger(ui.cells, ui.cells);
  }
  ui.map.dataset.size = n <= 8 ? 'few' : n <= 16 ? 'some' : 'many';
  [...ui.cells.children].forEach((el, i) => { el.textContent = n <= 16 && rows[i] ? shortName(rows[i]) : ''; el.className = i === home ? 'on' : ''; });
  const size = Math.max(1 / n, 0.004);
  slideTo(ui.mapMark, `translateX(${Math.min(home / n, 1 - size) * 100}%) scaleX(${size})`);
}

/* Pointing at the map names the subnet under the pointer and picks out its row. Pointing at a row does the reverse. */
function peek(at) {
  if (at === ui.peekAt) return;
  ui.peekAt = at;
  const n = Number(1n << BigInt(split - net.prefix)), size = Math.max(1 / n, 0.004);
  const on = at !== null && at >= 0 && at < n;
  if (on) slideTo(ui.mapPeek, `translateX(${Math.min(at / n, 1 - size) * 100}%) scaleX(${size})`, { jump: !ui.map.classList.contains('peek'), ms: 160 });
  ui.map.classList.toggle('peek', on);
  [...ui.rows.children].forEach((tr, i) => tr.classList.toggle('peek', on && i === at));
  if (!on) { ui.splitNote.textContent = ui.where; return; }
  const step = 1n << BigInt(net.bits - split), start = net.network + BigInt(at) * step;
  ui.splitNote.textContent = `Subnet ${fmt(at + 1)} of ${fmt(n)}: ${net.str(start)}/${split}, up to ${net.str(start + step - 1n)}.`;
}
const mapIndex = (e) => { const b = ui.map.getBoundingClientRect(); return Math.floor(Math.min(0.999999, Math.max(0, (e.clientX - b.left) / b.width)) * Number(1n << BigInt(split - net.prefix))); };

function drawRows(rows, v6, few) {
  /* An IPv6 subnet's first address is the subnet itself, so that column would only repeat it. */
  const cols = [['Subnet', 150], !v6 && ['First host', 120], [v6 ? 'Last address' : 'Last host', 120], few && ['Broadcast', 120], [v6 ? 'Addresses' : 'Hosts', 70, 'r'], ['', 36]].filter(Boolean);
  const table = dataTable('Subnets', cols, rows.map((r) => h('tr', {},
    [r.cidr, !v6 && r.str(r.first), r.str(r.end), few && r.str(r.last)].filter(Boolean).map((v) => h('td', { class: 'mono' }, v)), h('td', { class: 'mono r' }, compactCount(r.usable)), h('td', { class: 'act' }, copyButton(() => r.cidr, { compact: true, name: r.cidr })))), ui.rowMark);
  table.classList.toggle('has-cast', few);
  ui.splitTable.replaceChildren(table);
  ui.splitCopy = () => net && splitSubnet(net, split).rows.map((r) => r.cidr).join('\n');
  stagger(table.body, ui.splitTable, ui.rows ? 0.3 : 0);
  ui.rows = table.body;
}

function renderSplit() {
  if (!net) return;
  const max = Math.min(net.bits, net.prefix + 32);
  ui.split.hidden = net.prefix === net.bits;
  if (ui.split.hidden) return ui.lead.say(`${net.cidr} is a single address. ${net.kind}.`);
  if (!picked || split === null || split <= net.prefix || split > max) split = Math.min(net.prefix + 3, max);
  ui.splitSel.replaceChildren(...Array.from({ length: max - net.prefix }, (_, i) => {
    const p = net.prefix + 1 + i;
    return h('option', { value: p }, `/${p}, ${plural(1n << BigInt(p - net.prefix), 'subnet')}`);
  }));
  ui.splitSel.value = String(split);
  ui.split.title_(`Subnets of ${net.cidr}`);
  const { total, rows } = splitSubnet(net, split, full ? MAX_ROWS : 16);
  const shown = `${net.cidr} ${split} ${full}`;
  const home = Number((net.ip - net.network) >> BigInt(net.bits - split));
  const v6 = net.ver === 6, few = split < 31 && !v6;
  /* Same subnets, another address: the rows stay and only the selection moves. */
  if (shown !== ui.shown) drawRows(rows, v6, few);
  [...ui.rows.children].forEach((tr, i) => { tr.classList.toggle('on', i === home); if (i === home) tr.setAttribute('aria-current', 'true'); else tr.removeAttribute('aria-current'); });
  ui.shown = shown;
  ui.rowMark.hidden = home >= rows.length;
  if (!ui.rowMark.hidden) slideTo(ui.rowMark, `translateY(${home * 100}%)`);
  drawMap(total, rows, home);
  const step = 1n << BigInt(net.bits - split);
  const where = `${net.str(net.ip)} is in ${net.str(net.network + BigInt(home) * step)}/${split}.`;
  ui.map.classList.remove('peek');
  ui.peekAt = null;
  ui.where = `${where}${total > BigInt(rows.length) ? ` Showing the first ${rows.length} of ${compactCount(total)}.` : ''}`;
  ui.splitNote.textContent = ui.where;
  ui.lead.say(`${where} ${net.kind}.`);
  ui.all.hidden = full || total <= 16n;
}

const state = () => ({ input: ui.input.value.trim(), ...(split ? { split } : {}) });
const remember = debounce(() => { if (net) autoSave('cidr', net.cidr, state()); }, 1500);

function update() {
  let next;
  try { next = analyze(ui.input.value); } catch (e) {
    if (!(e instanceof CidrError)) throw e;
    setStatus(ui.msg, ui.input, 'bad', e.message);
    ui.out.classList.add('stale');
    remember.cancel();
    return;
  }
  ui.out.classList.remove('stale');
  net = next;
  ui.out.hidden = !net;
  ui.blank.hidden = !!net;
  if (!net) { ui.lead.set('0', 'hosts'); return setStatus(ui.msg, ui.input, 'idle', 'Type an address with a prefix or a mask.'); }
  const n = net, v4 = n.ver === 4;
  const typed = ui.input.value.trim().split(/[\s/]/)[0];
  const canonical = n.str(n.ip) === typed ? '' : ` Standard form: ${n.str(n.ip)}.`;
  setStatus(ui.msg, ui.input, 'good', `${v4 && n.prefix === 31 ? 'Point-to-point link in' : n.prefix === n.bits ? 'Single address in' : n.ip !== n.network ? 'Host address inside' : 'Network address of'} ${n.cidr}. ${n.kind}.${canonical}`);
  ui.lead.set(compactCount(n.usable), v4 ? `usable ${n.usable === 1n ? 'host' : 'hosts'}` : n.usable === 1n ? 'address' : 'addresses');
  drawCells(n);
  ui.slider.set(n.prefix, n.bits);
  ui.slider.input.setAttribute('aria-valuetext', `/${n.prefix}, network ${n.cidr}`);
  setNumber(ui.prefix, `/${n.prefix}`);
  const mask = n.prefix === 0 ? 0n : (0xffffffffn << BigInt(32 - n.prefix)) & 0xffffffffn;
  updateKv(ui.facts, v4 ? [
    ['Address', v4str(n.ip)],
    ['Network', n.cidr],
    ['First host', v4str(n.first)],
    ['Last host', v4str(n.end)],
    n.prefix < 31 ? ['Broadcast', v4str(n.last)] : null,
    ['Subnet mask', v4str(mask)],
    ['Wildcard mask', v4str(~mask & 0xffffffffn)],
    ['All addresses', fmt(n.size), n.size.toString()],
    ['Integer', n.ip.toString()],
    ['Hex', `0x${n.ip.toString(16).padStart(8, '0').toUpperCase()}`],
    ['Reverse DNS', reverseZone(n)],
  ] : [
    ['Address', v6str(n.ip)],
    ['Expanded', v6full(n.ip)],
    ['Network', n.cidr],
    ['Last address', v6str(n.end)],
    ['All addresses', `2^${n.bits - n.prefix}`, n.size.toString()],
    n.prefix <= 64 ? ['/64 networks', compactCount(1n << BigInt(64 - n.prefix)), (1n << BigInt(64 - n.prefix)).toString()] : null,
    ['Reverse DNS', reverseZone(n)],
  ]);
  renderSplit();
  if (ui.root.dataset.touched) remember();
}

function setPrefix(p) {
  if (!net) return;
  full = false;
  ui.input.value = `${net.str(net.ip)}/${p}`;
  ui.count.update();
  update();
}

export default {
  id: 'cidr', title: 'Subnet calculator', nav: 'Subnet', keywords: 'cidr ip ipv4 ipv6 mask network', copyName: 'network',
  copy: () => net?.cidr,
  mount(root, head) {
    const input = h('input', { class: 'input mono big wide', type: 'text', placeholder: '10.0.0.0/22', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', value: '192.168.10.37/26', oninput: () => { ui.count.update(); update(); } });
    const at = (e) => e.target.closest?.('[data-p]');
    const row = () => h('div', { class: 'cells' }, Array.from({ length: 32 }, () => h('span', { class: 'cell' }, h('i'), h('b'))));
    ui = { root, input, rowMark: h('div', { class: 'row-mark', 'aria-hidden': 'true' }), mapMark: h('div', { class: 'map-mark' }), mapPeek: h('div', { class: 'map-peek' }), cells: h('div', { class: 'map-cells' }), lead: head, msg: h('p', { class: 'msg', role: 'status' }), info: h('p', { class: 'msg' }), facts: h('div'), prefix: h('span', { class: 'num mono' }), names: h('div', { class: 'cell-names' }), splitTable: h('div'), splitNote: h('p', { class: 'msg where' }), rowA: row(), rowN: row() };
    ui.msg.head = head;
    ui.count = counted(input, MAX_INPUT, ui.msg);
    ui.slider = range({ min: 0, max: 32, 'aria-label': 'Prefix length', oninput: () => setPrefix(ui.slider.input.value) });
    const label = (...kids) => h('span', { class: 'label', 'aria-hidden': 'true' }, kids);
    ui.insp = h('div', { class: 'insp', onclick: (e) => { const c = at(e); if (c) { setPrefix(c.dataset.p); inspect(c); } }, onpointerover: (e) => { const c = at(e); if (c) inspect(c); }, onpointerleave: () => inspect(null) },
      label('Address'), h('div', { 'aria-hidden': 'true' }, ui.rowA), label('Network'), h('div', { 'aria-hidden': 'true' }, ui.rowN), label('Prefix ', ui.prefix), ui.slider.el, label(), h('div', { 'aria-hidden': 'true' }, ui.names));
    ui.inspSec = section('Address bits', [ui.insp, ui.info]);
    ui.map = scrub(h('div', { class: 'map', 'aria-hidden': 'true' }, ui.mapPeek, ui.mapMark, ui.cells), (e) => net && split && peek(mapIndex(e)), () => net && split && peek(null));
    ui.splitTable.addEventListener('pointerover', (e) => { const tr = e.target.closest('tbody tr'); if (net && e.pointerType === 'mouse') peek(tr ? [...ui.rows.children].indexOf(tr) : null); });
    ui.splitTable.addEventListener('pointerleave', () => net && peek(null));
    ui.splitSel = h('select', { 'aria-label': 'New prefix', onchange: () => { split = +ui.splitSel.value; picked = true; full = false; renderSplit(); remember(); } });
    ui.all = button('Show more', { onclick: () => { full = true; renderSplit(); } });
    ui.split = section('Subnets', [ui.splitTable, h('div', {}, ui.all), ui.map, ui.splitNote], { actions: [ui.splitSel, copyButton(() => ui.splitCopy(), { label: 'Copy list' })] });
    ui.out = h('div', { class: 'out panes' }, pane('side', section('Address', ui.facts)), pane('main', ui.split, ui.inspSec));
    const use = (v) => { input.value = v; full = false; ui.count.update(); update(); };
    const list = [['Office network, 192.168.10.37/26', '192.168.10.37/26'], ['Large private range, 10.20.0.0/16', '10.20.0.0/16'], ['Address and mask, 172.16.5.4 255.255.240.0', '172.16.5.4 255.255.240.0'], ['Point-to-point link, 172.16.5.4/31', '172.16.5.4/31'], ['IPv6 site, 2001:db8:acad::9/45', '2001:db8:acad::9/45']];
    ui.blank = h('div', { class: 'blank' }, h('p', {}, 'Type an IPv4 or IPv6 address above, or start from one of these.'), words(list.slice(1).map(([, v]) => [v, v]), use));
    layout(root, head, { field: clearable(input, () => { ui.count.update(); update(); }, 'address'), label: 'Address and prefix', side: menu('Examples', list, use), notice: ui.count.el, panes: ui.out });
    ui.out.after(ui.blank);
    update();
  },
  restore(s) { if (typeof s.input === 'string') { ui.input.value = s.input; ui.count.update(); } split = Number.isInteger(s.split) ? s.split : null; picked = split !== null; full = false; update(); },
  snapshot() { return net ? { label: net.cidr, state: state() } : null; },
  reset() { ui.input.value = ''; ui.count.update(); picked = false; full = false; update(); },
};
