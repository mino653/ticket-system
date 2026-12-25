// Business rules: who may do what, the ticket lifecycle, the TAT clock and escalation.
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const PRIORITY_FACTOR = { urgent: 0.5, high: 0.75, normal: 1, low: 2 };
export const HOLD_REASONS = ['Guest asked us to come later', 'Do not disturb', 'Waiting for parts', 'Waiting for a vendor', 'Waiting for approval'];
// Share of resolution TAT used -> who is alerted.
export const ESCALATION = [
  { at: 0.75, to: ['assignee', 'desk'], text: 'is due soon' },
  { at: 1, to: ['assignee', 'desk', 'hod', 'grm'], text: 'is late' },
  { at: 1.5, to: ['hod', 'grm'], text: 'is very late' },
];
export const AUTO_CLOSE_MS = 24 * 3600e3;
const MIN = 60e3;
const LIVE = "('open','acknowledged','in_progress','on_hold')";
const ROLES = ['grm', 'gre', 'hod', 'staff'];

export class AppError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new AppError(status, message); };
const text = (v, label, max, required = true) => {
  if (v == null) v = '';
  if (typeof v !== 'string') fail(400, `${label} must be text.`);
  v = v.trim();
  if (required && !v) fail(400, `Enter ${label.toLowerCase()}.`);
  if (v.length > max) fail(400, `${label} is too long (${max} characters at most).`);
  return v;
};
const whole = (v, label, min, max) => (Number.isInteger(v) && v >= min && v <= max) ? v : fail(400, `${label} must be a whole number from ${min} to ${max}.`);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hashSecret = (s) => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(s, salt, 32).toString('hex')}`; };
const checkSecret = (s, stored) => { const [salt, hash] = stored.split(':'); return timingSafeEqual(scryptSync(s, salt, 32), Buffer.from(hash, 'hex')); };
const DUMMY = hashSecret('no such account'); // keeps timing equal for unknown logins

export const code = (t) => `${t.kind === 'guest' ? 'G' : 'I'}-${1000 + t.id}`;
export const usedMs = (t, now) => t.used_ms + (t.clock_since == null ? 0 : Math.max(0, now - t.clock_since));

export function createService(db, { now = Date.now } = {}) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = (fn) => (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(...args); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const patch = (t, values) => {
    const keys = Object.keys(values);
    run(`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => values[k]), t.id);
    Object.assign(t, values);
  };
  const log = (t, who, type, msg, guestVisible = false, photo = null) =>
    run('INSERT INTO events (ticket_id, at, actor, actor_kind, type, text, guest_visible, photo) VALUES (?,?,?,?,?,?,?,?)', t.id, now(), who.name, who.kind, type, msg, guestVisible ? 1 : 0, photo);
  // The browser shrinks photos to a small JPEG first. Only that format is stored.
  const photoOf = (v) => v == null || v === '' ? null : typeof v === 'string' && v.length <= 500e3 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : fail(400, 'That photo could not be used. Try a smaller one.');
  const SYSTEM = { name: 'System', kind: 'system' };

  // Every alert goes through here. Add SMS, WhatsApp, email or push delivery at this point.
  function notify(t, targets, msg, except) {
    const ids = new Set();
    for (const to of targets) {
      if (to === 'assignee' && t.assignee_id) ids.add(t.assignee_id);
      if (to === 'requester' && t.requester_id) ids.add(t.requester_id);
      if (to === 'dept') all('SELECT id FROM users WHERE dept_id = ? AND active = 1', t.dept_id).forEach((u) => ids.add(u.id));
      if (to === 'hod') all("SELECT id FROM users WHERE dept_id = ? AND role = 'hod' AND active = 1", t.dept_id).forEach((u) => ids.add(u.id));
      if (to === 'grm') all("SELECT id FROM users WHERE role = 'grm' AND active = 1").forEach((u) => ids.add(u.id));
      if (to === 'desk' && t.kind === 'guest') all("SELECT id FROM users WHERE role = 'gre' AND active = 1").forEach((u) => ids.add(u.id));
    }
    if (except) ids.delete(except.id);
    for (const id of ids) run('INSERT INTO notifications (user_id, ticket_id, at, text) VALUES (?,?,?,?)', id, t.id, now(), `${code(t)} ${msg}`);
  }

  // ---- Sign-in -------------------------------------------------------------
  const attempts = new Map();
  function guard(key, check) {
    const a = attempts.get(key);
    if (a && a.count >= 5 && now() < a.until) fail(429, 'Too many attempts. Try again in 15 minutes.');
    const ok = check();
    if (ok) { attempts.delete(key); return ok; }
    attempts.set(key, { count: (a && now() < a.until ? a.count : 0) + 1, until: now() + 15 * MIN });
    if (attempts.size > 5000) for (const [k, v] of attempts) if (now() >= v.until) attempts.delete(k);
    return null;
  }
  function openSession(kind, id, hours) {
    const token = randomBytes(32).toString('base64url');
    run('DELETE FROM sessions WHERE expires_at < ?', now());
    run('INSERT INTO sessions VALUES (?,?,?,?)', sha(token), kind, id, now() + hours * 3600e3);
    return { token, maxAge: hours * 3600 };
  }
  function staffLogin({ email, password }, ip = '') {
    email = text(email, 'Email', 200).toLowerCase(); password = text(password, 'Password', 200);
    const u = guard(`s|${email}|${ip}`, () => {
      const row = get('SELECT * FROM users WHERE email = ? AND active = 1', email);
      return checkSecret(password, row?.password ?? DUMMY) && row;
    });
    if (!u) fail(401, 'Email or password is incorrect.');
    return openSession('staff', u.id, 12);
  }
  function guestLogin({ room, pin }, ip = '') {
    room = text(room, 'Room number', 20).toUpperCase(); pin = text(pin, 'PIN', 20);
    const s = guard(`g|${room}|${ip}`, () => {
      const row = get('SELECT * FROM stays WHERE room = ? AND checked_out_at IS NULL', room);
      return checkSecret(pin, row?.pin ?? DUMMY) && row;
    });
    if (!s) fail(401, 'Room number or PIN is incorrect. The front desk can give you a new PIN.');
    return openSession('guest', s.id, 24 * 14);
  }
  function whoami(token) {
    if (!token) return null;
    const s = get('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?', sha(token), now());
    if (!s) return null;
    if (s.kind === 'guest') {
      const g = get('SELECT id, room, guest_name, vip FROM stays WHERE id = ? AND checked_out_at IS NULL', s.subject_id);
      return g ? { kind: 'guest', role: 'guest', stay_id: g.id, name: g.guest_name, room: g.room } : null;
    }
    const u = get('SELECT u.id, u.name, u.role, u.dept_id, d.name AS dept FROM users u JOIN departments d ON d.id = u.dept_id WHERE u.id = ? AND active = 1', s.subject_id);
    return u ? { kind: 'staff', ...u } : null;
  }
  const logout = (token) => token && run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  const need = (me, ...roles) => roles.includes(me.role) || fail(403, 'Your role does not allow this.');

  // ---- Permissions ---------------------------------------------------------
  const isRequester = (me, t) => me.kind === 'guest' ? t.kind === 'guest' && t.stay_id === me.stay_id : t.requester_id === me.id;
  const inDept = (me, t) => me.kind === 'staff' && me.dept_id === t.dept_id;
  const oversees = (me, t) => me.role === 'grm' || (me.role === 'gre' && t.kind === 'guest');
  const canSee = (me, t) => me.kind === 'guest' ? isRequester(me, t) : oversees(me, t) || inDept(me, t) || isRequester(me, t);

  function allowed(me, t) {
    const s = t.status, out = [];
    const live = ['open', 'acknowledged', 'in_progress', 'on_hold'].includes(s);
    if (me.kind === 'guest') {
      if (s === 'resolved') out.push('close', 'reopen');
      if (s === 'open') out.push('cancel');
      if (live || s === 'resolved') out.push('comment');
      return out;
    }
    const works = inDept(me, t) || oversees(me, t);
    const leads = oversees(me, t) || (me.role === 'hod' && inDept(me, t));
    if (works) {
      if (s === 'open') out.push('acknowledge');
      if (s === 'open' || s === 'acknowledged') out.push('start');
      if (s === 'acknowledged' || s === 'in_progress') out.push('hold');
      if (s === 'on_hold') out.push('resume');
      if (['acknowledged', 'in_progress'].includes(s)) out.push('resolve');
    }
    if (leads && live) out.push('assign', 'priority', 'reroute');
    if (live && !t.escalated && me.role !== 'grm') out.push('escalate');
    // The person who raised it, or the guest desk, confirms the outcome - not the department that did the work.
    const confirms = isRequester(me, t) || oversees(me, t);
    if (confirms && s === 'resolved') out.push('close');
    if (confirms && (s === 'resolved' || (s === 'closed' && oversees(me, t)))) out.push('reopen');
    if (live && (oversees(me, t) || (isRequester(me, t) && s === 'open'))) out.push('cancel');
    if (s !== 'cancelled') out.push('comment');
    return out;
  }

  // ---- Reading -------------------------------------------------------------
  const SELECT = `SELECT t.*, c.name AS category, c.icon, d.name AS dept, a.name AS assignee, r.name AS requester,
      s.guest_name, s.room, s.vip,
      (SELECT count(*) FROM events e WHERE e.ticket_id = t.id AND e.type = 'comment' AND e.guest_visible = 1) AS messages,
      (SELECT e.actor_kind FROM events e WHERE e.ticket_id = t.id AND e.type = 'comment' AND e.guest_visible = 1 ORDER BY e.id DESC LIMIT 1) AS last_from,
      (SELECT e.text FROM events e WHERE e.ticket_id = t.id AND e.type = 'comment' AND e.guest_visible = 1 ORDER BY e.id DESC LIMIT 1) AS last_message FROM tickets t
    JOIN categories c ON c.id = t.category_id JOIN departments d ON d.id = t.dept_id
    LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users r ON r.id = t.requester_id LEFT JOIN stays s ON s.id = t.stay_id`;

  function view(me, t) {
    const n = now(), used = usedMs(t, n);
    const v = {
      id: t.id, code: code(t), kind: t.kind, title: t.title, details: t.details, location: t.location, category: t.category, icon: t.icon, messages: t.messages, last_from: t.last_from, last_message: t.last_message,
      dept: t.dept, status: t.status, created_at: t.created_at, resolved_at: t.resolved_at, closed_at: t.closed_at, rating: t.rating,
      due_at: t.clock_since == null ? null : t.clock_since + t.resolve_ms - t.used_ms, breached: used > t.resolve_ms,
    };
    if (me.kind === 'guest') return v;
    return {
      ...v, priority: t.priority, category_id: t.category_id, dept_id: t.dept_id, assignee_id: t.assignee_id, assignee: t.assignee, requester: t.requester, requester_id: t.requester_id, stay_id: t.stay_id,
      guest_name: t.guest_name, vip: !!t.vip, hold_reason: t.hold_reason, escalated: !!t.escalated, reopened: t.reopened,
      responded_at: t.responded_at, respond_due: t.created_at + t.respond_ms, respond_ms: t.respond_ms,
      respond_breached: (t.responded_at ?? n) > t.created_at + t.respond_ms,
      resolve_ms: t.resolve_ms, used_ms: used, running: t.clock_since != null, held_ms: t.held_ms + (t.held_since ? n - t.held_since : 0),
    };
  }
  function load(me, id) {
    const t = get(`${SELECT} WHERE t.id = ?`, Number(id) || 0);
    if (!t || !canSee(me, t)) fail(404, 'Ticket not found.');
    return t;
  }
  function detail(me, id) {
    const t = load(me, id);
    let events = all('SELECT at, actor, actor_kind, type, text, guest_visible, photo FROM events WHERE ticket_id = ? ORDER BY id', t.id);
    if (me.kind === 'guest') events = events.filter((e) => e.guest_visible).map((e) => ({ at: e.at, type: e.type, text: e.text, photo: e.photo, actor: e.actor_kind === 'guest' ? 'You' : 'Hotel' }));
    else events = events.filter((e) => e.type !== 'guest_only'); // staff see the fuller version of the same event
    return { ...view(me, t), actions: allowed(me, t), events };
  }
  function list(me, { view: tab = 'open', q } = {}) {
    const where = [], args = [];
    const add = (sql, ...a) => { where.push(sql); args.push(...a); };
    if (me.kind === 'guest') add("t.kind = 'guest' AND t.stay_id = ?", me.stay_id);
    else {
      if (me.role === 'gre') add("(t.kind = 'guest' OR t.dept_id = ? OR t.requester_id = ?)", me.dept_id, me.id);
      else if (me.role !== 'grm') add('(t.dept_id = ? OR t.requester_id = ?)', me.dept_id, me.id);
      if (tab === 'closed') add("t.status IN ('closed','cancelled')");
      else add("t.status NOT IN ('closed','cancelled')");
      if (q) {
        const m = /^[gi]-(\d+)$/i.exec(q.trim());
        if (m) add('t.id = ?', Number(m[1]) - 1000);
        else { const like = `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`; add("(t.title LIKE ? ESCAPE '\\' OR t.location LIKE ? ESCAPE '\\' OR s.guest_name LIKE ? ESCAPE '\\')", like, like, like); }
      }
    }
    const rows = all(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT 500`, ...args).map((t) => view(me, t));
    if (me.kind === 'staff' && tab !== 'closed')
      rows.sort((a, b) => (b.running - a.running) || (a.resolve_ms - a.used_ms) - (b.resolve_ms - b.used_ms));
    return rows;
  }
  function meta(me) {
    const cats = all('SELECT c.id, c.name, c.audience, c.dept_id, d.name AS dept, c.respond_min, c.resolve_min, c.icon, c.choices FROM categories c JOIN departments d ON d.id = c.dept_id WHERE c.active = 1 ORDER BY c.dept_id, c.id');
    if (me.kind === 'guest') return { categories: cats.filter((c) => c.audience !== 'internal').sort((a, b) => (a.dept === 'Guest Relations') - (b.dept === 'Guest Relations')).map(({ id, name, dept_id, resolve_min, icon, choices }) => ({ id, name, dept_id, resolve_min, icon, choices })) };
    return {
      categories: cats, departments: all('SELECT * FROM departments ORDER BY id'), hold_reasons: HOLD_REASONS, priorities: Object.keys(PRIORITY_FACTOR),
      staff: all('SELECT id, name, role, dept_id FROM users WHERE active = 1 ORDER BY name'),
    };
  }

  // ---- Writing -------------------------------------------------------------
  const tat = (cat, priority) => ({ respond_ms: Math.round(cat.respond_min * MIN * PRIORITY_FACTOR[priority]), resolve_ms: Math.round(cat.resolve_min * MIN * PRIORITY_FACTOR[priority]) });
  const category = (id, kind) => {
    const c = get('SELECT * FROM categories WHERE id = ? AND active = 1', Number(id) || 0);
    if (!c || (c.audience !== 'both' && c.audience !== kind)) fail(400, 'Choose what this is about.');
    return c;
  };
  const create = tx((me, b) => {
    const kind = me.kind === 'guest' ? 'guest' : b.kind;
    if (!['guest', 'internal'].includes(kind)) fail(400, 'Choose guest or internal.');
    if (me.kind === 'staff' && kind === 'guest') need(me, 'gre', 'grm');
    const cat = category(b.category_id, kind);
    let stay = null, location;
    if (kind === 'guest') {
      stay = get('SELECT * FROM stays WHERE id = ? AND checked_out_at IS NULL', me.kind === 'guest' ? me.stay_id : Number(b.stay_id) || 0) ?? fail(400, 'Choose a guest who is checked in.');
      location = `Room ${stay.room}`;
    } else location = text(b.location, 'Location', 80);
    let priority = (me.kind === 'staff' && b.priority) || (stay?.vip ? 'high' : 'normal');
    if (!Object.hasOwn(PRIORITY_FACTOR, priority)) fail(400, 'Choose a priority.');
    const { respond_ms, resolve_ms } = tat(cat, priority), n = now();
    const title = text(b.title, 'Summary', 120, me.kind === 'staff') || cat.name;
    const id = Number(run(`INSERT INTO tickets (kind, title, details, location, category_id, dept_id, priority, status, stay_id, requester_id, created_at, respond_ms, resolve_ms, clock_since)
      VALUES (?,?,?,?,?,?,?,'open',?,?,?,?,?,?)`, kind, title, text(b.details, 'Details', 2000, false), location, cat.id, cat.dept_id, priority,
      stay?.id ?? null, me.kind === 'staff' ? me.id : null, n, respond_ms, resolve_ms, n).lastInsertRowid);
    const t = get('SELECT * FROM tickets WHERE id = ?', id);
    log(t, me, 'created', me.kind === 'guest' ? 'Request received' : kind === 'guest' ? 'Request logged for the guest' : 'Ticket created', true, photoOf(b.photo));
    if (b.assignee_id) {
      if (!allowed(me, t).includes('assign')) fail(403, 'Your role does not allow this.');
      assign(t, me, b.assignee_id);
    }
    notify(t, ['dept', 'desk'], `new: ${title}, ${location}`, me);
    return detail(me, id);
  });

  function assign(t, me, userId) {
    const u = get('SELECT * FROM users WHERE id = ? AND active = 1', Number(userId) || 0);
    if (!u || u.dept_id !== t.dept_id) fail(400, "Choose someone from the ticket's department.");
    patch(t, { assignee_id: u.id });
    log(t, me, 'assign', `Assigned to ${u.name}`); notify(t, ['assignee'], `was assigned to you: ${t.title}, ${t.location}`, me);
  }
  const stopClock = (t) => ({ used_ms: usedMs(t, now()), clock_since: null });
  const endHold = (t) => t.held_since ? { held_ms: t.held_ms + now() - t.held_since, held_since: null, hold_reason: null } : {};
  const respond = (t) => t.responded_at ? {} : { responded_at: now() };

  const act = tx((me, id, b) => {
    const t = load(me, id), n = now(), a = b.action;
    if (!allowed(me, t).includes(a)) fail(409, `This can't be done while the ticket is ${t.status.replace('_', ' ')}, or your role doesn't allow it. Refresh to see its current state.`);
    const note = text(b.note, 'Note', 2000, ['comment', 'resolve', 'reopen', 'cancel', 'escalate'].includes(a) && me.kind === 'staff' && !(a === 'comment' && b.photo) || (a === 'comment' && !b.photo));
    const photo = a === 'comment' ? photoOf(b.photo) : null;
    const suffix = note ? `: ${note}` : '';
    const mineIfInDept = !t.assignee_id && inDept(me, t) ? { assignee_id: me.id } : {};
    switch (a) {
      case 'acknowledge':
        patch(t, { status: 'acknowledged', ...respond(t), ...mineIfInDept });
        log(t, me, a, 'Accepted', true); break;
      case 'start':
        patch(t, { status: 'in_progress', ...respond(t), ...mineIfInDept });
        log(t, me, a, 'Started work', true); break;
      case 'hold': {
        if (!HOLD_REASONS.includes(b.reason)) fail(400, 'Choose a reason for the hold.');
        patch(t, { status: 'on_hold', ...stopClock(t), held_since: n, hold_reason: b.reason });
        log(t, me, 'guest_only', 'Paused', true); log(t, me, a, `On hold: ${b.reason}${note ? `. ${note}` : ''}`);
        notify(t, ['desk', 'requester'], `is on hold: ${b.reason}`, me); break;
      }
      case 'resume':
        patch(t, { status: 'in_progress', ...endHold(t), clock_since: n });
        log(t, me, a, 'Continued work', true); break;
      case 'resolve':
        patch(t, { status: 'resolved', ...stopClock(t), resolved_at: n });
        log(t, me, 'guest_only', 'Marked as done', true); log(t, me, a, `Done: ${note}`);
        notify(t, ['desk', 'requester'], 'is done. Please confirm', me); break;
      case 'close': {
        const rating = me.kind === 'guest' && b.rating != null ? whole(b.rating, 'Rating', 1, 5) : t.rating;
        patch(t, { status: 'closed', closed_at: n, rating });
        log(t, me, a, `Confirmed and closed${me.kind === 'guest' && rating ? `, rated ${rating} of 5` : ''}`, true);
        if (note) log(t, me, 'comment', note, me.kind === 'guest');
        if (me.kind === 'guest' && rating && rating <= 2) notify(t, ['grm', 'desk'], `was rated ${rating} of 5 by the guest`); break;
      }
      case 'reopen':
        // The clock carries on from the time already used, so reopening can't reset a TAT.
        patch(t, { status: 'open', clock_since: n, resolved_at: null, closed_at: null, rating: null, reopened: t.reopened + 1 });
        if (me.kind === 'staff') log(t, me, 'guest_only', 'Reopened', true); log(t, me, a, `Reopened${suffix}`, me.kind === 'guest');
        notify(t, ['assignee', 'hod', 'desk', 'grm'], `was reopened${suffix}`, me); break;
      case 'cancel':
        patch(t, { status: 'cancelled', ...stopClock(t), ...endHold(t), closed_at: n });
        if (me.kind === 'staff') log(t, me, 'guest_only', 'Cancelled', true); log(t, me, a, `Cancelled${suffix}`, me.kind === 'guest');
        notify(t, ['assignee', 'requester'], 'was cancelled', me); break;
      case 'assign':
        if (b.user_id) assign(t, me, b.user_id);
        else { patch(t, { assignee_id: null }); log(t, me, a, 'Unassigned'); }
        break;
      case 'priority': {
        if (!Object.hasOwn(PRIORITY_FACTOR, b.priority)) fail(400, 'Choose a priority.');
        patch(t, { priority: b.priority, ...tat(get('SELECT * FROM categories WHERE id = ?', t.category_id), b.priority) });
        log(t, me, a, `Priority set to ${b.priority}${suffix}`); rebase(t); break;
      }
      case 'reroute': {
        const c = category(b.category_id, t.kind), moved = c.dept_id !== t.dept_id;
        patch(t, { category_id: c.id, dept_id: c.dept_id, ...tat(c, t.priority), ...(moved ? { assignee_id: null } : {}) });
        log(t, me, a, `Moved to ${c.name}${suffix}`); rebase(t);
        if (moved) notify(t, ['dept'], `was moved to your department: ${t.title}, ${t.location}`, me); break;
      }
      case 'escalate':
        patch(t, { escalated: 1 });
        log(t, me, a, `Escalated to GRM${suffix}`); notify(t, ['grm', 'hod'], `was escalated${suffix}`, me); break;
      case 'comment': {
        const shared = me.kind === 'guest' || (t.kind === 'guest' && b.to_guest === true);
        log(t, me, 'comment', note, shared, photo);
        notify(t, ['assignee', 'requester', ...(me.kind === 'guest' ? ['desk'] : [])], me.kind === 'guest' ? 'has a new message from the guest' : 'has a new note', me);
      }
    }
    return { id: t.id };
  });
  // After a TAT change, forget alert levels the ticket no longer meets so they can fire again.
  function rebase(t) {
    const share = usedMs(t, now()) / t.resolve_ms;
    patch(t, { tat_level: Math.min(t.tat_level, ESCALATION.filter((e) => share >= e.at).length) });
  }

  // Runs on a timer. Safe to run at any frequency: each level fires once per ticket.
  const sweep = tx(() => {
    const n = now();
    for (const t of all(`SELECT * FROM tickets WHERE status IN ${LIVE}`)) {
      if (!t.responded_at && !t.respond_alerted && n > t.created_at + t.respond_ms) {
        patch(t, { respond_alerted: 1 });
        log(t, SYSTEM, 'alert', 'Nobody has accepted this in time. The head of department was alerted'); notify(t, ['hod', 'desk'], 'has not been accepted in time');
      }
      if (t.clock_since == null) continue;
      const share = usedMs(t, n) / t.resolve_ms;
      for (let l = t.tat_level; l < ESCALATION.length && share >= ESCALATION[l].at; l++) {
        patch(t, { tat_level: l + 1 });
        log(t, SYSTEM, 'alert', `Ticket ${ESCALATION[l].text}. The right people were alerted`); notify(t, ESCALATION[l].to, ESCALATION[l].text);
      }
    }
    for (const t of all("SELECT * FROM tickets WHERE status = 'resolved' AND resolved_at <= ?", n - AUTO_CLOSE_MS)) {
      patch(t, { status: 'closed', closed_at: n }); log(t, SYSTEM, 'close', 'Closed automatically after 24 hours', true);
    }
  });

  // ---- Alerts --------------------------------------------------------------
  const alerts = (me) => ({
    unread: get('SELECT count(*) n FROM notifications WHERE user_id = ? AND read = 0', me.id).n,
    items: all('SELECT id, ticket_id, at, text, read FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', me.id),
  });
  const readAlerts = (me) => { run('UPDATE notifications SET read = 1 WHERE user_id = ?', me.id); return {}; };

  // ---- Reports -------------------------------------------------------------
  function report(me, { days = 7, kind } = {}) {
    need(me, 'grm', 'gre', 'hod');
    days = whole(Number(days), 'Days', 1, 366);
    if (me.role === 'gre') kind = 'guest';
    const n = now(), args = [n - days * 86400e3];
    let sql = `${SELECT} WHERE t.created_at >= ? AND t.status != 'cancelled'`;
    if (['guest', 'internal'].includes(kind)) { sql += ' AND t.kind = ?'; args.push(kind); }
    if (me.role === 'hod') { sql += ' AND t.dept_id = ?'; args.push(me.dept_id); }
    const rows = all(sql, ...args);
    const avg = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const sum = (ts) => {
      const done = ts.filter((t) => ['resolved', 'closed'].includes(t.status));
      const late = ts.filter((t) => usedMs(t, n) > t.resolve_ms), met = done.filter((t) => t.used_ms <= t.resolve_ms).length;
      // Open tickets count once they breach; open tickets still inside TAT are not judged yet.
      const judged = met + late.length;
      const resp = ts.filter((t) => t.responded_at || n > t.created_at + t.respond_ms);
      const respMet = resp.filter((t) => t.responded_at && t.responded_at <= t.created_at + t.respond_ms).length;
      return {
        total: ts.length, open: ts.length - done.length, breached: late.length, judged, met,
        tat_pct: judged ? met / judged : null, respond_pct: resp.length ? respMet / resp.length : null,
        avg_respond_ms: avg(ts.filter((t) => t.responded_at).map((t) => t.responded_at - t.created_at)),
        avg_resolve_ms: avg(done.map((t) => t.used_ms)), held_ms: ts.reduce((a, t) => a + t.held_ms + (t.held_since ? n - t.held_since : 0), 0),
        reopened: ts.filter((t) => t.reopened).length, rating: avg(ts.filter((t) => t.rating).map((t) => t.rating)), ratings: ts.filter((t) => t.rating).length,
      };
    };
    const by = (key) => Object.entries(Object.groupBy(rows.filter((t) => t[key]), (t) => t[key])).map(([name, ts]) => ({ name, ...sum(ts) })).sort((a, b) => (a.tat_pct ?? 2) - (b.tat_pct ?? 2) || b.total - a.total);
    return { days, overall: sum(rows), departments: by('dept'), categories: by('category'), people: by('assignee'), created: rows.map((t) => t.created_at), rows: rows.map((t) => view(me, t)) };
  }
  function reportCsv(me, opts) {
    const iso = (x) => x ? new Date(x).toISOString() : '', min = (x) => (x / MIN).toFixed(1);
    // A leading = + - @ would run as a formula in Excel, so it is quoted out.
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replaceAll('"', '""')}"`; };
    const head = ['Ticket', 'Type', 'Summary', 'Location', 'Guest', 'Department', 'Category', 'Priority', 'Status', 'Assignee', 'Created (UTC)', 'Acknowledged (UTC)', 'Resolved (UTC)', 'Response TAT (min)', 'Response met', 'Resolution TAT (min)', 'Time used (min)', 'On hold (min)', 'TAT breached', 'Reopened', 'Rating'];
    const body = report(me, opts).rows.map((t) => [t.code, t.kind, t.title, t.location, t.guest_name, t.dept, t.category, t.priority, t.status, t.assignee, iso(t.created_at), iso(t.responded_at), iso(t.resolved_at), min(t.respond_ms), t.respond_breached ? 'No' : t.responded_at ? 'Yes' : 'Pending', min(t.resolve_ms), min(t.used_ms), min(t.held_ms), t.breached ? 'Yes' : 'No', t.reopened, t.rating]);
    return '\uFEFF' + [head, ...body].map((r) => r.map(cell).join(',')).join('\r\n');
  }

  // ---- Stays, team and TAT policy ------------------------------------------
  const newPin = () => String(randomInt(0, 1e6)).padStart(6, '0');
  const stays = (me) => { need(me, 'gre', 'grm'); return all(`SELECT s.id, s.room, s.guest_name, s.vip, s.checked_in_at, (SELECT count(*) FROM tickets t WHERE t.stay_id = s.id AND t.status IN ${LIVE}) AS open_tickets FROM stays s WHERE checked_out_at IS NULL ORDER BY CAST(room AS INTEGER), room`); };
  function checkIn(me, b) {
    need(me, 'gre', 'grm');
    const room = text(b.room, 'Room number', 20).toUpperCase(), name = text(b.guest_name, 'Guest name', 100), pin = newPin();
    if (get('SELECT 1 FROM stays WHERE room = ? AND checked_out_at IS NULL', room)) fail(409, `Room ${room} is occupied. Check out the current guest first.`);
    const id = Number(run('INSERT INTO stays (room, guest_name, vip, pin, checked_in_at) VALUES (?,?,?,?,?)', room, name, b.vip ? 1 : 0, hashSecret(pin), now()).lastInsertRowid);
    return { id, room, pin };
  }
  function stayAction(me, id, b) {
    need(me, 'gre', 'grm');
    const s = get('SELECT * FROM stays WHERE id = ? AND checked_out_at IS NULL', Number(id) || 0) ?? fail(404, 'This guest is no longer checked in.');
    if (b.action !== 'pin' && b.action !== 'checkout') fail(400, 'Unknown action.');
    run("DELETE FROM sessions WHERE kind = 'guest' AND subject_id = ?", s.id);
    if (b.action === 'checkout') { run('UPDATE stays SET checked_out_at = ? WHERE id = ?', now(), s.id); return {}; }
    const pin = newPin(); run('UPDATE stays SET pin = ? WHERE id = ?', hashSecret(pin), s.id); return { room: s.room, pin };
  }
  const users = (me) => { need(me, 'grm'); return all('SELECT u.id, u.name, u.email, u.role, u.active, d.name AS dept FROM users u JOIN departments d ON d.id = u.dept_id ORDER BY u.active DESC, d.id, u.name'); };
  const password = (v) => { v = text(v, 'Password', 200); return v.length >= 8 ? hashSecret(v) : fail(400, 'Use a password of at least 8 characters.'); };
  function insertUser(b) {
    const email = text(b.email, 'Email', 200).toLowerCase();
    if (!/^\S+@\S+$/.test(email)) fail(400, 'Enter a valid email.');
    if (!ROLES.includes(b.role)) fail(400, 'Choose a role.');
    // GRE and GRM always sit in Guest Relations.
    const dept = ['gre', 'grm'].includes(b.role) ? get("SELECT id FROM departments ORDER BY id LIMIT 1") : get('SELECT id FROM departments WHERE id = ?', Number(b.dept_id) || 0);
    if (!dept) fail(400, 'Choose a department.');
    if (get('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'Someone already uses this email.');
    return { id: Number(run('INSERT INTO users (name, email, password, role, dept_id) VALUES (?,?,?,?,?)', text(b.name, 'Name', 100), email, password(b.password), b.role, dept.id).lastInsertRowid) };
  }
  const addUser = (me, b) => { need(me, 'grm'); return insertUser(b); };
  function userAction(me, id, b) {
    need(me, 'grm');
    const u = get('SELECT * FROM users WHERE id = ?', Number(id) || 0) ?? fail(404, 'Person not found.');
    if (b.action === 'password') run('UPDATE users SET password = ? WHERE id = ?', password(b.password), u.id);
    else if (b.action === 'activate') run('UPDATE users SET active = 1 WHERE id = ?', u.id);
    else if (b.action === 'deactivate') {
      if (u.id === me.id) fail(400, "You can't deactivate your own account.");
      run('UPDATE users SET active = 0 WHERE id = ?', u.id);
      run(`UPDATE tickets SET assignee_id = NULL WHERE assignee_id = ? AND status IN ${LIVE}`, u.id); // back to the unassigned queue
    } else fail(400, 'Unknown action.');
    if (b.action !== 'activate') run("DELETE FROM sessions WHERE kind = 'staff' AND subject_id = ?", u.id);
    return {};
  }
  function saveCategory(me, id, b) {
    need(me, 'grm');
    const name = text(b.name, 'Name', 40), a = whole(b.respond_min, 'Accept within', 1, 10080), z = whole(b.resolve_min, 'Finish within', 1, 43200);
    if (a > z) fail(400, 'The time to accept must not be longer than the time to finish.');
    if (!['guest', 'internal', 'both'].includes(b.audience)) fail(400, 'Choose who can ask for this.');
    const dept = get('SELECT id FROM departments WHERE id = ?', Number(b.dept_id) || 0) ?? fail(400, 'Choose a department.');
    const choices = text(b.choices, 'Quick choices', 400, false).split(/[|\n]/).map((x) => x.trim()).filter(Boolean).join('|');
    if (!id) return { id: Number(run('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min, choices) VALUES (?,?,?,?,?,?)', name, dept.id, b.audience, a, z, choices).lastInsertRowid) };
    if (!run('UPDATE categories SET name = ?, dept_id = ?, audience = ?, respond_min = ?, resolve_min = ?, choices = ?, active = ? WHERE id = ?', name, dept.id, b.audience, a, z, choices, b.remove === true ? 0 : 1, Number(id)).changes) fail(404, 'Request type not found.');
    return {};
  }

  return { saveCategory, staffLogin, guestLogin, whoami, logout, list, detail, create, act, meta, sweep, alerts, readAlerts, report, reportCsv, stays, checkIn, stayAction, users, addUser, insertUser, userAction, hasUsers: () => !!get('SELECT 1 FROM users') };
}
