import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../src/db.js';
import { openMemory } from '../src/sqlite.js';
import { createService } from '../src/service.js';
import { createApp } from '../src/server.js';

// Runs on in-memory SQLite, or on a real MySQL server when TEST_MYSQL_URL is set (npm run test:mysql).
// On MySQL each test gets its own new database, removed afterwards.
const MIN = 60e3, MYSQL = process.env.TEST_MYSQL_URL, cleanups = [];
let admin, n = 0;
async function open() {
  if (!MYSQL) return openMemory();
  const { openMysql } = await import('../src/mysql.js');
  admin ??= await openMysql(MYSQL);
  const name = `hotel_test_${process.pid}_${++n}`, url = new URL(MYSQL); url.pathname = `/${name}`;
  await admin.exec(`CREATE DATABASE ${name}`);
  const db = await openMysql(url.href);
  cleanups.push(async () => { await db.close(); await admin.exec(`DROP DATABASE ${name}`); });
  return db;
}
after(async () => { for (const c of cleanups) await c(); await admin?.close(); });

async function hotel() {
  const db = await setup(await open()), c = { t: Date.UTC(2026, 0, 1) };
  const svc = createService(db, { now: () => c.t });
  const cats = Object.fromEntries((await db.all('SELECT id, name FROM categories')).map((x) => [x.name, x.id])), depts = Object.fromEntries((await db.all('SELECT id, name FROM departments')).map((x) => [x.name, x.id]));
  const add = async (name, role, d = 'Guest Relations') => ({ kind: 'staff', name, role, dept_id: depts[d], id: (await svc.insertUser({ name, role, dept_id: depts[d], email: `${name}@x.y`, password: 'password1' })).id });
  const u = { grm: await add('grm', 'grm'), gre: await add('gre', 'gre'), hod: await add('hod', 'hod', 'Housekeeping'), hk: await add('hk', 'staff', 'Housekeeping'), eng: await add('eng', 'staff', 'Engineering') };
  const stay = async (room, vip) => { const s = await svc.checkIn(u.gre, { room, guest_name: `Guest ${room}`, vip }); return { kind: 'guest', role: 'guest', name: `Guest ${room}`, stay_id: s.id, room, pin: s.pin }; };
  const alerts = async (who) => (await svc.alerts(who)).items.map((a) => a.text);
  return { db, svc, u, cat: (name) => cats[name], stay, alerts, pass: (m) => { c.t += m * MIN; } };
}
const status = (code) => (e) => e.status === code;

test('hold stops the TAT clock, resume continues it, reopen does not reset it', async () => {
  const { svc, u, cat, stay, pass } = await hotel(), g = await stay('101');
  const { id } = await svc.create(g, { category_id: cat('Towels & toiletries') }); // 5 / 20 min
  pass(4); await svc.act(u.hk, id, { action: 'start' });
  pass(6); await svc.act(u.hk, id, { action: 'hold', reason: 'Do not disturb' });
  pass(60); assert.equal((await svc.detail(u.hk, id)).used_ms, 10 * MIN);
  await svc.act(u.hk, id, { action: 'resume' });
  pass(5); await svc.act(u.hk, id, { action: 'resolve', note: 'done' });
  pass(30); let t = await svc.detail(u.gre, id);
  assert.equal(t.used_ms, 15 * MIN); assert.equal(t.held_ms, 60 * MIN); assert.equal(t.breached, false); assert.equal(t.respond_breached, false);
  await svc.act(g, id, { action: 'reopen', note: 'one missing' });
  pass(6); t = await svc.detail(u.gre, id);
  assert.equal(t.used_ms, 21 * MIN); assert.equal(t.breached, true); assert.equal(t.reopened, 1);
});

test('escalation alerts the right people once per level', async () => {
  const { svc, u, cat, stay, alerts, pass } = await hotel(), g = await stay('101');
  const { id } = await svc.create(g, { category_id: cat('Towels & toiletries') });
  const count = async (who, s) => (await alerts(who)).filter((x) => x.includes(s)).length;
  pass(6); await svc.sweep(); await svc.sweep();
  assert.equal(await count(u.hod, 'not been accepted'), 1); assert.equal(await count(u.grm, ''), 0);
  await svc.act(u.hk, id, { action: 'start' });
  pass(9); await svc.sweep(); assert.equal(await count(u.hk, 'due soon'), 1); assert.equal(await count(u.grm, ''), 0);
  pass(5); await svc.sweep(); await svc.sweep(); assert.equal(await count(u.grm, 'is late'), 1); assert.equal(await count(u.hod, 'is late'), 1);
  pass(10); await svc.sweep(); assert.equal(await count(u.grm, 'very late'), 1); assert.equal(await count(u.eng, ''), 0);
});

