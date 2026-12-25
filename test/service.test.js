import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createService } from '../src/service.js';
import { createApp } from '../src/server.js';

const MIN = 60e3;
function hotel() {
  const db = openDb(':memory:'); const c = { t: Date.UTC(2026, 0, 1) };
  const svc = createService(db, { now: () => c.t });
  const cat = (n) => db.prepare('SELECT id FROM categories WHERE name = ?').get(n).id;
  const dept = (n) => db.prepare('SELECT id FROM departments WHERE name = ?').get(n).id;
  const add = (name, role, d = 'Guest Relations') => ({ kind: 'staff', name, role, dept_id: dept(d), id: svc.insertUser({ name, role, dept_id: dept(d), email: `${name}@x.y`, password: 'password1' }).id });
  const u = { grm: add('grm', 'grm'), gre: add('gre', 'gre'), hod: add('hod', 'hod', 'Housekeeping'), hk: add('hk', 'staff', 'Housekeeping'), eng: add('eng', 'staff', 'Engineering') };
  const stay = (room, vip) => { const s = svc.checkIn(u.gre, { room, guest_name: `Guest ${room}`, vip }); return { kind: 'guest', role: 'guest', name: `Guest ${room}`, stay_id: s.id, room, pin: s.pin }; };
  const alerts = (who) => svc.alerts(who).items.map((a) => a.text);
  return { db, svc, u, cat, stay, alerts, pass: (m) => { c.t += m * MIN; } };
}
const status = (code) => (e) => e.status === code;

test('hold stops the TAT clock, resume continues it, reopen does not reset it', () => {
  const { svc, u, cat, stay, pass } = hotel(), g = stay('101');
  const { id } = svc.create(g, { category_id: cat('Towels, linen and toiletries') }); // 5 / 20 min
  pass(4); svc.act(u.hk, id, { action: 'start' });
  pass(6); svc.act(u.hk, id, { action: 'hold', reason: 'Do not disturb' });
  pass(60); assert.equal(svc.detail(u.hk, id).used_ms, 10 * MIN);
  svc.act(u.hk, id, { action: 'resume' });
  pass(5); svc.act(u.hk, id, { action: 'resolve', note: 'done' });
  pass(30); let t = svc.detail(u.gre, id);
  assert.equal(t.used_ms, 15 * MIN); assert.equal(t.held_ms, 60 * MIN); assert.equal(t.breached, false); assert.equal(t.respond_breached, false);
  svc.act(g, id, { action: 'reopen', note: 'one missing' });
  pass(6); t = svc.detail(u.gre, id);
  assert.equal(t.used_ms, 21 * MIN); assert.equal(t.breached, true); assert.equal(t.reopened, 1);
});

test('escalation alerts the right people once per level', () => {
  const { svc, u, cat, stay, alerts, pass } = hotel(), g = stay('101');
  const { id } = svc.create(g, { category_id: cat('Towels, linen and toiletries') });
  const count = (who, s) => alerts(who).filter((x) => x.includes(s)).length;
  pass(6); svc.sweep(); svc.sweep();
  assert.equal(count(u.hod, 'not been acknowledged'), 1); assert.equal(count(u.grm, ''), 0);
  svc.act(u.hk, id, { action: 'start' });
  pass(9); svc.sweep(); assert.equal(count(u.hk, '75%'), 1); assert.equal(count(u.grm, ''), 0);
  pass(5); svc.sweep(); svc.sweep(); assert.equal(count(u.grm, 'breached'), 1); assert.equal(count(u.hod, 'breached'), 1);
  pass(10); svc.sweep(); assert.equal(count(u.grm, '50% over'), 1); assert.equal(count(u.eng, ''), 0);
});

test('priority and VIP shorten TAT; policy changes apply to new tickets only', () => {
  const { svc, u, cat, stay } = hotel(), c = cat('Room cleaning'); // 45 min
  const a = svc.create(stay('101'), { category_id: c }).id, b = svc.create(stay('102', true), { category_id: c }).id;
  assert.equal(svc.detail(u.gre, b).resolve_ms, 45 * 0.75 * MIN);
  svc.act(u.gre, a, { action: 'priority', priority: 'urgent' });
  assert.equal(svc.detail(u.gre, a).resolve_ms, 22.5 * MIN);
  svc.setPolicy(u.grm, c, { respond_min: 5, resolve_min: 10 });
  assert.equal(svc.detail(u.gre, a).resolve_ms, 22.5 * MIN);
  assert.throws(() => svc.setPolicy(u.gre, c, { respond_min: 5, resolve_min: 10 }), status(403));
});

test('guests see only their own stay and never internal information', () => {
  const { svc, u, cat, stay } = hotel(), g = stay('101'), other = stay('102');
  const { id } = svc.create(g, { category_id: cat('Room cleaning') });
  svc.act(u.gre, id, { action: 'comment', note: 'SECRET difficult guest' });
  svc.act(u.gre, id, { action: 'comment', note: 'On our way', to_guest: true });
  svc.act(u.hk, id, { action: 'start' }); svc.act(u.hk, id, { action: 'resolve', note: 'SECRET stain' });
  const seen = JSON.stringify(svc.detail(g, id));
  assert.ok(seen.includes('On our way')); assert.ok(!seen.includes('SECRET')); assert.ok(!seen.includes('"hk"'));
  assert.throws(() => svc.detail(other, id), status(404)); assert.equal(svc.list(other).length, 0);
  assert.throws(() => svc.create(g, { category_id: cat('Equipment repair') }), status(400));
  svc.stayAction(u.gre, g.stay_id, { action: 'checkout' });
  assert.equal(svc.list(stay('101')).length, 0); // next guest in the room
});

