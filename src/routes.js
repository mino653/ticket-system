// The API for signed-in users. Used by the server and by the browser-only demo.
import { AppError } from './service.js';

export function createRoutes(svc) {
  // [method, path, who, handler]. "staff" routes also check the role inside the service.
  const routes = [
    ['GET', /^\/api\/tickets$/, 'any', ({ me, query }) => svc.list(me, query)],
    ['POST', /^\/api\/tickets$/, 'any', ({ me, body }) => svc.create(me, body)],
    ['GET', /^\/api\/tickets\/(\d+)$/, 'any', ({ me, id }) => svc.detail(me, id)],
    ['POST', /^\/api\/tickets\/(\d+)$/, 'any', ({ me, id, body }) => svc.act(me, id, body)],
    ['GET', /^\/api\/meta$/, 'any', ({ me }) => svc.meta(me)],
    ['GET', /^\/api\/alerts$/, 'staff', ({ me }) => svc.alerts(me)],
    ['POST', /^\/api\/alerts$/, 'staff', ({ me }) => svc.readAlerts(me)],
    ['GET', /^\/api\/report$/, 'staff', ({ me, query }) => { const { rows, ...r } = svc.report(me, query); return r; }],
    ['GET', /^\/api\/stays$/, 'staff', ({ me }) => svc.stays(me)],
    ['POST', /^\/api\/stays$/, 'staff', ({ me, body }) => svc.checkIn(me, body)],
    ['POST', /^\/api\/stays\/(\d+)$/, 'staff', ({ me, id, body }) => svc.stayAction(me, id, body)],
    ['GET', /^\/api\/users$/, 'staff', ({ me }) => svc.users(me)],
    ['POST', /^\/api\/users$/, 'staff', ({ me, body }) => svc.addUser(me, body)],
    ['POST', /^\/api\/users\/(\d+)$/, 'staff', ({ me, id, body }) => svc.userAction(me, id, body)],
    ['POST', /^\/api\/categories$/, 'staff', ({ me, body }) => svc.saveCategory(me, null, body)],
    ['POST', /^\/api\/categories\/(\d+)$/, 'staff', ({ me, id, body }) => svc.saveCategory(me, id, body)],
  ];

  return ({ method, path, me, body, query }) => {
    for (const [m, re, who, handler] of routes) {
      const match = re.exec(path);
      if (!match || m !== method) continue;
      if (who === 'staff' && me.kind !== 'staff') throw new AppError(403, 'Staff only.');
      return handler({ me, body, query, id: match[1] });
    }
    throw new AppError(404, 'Not found.');
  };
}