test('priority and VIP shorten TAT; policy changes apply to new tickets only', async () => {
  const { svc, u, cat, stay } = await hotel(), c = cat('Room cleaning'); // 45 min
  const a = (await svc.create(await stay('101'), { category_id: c })).id, b = (await svc.create(await stay('102', true), { category_id: c })).id;
  assert.equal((await svc.detail(u.gre, b)).resolve_ms, 45 * 0.75 * MIN);
  await svc.act(u.gre, a, { action: 'priority', priority: 'urgent' });
  assert.equal((await svc.detail(u.gre, a)).resolve_ms, 22.5 * MIN);
  const type = { name: 'Room cleaning', dept_id: u.hk.dept_id, audience: 'both', respond_min: 5, resolve_min: 10 };
  await svc.saveCategory(u.grm, c, type);
  assert.equal((await svc.detail(u.gre, a)).resolve_ms, 22.5 * MIN);
  await assert.rejects(() => svc.saveCategory(u.gre, c, type), status(403));
});

test('guests see only their own stay and never internal information', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101'), other = await stay('102');
  const { id } = await svc.create(g, { category_id: cat('Room cleaning') });
  await svc.act(u.gre, id, { action: 'comment', note: 'SECRET difficult guest' });
  await svc.act(u.gre, id, { action: 'comment', note: 'On our way', to_guest: true });
  await svc.act(u.hk, id, { action: 'start' }); await svc.act(u.hk, id, { action: 'resolve', note: 'SECRET stain' });
  const seen = JSON.stringify(await svc.detail(g, id));
  assert.ok(seen.includes('On our way')); assert.ok(!seen.includes('SECRET')); assert.ok(!seen.includes('"hk"'));
  await assert.rejects(() => svc.detail(other, id), status(404)); assert.equal((await svc.list(other)).length, 0);
  await assert.rejects(() => svc.create(g, { category_id: cat('Equipment repair') }), status(400));
  await svc.stayAction(u.gre, g.stay_id, { action: 'checkout' });
  assert.equal((await svc.list(await stay('101'))).length, 0); // next guest in the room
});

test('departments are separated, and the doer cannot confirm their own work', async () => {
  const { svc, u, cat, stay } = await hotel();
  const { id } = await svc.create(await stay('101'), { category_id: cat('Room cleaning') });
  await assert.rejects(() => svc.detail(u.eng, id), status(404));
  await assert.rejects(() => svc.act(u.hk, id, { action: 'assign', user_id: u.hk.id }), status(409));
  await svc.act(u.hod, id, { action: 'assign', user_id: u.hk.id });
  await assert.rejects(() => svc.act(u.hod, id, { action: 'assign', user_id: u.eng.id }), status(400));
  await svc.act(u.hk, id, { action: 'start' }); await svc.act(u.hk, id, { action: 'resolve', note: 'ok' });
  await assert.rejects(() => svc.act(u.hk, id, { action: 'close' }), status(409));
  const i = (await svc.create(u.hk, { kind: 'internal', category_id: cat('Equipment repair'), title: 'Vacuum broken', location: 'Floor 2' })).id;
  assert.equal((await svc.list(u.eng)).length, 1); await assert.rejects(() => svc.detail(u.gre, i), status(404));
  await assert.rejects(() => svc.create(u.hk, { kind: 'guest', category_id: cat('Room cleaning'), title: 'x' }), status(403));
});

test('rerouting changes department, clears assignee and keeps time used', async () => {
  const { svc, u, cat, stay, pass } = await hotel();
  const { id } = await svc.create(await stay('101'), { category_id: cat('Room cleaning') });
  await svc.act(u.hk, id, { action: 'start' }); pass(10);
  await svc.act(u.gre, id, { action: 'reroute', category_id: cat('Plumbing') });
  const t = await svc.detail(u.eng, id);
  assert.equal(t.dept, 'Engineering'); assert.equal(t.assignee, null); assert.equal(t.used_ms, 10 * MIN); assert.equal(t.resolve_ms, 60 * MIN);
});

