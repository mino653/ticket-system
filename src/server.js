import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setup } from './db.js';
import { openMysql } from './mysql.js';
import { createService, AppError } from './service.js';
import { createRoutes } from './routes.js';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2' };
const FONTS = ['symbols', ...['outfit', 'playfair', 'redhatmono'].flatMap((f) => [`${f}-latin`, `${f}-latin-ext`])];
const FILES = ['style.css', 'veranda.css', 'icon.svg', 'app.js', 'ui.js', 'icons.js', 'staff.js', 'manage.js', 'guest.js', 'qr.js', 'jsqr.js', ...FONTS.map((f) => `fonts/${f}.woff2`)];

// Sign-in codes by text: set SMS_WEBHOOK_URL to a service that accepts {"to": "...", "message": "..."} and sends the text.
function textMessages() {
  const { SMS_WEBHOOK_URL: url, SMS_WEBHOOK_TOKEN: token } = process.env;
  return url && (async (to, message) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify({ to, message }), signal: AbortSignal.timeout(10e3) });
    if (!res.ok) throw new Error(`the text message service answered ${res.status}`);
  });
}

export function createApp(svc, { demo = null, trustProxy = false, healthy = async () => {}, sms = textMessages() } = {}) {
  const file = (name) => ({ type: TYPES[name.split('.').pop()], body: readFileSync(new URL(`../public/${name}`, import.meta.url)) });
  const pages = { '/guest': file('guest.html'), '/staff': file('staff.html'), '/manage': file('manage.html'), ...Object.fromEntries(FILES.map((f) => [`/${f}`, file(f)])) };
  const route = createRoutes(svc, { sms });

  async function readJson(req) {
    // Requiring JSON means another site can't post a form here with someone's sign-in.
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'Send JSON.');
    let size = 0; const parts = [];
    for await (const c of req) { if ((size += c.length) > 600e3) throw new AppError(413, 'That is too large to send.'); parts.push(c); }
    let body; try { body = JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new AppError(400, 'Invalid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'Invalid JSON.');
    return body;
  }
  // Behind a proxy every visitor shares one address, so use the last one listed: the proxy adds it, and visitors can't fake it.
  const address = (req) => (trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;

  return http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...headers }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    try {
      const url = new URL(req.url, 'http://localhost'), path = url.pathname;
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (path === '/') return send(302, '', { Location: `/guest${url.search}` });
        if (path === '/healthz') { await healthy(); return send(200, { ok: true }); }
        const page = pages[path];
        if (page) return send(200, page.body, { 'Content-Type': page.type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      }
      if (!path.startsWith('/api/')) return send(404, 'Page not found. Guests: /guest. Staff: /staff.', { 'Content-Type': 'text/plain; charset=utf-8' });
      const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      const { data, session } = await route({ method: req.method, path, query: Object.fromEntries(url.searchParams), body: req.method === 'POST' ? await readJson(req) : {}, token, ip: address(req), demo });
      // The cookie only travels to its own area, so one browser can hold a guest and a staff sign-in.
      const headers = session ? { 'Set-Cookie': `sid=${session.token}; HttpOnly; SameSite=Strict; Path=/api/${path.split('/')[2]}; Max-Age=${session.maxAge}${trustProxy && req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` } : {};
      if (data?.photo) return send(200, Buffer.from(data.photo.split(',')[1], 'base64'), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400, immutable' });
      if (data?.csv) return send(200, data.csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="tickets.csv"' });
      send(200, data, headers);
    } catch (e) {
      if (!(e instanceof AppError)) console.error(new Date().toISOString(), req.method, req.url.split('?')[0], e);
      if (res.headersSent) return res.end();
      send(e instanceof AppError ? e.status : 500, { error: e instanceof AppError ? e.message : 'Something went wrong on our side. Please try again.' });
    }
  });
}

export function listen(svc, db, options = {}) {
  const port = Number(process.env.PORT ?? 3000);
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { await svc.sweep(); } catch (e) { console.error('Due-time check failed', e); } finally { busy = false; } };
  tick(); const timer = setInterval(tick, 15e3);
  const server = createApp(svc, { trustProxy: process.env.TRUST_PROXY === '1' || !!process.env.RAILWAY_ENVIRONMENT_NAME, // on Railway there is always a proxy in front
     healthy: () => db.get('SELECT 1 AS ok'), ...options })
    .listen(port, () => console.log(`Hotel tickets is running on port ${port}. Guests: /guest  Staff: /staff`));
  // Finish what is in progress before stopping, so updates don't cut anyone off.
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => { clearInterval(timer); server.close(async () => { await db.close(); process.exit(0); }); server.closeIdleConnections(); setTimeout(() => process.exit(0), 8e3).unref(); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env, stop = (msg) => { console.error(msg); process.exit(1); };
  const url = env.DATABASE_URL || env.MYSQL_URL;
  if (!URL.canParse(url ?? '')) stop('Set DATABASE_URL, for example mysql://user:password@localhost:3306/hotel');
  try {
    const db = await setup(await openMysql(url)), svc = createService(db);
    if (!(await svc.hasUsers())) {
      if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) stop('First start: set ADMIN_EMAIL and ADMIN_PASSWORD to create the first manager (GRM) account.');
      const { id } = await svc.insertUser({ name: env.ADMIN_NAME || 'Manager', email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, role: 'grm' });
      if (env.HOTEL_NAME) await svc.saveSettings({ id, role: 'grm' }, { hotel: env.HOTEL_NAME });
      console.log(`Created the first manager account for ${env.ADMIN_EMAIL}`);
    }
    listen(svc, db);
  } catch (e) { stop(`Could not start: ${e.message}`); }
}
