// Walks through sign-up, login and chat using only the API, and prints every request and answer.
//
//   1. Start the server in one window:  npm run demo      (or npm start, with your database)
//   2. Run this in a second window:     node examples/try-api.mjs
//
// With your own database, first set STAFF_EMAIL and STAFF_PASSWORD to your manager (GRM) account.
const BASE = process.env.BASE ?? 'http://localhost:3000';
const EMAIL = process.env.STAFF_EMAIL ?? 'meera@demo.hotel';
const PASSWORD = process.env.STAFF_PASSWORD ?? 'demo1234';

const hide = (o) => JSON.stringify(o, (k, v) => (k === 'password' ? '••••' : v));

// One request. The sign-in comes back as a cookie, and is sent again with each later request.
async function call(who, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(who.cookie && { Cookie: who.cookie }) },
    body: body && JSON.stringify(body),
  });
  const cookie = res.headers.get('set-cookie');
  if (cookie) who.cookie = cookie.split(';')[0];
  const data = await res.json();
  console.log(`\n${method} ${path}${body ? `\n  sent:   ${hide(body)}` : ''}\n  answer: ${res.status} ${hide(data).slice(0, 160)}`);
  if (!res.ok) throw new Error(data.error);
  return data;
}
const step = (title) => console.log(`\n\n=== ${title} ===`);

const staff = {}, guest = {};
try {
  step('1. Staff login');
  await call(staff, 'POST', '/api/staff/login', { email: EMAIL, password: PASSWORD });

  step('2. Sign up a staff member (only a manager can)');
  const meta = await call(staff, 'GET', '/api/staff/meta');
  const housekeeping = meta.departments.find((d) => d.name === 'Housekeeping');
  const email = `test${Date.now()}@example.com`;
  const person = await call(staff, 'POST', '/api/staff/users', { name: 'Test Person', email, password: 'test-password-1', role: 'staff', dept_id: housekeeping.id });

  step('3. Sign up a guest: check them in, which creates their PIN');
  const room = `T${Math.floor(Math.random() * 900) + 100}`;
  const stay = await call(staff, 'POST', '/api/staff/stays', { room, guest_name: 'Test Guest' });

  step('4. Guest login');
  await call(guest, 'POST', '/api/guest/login', { room, pin: stay.pin });

  step('5. Guest asks for something');
  const { categories } = await call(guest, 'GET', '/api/guest/meta');
  const towels = categories.find((c) => c.name === 'Towels & toiletries') ?? categories[0];
  const ticket = await call(guest, 'POST', '/api/guest/tickets', { category_id: towels.id, details: 'Two towels please' });

  step('6. Chat: staff writes to the guest');
  await call(staff, 'POST', `/api/staff/tickets/${ticket.id}`, { action: 'comment', note: 'On our way!', to_guest: true });

  step('7. Chat: guest reads and answers');
  await call(guest, 'GET', `/api/guest/tickets/${ticket.id}`);
  await call(guest, 'POST', `/api/guest/tickets/${ticket.id}`, { action: 'comment', note: 'Thank you' });

  step('The whole conversation, as staff see it');
  const full = await call(staff, 'GET', `/api/staff/tickets/${ticket.id}`);
  for (const e of full.events.filter((e) => e.type === 'comment')) console.log(`  ${e.actor}: ${e.text}`);

  step('8. Clean up the test data');
  await call(staff, 'POST', `/api/staff/tickets/${ticket.id}`, { action: 'cancel', note: 'API test' });
  await call(staff, 'POST', `/api/staff/stays/${stay.id}`, { action: 'checkout' });
  await call(staff, 'POST', `/api/staff/users/${person.id}`, { action: 'deactivate' });
  console.log('\nDone. Login, sign-up and chat all work.');
} catch (e) {
  console.error(`\nStopped: ${e.cause?.code === 'ECONNREFUSED' ? `no server is running at ${BASE}. Start it first with: npm run demo` : e.message}`);
  process.exitCode = 1;
}