test('report counts open breaches as misses and ignores open tickets inside TAT', async () => {
  const { svc, u, cat, stay, pass } = await hotel(), g = await stay('101'), c = cat('Towels & toiletries');
  const a = (await svc.create(g, { category_id: c })).id; await svc.create(g, { category_id: c, title: '=HYPERLINK("x")' });
  await svc.act(u.hk, a, { action: 'start' }); pass(10); await svc.act(u.hk, a, { action: 'resolve', note: 'ok' });
  pass(15); await svc.create(g, { category_id: c });
  const r = (await svc.report(u.grm, { days: 7 })).overall;
  assert.deepEqual([r.total, r.judged, r.met, r.breached, r.tat_pct], [3, 2, 1, 1, 0.5]);
  assert.ok((await svc.reportCsv(u.grm, { days: 7 })).includes(`"'=HYPERLINK(""x"")"`));
  await assert.rejects(() => svc.report(u.hk, {}), status(403));
});

test('resolved tickets close automatically after 24 hours', async () => {
  const { svc, u, cat, stay, pass } = await hotel();
  const { id } = await svc.create(await stay('101'), { category_id: cat('Wi-Fi') });
  await svc.act(u.gre, id, { action: 'start' }); await svc.act(u.gre, id, { action: 'resolve', note: 'ok' });
  pass(23 * 60); await svc.sweep(); assert.equal((await svc.detail(u.gre, id)).status, 'resolved');
  pass(61); await svc.sweep(); assert.equal((await svc.detail(u.gre, id)).status, 'closed');
});

test('photos: only small JPEGs, and internal ones stay internal', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101'), jpg = 'data:image/jpeg;base64,/9j/4AAQ';
  const { id } = await svc.create(g, { category_id: cat('Plumbing'), photo: jpg });
  await svc.act(u.eng, id, { action: 'comment', photo: 'data:image/jpeg;base64,SECRET' });
  assert.equal((await svc.detail(u.eng, id)).events.filter((e) => e.photo).length, 2);
  assert.deepEqual((await svc.detail(g, id)).events.filter((e) => e.photo).length, 1);
  const all = (await svc.detail(u.eng, id)).events.filter((e) => e.photo).map((e) => e.photo);
  assert.equal(await svc.photo(g, all[0]), jpg); assert.match(await svc.photo(u.eng, all[1]), /SECRET/);
  await assert.rejects(() => svc.photo(g, all[1]), status(404));
  const other = await stay('102'); await assert.rejects(() => svc.photo(other, all[0]), status(404)); await assert.rejects(() => svc.photo(u.hk, all[0]), status(404));
  for (const bad of ['data:image/svg+xml;base64,AAAA', 'https://x.y/a.jpg', `data:image/jpeg;base64,${'A'.repeat(500e3)}`]) await assert.rejects(() => svc.act(g, id, { action: 'comment', photo: bad }), status(400));
  await assert.rejects(() => svc.act(g, id, { action: 'comment' }), status(400));
});

test('creating with an assignee is limited to leads and the right department', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101'), base = { kind: 'guest', stay_id: g.stay_id, category_id: cat('Room cleaning'), title: 'Clean' };
  assert.equal((await svc.create(u.gre, { ...base, assignee_id: u.hk.id })).assignee, 'hk');
  await assert.rejects(() => svc.create(u.gre, { ...base, assignee_id: u.eng.id }), status(400));
  assert.equal((await svc.list(u.gre)).length, 1); // the refused one was not half-saved
  await assert.rejects(() => svc.create(u.eng, { kind: 'internal', category_id: cat('Room cleaning'), title: 'x', location: 'y', assignee_id: u.hk.id }), status(403));
});

