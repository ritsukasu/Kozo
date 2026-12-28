import { h, counted, overLimit, clearable, section, words, dataTable, segmented, debounce, revealText, setStatus, stagger, layout, pane, plural, wave, slideTo, reorder, updateKv, scrub, menu } from '../motion.js';
import { autoSave } from '../storage.js';

/* ---------- logic ---------- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FIELDS = [
  { key: 'minute', name: 'Minute', min: 0, max: 59 }, { key: 'hour', name: 'Hour', min: 0, max: 23 }, { key: 'dom', name: 'Day of month', min: 1, max: 31 },
  { key: 'month', name: 'Month', min: 1, max: 12, names: MONTHS.map((m) => m.slice(0, 3).toUpperCase()), base: 1 },
  { key: 'dow', name: 'Day of week', min: 0, max: 7, names: DAYS.map((d) => d.slice(0, 3).toUpperCase()), base: 0 },
];
const MACROS = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };

function parseField(text, f) {
  const err = (m) => { throw new Error(`${f.name}: ${m}`); };
  const num = (s) => {
    const i = f.names ? f.names.indexOf(s.toUpperCase()) : -1;
    if (i >= 0) return i + f.base;
    if (!/^\d+$/.test(s)) err(/^[LW#?]$|[LW#?]/i.test(s) ? `"${s.slice(0, 10)}" is Quartz syntax. Standard cron does not support it.` : `"${s.slice(0, 12)}" is not a number${f.names ? ` or a name like ${f.names[1]}` : ''}.`);
    const n = +s;
    if (n < f.min || n > f.max) err(`${n} is out of range. Use ${f.min} to ${f.max}.`);
    return n;
  };
  const values = new Set();
  const parts = text.split(',').map((item) => {
    if (!item) err('there is an empty item in the list. Remove the extra comma.');
    const [range, stepText, extra] = item.split('/');
    if (extra !== undefined) err('use only one "/" in each item.');
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || +stepText < 1) err('the step after "/" must be 1 or more.');
      step = +stepText;
    }
    let from, to;
    if (range === '*') [from, to] = [f.min, f.key === 'dow' ? 6 : f.max];
    else if (range.includes('-')) {
      const ends = range.split('-');
      if (ends.length !== 2) err(`"${range}" is not a range. Write it as 1-5.`);
      [from, to] = ends.map(num);
      if (f.key === 'dow' && to === 0 && from > 0) to = 7;
      if (from > to) err(`${range} runs backwards. Put the smaller value first, or split it in two.`);
    } else { from = num(range); to = stepText !== undefined ? (f.key === 'dow' ? 6 : f.max) : from; }
    for (let v = from; v <= to; v += step) values.add(f.key === 'dow' ? v % 7 : v);
    return { star: range === '*', from, to, step };
  });
  return { text, parts, values, any: text[0] === '*' && parts.length === 1 && parts[0].step === 1, star: text[0] === '*' };
}

const MAX_INPUT = 500;
export function parseCron(raw) {
  let text = raw.trim();
  if (raw.length > MAX_INPUT) throw new Error(overLimit('This expression', raw.length, MAX_INPUT));
  if (!text) return null;
  if (text[0] === '@') {
    if (text.toLowerCase() === '@reboot') throw new Error('@reboot runs once when the machine starts, so it has no schedule to show.');
    text = MACROS[text.toLowerCase()];
    if (!text) throw new Error(`Unknown shortcut. Use ${Object.keys(MACROS).filter((m) => m !== '@annually' && m !== '@midnight').join(', ')}.`);
  }
  const f = text.split(/\s+/);
  if (f.length !== 5) throw new Error(`Cron needs 5 fields: minute, hour, day of month, month, day of week. This has ${f.length}.${f.length === 6 ? ' Remove the seconds field if there is one.' : ''}`);
  return Object.fromEntries(FIELDS.map((spec, i) => [spec.key, parseField(f[i], spec)]));
}

const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const p2 = (n) => String(n).padStart(2, '0');
const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

function partsText(field, label) {
  return list(field.parts.map((p) => {
    if (p.step > 1) return `every ${ordinal(p.step)} from ${label(p.from)} to ${label(p.to)}`;
    return p.from === p.to ? label(p.from) : `${label(p.from)} through ${label(p.to)}`;
  }));
}

export function describeCron(c) {
  const { minute: mi, hour: ho, dom, month, dow } = c;
  const single = (f) => f.parts.every((p) => p.from === p.to);
  const m0 = mi.parts[0], h0 = ho.parts[0];
  const hours = () => {
    if (ho.any) return '';
    if (ho.parts.length === 1 && h0.star) return `, during every ${ordinal(h0.step)} hour from 00:00`;
    if (ho.parts.length === 1 && h0.step === 1 && h0.from !== h0.to) return `, from ${p2(h0.from)}:00 to ${p2(h0.to)}:59`;
    if (single(ho)) return `, during the ${list([...ho.values].sort((a, b) => a - b).map((v) => `${p2(v)}:00`))} hour${ho.values.size > 1 ? 's' : ''}`;
    return `, during hours ${partsText(ho, p2)}`;
  };
  let t;
  if (single(mi) && single(ho) && mi.values.size * ho.values.size <= 6) {
    const times = [];
    for (const a of [...ho.values].sort((x, y) => x - y)) for (const b of [...mi.values].sort((x, y) => x - y)) times.push(`${p2(a)}:${p2(b)}`);
    t = `At ${list(times)}`;
  } else if (mi.any) t = `Every minute${hours()}`;
  else if (mi.parts.length === 1 && m0.star) t = `Every ${m0.step} minutes${hours()}`;
  else if (mi.text === '0' && ho.any) t = 'Every hour, on the hour';
  else if (mi.text === '0' && ho.parts.length === 1 && h0.star) t = `Every ${h0.step} hours, on the hour`;
  else if (single(mi)) { const v = [...mi.values].sort((a, b) => a - b); t = `At ${v.length === 1 && v[0] === 0 ? 'the start of the hour' : `${list(v)} ${v.length === 1 && v[0] === 1 ? 'minute' : 'minutes'} past the hour`}${hours()}`; } else t = `At minutes ${partsText(mi, String)} past the hour${hours()}`;

  const domText = () => (dom.parts.length === 1 && dom.parts[0].star ? `every ${ordinal(dom.parts[0].step)} day of the month from the 1st` : `the ${partsText(dom, ordinal)}`);
  const dowText = () => {
    const set = [...dow.values].sort().join('');
    if (set === '12345') return 'Monday through Friday';
    if (set === '06') return 'Saturday and Sunday';
    return partsText(dow, (v) => DAYS[v % 7]);
  };
  let d;
  if (dom.any && dow.any) d = month.any ? ', every day' : '';
  else if (dow.any) d = `, on ${domText()}`;
  else if (dom.any) d = `, ${/ through /.test(dowText()) ? '' : 'on '}${dowText()}`;
  else if (dom.star || dow.star) d = `, on ${domText()}, but only when it is ${dowText()}`;
  else d = `, on ${domText()}, and also on ${dowText()}`;
  const everyDayRedundant = d === ', every day' && /^Every/.test(t);
  const mo = month.any ? '' : `, in ${partsText(month, (v) => MONTHS[v - 1])}`;
  return `${t}${everyDayRedundant ? '' : d}${mo}.`;
}

export function cronNotes(c) {
  const out = [];
  if (!c.dom.star && !c.dow.star) out.push('Day of month OR day of week: runs when either matches.');
  for (const [f, size, unit] of [[c.minute, 60, 'hour'], [c.hour, 24, 'day']]) {
    const p = f.parts[0];
    if (f.parts.length === 1 && p.star && p.step > 1 && size % p.step) out.push(`${size} does not divide by ${p.step}, so the last gap of each ${unit} is shorter.`);
  }
  if ([29, 30, 31].some((d) => c.dom.values.has(d)) && c.dom.values.size <= 3 && c.dow.star && Math.min(...c.dom.values) >= 29) out.push('Months without this day are skipped.');
  return out;
}

/* Walks calendar days, then resolves each wall-clock time to the real instants it names.
   When clocks go forward the time may not exist, so it is reported in `skipped`.
   When clocks go back it happens twice: jobs with "*" in the minute or hour run both times, fixed-time jobs run once. */
