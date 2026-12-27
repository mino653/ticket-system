// Fills an empty database with a fictional hotel: two weeks of finished tickets and a live floor.
import { createService } from './service.js?v=3b0c3b73ca';

export async function seedDemo(db) {
  let clock = Date.now();
  const svc = createService(db, { now: () => clock });
  const cats = Object.fromEntries((await db.all('SELECT id, name FROM categories')).map((c) => [c.name, c.id]));
  const depts = Object.fromEntries((await db.all('SELECT id, name FROM departments')).map((d) => [d.name, d.id]));
  const PASSWORD = 'demo1234';
  const people = [
    ['Elena Vance', 'grm', 'Guest Relations'], ['Sofia Rossi', 'gre', 'Guest Relations'], ['Arjun Das', 'gre', 'Guest Relations'],
    ['Lakshmi Pillai', 'hod', 'Housekeeping'], ['Ravi Kumar', 'staff', 'Housekeeping'], ['Anita Joseph', 'staff', 'Housekeeping'],
    ['Farhan Ali', 'hod', 'Engineering'], ['Marcus Torres', 'staff', 'Engineering'], ['Neha Kulkarni', 'staff', 'Food & Beverage'],
    ['Tom Mathew', 'staff', 'Front Office'], ['Priya Shah', 'staff', 'IT'], ['Dev Singh', 'staff', 'Security'],
  ];
  const U = {};
  for (const [name, role, dept] of people) {
    const first = name.split(' ')[0];
    const { id } = await svc.insertUser({ name, role, dept_id: depts[dept], email: `${first.toLowerCase()}@demo.hotel`, password: PASSWORD });
    U[first] = { kind: 'staff', id, name, role, dept_id: depts[dept] };
  }
  const start = clock, MIN = 60e3, at = (minsAgo) => { clock = start - minsAgo * MIN; };
  at(13.5 * 1440);
  const S = {}, guests = []; let guestPin;
  for (const [room, guest_name, vip, phone] of [['4B', 'Maya Lin', false, '0142'], ['2A', 'Daniel Brooks', false, '0143'], ['6C', 'Claire Moreau', true, '0144'], ['1D', 'Henrik Lindqvist', false, '0145'], ['5A', 'Priya Nair', false, '0146'], ['3B', 'Lucas Meyer', false, '0147'], ['7A', 'Nora Al-Mansoor', true, '0148']]) {
    const s = await svc.checkIn(U.Elena, { room, guest_name, vip, phone: `+1 (415) 555-${phone}` }); if (room === '4B') guestPin = s.pin;
    guests.push({ label: `Guest, apartment ${room}`, room, pin: s.pin, stay_id: s.id });
    S[room] = { kind: 'guest', role: 'guest', stay_id: s.id, name: guest_name, room };
  }
  const workers = { 'Housekeeping': ['Ravi', 'Anita'], 'Engineering': ['Marcus'], 'Food & Beverage': ['Neha'], 'Front Office': ['Tom'], 'IT': ['Priya'], 'Security': ['Dev'], 'Guest Relations': ['Arjun', 'Sofia'] };
  const deptOf = Object.fromEntries((await db.all('SELECT c.name, d.name AS dept FROM categories c JOIN departments d ON d.id = c.dept_id')).map((r) => [r.name, r.dept]));

  // Two weeks of finished work. A fixed pattern, so every start looks the same.
  const choicesOf = Object.fromEntries((await db.all('SELECT name, choices FROM categories')).map((c) => [c.name, c.choices.split('|')]));
  const guestCats = ['Towels & toiletries', 'Room service', 'Air conditioning', 'Wi-Fi', 'Room cleaning', 'Luggage & taxi', 'Towels & toiletries', 'Plumbing', 'Room service', 'Laundry', 'Bill & checkout', 'Lights & TV', 'Room cleaning'];
  const innerCats = ['Systems & printers', 'Equipment repair', 'Public area cleaning'];
  const speed = [0.5, 0.8, 0.6, 1.3, 0.7, 0.9, 0.45, 1.1, 0.65, 0.85, 0.75];
  const rooms = Object.keys(S);
  for (let i = 0, from = 13 * 1440; from > 700; i++, from -= [95, 210, 60, 320, 140, 180][i % 6]) {
    const inner = i % 6 === 5, cat = inner ? innerCats[(i / 6 | 0) % 3] : guestCats[(i * 5) % 13], team = workers[deptOf[cat]], w = U[team[i % team.length]];
    const policy = await db.get('SELECT respond_min AS r, resolve_min AS z FROM categories WHERE id = ?', cats[cat]), g = S[rooms[i % rooms.length]], title = choicesOf[cat][i % choicesOf[cat].length];
    at(from);
    const t = inner ? await svc.create(U.Tom, { kind: 'internal', category_id: cats[cat], title, location: ['Lobby', 'Back office', 'Main kitchen'][i % 3] }) : await svc.create(g, { category_id: cats[cat], title });
    at(from - policy.r * [0.4, 0.7, 1.2, 0.5][i % 4]); await svc.act(w, t.id, { action: 'start' });
    at(from - policy.z * speed[i % 11]); await svc.act(w, t.id, { action: 'resolve', note: 'Completed and checked' });
    at(from - policy.z * speed[i % 11] - 5); await svc.act(inner ? U.Tom : g, t.id, { action: 'close', rating: [5, 4, 5, 3, 5, 4, 5][i % 7] });
  }

  // What is on the floor right now: [minutes ago, who asked, ticket, [[minutes ago, who, action, extra]]].
  const say = (note, to_guest = true) => ({ note, to_guest });
  const ask = (name, urgency, title, details, entry_ok) => ({ category_id: cats[name], urgency, title, details, entry_ok });
  const live = [
    [300, U.Tom, { kind: 'internal', category_id: cats['Equipment repair'], title: 'Service lift 2 door sticking', location: 'Service lift 2', priority: 'high' }, [[290, U.Marcus, 'start'], [240, U.Marcus, 'hold', { reason: 'Waiting for parts', note: 'Door roller arrives this evening' }]]],
    [240, S['7A'], ask('Plumbing', 'soon', 'Kitchen sink slow drain', 'Water takes about a minute to drain after washing dishes.', true), [[232, U.Marcus, 'start'], [205, U.Marcus, 'resolve', { note: 'Cleared P-trap and tested flow.' }]]],
    [180, S['3B'], ask('Towels & toiletries', 'routine', 'Extra pillows & steamer request', 'Could we have two hypoallergenic pillows and a garment steamer?', true), [[176, U.Ravi, 'start'], [158, U.Ravi, 'resolve', { note: 'Delivered to apartment and confirmed with guest.' }]]],
    [120, S['5A'], ask('Wi-Fi', 'soon', 'Wi-Fi drops on terrace', 'Signal disconnects when stepping onto the balcony for video calls.', false), [[112, U.Priya, 'start'], [104, U.Elena, 'comment', say('Would 4 PM work for us to swap the mesh node?')], [103, U.Priya, 'hold', { reason: 'Waiting for guest reply' }]]],
    [60, S['1D'], ask('Room cleaning', 'routine', 'Living room blinds stuck halfway', 'Left roller shade cord is jammed and won\u2019t lower for the evening.', false), [[52, U.Anita, 'start'], [50, U.Anita, 'comment', say('Scheduled visit at 2:30 PM per guest preference.', false)]]],
    [52, U.Neha, { kind: 'internal', category_id: cats['Systems & printers'], title: 'Bill printer offline', location: 'Rooftop restaurant' }, [[45, U.Priya, 'acknowledge']]],
    [32, S['6C'], ask('Appliances', 'soon', 'Espresso machine leaking water', 'Water pools under the drip tray whenever we brew a cup.', true), [[27, U.Marcus, 'start'], [25, U.Marcus, 'comment', say('Bringing replacement seal and backup Nespresso unit.', false)], [22, U.Sofia, 'comment', say('Our engineer will be up shortly with a replacement.')], [4, S['6C'], 'comment', { note: 'Thank you. We are home until 6 pm.' }]]],
    [14, S['2A'], ask('Key card & room', 'urgent', 'Smart lock keypad unresponsive', 'Keypad lights up dimly and does not accept our 4-digit check-in code.', true), []],
    [8, S['4B'], ask('Air conditioning', 'urgent', 'AC not cooling bedroom', 'Thermostat reads 78\u00b0F even though it has been set to 68\u00b0F for an hour.', false), []],
    [6, U.Lakshmi, { kind: 'internal', category_id: cats['Plumbing'], title: 'Slow drain in pantry sink', location: 'Floor 3 pantry' }, []],
  ];
  const steps = live.flatMap(([t, who, body, acts]) => { const ref = {}; return [[t, async () => { ref.id = (await svc.create(who, body)).id; }], ...acts.map(([m, w, action, extra]) => [m, () => svc.act(w, ref.id, { action, ...extra })])]; });
  await db.exec('DELETE FROM notifications');
  for (const [m, fn] of steps.sort((a, b) => b[0] - a[0])) { at(m); await svc.sweep(); await fn(); }
  clock = start; await svc.sweep();
  // Test logins for the demo only: fixed QR cards, one guest email login and the team code.
  for (const room of ['4B', '2A', '6C', '1D']) await db.run('UPDATE stays SET qr = ? WHERE id = ?', `test-${room}`, S[room].stay_id);
  await svc.guestRegister({ email: 'maya@demo.hotel', password: PASSWORD, room: '4B', pin: guestPin });
  await db.run("DELETE FROM settings WHERE name = 'join_code'");
  await db.run("INSERT INTO settings (name, value) VALUES ('join_code', 'TEAMDEMO')");
  const { m } = await db.get('SELECT max(id) AS m FROM notifications');
  await db.run('UPDATE notifications SET is_read = 1 WHERE id <= ?', m - 12);
  await svc.saveSettings(U.Elena, { hotel: 'Veranda Residences' });

  // One-click accounts for the sign-in page.
  return {
    join: 'TEAMDEMO',
    staff: [['GRE desk', 'sofia', 'gre'], ['Duty Manager (GRM)', 'elena', 'grm'], ['Head of housekeeping', 'lakshmi', 'hod'], ['Housekeeping staff', 'ravi', 'staff'], ['Engineering staff', 'marcus', 'engineering']].map(([label, n, as]) => ({ label, as, email: `${n}@demo.hotel`, password: PASSWORD })),
    guest: { label: 'Guest, apartment 4B', room: '4B', pin: guestPin }, guests,
  };
}