test('HTTP: sign-in, lockout, role checks and checkout ends access', async (ctx) => {
  const { svc, u, stay } = await hotel(), g = await stay('101'), app = createApp(svc);
  await new Promise((r) => app.listen(0, r)); ctx.after(() => app.close());
  const base = `http://localhost:${app.address().port}`;
  const call = (path, body, cookie, type = 'application/json') => fetch(base + path, { method: body ? 'POST' : 'GET', headers: { cookie: cookie ?? '', ...(body && { 'content-type': type }) }, body: body && JSON.stringify(body) });
  for (const p of ['/api/guest/tickets', '/api/staff/tickets']) assert.equal((await call(p)).status, 401);
  const r = await call('/api/guest/login', { room: '101', pin: g.pin }); assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\/api\/guest;/);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/guest/tickets', null, cookie)).status, 200);
  for (const p of ['tickets', 'users', 'stays', 'report', 'report.csv', 'alerts']) assert.equal((await call(`/api/staff/${p}`, null, cookie)).status, 401); // a guest sign-in means nothing in the staff area
  for (const p of ['users', 'stays', 'report', 'report.csv', 'alerts']) assert.equal((await call(`/api/guest/${p}`, null, cookie)).status, 404);
  assert.equal((await call('/api/guest/tickets', { category_id: 1 }, cookie, 'text/plain')).status, 415);
  await svc.stayAction(u.gre, g.stay_id, { action: 'checkout' });
  assert.equal((await call('/api/guest/tickets', null, cookie)).status, 401);
  const tries = await Promise.all(Array.from({ length: 12 }, () => call('/api/staff/login', { email: 'grm@x.y', password: 'nope' })));
  assert.equal(tries.filter((x) => x.status === 401).length, 5); // all at once still only gets 5 guesses
  assert.equal((await call('/api/staff/login', { email: 'grm@x.y', password: 'password1' })).status, 429);
  assert.equal((await call('/api/staff/login', { email: 'gre@x.y', password: 'password1' })).status, 200);
  for (const [p, c] of [['/guest', 200], ['/staff', 200], ['/healthz', 200], ['/nope', 404]]) assert.equal((await call(p)).status, c);
});

test('two people acting at the same moment cannot both win', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101');
  const both = async (...jobs) => (await Promise.allSettled(jobs)).map((x) => x.status === 'fulfilled' ? 'ok' : x.reason.status).sort();
  assert.deepEqual(await both(svc.checkIn(u.gre, { room: '200', guest_name: 'A' }), svc.checkIn(u.grm, { room: '200', guest_name: 'B' })), [409, 'ok']);
  const { id } = await svc.create(g, { category_id: cat('Room cleaning') });
  assert.deepEqual(await both(...Array.from({ length: 6 }, () => svc.act(u.hk, id, { action: 'acknowledge' }))), [409, 409, 409, 409, 409, 'ok']);
  assert.equal((await svc.detail(u.hk, id)).events.filter((e) => e.type === 'acknowledge').length, 1);
  await Promise.all(Array.from({ length: 15 }, (_, i) => svc.create(g, { category_id: cat('Wi-Fi'), title: `T${i}` }))); // and a rush is fine
  assert.equal((await svc.list(g)).length, 16);
});

test('any language and emoji survive; search treats % and _ as plain text', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101');
  await svc.create(g, { category_id: cat('Room service'), title: 'चाय और 100% जूस 🍹', details: 'النظافة 房间' });
  await svc.create(g, { category_id: cat('Room service'), title: 'Tea' });
  assert.equal((await svc.list(u.gre, { q: '100%' }))[0].title, 'चाय और 100% जूस 🍹');
  assert.equal((await svc.list(u.gre, { q: '_' })).length, 0);
});

test('own password change signs out other devices; hotel name is for the GRM', async () => {
  const { svc, u } = await hotel(), login = (password) => svc.staffLogin({ email: 'hk@x.y', password });
  const a = (await login('password1')).token, b = (await login('password1')).token;
  await assert.rejects(() => svc.changePassword(u.hk, { current: 'wrong', password: 'password2' }, a), status(400));
  await svc.changePassword(u.hk, { current: 'password1', password: 'password2' }, a);
  assert.ok(await svc.whoami(a)); assert.equal(await svc.whoami(b), null); assert.ok(await login('password2'));
  await svc.saveSettings(u.grm, { hotel: 'Sea View' }); assert.equal((await svc.settings()).hotel, 'Sea View');
  await assert.rejects(() => svc.saveSettings(u.gre, { hotel: 'X' }), status(403));
  const type = { name: 'Wi-Fi', dept_id: u.hk.dept_id, audience: 'both', respond_min: 5, resolve_min: 10, choices: '' };
  await svc.saveCategory(u.grm, 1, type); await svc.saveCategory(u.grm, 1, type); // saving with no change is not "not found"
});

