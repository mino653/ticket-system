import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createService, AppError } from './service.js';
import { createRoutes } from './routes.js';

const file = (name, type) => ({ type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) });
const JSON_TYPE = 'application/json; charset=utf-8';

export function createApp(svc, { demo = null } = {}) {
  const route = createRoutes(svc);
  const pages = { '/': file('index.html', 'text/html; charset=utf-8'), '/style.css': file('style.css', 'text/css; charset=utf-8'), '/fonts/figtree.woff2': file('fonts/figtree.woff2', 'font/woff2') };
  for (const f of ['app', 'ui', 'icons', 'staff', 'guest']) pages[`/${f}.js`] = file(`${f}.js`, 'text/javascript; charset=utf-8');

  async function readJson(req) {
    // Requiring JSON means another site can't post a form here with the user's cookie.
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'Send JSON.');
    let size = 0; const parts = [];
    for await (const c of req) { if ((size += c.length) > 600e3) throw new AppError(413, 'Request is too large.'); parts.push(c); }
    let body; try { body = JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new AppError(400, 'Invalid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'Invalid JSON.');
    return body;
  }

  return http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...headers }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    try {
      const url = new URL(req.url, 'http://localhost'), path = url.pathname, query = Object.fromEntries(url.searchParams);
      const page = req.method === 'GET' && pages[path];
      if (page) return send(200, page.body, { 'Content-Type': page.type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      const cookie = (value, age) => ({ 'Set-Cookie': `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure}` });
      const body = req.method === 'POST' ? await readJson(req) : {};

      if (req.method === 'POST' && (path === '/api/login' || path === '/api/guest-login')) {
        const s = (path === '/api/login' ? svc.staffLogin : svc.guestLogin)(body, req.socket.remoteAddress);
        return send(200, svc.whoami(s.token), cookie(s.token, s.maxAge));
      }
      if (req.method === 'POST' && path === '/api/logout') { svc.logout(token); return send(200, {}, cookie('', 0)); }
      const me = svc.whoami(token);
      if (path === '/api/me') return send(200, { me, now: Date.now(), demo });
      if (!me) throw new AppError(401, 'Please sign in.');
      if (path === '/api/report.csv' && me.kind === 'staff') return send(200, svc.reportCsv(me, query), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="tickets.csv"' });
      send(200, route({ method: req.method, path, me, body, query }));
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      send(e.status ?? 500, { error: e instanceof AppError ? e.message : 'Something went wrong on our side. Try again.' });
    }
  });
}

export function listen(svc, options = {}) {
  const port = Number(process.env.PORT ?? 3000);
  const tick = () => { try { svc.sweep(); } catch (e) { console.error('TAT sweep failed', e); } };
  tick(); setInterval(tick, 15e3);
  createApp(svc, options).listen(port, () => console.log(`Hotel ticketing is running on http://localhost:${port}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const svc = createService(openDb(process.env.DB_PATH ?? fileURLToPath(new URL('../data/hotel.db', import.meta.url))));
  if (!svc.hasUsers()) {
    const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) { console.error('First run: set ADMIN_EMAIL and ADMIN_PASSWORD to create the first GRM account.'); process.exit(1); }
    svc.insertUser({ name: process.env.ADMIN_NAME ?? 'Guest Relations Manager', email: ADMIN_EMAIL, password: ADMIN_PASSWORD, role: 'grm' });
  }
  listen(svc);
}
