// Fills an empty database with a fictional hotel: two weeks of finished tickets and a live floor.
import { createService } from './service.js';

export async function seedDemo(db) {
  let clock = Date.now();
  const svc = createService(db, { now: () => clock });
  const cats = Object.fromEntries((await db.all('SELECT id, name FROM categories')).map((c) => [c.name, c.id]));
  const depts = Object.fromEntries((await db.all('SELECT id, name FROM departments')).map((d) => [d.name, d.id]));
  const PASSWORD = 'demo1234';
  const people = [
    ['Meera Nair', 'grm', 'Guest Relations'], ['Arjun Das', 'gre', 'Guest Relations'], ['Sofia Lobo', 'gre', 'Guest Relations'],
    ['Lakshmi Pillai', 'hod', 'Housekeeping'], ['Ravi Kumar', 'staff', 'Housekeeping'], ['Anita Joseph', 'staff', 'Housekeeping'],
    ['Farhan Ali', 'hod', 'Engineering'], ['Suresh Babu', 'staff', 'Engineering'], ['Neha Kulkarni', 'staff', 'Food & Beverage'],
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
  for (const [room, guest_name, vip, phone] of [['204', 'Karan Mehta', false, '0143'], ['311', 'Elena Rossi', false, '0144'], ['412', 'Ananya Rao', true, '0142'], ['508', 'James Okoye', false, '0145'], ['615', 'Hana Suzuki', false, '0146'], ['701', 'Omar Haddad', true, '0147']]) {
    const s = await svc.checkIn(U.Meera, { room, guest_name, vip, phone: `+1 (415) 555-${phone}` }); if (room === '412') guestPin = s.pin;
    guests.push({ label: `Guest, room ${room}`, room, pin: s.pin, stay_id: s.id });
    S[room] = { kind: 'guest', role: 'guest', stay_id: s.id, name: guest_name, room };
  }
  const workers = { 'Housekeeping': ['Ravi', 'Anita'], 'Engineering': ['Suresh'], 'Food & Beverage': ['Neha'], 'Front Office': ['Tom'], 'IT': ['Priya'], 'Security': ['Dev'], 'Guest Relations': ['Arjun', 'Sofia'] };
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
  const live = [
    [300, U.Tom, { kind: 'internal', category_id: cats['Equipment repair'], title: 'Service lift 2 door sticking', location: 'Service lift 2', priority: 'high' }, [[290, U.Suresh, 'start'], [240, U.Suresh, 'hold', { reason: 'Waiting for parts', note: 'Door roller arrives this evening' }]]],
    [150, S[508], { category_id: cats['Laundry'], title: 'Iron', details: 'Two shirts for a dinner tonight.' }, [[140, U.Anita, 'start'], [139, U.Anita, 'comment', say('Collected both shirts. Back before 6 pm.')]]],
    [70, S[615], { category_id: cats['Lights & TV'], title: 'TV not working', details: 'No signal on any channel.' }, [[64, U.Suresh, 'start'], [50, U.Suresh, 'hold', { reason: 'Guest asked us to come later' }]]],
    [58, S[508], { category_id: cats['Air conditioning'], title: 'Not cooling', details: 'It has been blowing warm air since last night.' }, [[52, U.Suresh, 'start'], [51, U.Arjun, 'comment', say('Sorry about this. Our engineer is on his way up.')], [30, U.Suresh, 'comment', say('Gas is low. Topping up now.', false)], [6, S[508], 'comment', { note: 'Still warm in here. Could we move to another room?' }]]],
    [52, U.Neha, { kind: 'internal', category_id: cats['Systems & printers'], title: 'Bill printer offline', location: 'Rooftop restaurant' }, [[45, U.Priya, 'acknowledge']]],
    [44, S[311], { category_id: cats['Complaint'], title: 'Noise from the corridor at night', details: 'Two nights in a row. I would like to move to a quieter room.' }, [[41, U.Arjun, 'start'], [38, U.Arjun, 'comment', say('I am sorry you could not sleep. I am checking quieter rooms for you now.')], [33, S[311], 'comment', { note: 'Thank you. A high floor would be perfect.' }], [29, U.Arjun, 'comment', say('Room 902 is free from 4 pm, away from the lift. Shall I hold it for you?')], [4, S[311], 'comment', { note: 'Yes please! Can someone help with the bags?' }]]],
    [38, S[412], { category_id: cats['Room cleaning'], title: 'Full clean', details: 'We are out until 5 pm.' }, [[33, U.Anita, 'start'], [12, U.Anita, 'resolve', { note: 'Full clean, linen changed' }]]],
    [35, U.Arjun, { kind: 'internal', category_id: cats['Celebration'], title: 'Anniversary setup for 701', location: 'Room 701', details: 'Flowers and a small cake by 7 pm.' }, [[30, U.Sofia, 'start']]],
    [34, U.Meera, { kind: 'internal', category_id: cats['Public area cleaning'], title: 'Spill near the pool bar', location: 'Pool bar', priority: 'high' }, [[30, U.Ravi, 'start'], [18, U.Ravi, 'resolve', { note: 'Mopped, sign removed' }]]],
    [26, U.Arjun, { kind: 'guest', stay_id: S[615].stay_id, category_id: cats['Room service'], title: 'Vegetarian breakfast for two', details: 'No egg. The guest called the desk.' }, [[23, U.Neha, 'start']]],
    [14, S[412], { category_id: cats['Towels & toiletries'], title: 'Bath towels, Slippers', details: 'Two of each please.' }, [[11, U.Ravi, 'acknowledge'], [10, U.Ravi, 'comment', say('On our way with these.')]]],
    [12, S[204], { category_id: cats['Bill & checkout'], title: 'Late checkout', details: 'Would 2 pm be possible tomorrow?' }, [[8, U.Tom, 'acknowledge']]],
    [9, S[204], { category_id: cats['Wi-Fi'], title: 'Keeps dropping', details: 'I have a video call in an hour.' }, []],
    [6, U.Lakshmi, { kind: 'internal', category_id: cats['Plumbing'], title: 'Slow drain in pantry sink', location: 'Floor 3 pantry' }, []],
    [3, S[311], { category_id: cats['Towels & toiletries'], title: 'Pillows', details: 'One extra soft pillow.' }, []],
    [2, S[701], { category_id: cats['Luggage & taxi'], title: 'Airport transfer', details: 'Car for 6 pm, three bags.' }, []],
  ];
  const steps = live.flatMap(([t, who, body, acts]) => { const ref = {}; return [[t, async () => { ref.id = (await svc.create(who, body)).id; }], ...acts.map(([m, w, action, extra]) => [m, () => svc.act(w, ref.id, { action, ...extra })])]; });
  await db.exec('DELETE FROM notifications');
  for (const [m, fn] of steps.sort((a, b) => b[0] - a[0])) { at(m); await svc.sweep(); await fn(); }
  clock = start; await svc.sweep();
  const { m } = await db.get('SELECT max(id) AS m FROM notifications');
  await db.run('UPDATE notifications SET is_read = 1 WHERE id <= ?', m - 12);
  await svc.saveSettings(U.Meera, { hotel: 'Veranda Residences' });

  // One-click accounts for the sign-in page.
  return {
    staff: [['GRE desk', 'arjun', 'gre'], ['GRM (manager)', 'meera', 'grm'], ['Head of housekeeping', 'lakshmi', 'hod'], ['Housekeeping staff', 'ravi', 'staff'], ['Engineering staff', 'suresh', 'engineering']].map(([label, n, as]) => ({ label, as, email: `${n}@demo.hotel`, password: PASSWORD })),
    guest: { label: 'Guest, room 412', room: '412', pin: guestPin }, guests,
  };
}
