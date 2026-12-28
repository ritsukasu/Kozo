/* Run from the project folder: node --test (Node 22.7 or later) */
process.env.TZ = 'America/New_York';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { analyze, describe, inspectCells, splitSubnet, reverseZone, compactCount, v4str, v6str, v6full } from '../js/modules/cidr.js';
import { decodeJwt, encodePart, expiry, inspect } from '../js/modules/jwt.js';
import { PRESETS, findMatches, regexRisk, explain } from '../js/modules/regex.js';
import { tokenizeJson, printJson, sortTokens, isLossy, rawFields, lineCol, toBase64, fromBase64, urlDecode, parseQuery, buildQuery } from '../js/modules/transform.js';
import { parseCron, describeCron, nextRuns, weekPlan, dayPath } from '../js/modules/cron.js';
import { makePassword, passwordBits, pools, digest, SETS } from '../js/modules/crypto.js';
import { ICONS } from '../js/icons.js';
import { search } from '../js/modules/reference.js';
import { validateWorkspace, safeParse, jsonDepth, findSecrets, redactText, LIMITS } from '../js/storage.js';

const throwsAll = (fn, inputs) => { for (const s of inputs) assert.throws(() => fn(s), undefined, String(s).slice(0, 40)); };

test('IPv4 /30, /31 and /32', () => {
  const row = (s) => { const n = analyze(s); return [n.cidr, v4str(n.first), v4str(n.end), n.usable, n.size]; };
  assert.deepEqual(row('192.0.2.6/30'), ['192.0.2.4/30', '192.0.2.5', '192.0.2.6', 2n, 4n]);
  assert.deepEqual(row('192.0.2.7/31'), ['192.0.2.6/31', '192.0.2.6', '192.0.2.7', 2n, 2n]);
  assert.deepEqual(row('192.0.2.7/32'), ['192.0.2.7/32', '192.0.2.7', '192.0.2.7', 1n, 1n]);
});
test('IPv4 masks, ranges and types', () => {
  assert.equal(analyze('0.0.0.0/0').size, 1n << 32n);
  for (const s of ['10.0.0.1 255.255.252.0', '10.0.0.1/0.0.3.255', '10.0.0.1/22']) assert.equal(analyze(s).cidr, '10.0.0.0/22');
  assert.match(analyze('10.1.0.0/16').kind, /Private/);
  assert.equal(analyze('8.8.8.0/24').kind, 'Public');
  assert.match(analyze('172.0.0.0/8').kind, /Mixed/);
  assert.deepEqual(splitSubnet(analyze('10.0.0.0/22'), 24).rows.map((r) => r.cidr), ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24']);
  assert.equal(reverseZone(analyze('192.0.2.7/32')), '7.2.0.192.in-addr.arpa');
});
test('IPv6 masking matches at every prefix length', () => {
  const ip = analyze('2001:db8:acad:beef:1234:5678:9abc:def1').ip;
  for (let p = 0; p <= 128; p++) {
    const n = describe(6, ip, p);
    const bits = ip.toString(2).padStart(128, '0');
    assert.equal(n.network, BigInt(`0b${bits.slice(0, p).padEnd(128, '0')}`), `/${p}`);
    assert.equal(n.last, BigInt(`0b${bits.slice(0, p).padEnd(128, '1')}`), `/${p}`);
    const cells = inspectCells(n);
    assert.equal(cells.map((c) => c.network).join(''), v6full(n.network).replaceAll(':', ''), `inspector /${p}`);
    assert.equal(cells.reduce((a, c) => a + c.bits, 0), p);
  }
  assert.equal(analyze('2001:db8:acad::9/45').cidr, '2001:db8:aca8::/45');
  assert.equal(analyze('2001:db8:acad::9/48').cidr, '2001:db8:acad::/48');
});
test('IPv4 inspector shows the same network as the result', () => {
  for (let p = 0; p <= 32; p++) { const n = analyze(`203.0.113.201/${p}`); assert.equal(BigInt(`0b${inspectCells(n).map((c) => c.network).join('')}`), n.network); }
});
test('IPv6 text follows RFC 4291 and RFC 5952', () => {
  const cases = [['2001:0DB8:0000:0000:0001:0000:0000:0001', '2001:db8::1:0:0:1'], ['::', '::'], ['::1', '::1'], ['1::', '1::'], ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'], ['1:0:0:2:0:0:0:3', '1:0:0:2::3'], ['::ffff:192.0.2.1', '::ffff:192.0.2.1'], ['::ffff:c000:201', '::ffff:192.0.2.1'], ['64:ff9b::192.0.2.33', '64:ff9b::c000:221']];
  for (const [a, b] of cases) { assert.equal(v6str(analyze(a).ip), b); assert.equal(analyze(b).ip, analyze(a).ip); }
  assert.equal(compactCount(1n << 83n), '9.67 × 10^24');
});
test('Bad addresses are rejected', () => throwsAll(analyze, ['10.0.0', '10.0.300.1/24', '10.0.0.01/24', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/255.0.255.0', '::1::/64', 'fe80::1%eth0', '1:2:3/64', '::/129', '12345::', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::8:9']));

const local = (s) => parseCron(s);
const runs = (s, from, n, zone = 'local') => nextRuns(local(s), n, zone, new Date(from)).map((d) => d.toISOString().slice(0, 16));
test('Cron skips a time that clocks jump over', () => {
  /* New York moves from 02:00 to 03:00 on 14 March 2027. */
  const r = nextRuns(local('30 2 * * *'), 2, 'local', new Date('2027-03-13T12:00:00Z'));
  assert.deepEqual(r.map((d) => d.toISOString().slice(0, 16)), ['2027-03-15T06:30', '2027-03-16T06:30']);
  assert.deepEqual(r.skipped.map((s) => [s.hh, s.mm]), [[2, 30]]);
  assert.deepEqual(runs('0 * * * *', '2027-03-14T05:30:00Z', 3), ['2027-03-14T06:00', '2027-03-14T07:00', '2027-03-14T08:00']);
});
test('Cron repeats the hour that clocks play twice', () => {
  /* New York moves from 02:00 back to 01:00 on 7 November 2027. */
  assert.deepEqual(runs('*/30 * * * *', '2027-11-07T04:45:00Z', 6), ['2027-11-07T05:00', '2027-11-07T05:30', '2027-11-07T06:00', '2027-11-07T06:30', '2027-11-07T07:00', '2027-11-07T07:30']);
  assert.deepEqual(runs('*/30 * * * *', '2027-11-07T06:05:00Z', 1), ['2027-11-07T06:30']);
  assert.deepEqual(runs('30 1 * * *', '2027-11-07T04:00:00Z', 2), ['2027-11-07T05:30', '2027-11-08T06:30']);
  assert.deepEqual(runs('30 1 * * *', '2027-11-07T04:00:00Z', 2, 'utc'), ['2027-11-08T01:30', '2027-11-09T01:30']);
});
test('Cron handles a half-hour clock change', () => {
  process.env.TZ = 'Australia/Lord_Howe'; /* 02:00 becomes 02:30 on 3 October 2027 */
  try {
    const r = nextRuns(local('15 2 * * *'), 1, 'local', new Date('2027-10-02T12:00:00Z'));
    assert.equal(r.skipped.length, 1);
    assert.deepEqual([r[0].getDate(), r[0].getHours(), r[0].getMinutes()], [4, 2, 15]);
  } finally { process.env.TZ = 'America/New_York'; }
});
test('Cron calendar rules and wording', () => {
  assert.deepEqual(runs('0 9 * * 1-5', '2026-12-24T19:00:00Z', 3, 'utc'), ['2026-12-25T09:00', '2026-12-28T09:00', '2026-12-29T09:00']);
  assert.deepEqual(runs('0 0 29 2 *', '2026-12-24T00:00:00Z', 2, 'utc'), ['2028-02-29T00:00', '2032-02-29T00:00']);
  assert.deepEqual(runs('0 0 13 * 5', '2026-12-24T19:00:00Z', 3, 'utc'), ['2026-12-25T00:00', '2027-01-01T00:00', '2027-01-08T00:00']);
  assert.deepEqual(runs('0 0 * * 7', '2026-12-24T19:00:00Z', 1, 'utc'), ['2026-12-27T00:00']);
  assert.deepEqual(runs('0 0 30 2 *', '2026-12-24T00:00:00Z', 1, 'utc'), []);
  assert.equal(describeCron(local('*/15 9-17 * * MON-FRI')), 'Every 15 minutes, from 09:00 to 17:59, Monday through Friday.');
  assert.equal(describeCron(local('30 2 * * *')), 'At 02:30, every day.');
  throwsAll(parseCron, ['* * * *', '60 * * * *', '*/0 * * * *', '5-1 * * * *', '* * L * *', '1,,2 * * * *', '@never']);
});

test('Base64 round-trips UTF-8', () => {
  for (const s of ['', 'a', 'ab', 'abc', 'Zürich, 25 °C', '東京 🧱 👩‍💻', '\u0000\u007f\u0080\uffff', '\ufeffBOM', 'x'.repeat(50_001)]) for (const safe of [true, false]) {
    const e = toBase64(s, safe);
    assert.equal(fromBase64(e).text, s);
    if (safe) assert.doesNotMatch(e, /[+/=]/);
  }
  assert.equal(toBase64('Zürich, 25 °C', false), Buffer.from('Zürich, 25 °C').toString('base64'));
  assert.equal(fromBase64('/w==').binary, true);
  throwsAll(fromBase64, ['abc$', 'abcde', 'ab=c']);
});
test('Large JSON numbers are never changed', () => {
  const src = '{"traceId":90071992547409931,"b":[1.50,1e400,-0],"a":{"id":18446744073709551615,"pi":3.141592653589793238462643}}';
  const r = tokenizeJson(src);
  assert.equal(r.big, 4);
  assert.equal(printJson(r.toks, ''), src);
  assert.equal(printJson(sortTokens(r.toks), ''), '{"a":{"id":18446744073709551615,"pi":3.141592653589793238462643},"b":[1.50,1e400,-0],"traceId":90071992547409931}');
  assert.equal(printJson(tokenizeJson(printJson(r.toks, '  ')).toks, ''), src);
  for (const [n, lossy] of [['9007199254740991', false], ['9007199254740992', false], ['9007199254740993', true], ['0.1', false], ['1.50', false], ['1E3', false], ['100000000000000000000', false], ['1e-400', true]]) assert.equal(isLossy(n), lossy, n);
});
test('JSON reader agrees with JSON.parse and points at errors', () => {
  for (const s of ['{"a":[1,2],"b":{}}', '[]', '"x\\n\\t"', '[[[]],{"k":null}]', ' true ']) assert.equal(printJson(tokenizeJson(s).toks, '  '), JSON.stringify(JSON.parse(s), null, 2));
  for (const s of ['{"a":1,}', "{'a':1}", '{a:1}', '[1 2]', '[01]', '"a\nb"', '{"a":True}', '[', '{"a"', '[1]x', '"\\q"', '// hi\n1', '+1', '1.', '', '['.repeat(9999)]) { assert.throws(() => JSON.parse(s)); assert.throws(() => tokenizeJson(s), undefined, s.slice(0, 20)); }
  const bad = '{\n  "a": 1,\n}';
  assert.throws(() => tokenizeJson(bad), (e) => { assert.deepEqual(lineCol(bad, e.pos), { line: 2, col: 9 }); return true; });
  assert.deepEqual(tokenizeJson('{"a":1,"a":2}').dupes, ['"a"']);
});
test('URLs and queries', () => {
  throwsAll(urlDecode, ['100%', '%ff']);
  const q = parseQuery('https://a.test/p?x=1&y=a%20b#f');
  assert.equal(buildQuery(q.prefix, q.params, q.hash), 'https://a.test/p?x=1&y=a+b#f');
  assert.equal(parseQuery('a=1&b=2').params.length, 2);
});

test('JWT decoding keeps claims exact', () => {
  const b64 = (s) => Buffer.from(s).toString('base64url');
  const jwt = decodeJwt(`Bearer ${b64('{"alg":"HS256"}')}.${b64('{"name":"Zoë 東","sub":90071992547409931,"o":{"a":[1,{"b":2}]},"exp":100}')}.abc`);
  assert.equal(jwt.payload.name, 'Zoë 東');
  assert.deepEqual([...rawFields(jwt.tokens.payload)], [['name', '"Zoë 東"'], ['sub', '90071992547409931'], ['o', '{"a":[1,{"b":2}]}'], ['exp', '100']]);
  assert.ok(inspect(jwt).some((n) => /precision/.test(n)));
  assert.equal(expiry({ exp: 100 }, 160).past, true);
  assert.match(expiry({ exp: 1.7e12 }).text, /milliseconds/);
  assert.ok(inspect({ header: { alg: 'none' }, payload: {}, signature: '' }).some((n) => /unsigned/.test(n)));
  throwsAll(decodeJwt, ['a.b', 'a.b.c.d.e', '!!.x.y', `${encodePart([1])}.e30.x`]);
  const secret = `${b64('{"alg":"HS256"}')}.${'S3cretPart'.repeat(4)}.sig`;
  assert.throws(() => decodeJwt(secret), (e) => !e.message.includes('S3cret'));
});

test('Regex matching', () => {
  for (const p of PRESETS) assert.ok(findMatches(p.pattern, p.flags, p.text).matches.length, p.name);
  assert.equal(findMatches('x*', 'gu', '🧱a').matches.length, 3);
  assert.equal(findMatches('a', 'g', 'a'.repeat(5000)).capped, true);
});

test('Backtracking warnings name real risks and spare safe patterns', () => {
  const level = (s, f) => regexRisk(s, f)?.level;
  for (const s of ['(a+)+$', '^(\\w+\\s?)*$', '([a-z]+)*x', '(a{2,})+', '(?:a|a)*b', '(\\w|\\d)+$', '(?<n>.*,)*x', '(a+a)+b', '((a+))+', '(x|(a+))+y', '(a*)*', '([\\s\\S]|.)*z', '(\\d{1,40}){2,}']) assert.equal(level(s), 'exponential', s);
  for (const s of ['\\d+\\d+x', '.*.*=', '\\s*\\s*$', '(?:x\\w+[a-z]*)y']) assert.equal(level(s), 'slow', s);
  for (const s of ['a+b+', '(a+)', '(ab)+', '((ab)+c)*', '(\\w+,)*', '(?:[a-z]+\\.)+com', '(a|b)*', '(foo|far)*', '(.|\\n)*', '\\(a+\\)+', '\\d+\\.\\d+', '(?=a+)b+', '[(a+)+]+', 'a?'.repeat(10), '(\\d{3}-){2}\\d+', '(?:é|x)+']) assert.equal(level(s), undefined, s);
  /* Counted repeats, optional alternatives, and alternatives that spell each other out. */
  for (const s of ['(a|a?)+b', '(a?){28}a{28}', '^(a?){28}a{28}b', '(a|ab|b)*c', '(a{1,3})+$', '(a?b?)*c', '(a?a)+b', '"(\\\\.|[^"])*"', '(\\w?\\d){20}x', '(?:(?:a|a?))+b', '((a|[ab])?)*$', '((ab{1,3}b?)?)*$']) assert.equal(level(s), 'exponential', s);
  for (const s of ['.*a.*b.*c', '\\w*\\d\\w*\\d\\w*x', '(.*)a(.*)b(.*)c', 'a*b?a*x', '(a*)(a*)b']) assert.equal(level(s), 'slow', s);
  for (const s of ['.*error.*', '(a?)+b', '(a|ab)*c', '"(\\\\.|[^"\\\\])*"', '(\\d{1,3}\\.){3}\\d{1,3}', '(?:\\d{1,3}\\.){20}', '(\\S+) (\\S+) (\\S+) (\\S+)$', '\\w+@\\w+\\.\\w+', '^\\s+|\\s+$', '(%[0-9a-f]{2}|[^%])*', '(a?){4}a{4}', '(ab(-c)?)*d', '(\\w+(,|$)?;)*', '[^,]*,[^,]*,[^,]*,x']) assert.equal(level(s), undefined, s);
  for (const p of PRESETS) assert.equal(level(p.pattern, p.flags), undefined, p.name);
  assert.equal(level('(.|\\n)*', 's'), 'exponential');
  assert.equal(level('(a|A)*b', 'i'), 'exponential');
  assert.equal(regexRisk('(a+)+'.repeat(400)).part.length <= 48, true);
});
test('Possessive repeats are explained', () => {
  let message = '';
  try { new RegExp('(a+)*+'); } catch (e) { message = e.message; }
  assert.match(explain(message, '(a+)*+'), /no possessive repeats/);
  assert.match(explain(message, '*a'), /needs something before it/);
});
test('Gate: paste keeps undo, and a hidden pattern field is never resized', () => {
  const src = read('js/modules/regex.js');
  const events = src.slice(src.indexOf('let undoStep'), src.indexOf('/* Sizes the open field'));
  assert.doesNotMatch(events, /\.value\s*=[^=]/);
  assert.match(src, /function fit\(\) \{\s*const el = ui\.pattern;\s*if \(!el\.clientWidth\) return;/);
});
test('Gate: storage risks are disclosed in the app and the docs', () => {
  const app = read('js/modules/history.js'), docs = read('SECURITY.md'), readme = read('README.md');
  for (const text of [app, docs, readme]) { assert.match(text, /github\.io/); assert.match(text, /not encrypted|unencrypted/i); assert.match(text, /tokens or passwords/); }
  assert.match(docs, /XSS/); assert.match(docs, /frame-ancestors 'none'/); assert.match(docs, /Cloudflare/);
});
test('Length limits explain themselves', () => {
  assert.throws(() => analyze('1'.repeat(134)), /134 characters. The limit is 100, so remove at least 34/);
  assert.throws(() => parseCron('* '.repeat(300)), /600 characters. The limit is 500/);
});

test('Passwords and hashes', async () => {
  const g = pools(Object.keys(SETS), true);
  for (let i = 0; i < 300; i++) { const p = makePassword(8, g); assert.ok(p.length === 8 && g.every((s) => [...p].some((c) => s.includes(c)))); assert.doesNotMatch(p, /[Il1O0o|]/); }
  assert.ok(Math.abs(passwordBits(2, ['ab', 'cd']) - 3) < 1e-9);
  assert.equal(await digest('SHA-256', new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

const file = (entries, extra = '') => `{"schema":"kozo.workspace","version":1,"entries":${entries}${extra}}`;
test('Import rejects bad files', () => {
  throwsAll(validateWorkspace, ['nope', '[]', '{}', file('5'), file('[]').replace('"version":1', '"version":2'), file('[]').replace('kozo.', 'other.'), file('[]', ',"notes":5'), file('[[[[[[[[[1]]]]]]]]]'), file(`[${Array(LIMITS.entries + 1).fill('0')}]`), 'x'.repeat(LIMITS.importBytes + 1), '['.repeat(500_000)]);
  assert.equal(jsonDepth('{"a":"[[[[","b":[1]}'), 2);
});
test('Import drops wrong types and unsafe keys', () => {
  const r = validateWorkspace(file('[{"module":"cidr","label":"x","state":{"input":"10.0.0.0/8","__proto__":{"polluted":1},"constructor":1}},{"module":"nope","label":"x","state":{}},{"module":"cron","label":"y","state":{"expr":5}},{"module":"__proto__","label":"z","state":{}}]'));
  assert.deepEqual([r.entries.length, r.stripped, r.rejected, {}.polluted], [1, 2, 3, undefined]);
  assert.deepEqual(r.entries[0].state, { input: '10.0.0.0/8' });
  assert.equal(safeParse('{"a":{"prototype":1}}').stripped, 1);
});
test('Secrets are detected, redacted and only kept on request', () => {
  const token = `${encodePart({ alg: 'HS256' })}.${encodePart({ a: 1 })}.sig`;
  const text = file(`[{"module":"jwt","label":"t","state":{"token":"${token}"}}]`);
  assert.equal(validateWorkspace(text).entries[0].state.token, '[redacted]');
  assert.deepEqual([validateWorkspace(text, { keepSecrets: true }).entries[0].sensitive], [true]);
  for (const s of ['AKIAIOSFODNN7EXAMPLE', 'password=hunter22', '{"api_key": "abcdef"}', 'Authorization: Bearer abcdefghijklmnop', 'postgres://u:pw@db/x', '-----BEGIN PRIVATE KEY-----\nabc']) { assert.ok(findSecrets(s).length, s); assert.equal(findSecrets(redactText(s)).length, 0, s); }
  for (const s of ['192.168.1.0/24', '*/5 * * * *', 'https://example.com/a?b=c', 'reset the password later']) assert.equal(findSecrets(s).length, 0, s);
});
test('Cron week view matches the run list', () => {
  const from = new Date('2026-12-28T04:10:00Z');
  for (const expr of ['*/15 9-17 * * MON-FRI', '30 2 * * *', '0 0 1,15 * 5', '0 0 1 6 *', '* * * * *']) {
    const c = parseCron(expr), { days, now } = weekPlan(c, 'utc', from);
    const end = Date.UTC(2027, 0, 4);
    assert.equal(now, 250);
    assert.equal(days.reduce((n, d) => n + d.left, 0), nextRuns(c, 20000, 'utc', from).filter((t) => t < end).length, expr);
  }
  assert.equal(dayPath([]), '');
  assert.match(dayPath([0, 1, 2]), /^M0 0h1v1h-1zM1 0/);
  assert.equal(dayPath([60, 120]).match(/M/g).length, 2);
});
test('Gate: every icon that is used exists', () => {
  for (const f of scripts) {
    const src = read(f);
    const names = [...src.matchAll(/\bicon(?:Button)?\('(\w+)'/g), ...src.matchAll(/iconName: '(\w+)'/g)].map((m) => m[1]).concat([...src.matchAll(/\biconPair\('(\w+)', '(\w+)'\)/g)].flatMap((m) => [m[1], m[2]]));
    for (const name of names) assert.ok(Object.hasOwn(ICONS, name), `${f}: ${name}`);
  }
});
test('Reference search', () => {
  assert.equal(search('ports', '138')[0][2], 'NetBIOS');
  assert.equal(search('ports', '53')[0][2], 'DNS');
  assert.ok(search('status', '5xx').every((r) => r[0] >= 500));
});

/* Release gates: these read the shipped files, so a regression fails the build. */
const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const scripts = [...readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`), ...readdirSync(new URL('js/modules/', root)).map((f) => `js/modules/${f}`)];
const styles = readdirSync(new URL('css/', root)).map((f) => `css/${f}`);

test('Gate: the security policy is exact', () => {
  const html = read('index.html');
  assert.equal(html.match(/Content-Security-Policy" content="([^"]*)"/)[1], "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'self'; form-action 'none'");
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(html, /\sstyle=|<style|\son\w+=|<script(?![^>]*\ssrc=)/);
});
test('Gate: no inline styles, raw HTML, network calls or logging in scripts', () => {
  for (const f of scripts) assert.doesNotMatch(read(f), /\.style\b|\[['"]style['"]\]|attributeStyleMap|commitStyles|setProperty\(|insertRule|CSSStyleSheet|adoptedStyleSheets|cssText|setAttribute\('style'|[{,]\s*style:|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\bfetch\(|XMLHttpRequest|new WebSocket|sendBeacon|EventSource|\beval\(|new Function|sessionStorage|console\.|Math\.random|TODO/, f);
});
test('Gate: paths are relative and nothing loads from outside', () => {
  for (const [, url] of read('index.html').matchAll(/(?:src|href)="([^"]*)"/g)) assert.match(url, /^(\.\/|#)/, url);
  for (const f of scripts) for (const [, path] of read(f).matchAll(/from '([^']+)'/g)) assert.match(path, /^\.\.?\//, f);
  /* The only files a stylesheet may load are the fonts and the select arrow in this folder. */
  for (const f of styles) { assert.doesNotMatch(read(f), /@import/, f); for (const [, url] of read(f).matchAll(/url\(([^)]*)\)/g)) { if (url === './chevrons.svg') continue; assert.match(url, /^\.\.\/fonts\/[a-z-]+\.woff2$/, f); assert.ok(readFileSync(new URL(url.slice(3), root)).length > 5000, url); } }
});
test('Gate: motion and layout rules', () => {
  const css = styles.map(read).join('\n');
  assert.doesNotMatch(css, /transition:\s*all|backdrop-filter/);
  for (const rule of [/prefers-reduced-motion: reduce/, /overflow-x: auto; scrollbar-width: none/, /mask-image/, /max-width: 768px\) \{ \.head \{ top: 0/, /--side: 212px/]) assert.match(css, rule);
  for (const [, body] of css.matchAll(/@keyframes \w+ \{((?:[^{}]|\{[^{}]*\})*)\}/g)) for (const [, prop] of body.matchAll(/([a-z-]+):/g)) assert.ok(['transform', 'opacity', 'stroke-dashoffset'].includes(prop), prop);
});
test('Gate: every toast has a fixed key', () => {
  const keys = new Set();
  for (const f of scripts) for (const [, arg] of read(f).matchAll(/(?<!function )\btoast\(([^,)]*)/g)) { const key = arg.match(/^'([a-z-]+)'$/); assert.ok(key, `${f}: toast(${arg}`); keys.add(key[1]); }
  for (const k of ['copy-secret', 'wipe', 'save', 'import']) assert.ok(keys.has(k), k);
});
