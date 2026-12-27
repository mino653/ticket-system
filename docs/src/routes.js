// The API behind both pages: /api/guest/... and /api/staff/... Each area has its own sign-in, and
// neither accepts the other's. Used by the server and by the browser-only demo.
import { AppError } from './service.js?v=3b0c3b73ca';

// `sms(number, message)` sends a text message. Without it, guests sign in by QR code or room and PIN.
export function createRoutes(svc, { sms } = {}) {
  const both = [
    ['GET', /^tickets$/, ({ me, query }) => svc.list(me, query)],
    ['POST', /^tickets$/, ({ me, body }) => svc.create(me, body)],
    ['GET', /^tickets\/(\d+)$/, ({ me, id }) => svc.detail(me, id)],
    ['POST', /^tickets\/(\d+)$/, ({ me, id, body }) => svc.act(me, id, body)],
    ['GET', /^photos\/(\d+)$/, async ({ me, id }) => ({ photo: await svc.photo(me, id) })],
    ['GET', /^meta$/, ({ me }) => svc.meta(me)],
  ];
  // The service checks the role (GRE, GRM, head of department) for each of these.
  const staff = [...both,
    ['GET', /^summary$/, ({ me, query }) => svc.summary(me, query)],
    ['GET', /^alerts$/, ({ me }) => svc.alerts(me)],
    ['POST', /^alerts$/, ({ me }) => svc.readAlerts(me)],
    ['GET', /^report$/, async ({ me, query }) => { const { rows, ...r } = await svc.report(me, query); return r; }],
    ['GET', /^report\.csv$/, async ({ me, query }) => ({ csv: await svc.reportCsv(me, query) })],
    ['GET', /^stays$/, ({ me }) => svc.stays(me)],
    ['POST', /^stays$/, ({ me, body }) => svc.checkIn(me, body)],
    ['POST', /^stays\/(\d+)$/, ({ me, id, body }) => svc.stayAction(me, id, body)],
    ['GET', /^users$/, ({ me }) => svc.users(me)],
    ['POST', /^users$/, ({ me, body }) => svc.addUser(me, body)],
    ['POST', /^users\/(\d+)$/, ({ me, id, body }) => svc.userAction(me, id, body)],
    ['POST', /^categories$/, ({ me, body }) => svc.saveCategory(me, null, body)],
    ['POST', /^categories\/(\d+)$/, ({ me, id, body }) => svc.saveCategory(me, id, body)],
    ['GET', /^team-code$/, ({ me }) => svc.joinCode(me)],
    ['POST', /^team-code$/, ({ me }) => svc.newJoinCode(me)],
    ['POST', /^settings$/, ({ me, body }) => svc.saveSettings(me, body)],
    ['POST', /^password$/, ({ me, body, token }) => svc.changePassword(me, body, token)],
  ];
  const areas = { guest: both, staff };

  // Returns { data } and, when the person signs in or out, { session }.
  return async ({ method, path, query = {}, body = {}, token, ip, demo }) => {
    const [, area, rest] = /^\/api\/(guest|staff)\/([\w./-]+)$/.exec(path) ?? [];
    if (!area) throw new AppError(404, 'Not found.');
    if (method === 'POST' && rest === 'login') return { session: await (area === 'staff' ? svc.staffLogin : svc.guestLogin)(body, ip), data: {} };
    if (method === 'POST' && rest === 'register') return { session: await (area === 'staff' ? svc.staffRegister : svc.guestRegister)(body, ip), data: {} };
    if (method === 'GET' && area === 'staff' && rest === 'departments') return { data: await svc.departments() };
    if (method === 'POST' && area === 'guest' && rest === 'code') {
      if (!sms && !demo) throw new AppError(503, 'Codes by text message are not set up here. Use the QR code on your welcome card, or your apartment number and PIN.');
      const { phone, code } = await svc.guestCode(body, ip);
      // The demo sends nothing and shows the code on the screen instead.
      if (demo) { if (!code) throw new AppError(404, 'No demo guest has that number. Try +1 (415) 555-0142.'); return { data: { demoCode: code } }; }
      // Answered the same way whether or not the number is known, so nobody can find out who is staying.
      if (code) Promise.resolve(sms(body.phone, `Your code is ${code}. It works for 10 minutes.`)).catch((e) => console.error('Could not send a sign-in code', e.message));
      return { data: {} };
    }
    if (method === 'POST' && rest === 'logout') { await svc.logout(token); return { session: { token: '', maxAge: 0 }, data: {} }; }
    let me = await svc.whoami(token);
    if (me?.kind !== area) me = null;
    if (method === 'GET' && rest === 'me') return { data: { me, now: Date.now(), ...await svc.settings(), demo } };
    if (!me) throw new AppError(401, 'Please sign in.');
    for (const [m, re, handler] of areas[area]) {
      const match = m === method && re.exec(rest);
      if (match) return { data: await handler({ me, body, query, token, id: match[1] }) };
    }
    throw new AppError(404, 'Not found.');
  };
}
