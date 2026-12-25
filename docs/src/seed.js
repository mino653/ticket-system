// Fills an empty database with a fictional hotel: a week of finished tickets and a live floor.
import { createService } from './service.js';

export function seedDemo(db) {
  let clock = Date.now();
  const svc = createService(db, { now: () => clock });
  const cats = Object.fromEntries(db.prepare('SELECT id, name FROM categories').all().map((c) => [c.name, c.id]));
  const depts = Object.fromEntries(db.prepare('SELECT id, name FROM departments').all().map((d) => [d.name, d.id]));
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
    const { id } = svc.insertUser({ name, role, dept_id: depts[dept], email: `${first.toLowerCase()}@demo.hotel`, password: PASSWORD });
    U[first] = { kind: 'staff', id, name, role, dept_id: depts[dept] };
  }
  const start = clock, MIN = 60e3, at = (minsAgo) => { clock = start - minsAgo * MIN; };
  at(7 * 1440);
  const S = {}; let guestPin;
  for (const [room, guest_name, vip] of [['204', 'Karan Mehta'], ['311', 'Elena Rossi'], ['412', 'Ananya Rao', true], ['508', 'James Okoye'], ['615', 'Hana Suzuki'], ['701', 'Omar Haddad', true]]) {
    const s = svc.checkIn(U.Meera, { room, guest_name, vip }); if (room === '412') guestPin = s.pin;
    S[room] = { kind: 'guest', role: 'guest', stay_id: s.id, name: guest_name, room };
  }
  const workers = { 'Housekeeping': ['Ravi', 'Anita'], 'Engineering': ['Suresh'], 'Food & Beverage': ['Neha'], 'Front Office': ['Tom'], 'IT': ['Priya'], 'Security': ['Dev'], 'Guest Relations': ['Arjun', 'Sofia'] };
  const deptOf = Object.fromEntries(db.prepare('SELECT c.name, d.name AS dept FROM categories c JOIN departments d ON d.id = c.dept_id').all().map((r) => [r.name, r.dept]));

  // A week of finished work. A fixed pattern, so every start looks the same.
  const guestCats = ['Towels, linen and toiletries', 'In-room dining', 'Air conditioning', 'Wi-Fi', 'Room cleaning', 'Luggage and transport', 'Plumbing and hot water', 'Complaint', 'Laundry', 'Lights, power and TV'];
  const innerCats = ['Systems, POS and printers', 'Equipment repair', 'Public area cleaning'];
  const speed = [0.5, 0.8, 0.6, 1.3, 0.7, 0.9, 0.45, 1.1, 0.65, 0.85, 0.75];
  const rooms = Object.keys(S);
  for (let i = 0; i < 66; i++) {
    const from = 6.8 * 1440 - i * 135, inner = i % 6 === 5, cat = inner ? innerCats[(i / 6 | 0) % 3] : guestCats[(i * 7) % 10], w = U[workers[deptOf[cat]][i % workers[deptOf[cat]].length]];
    const policy = db.prepare('SELECT respond_min r, resolve_min z FROM categories WHERE id = ?').get(cats[cat]);
    const g = S[rooms[i % 6]];
    if (from - policy.z * 1.6 < 200) continue;
    at(from);
    const t = inner ? svc.create(U.Tom, { kind: 'internal', category_id: cats[cat], title: cat, location: ['Lobby', 'Back office', 'Kitchen'][i % 3] }) : svc.create(g, { category_id: cats[cat] });
    at(from - policy.r * [0.4, 0.7, 1.2, 0.5][i % 4]); svc.act(w, t.id, { action: 'start' });
    at(from - policy.z * speed[i % 11]); svc.act(w, t.id, { action: 'resolve', note: 'Completed and checked' });
    at(from - policy.z * speed[i % 11] - 5); svc.act(inner ? U.Tom : g, t.id, { action: 'close', rating: [5, 4, 5, 3, 5, 4, 2][i % 7] });
  }

  // What is on the floor right now, oldest first.
  const live = [
    [300, U.Tom, { kind: 'internal', category_id: cats['Equipment repair'], title: 'Service lift 2 door sticking', location: 'Service lift 2', priority: 'high' }, [[290, U.Suresh, 'start'], [240, U.Suresh, 'hold', { reason: 'Waiting for parts', note: 'Door roller ordered' }]]],
    [96, S[508], { category_id: cats['Air conditioning'], title: 'AC not cooling', details: 'It has been blowing warm air since last night.' }, [[88, U.Suresh, 'start']]],
    [52, U.Neha, { kind: 'internal', category_id: cats['Systems, POS and printers'], title: 'Bill printer offline', location: 'Rooftop restaurant' }, [[45, U.Priya, 'acknowledge']]],
    [44, S[311], { category_id: cats['Complaint'], title: 'Noise from the corridor at night', details: 'Two nights in a row. I would like to move to a quieter room.' }, [[41, U.Arjun, 'start']]],
    [38, S[412], { category_id: cats['Room cleaning'], title: 'Please clean the room while we are out' }, [[33, U.Anita, 'start'], [12, U.Anita, 'resolve', { note: 'Full clean, linen changed' }]]],
    [26, U.Arjun, { kind: 'guest', stay_id: S[615].stay_id, category_id: cats['In-room dining'], title: 'Vegetarian breakfast for two', details: 'No egg. Guest called the desk.' }, [[23, U.Neha, 'start']]],
    [14, S[412], { category_id: cats['Towels, linen and toiletries'], title: 'Two extra towels and a bathrobe' }, [[11, U.Ravi, 'acknowledge']]],
    [9, S[204], { category_id: cats['Wi-Fi'], title: 'Wi-Fi keeps dropping', details: 'I have a video call in an hour.' }, []],
    [6, U.Lakshmi, { kind: 'internal', category_id: cats['Plumbing and hot water'], title: 'Slow drain in pantry sink', location: 'Floor 3 pantry' }, []],
    [2, S[701], { category_id: cats['Luggage and transport'], title: 'Airport car for 6 pm' }, []],
  ];
  const steps = live.flatMap(([t, who, body, acts]) => { const ref = {}; return [[t, () => { ref.id = svc.create(who, body).id; }], ...acts.map(([m, w, action, extra]) => [m, () => svc.act(w, ref.id, { action, ...extra })])]; });
  db.exec('DELETE FROM notifications');
  for (const [m, fn] of steps.sort((a, b) => b[0] - a[0])) { at(m); svc.sweep(); fn(); }
  clock = start; svc.sweep();

  // One-click accounts for the sign-in page.
  return {
    staff: [['GRM', 'meera'], ['GRE', 'arjun'], ['Head of housekeeping', 'lakshmi'], ['Housekeeping staff', 'ravi'], ['Engineering staff', 'suresh']].map(([label, n]) => ({ label, email: `${n}@demo.hotel`, password: PASSWORD })),
    guest: { label: 'Guest in room 412', room: '412', pin: guestPin },
  };
}