export function nextRuns(c, count = 5, zone = 'local', from = new Date()) {
  const utc = zone === 'utc';
  const make = (y, mo, d, hh = 0, mm = 0) => (utc ? new Date(Date.UTC(y, mo, d, hh, mm)) : new Date(y, mo, d, hh, mm));
  const g = (d, part) => d[`get${utc ? 'UTC' : ''}${part}`]();
  const wall = (t, hh, mm) => g(t, 'Hours') === hh && g(t, 'Minutes') === mm;
  const hrs = [...c.hour.values].sort((a, b) => a - b), mins = [...c.minute.values].sort((a, b) => a - b);
  const either = !c.dom.star && !c.dow.star;
  const repeats = c.hour.star || c.minute.star;
  const [y, mo, d0] = [g(from, 'FullYear'), g(from, 'Month'), g(from, 'Date')];
  const out = [];
  out.skipped = [];
  /* 9 years covers the longest gap between leap days. */
  for (let i = 0; i < 366 * 9 && out.length < count; i++) {
    const day = make(y, mo, d0 + i, 12);
    if (!c.month.values.has(g(day, 'Month') + 1)) continue;
    const a = c.dom.values.has(g(day, 'Date')), b = c.dow.values.has(g(day, 'Day'));
    if (!(either ? a || b : a && b)) continue;
    const today = [];
    for (const hh of hrs) {
      for (const mm of mins) {
        const t = make(g(day, 'FullYear'), g(day, 'Month'), g(day, 'Date'), hh, mm);
        if (!wall(t, hh, mm)) { if (t > from) out.skipped.push({ day, hh, mm }); continue; }
        today.push(t);
        /* A second pass through the same wall time is 30 to 120 minutes later. */
        if (repeats && !utc) for (let k = 1; k <= 4; k++) { const again = new Date(t.getTime() + k * 1800000); if (wall(again, hh, mm)) today.push(again); }
      }
    }
    out.push(...today.filter((t) => t > from).sort((p, q) => p - q));
  }
  const last = out[count - 1];
  out.length = Math.min(out.length, count);
  if (last) out.skipped = out.skipped.filter((s) => s.day <= last || s.day.toDateString() === last.toDateString());
  return out;
}