test('behind a proxy, a faked address does not get more password tries', async () => {
  const { svc } = await hotel(), app = createApp(svc, { trustProxy: true });
  await new Promise((r) => app.listen(0, r)); after(() => app.close());
  const from = (chain, extra = {}) => fetch(`http://localhost:${app.address().port}/api/staff/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': chain, ...extra }, body: JSON.stringify({ email: 'grm@x.y', password: 'nope' }) });
  for (let i = 0; i < 5; i++) assert.equal((await from(`9.9.9.${i}, 1.2.3.4`, { 'X-Real-IP': `8.8.8.${i}` })).status, 401);
  assert.equal((await from('9.9.9.9, 1.2.3.4', { 'X-Real-IP': '8.8.8.8' })).status, 429);
  assert.equal((await from('5.6.7.8')).status, 401); // someone else is not locked out
});

test('a phone code signs the guest in once, and guessing is limited', async () => {
  const { svc, u, pass } = await hotel();
  const stay = await svc.checkIn(u.gre, { room: '101', guest_name: 'Asha', phone: '+91 98765-43210' });
  await assert.rejects(svc.checkIn(u.gre, { room: '102', guest_name: 'B', phone: '12' }), status(400));
  assert.equal((await svc.guestCode({ phone: '1234567890' })).code, null); // not on any booking
  const { code } = await svc.guestCode({ phone: '98765 43210' }); // typed without the country code
  assert.match(code, /^\d{4}$/);
  const wrong = code === '0000' ? '1111' : '0000';
  await assert.rejects(svc.guestLogin({ phone: '9876543210', code: wrong }, 'a'), status(401));
  const { token } = await svc.guestLogin({ phone: '+919876543210', code }, 'a');
  assert.equal((await svc.whoami(token)).stay_id, stay.id);
  await assert.rejects(svc.guestLogin({ phone: '9876543210', code }, 'a'), status(401)); // used up
  const second = (await svc.guestCode({ phone: '9876543210' })).code;
  pass(11); await assert.rejects(svc.guestLogin({ phone: '9876543210', code: second }, 'b'), status(401)); // ran out
  // Ten wrong tries in an hour, from anywhere, and the number is locked for a while.
  const results = [];
  for (let i = 0; i < 12; i++) await svc.guestLogin({ phone: '9876543210', code: 'xxxx' }, `ip${i}`).catch((e) => results.push(e.status));
  assert.equal(results.at(-1), 429);
  pass(61);
  await svc.guestCode({ phone: '9876543210' }); await svc.guestCode({ phone: '9876543210' }); await svc.guestCode({ phone: '9876543210' });
  await assert.rejects(svc.guestCode({ phone: '9876543210' }), status(429)); // no flood of text messages
  pass(16);
  const last = (await svc.guestCode({ phone: '9876543210' })).code;
  await svc.stayAction(u.gre, stay.id, { action: 'checkout' });
  await assert.rejects(svc.guestLogin({ phone: '9876543210', code: last }, 'c'), status(401));
});

test('urgency and entry permission from the guest page reach staff', async () => {
  const { svc, u, cat, stay } = await hotel(), g = await stay('101'), vip = await stay('102', true);
  const make = async (who, urgency, entry_ok) => svc.detail(u.gre, (await svc.create(who, { category_id: cat('Appliances'), urgency, entry_ok })).id);
  assert.deepEqual([(await make(g, 'routine')).priority, (await make(g, 'soon')).priority, (await make(g, 'urgent')).priority], ['low', 'normal', 'urgent']);
  assert.deepEqual([(await make(vip, 'routine')).priority, (await make(vip, 'soon')).priority, (await make(vip, 'urgent')).priority], ['normal', 'high', 'urgent']);
  assert.deepEqual([(await make(g, 'soon', true)).entry_ok, (await make(g, 'soon', false)).entry_ok, (await make(g, 'soon')).entry_ok], [true, false, null]);
  await assert.rejects(svc.create(g, { category_id: cat('Appliances'), urgency: 'yesterday' }), status(400));
});

test('a database from the earlier version is brought up to date', async () => {
  const db = await setup(await open());
  await db.exec('ALTER TABLE stays DROP COLUMN phone'); await db.exec('ALTER TABLE tickets DROP COLUMN entry_ok');
  await db.exec("DELETE FROM categories WHERE name = 'Appliances'"); await db.exec('DROP TABLE login_codes');
  await setup(db); await setup(db);
  await db.all('SELECT phone FROM stays'); await db.all('SELECT entry_ok FROM tickets'); await db.all('SELECT * FROM login_codes');
  assert.equal((await db.all("SELECT id FROM categories WHERE name = 'Appliances'")).length, 1);
});

test('codes are sent by text only when a sender is set up, without saying who is staying', async () => {
  const { db, svc, u } = await hotel();
  await svc.checkIn(u.gre, { room: '101', guest_name: 'Asha', phone: '9876543210' });
  const sent = [];
  for (const sms of [null, async (to, message) => { sent.push({ to, message }); }]) {
    const app = createApp(svc, { sms, healthy: () => db.get('SELECT 1 AS ok') }).listen(0);
    await new Promise((r) => app.once('listening', r));
    const post = async (path, body) => { const res = await fetch(`http://127.0.0.1:${app.address().port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie') }; };
    try {
      const known = await post('/api/guest/code', { phone: '9876543210' });
      if (!sms) { assert.equal(known.status, 503); continue; }
      const unknown = await post('/api/guest/code', { phone: '9000000000' });
      assert.deepEqual([known.status, known.data], [unknown.status, unknown.data]); // the code is never in the answer
      assert.deepEqual(known.data, {});
      assert.equal(sent.length, 1); assert.equal(sent[0].to, '9876543210');
      const login = await post('/api/guest/login', { phone: '9876543210', code: sent[0].message.match(/\d{4}/)[0] });
      assert.equal(login.status, 200); assert.match(login.cookie, /^sid=.+HttpOnly/);
      assert.equal((await post('/api/staff/code', { phone: '9876543210' })).status, 401);
    } finally { app.close(); app.closeAllConnections(); }
  }
});