test('departments are separated, and the doer cannot confirm their own work', () => {
  const { svc, u, cat, stay } = hotel();
  const { id } = svc.create(stay('101'), { category_id: cat('Room cleaning') });
  assert.throws(() => svc.detail(u.eng, id), status(404));
  assert.throws(() => svc.act(u.hk, id, { action: 'assign', user_id: u.hk.id }), status(409));
  svc.act(u.hod, id, { action: 'assign', user_id: u.hk.id });
  assert.throws(() => svc.act(u.hod, id, { action: 'assign', user_id: u.eng.id }), status(400));
  svc.act(u.hk, id, { action: 'start' }); svc.act(u.hk, id, { action: 'resolve', note: 'ok' });
  assert.throws(() => svc.act(u.hk, id, { action: 'close' }), status(409));
  const i = svc.create(u.hk, { kind: 'internal', category_id: cat('Equipment repair'), title: 'Vacuum broken', location: 'Floor 2' }).id;
  assert.equal(svc.list(u.eng).length, 1); assert.throws(() => svc.detail(u.gre, i), status(404));
  assert.throws(() => svc.create(u.hk, { kind: 'guest', category_id: cat('Room cleaning'), title: 'x' }), status(403));
});

test('rerouting changes department, clears assignee and keeps time used', () => {
  const { svc, u, cat, stay, pass } = hotel();
  const { id } = svc.create(stay('101'), { category_id: cat('Room cleaning') });
  svc.act(u.hk, id, { action: 'start' }); pass(10);
  svc.act(u.gre, id, { action: 'reroute', category_id: cat('Plumbing and hot water') });
  const t = svc.detail(u.eng, id);
  assert.equal(t.dept, 'Engineering'); assert.equal(t.assignee, null); assert.equal(t.used_ms, 10 * MIN); assert.equal(t.resolve_ms, 60 * MIN);
});

test('report counts open breaches as misses and ignores open tickets inside TAT', () => {
  const { svc, u, cat, stay, pass } = hotel(), g = stay('101'), c = cat('Towels, linen and toiletries');
  const a = svc.create(g, { category_id: c }).id; svc.create(g, { category_id: c, title: '=HYPERLINK("x")' });
  svc.act(u.hk, a, { action: 'start' }); pass(10); svc.act(u.hk, a, { action: 'resolve', note: 'ok' });
  pass(15); svc.create(g, { category_id: c });
  const r = svc.report(u.grm, { days: 7 }).overall;
  assert.deepEqual([r.total, r.judged, r.met, r.breached, r.tat_pct], [3, 2, 1, 1, 0.5]);
  assert.ok(svc.reportCsv(u.grm, { days: 7 }).includes(`"'=HYPERLINK(""x"")"`));
  assert.throws(() => svc.report(u.hk, {}), status(403));
});

test('resolved tickets close automatically after 24 hours', () => {
  const { svc, u, cat, stay, pass } = hotel();
  const { id } = svc.create(stay('101'), { category_id: cat('Wi-Fi') });
  svc.act(u.gre, id, { action: 'start' }); svc.act(u.gre, id, { action: 'resolve', note: 'ok' });
  pass(23 * 60); svc.sweep(); assert.equal(svc.detail(u.gre, id).status, 'resolved');
  pass(61); svc.sweep(); assert.equal(svc.detail(u.gre, id).status, 'closed');
});

test('HTTP: sign-in, lockout, role checks and checkout ends access', async (ctx) => {
  const { svc, u, stay } = hotel(), g = stay('101'), app = createApp(svc);
  await new Promise((r) => app.listen(0, r)); ctx.after(() => app.close());
  const base = `http://localhost:${app.address().port}`;
  const call = (path, body, cookie, type = 'application/json') => fetch(base + path, { method: body ? 'POST' : 'GET', headers: { cookie: cookie ?? '', ...(body && { 'content-type': type }) }, body: body && JSON.stringify(body) });
  assert.equal((await call('/api/tickets')).status, 401);
  const r = await call('/api/guest-login', { room: '101', pin: g.pin }); assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  for (const p of ['/api/users', '/api/stays', '/api/report', '/api/alerts']) assert.equal((await call(p, null, cookie)).status, 403);
  assert.equal((await call('/api/report.csv', null, cookie)).status, 404);
  assert.equal((await call('/api/tickets', { category_id: 1 }, cookie, 'text/plain')).status, 415);
  svc.stayAction(u.gre, g.stay_id, { action: 'checkout' });
  assert.equal((await call('/api/tickets', null, cookie)).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await call('/api/login', { email: 'grm@x.y', password: 'nope' })).status, 401);
  assert.equal((await call('/api/login', { email: 'grm@x.y', password: 'password1' })).status, 429);
  assert.equal((await call('/api/login', { email: 'gre@x.y', password: 'password1' })).status, 200);
});