/* ---------- view ---------- */
/* The next 7 days as pictures: which days run, and where in the day. `from` counts as past. */
export function weekPlan(c, zone = 'local', from = new Date()) {
  const utc = zone === 'utc', g = (d, part) => d[`get${utc ? 'UTC' : ''}${part}`]();
  const times = [...c.hour.values].flatMap((hh) => [...c.minute.values].map((mm) => hh * 60 + mm)).sort((a, b) => a - b);
  const either = !c.dom.star && !c.dow.star, now = g(from, 'Hours') * 60 + g(from, 'Minutes');
  const days = Array.from({ length: 7 }, (_, i) => {
    const [y, mo, d] = [g(from, 'FullYear'), g(from, 'Month'), g(from, 'Date') + i];
    const day = utc ? new Date(Date.UTC(y, mo, d, 12)) : new Date(y, mo, d, 12);
    const a = c.dom.values.has(g(day, 'Date')), b = c.dow.values.has(g(day, 'Day'));
    const on = c.month.values.has(g(day, 'Month') + 1) && (either ? a || b : a && b);
    return { day, times: on ? times : [], left: on ? times.filter((t) => i || t > now).length : 0 };
  });
  return { days, now };
}
/* One SVG path for a day of 1,440 minutes. Close runs keep a gap between them; back-to-back runs join up. */
export function dayPath(times) {
  if (!times.length) return '';
  const gap = Math.min(...times.slice(1).map((t, i) => t - times[i]), 60);
  const width = gap < 3 ? gap : Math.min(6, gap * 0.6);
  return times.map((t) => `M${t} 0h${+width.toFixed(1)}v1h-${+width.toFixed(1)}z`).join('');
}
const PRESETS = [['Every 5 minutes', '*/5 * * * *'], ['Every hour', '0 * * * *'], ['Every night', '30 2 * * *'], ['Weekdays at 09:00', '0 9 * * 1-5'], ['Office hours', '*/15 9-17 * * MON-FRI'], ['First of the month', '0 0 1 * *']];
let ui, cron = null, zone = 'local', runs = [], timer;
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
/* The year only shows when a run is far enough away to need it. */
const f = (d, z, year) => d.toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: year ? 'numeric' : undefined, hour: '2-digit', minute: '2-digit', hour12: false, timeZone: z });
function until(d) {
  const s = Math.ceil((d - Date.now()) / 1000);
  if (s < 60) return `${Math.max(0, s)} s`;
  const m = Math.max(1, Math.round((d - Date.now()) / 60000));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  const days = Math.floor(m / 1440);
  return `${days} ${days === 1 ? 'day' : 'days'}${days < 4 ? ` ${Math.floor((m % 1440) / 60)} h` : ''}`;
}