test('a QR card signs its guest in until the card is replaced or they check out', async () => {
  const { svc, u, stay } = await hotel(), g = await stay('101');
  const { qr } = await svc.stayAction(u.gre, g.stay_id, { action: 'card' });
  const { token } = await svc.guestLogin({ qr });
  assert.equal((await svc.whoami(token)).room, '101');
  const fresh = await svc.stayAction(u.gre, g.stay_id, { action: 'pin' });
  await assert.rejects(svc.guestLogin({ qr }), status(401));
  await svc.guestLogin({ qr: fresh.qr });
  await svc.stayAction(u.gre, g.stay_id, { action: 'checkout' });
  await assert.rejects(svc.guestLogin({ qr: fresh.qr }), status(401));
});

test('a guest makes an email login only with their apartment PIN', async () => {
  const { svc, stay } = await hotel(), g = await stay('101'), who = { email: 'Me@Mail.com', password: 'password1' };
  await assert.rejects(svc.guestRegister({ ...who, room: '101', pin: 'wrong' }), status(401));
  await svc.guestRegister({ ...who, room: '101', pin: g.pin });
  assert.equal((await svc.whoami((await svc.guestLogin(who)).token)).room, '101');
  await assert.rejects(svc.guestLogin({ email: 'me@mail.com', password: 'password2' }), status(401));
});

test('staff sign themselves up only with the team code, and never as a manager', async () => {
  const { db, svc, u } = await hotel(), dept = (await db.get("SELECT id FROM departments WHERE name = 'Engineering'")).id;
  const form = { name: 'New Person', email: 'new@x.com', password: 'password1', dept_id: dept, role: 'grm' };
  await assert.rejects(svc.staffRegister({ ...form, code: 'GUESS' }), status(403));
  await assert.rejects(svc.joinCode(u.gre), status(403));
  const { code } = await svc.joinCode(u.grm);
  const me = await svc.whoami((await svc.staffRegister({ ...form, code: code.toLowerCase() })).token);
  assert.equal(me.role, 'staff');
});
