// Runs the whole app in the browser: answers the page's /api calls from an in-memory database.
globalThis.SQL = await initSqlJs({ locateFile: (f) => new URL(`vendor/${f}`, import.meta.url).href });
const { openDb } = await import('../src/db.js');
const { createService, AppError } = await import('../src/service.js');
const { createRoutes } = await import('../src/routes.js');
const { seedDemo } = await import('../src/seed.js');

const db = openDb(':memory:');
const demo = { ...seedDemo(db), note: 'A fictional hotel that runs only in this browser tab. Sign out to switch roles. Reloading resets it.', home: './' };
const svc = createService(db), route = createRoutes(svc);
setInterval(() => svc.sweep(), 15e3);
let token = null;
// Links from the home page open a role directly: app.html?as=gre
const params = new URLSearchParams(location.search), as = params.get('as');
const account = { guest: demo.guest, grm: demo.staff[0], gre: demo.staff[1], hod: demo.staff[2], staff: demo.staff[3] }[as];
if (account) token = (as === 'guest' ? svc.guestLogin : svc.staffLogin)(account).token;

function answer(method, path, query, body) {
  if (path === '/api/login' || path === '/api/guest-login') { token = (path === '/api/login' ? svc.staffLogin : svc.guestLogin)(body).token; return svc.whoami(token); }
  if (path === '/api/logout') { svc.logout(token); token = null; return {}; }
  const me = svc.whoami(token);
  if (path === '/api/me') return { me, now: Date.now(), demo: me ? null : demo };
  if (!me) throw new AppError(401, 'Please sign in.');
  if (path === '/api/report.csv') return svc.reportCsv(me, query);
  return route({ method, path, me, query, body });
}
const realFetch = window.fetch.bind(window);
window.fetch = async (input, options = {}) => {
  const url = new URL(input, location.origin);
  if (!url.pathname.startsWith('/api/')) return realFetch(input, options);
  try {
    const r = answer(options.method ?? 'GET', url.pathname, Object.fromEntries(url.searchParams), JSON.parse(options.body ?? '{}'));
    return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status: 200, headers: { 'Content-Type': typeof r === 'string' ? 'text/csv' : 'application/json' } });
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e);
    return new Response(JSON.stringify({ error: e instanceof AppError ? e.message : 'Something went wrong. Reload to restart the demo.' }), { status: e.status ?? 500 });
  }
};
await import('../app.js');
// app.js draws after its first requests, so wait for the menu before opening the page a link asked for.
if (params.get('page')) for (let i = 0; i < 50; i++) {
  const item = document.querySelector(`.rail [data-page="${CSS.escape(params.get('page'))}"]`);
  if (item && document.querySelector('.ticket')) { item.click(); break; }
  await new Promise((r) => setTimeout(r, 60));
}