const svg = (tag, props, ...kids) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); el.append(...kids); return el; };
function drawWeek(animate) {
  const { days, now } = weekPlan(cron, zone);
  const paths = [];
  ui.week.replaceChildren(...days.map((d, i) => {
    const old = svg('path', { d: dayPath(i ? [] : d.times.filter((t) => t <= now)), class: 'past' }), next = svg('path', { d: dayPath(i ? d.times : d.times.filter((t) => t > now)) });
    paths.push(next);
    const clock = i ? [] : [svg('rect', { x: now, y: -0.12, width: 3, height: 1.24, class: 'now' })];
    return h('li', {}, h('span', {}, d.day.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: zone === 'utc' ? 'UTC' : undefined })),
      svg('svg', { viewBox: '0 0 1440 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, old, next, ...clock), h('span', { class: 'soft' }, d.left ? plural(d.left, 'run') : 'None'));
  }));
  ui.plan = days;
  aim(null);
  if (animate) wave(paths, ui.week);
}

/* A line that follows the pointer across the week and settles on the nearest run, so thin marks are easy to read. */
function aim(e) {
  const li = e?.target.closest?.('li'), box = e && ui.cross.getBoundingClientRect();
  const on = !!li && e.clientX >= box.left - 6 && e.clientX <= box.right + 6;
  if (on) {
    const day = ui.plan[[...ui.week.children].indexOf(li)];
    const raw = Math.min(1439, Math.max(0, ((e.clientX - box.left) / box.width) * 1440));
    const near = day.times.reduce((a, t) => (Math.abs(t - raw) < Math.abs(a - raw) ? t : a), Infinity);
    const hit = Math.abs(near - raw) <= 25, t = hit ? near : Math.floor(raw / 5) * 5;
    slideTo(ui.cross, `translateX(${(t / 1440) * 100}%)`, { jump: !ui.cross.classList.contains('on'), ms: 110 });
    ui.cross.classList.toggle('hit', hit);
    ui.at.textContent = `${li.firstChild.textContent}, ${p2(Math.floor(t / 60))}:${p2(t % 60)}${hit ? '' : ', no run'}`;
  }
  ui.cross.classList.toggle('on', on);
  ui.at.classList.toggle('on', on);
}

/* Runs every second. When a run passes, its row leaves and the others move up. */
function tick() {
  if (!cron || !runs.length) return;
  if (runs[0] <= Date.now()) return drawRuns(false);
  ui.lead.set(until(runs[0]), 'until next run');
  const minute = Math.floor(Date.now() / 60000);
  ui.runs.querySelectorAll('tbody tr').forEach((tr, i) => { const text = until(runs[i]); if (tr.lastChild.textContent !== text) tr.lastChild.textContent = text; });
  if (minute !== ui.minute) { ui.minute = minute; if (!ui.cross.classList.contains('on')) drawWeek(false); }
}

function drawRuns(animate) {
  drawWeek(animate);
  runs = cron ? nextRuns(cron, 5, zone) : [];
  ui.runs.hidden = !runs.length;
  if (!runs.length) { ui.lead.set('Never', 'this date does not exist', 'bad'); ui.lead.status('bad', 'Never runs'); ui.clock.textContent = ''; return; }
  ui.lead.set(until(runs[0]), 'until next run');
  const s = runs.skipped[0];
  ui.clock.textContent = s ? `${p2(s.hh)}:${p2(s.mm)} does not exist on ${s.day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, when clocks go forward. Cron runs it late or skips it, depending on version.` : '';
  const far = runs.at(-1) - Date.now() > 300 * 86400000;
  const table = dataTable('Next runs', [[`Local, ${tz()}`, 150], ['UTC', 150], ['Starts in', 100]], runs.map((r) => h('tr', { 'data-id': +r }, h('td', { class: 'mono' }, f(r, undefined, far)), h('td', { class: 'mono soft' }, f(r, 'UTC', far)), h('td', { class: 'soft' }, until(r)))));
  if (!animate) return reorder(ui.runs, () => ui.runs.replaceChildren(table));
  ui.runs.replaceChildren(table);
  stagger(table.body);
}
const remember = debounce(() => { if (cron) autoSave('cron', ui.input.value.trim(), { expr: ui.input.value.trim(), zone }); }, 1500);

function update() {
  cron = null;
  remember.cancel();
  let error = '';
  try { cron = parseCron(ui.input.value); } catch (e) { error = e.message; }
  ui.out.hidden = !cron;
  ui.blank.hidden = !!cron || !!error;
  if (!cron) ui.lead.set('–', '');
  if (!cron) return setStatus(ui.msg, ui.input, error ? 'bad' : 'idle', error || 'Five fields, or a shortcut such as @daily.');
  const notes = cronNotes(cron);
  setStatus(ui.msg, ui.input, notes.length ? 'warn' : 'idle', notes.join(' '));
  ui.lead.status('good');
  revealText(ui.prose, describeCron(cron));
  if (!notes.length) ui.lead.say(zone === 'utc' ? 'The server clock is UTC.' : `The server clock is ${tz()}.`);
  updateKv(ui.fields, FIELDS.map((s) => [s.name, cron[s.key].text]));
  drawRuns(true);
  if (ui.root.dataset.touched) remember();
}

export default {
  id: 'cron', title: 'Cron parser', nav: 'Cron', keywords: 'schedule crontab next run', copyName: 'summary',
  copy: () => cron && describeCron(cron),
  mount(root, head) {
    const input = h('input', { class: 'input mono big wide', type: 'text', value: '*/15 9-17 * * MON-FRI', placeholder: '0 9 * * 1-5', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: debounce(() => update(), 60) });
    ui = { root, input, lead: head, msg: h('p', { class: 'msg', role: 'status' }), prose: h('p', { class: 'prose' }), fields: h('div'), week: h('ul', { class: 'week' }), cross: h('div', { class: 'cross' }), at: h('span', { class: 'soft at', 'aria-hidden': 'true' }), runs: h('div'), clock: h('p', { class: 'msg' }) };
    ui.msg.head = head;
    ui.count = counted(input, MAX_INPUT, ui.msg);
    ui.zone = segmented('Server clock', [['local', 'Local time'], ['utc', 'UTC']], zone, (v) => { zone = v; if (cron) update(); });
    const use = (e) => { input.value = e; ui.count.update(); update(); };
    ui.out = h('div', { class: 'out panes' }, pane('main', section('Summary', ui.prose), section('Next 7 days', [scrub(h('div', { class: 'week-box' }, ui.week, ui.cross), aim, () => aim(null)), h('div', { class: 'hours', 'aria-hidden': 'true' }, ['00:00', '06:00', '12:00', '18:00'].map((t) => h('span', {}, t)))], { actions: ui.at }), section('Next 5 runs', [ui.runs, ui.clock], { actions: [h('span', { class: 'soft' }, 'Server clock'), ui.zone] })), pane('side', section('Fields', ui.fields)));
    ui.blank = h('div', { class: 'blank' }, h('p', {}, 'Type five fields above, or a shortcut such as @daily. You can also start from a common schedule.'), words(PRESETS.slice(0, 4), use));
    layout(root, head, { field: clearable(input, () => { ui.count.update(); update(); }, 'expression'), label: 'Cron expression', notice: ui.count.el, side: menu('Examples', PRESETS, use), panes: ui.out });
    ui.out.after(ui.blank);
    update();
  },
  onShow() { clearInterval(timer); timer = setInterval(tick, 1000); if (cron) drawRuns(false); },
  onHide() { clearInterval(timer); },
  restore(s) { ui.input.value = s.expr || ''; zone = s.zone === 'utc' ? 'utc' : 'local'; ui.zone.setValue(zone); ui.count.update(); update(); },
  snapshot() { return cron ? { label: ui.input.value.trim(), state: { expr: ui.input.value.trim(), zone } } : null; },
  reset() { ui.input.value = ''; ui.count.update(); update(); },
};
