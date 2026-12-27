// Runs the whole system in the browser: answers the page's /api calls from a database kept in this browser.
import { setup } from '../src/db.js?v=db2c55880e';
import { sqliteAdapter } from '../src/sqlite.js?v=db2c55880e';
import { createService, AppError } from '../src/service.js?v=db2c55880e';
import { createRoutes } from '../src/routes.js?v=db2c55880e';
import { seedDemo } from '../src/seed.js?v=db2c55880e';

const SQL = await initSqlJs({ locateFile: (f) => new URL(`vendor/${f}`, import.meta.url).href });
let raw = new SQL.Database();
const rows = (sql, args) => { const st = raw.prepare(sql), out = []; try { st.bind(args); while (st.step()) out.push(st.getAsObject()); return out; } finally { st.free(); } };
const driver = {
  exec: (sql) => raw.exec(sql), all: rows,
  run: (sql, args) => { rows(sql, args); return { changes: raw.getRowsModified(), id: raw.exec('SELECT last_insert_rowid()')[0].values[0][0] }; },
};
const db = sqliteAdapter(driver);

// Saved in localStorage, so reloads keep your changes and the guest page and staff page see each other.
const KEY = 'hotel-tickets-demo-6', DAY = 86400e3;
const toText = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const changes = () => rows('SELECT total_changes() AS n', [])[0].n;
let stamp = null, since = Date.now(), demo = null, mark = 0;
function load(s) { raw.close(); raw = new SQL.Database(toBytes(s.data)); raw.exec('PRAGMA foreign_keys = ON'); ({ stamp, since, demo } = s); mark = changes(); }
function save() {
  if (changes() === mark) return;
  stamp = `${Date.now()}-${Math.random()}`;
  try { localStorage.setItem(KEY, JSON.stringify({ stamp, since, demo, data: toText(raw.export()) })); } catch { /* storage full or blocked: carry on in this tab only */ }
  raw.exec('PRAGMA foreign_keys = ON'); mark = changes(); // exporting resets both
}
// One call at a time, across every open tab: take the latest saved data, do the work, save.
let queue = Promise.resolve();
const lock = (work) => navigator.locks ? navigator.locks.request(KEY, work) : (queue = queue.then(work, work));
const sync = (work) => lock(async () => { const s = read(); if (s && s.stamp !== stamp) load(s); try { return await work(); } finally { save(); } });

await lock(async () => {
  const s = read();
  if (s && Date.now() - s.since < DAY) return load(s); // an older demo would show everything as late
  mark = -1; await setup(db); demo = await seedDemo(db); save();
});
const svc = createService(db), route = createRoutes(svc);
setInterval(() => sync(() => svc.sweep()), 15e3);
// Another tab saved something: show it at once instead of at the next check.
addEventListener('storage', (e) => { if (e.key === KEY) dispatchEvent(new Event('data-changed')); });

const PAGE = document.body.dataset.page, TOKEN = `hotel-tickets-${PAGE}`; // per tab, so each tab can be a different person
globalThis.demoExtras = { reset: () => { localStorage.removeItem(KEY); sessionStorage.removeItem(TOKEN); location.href = location.pathname; } };
const realFetch = window.fetch.bind(window);
window.fetch = async (input, options = {}) => {
  const url = new URL(input, location.origin);
  if (!url.pathname.startsWith('/api/')) return realFetch(input, options);
  const reply = (body, status, type) => new Response(body, { status, headers: { 'Content-Type': type } });
  try {
    const { data, session } = await sync(() => route({ method: options.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), body: JSON.parse(options.body ?? '{}'), token: sessionStorage.getItem(TOKEN), demo }));
    if (session) sessionStorage.setItem(TOKEN, session.token);
    if (data.photo) return reply(toBytes(data.photo.split(',')[1]), 200, 'image/jpeg');
    return data.csv ? reply(data.csv, 200, 'text/csv') : reply(JSON.stringify(data), 200, 'application/json');
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e);
    return reply(JSON.stringify({ error: e instanceof AppError ? e.message : 'Something went wrong. Start the demo again from the account menu.' }), e.status ?? 500, 'application/json');
  }
};
await import(`../${document.body.dataset.script}?v=db2c55880e`);
