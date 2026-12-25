// Runs the whole system in the browser: answers the page's /api calls from a database kept in this browser.
globalThis.SQL = await initSqlJs({ locateFile: (f) => new URL(`vendor/${f}`, import.meta.url).href });
const { openDb } = await import('../src/db.js');
const { createService, AppError } = await import('../src/service.js');
const { createRoutes } = await import('../src/routes.js');
const { seedDemo } = await import('../src/seed.js');

// Saved in localStorage, so reloads keep your changes and a guest tab and a staff tab see each other.
const KEY = 'hotel-tickets-demo-2', DAY = 86400e3;
const toText = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
let saved = read(), stamp = null, demo;
if (saved && Date.now() - saved.since > DAY) saved = null; // yesterday's demo would show everything as late
const db = openDb(':memory:');
const changes = () => db.prepare('SELECT total_changes() AS n').get().n;
const load = (s) => { db.load(toBytes(s.data)); stamp = s.stamp; };
if (saved) { load(saved); demo = saved.demo; } else demo = seedDemo(db);
let since = saved?.since ?? Date.now(), mark = saved ? changes() : -1;
function save() {
  if (changes() === mark) return;
  stamp = `${Date.now()}-${Math.random()}`;
  try { localStorage.setItem(KEY, JSON.stringify({ stamp, since, demo, data: toText(db.export()) })); } catch { /* storage full or blocked: carry on in this tab only */ }
  mark = changes();
}
save();
const svc = createService(db), route = createRoutes(svc);
const sync = (work) => { const s = read(); if (s && s.stamp !== stamp) { load(s); demo = s.demo; since = s.since; mark = changes(); } try { return work(); } finally { save(); } };
setInterval(() => sync(() => svc.sweep()), 15e3);

const TOKEN = 'hotel-tickets-token'; // per tab, so each tab can be a different person
const extras = { tabs: true, reset: () => { localStorage.removeItem(KEY); sessionStorage.removeItem(TOKEN); location.href = location.pathname; } };
function answer(method, path, query, body) {
  const token = sessionStorage.getItem(TOKEN);
  if (path === '/api/login' || path === '/api/guest-login') { const s = (path === '/api/login' ? svc.staffLogin : svc.guestLogin)(body); sessionStorage.setItem(TOKEN, s.token); return svc.whoami(s.token); }
  if (path === '/api/logout') { svc.logout(token); sessionStorage.removeItem(TOKEN); return {}; }
  const me = svc.whoami(token);
  if (path === '/api/me') return { me, now: Date.now(), demo };
  if (!me) throw new AppError(401, 'Please sign in.');
  if (path === '/api/report.csv') return svc.reportCsv(me, query);
  return route({ method, path, me, query, body });
}
globalThis.demoExtras = extras;
const realFetch = window.fetch.bind(window);
window.fetch = async (input, options = {}) => {
  const url = new URL(input, location.origin);
  if (!url.pathname.startsWith('/api/')) return realFetch(input, options);
  try {
    const r = sync(() => answer(options.method ?? 'GET', url.pathname, Object.fromEntries(url.searchParams), JSON.parse(options.body ?? '{}')));
    return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status: 200, headers: { 'Content-Type': typeof r === 'string' ? 'text/csv' : 'application/json' } });
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e);
    return new Response(JSON.stringify({ error: e instanceof AppError ? e.message : 'Something went wrong. Start the demo again from the account menu.' }), { status: e.status ?? 500 });
  }
};
await import('../app.js');
