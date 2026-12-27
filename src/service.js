// Business rules: who may do what, the ticket lifecycle, the TAT clock and escalation.
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const PRIORITY_FACTOR = { urgent: 0.5, high: 0.75, normal: 1, low: 2 };
export const HOLD_REASONS = ['Waiting for guest reply', 'Guest asked us to come later', 'Do not disturb', 'Waiting for parts', 'Waiting for a vendor', 'Waiting for approval'];
// Share of resolution TAT used -> who is alerted.
export const ESCALATION = [
  { at: 0.75, to: ['assignee', 'desk'], text: 'is due soon' },
  { at: 1, to: ['assignee', 'desk', 'hod', 'grm'], text: 'is late' },
  { at: 1.5, to: ['hod', 'grm'], text: 'is very late' },
];
export const AUTO_CLOSE_MS = 24 * 3600e3;
// What a guest picks on their page, and the priority it gives the ticket.
const URGENCY = { routine: 'low', soon: 'normal', urgent: 'urgent' };
const CODE_MS = 10 * 60e3;
// The last ten digits, so a number matches with or without the country code.
const phoneKey = (v) => { const d = typeof v === 'string' ? v.replace(/\D/g, '') : ''; return d.length >= 7 && d.length <= 15 ? d.slice(-10) : null; };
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

export const code = (t) => `${t.kind === 'guest' ? 'VR' : 'INT'}-${1000 + t.id}`;
export const usedMs = (t, now) => t.used_ms + (t.clock_since == null ? 0 : Math.max(0, now - t.clock_since));

// Reads run directly on the database. Everything that writes runs in one transaction, so a ticket,
// its history and its alerts are saved together or not at all.
const READS = ['whoami', 'list', 'summary', 'detail', 'photo', 'meta', 'departments', 'alerts', 'report', 'reportCsv', 'stays', 'users', 'settings', 'hasUsers'];
const WRITES = ['staffLogin', 'guestLogin', 'guestCode', 'guestRegister', 'staffRegister', 'joinCode', 'newJoinCode', 'logout', 'create', 'act', 'sweep', 'readAlerts', 'checkIn', 'stayAction', 'addUser', 'insertUser', 'userAction', 'changePassword', 'saveCategory', 'saveSettings'];

export function createService(db, { now = Date.now } = {}) {
  const attempts = new Map(), svc = {}, reads = rules(db, now, attempts);
  for (const k of READS) svc[k] = reads[k];
  for (const k of WRITES) svc[k] = (...args) => db.tx((q) => rules(q, now, attempts)[k](...args));
  return svc;
}

function rules(q, now, attempts) {
  const { get, all, run } = q;
  const patch = async (t, values) => {
    const keys = Object.keys(values);
    await run(`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => values[k]), t.id);
    Object.assign(t, values);
  };
  const log = async (t, who, type, msg, guestVisible = false, photo = null) =>
    await run('INSERT INTO events (ticket_id, at, actor, actor_kind, type, text, guest_visible, photo) VALUES (?,?,?,?,?,?,?,?)', t.id, now(), who.name, who.kind, type, msg, guestVisible ? 1 : 0, photo);
  // The browser shrinks photos to a small JPEG first. Only that format is stored.
  const photoOf = (v) => v == null || v === '' ? null : typeof v === 'string' && v.length <= 500e3 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : fail(400, 'That photo could not be used. Try a smaller one.');
  const SYSTEM = { name: 'System', kind: 'system' };

  // Every alert goes through here. Add SMS, WhatsApp, email or push delivery at this point.
  async function notify(t, targets, msg, except) {
    const ids = new Set();
    const add = async (sql, ...a) => { for (const u of await all(`SELECT id FROM users WHERE active = 1 AND ${sql}`, ...a)) ids.add(u.id); };
    for (const to of targets) {
      if (to === 'assignee' && t.assignee_id) ids.add(t.assignee_id);
      if (to === 'requester' && t.requester_id) ids.add(t.requester_id);
      if (to === 'dept') await add('dept_id = ?', t.dept_id);
      if (to === 'hod') await add("dept_id = ? AND role = 'hod'", t.dept_id);
      if (to === 'grm') await add("role = 'grm'");
      if (to === 'desk' && t.kind === 'guest') await add("role = 'gre'");
    }
    if (except?.kind === 'staff') ids.delete(except.id);
    for (const id of ids) await run('INSERT INTO notifications (user_id, ticket_id, at, text) VALUES (?,?,?,?)', id, t.id, now(), `${code(t)} ${msg}`.slice(0, 500));
  }

  // ---- Sign-in -------------------------------------------------------------
  // Limits guessing: 5 tries per person and address, and 60 per person from anywhere, in 15 minutes.
  // Each try is counted before it is checked, so sending many at once doesn't get around the limit.
  function count(list, windowMs) {
    const limits = list.map(([key, max]) => { let a = attempts.get(key); if (!a || now() >= a.until) attempts.set(key, a = { count: 0, until: now() + windowMs }); return { key, a, max }; });
    if (limits.some((l) => l.a.count >= l.max)) fail(429, `Too many attempts. Try again in ${windowMs / MIN} minutes.`);
    for (const l of limits) l.a.count++;
    if (attempts.size > 5000) for (const [k, v] of attempts) if (now() >= v.until) attempts.delete(k);
    return limits;
  }
  async function guard(who, ip, check, { total = 60, windowMs = 15 * MIN } = {}) {
    const limits = count([[`${who}|${ip}`, 5], [who, total]], windowMs);
    const ok = await check();
    if (ok) for (const l of limits) attempts.delete(l.key);
    return ok;
  }
  async function openSession(kind, id, hours) {
    const token = randomBytes(32).toString('base64url');
    await run('DELETE FROM sessions WHERE expires_at < ?', now());
    await run('INSERT INTO sessions VALUES (?,?,?,?)', sha(token), kind, id, now() + hours * 3600e3);
    return { token, maxAge: hours * 3600 };
  }
  async function staffLogin({ email, password }, ip = '') {
    email = text(email, 'Email', 200).toLowerCase(); password = text(password, 'Password', 200);
    const u = await guard(`s|${email}`, ip, async () => {
      const row = await get('SELECT * FROM users WHERE email = ? AND active = 1', email);
      return checkSecret(password, row?.password ?? DUMMY) && row;
    });
    if (!u) fail(401, 'Email or password is incorrect.');
    return await openSession('staff', u.id, 12);
  }
  // Makes a 4-digit code for the phone given at check-in. Sending it is up to the caller.
  async function guestCode({ phone }, ip = '') {
    const key = phoneKey(phone) ?? fail(400, 'Enter your mobile number.');
    count([[`send|${key}`, 3]], 15 * MIN); count([[`send-from|${ip}`, 10]], 15 * MIN);
    const stay = await get('SELECT id FROM stays WHERE phone = ? AND checked_out_at IS NULL ORDER BY id DESC LIMIT 1', key);
    await run('DELETE FROM login_codes WHERE phone = ? OR expires_at <= ?', key, now());
    if (!stay) return { phone: key, code: null };
    const code = String(randomInt(0, 1e4)).padStart(4, '0');
    await run('INSERT INTO login_codes (phone, stay_id, code, expires_at) VALUES (?,?,?,?)', key, stay.id, hashSecret(code), now() + CODE_MS);
    return { phone: key, code };
  }
  async function guestLogin({ room, pin, phone, code, qr, email, password }, ip = '') {
    // The token on a welcome card. It is long and random, and stops working at check-out.
    if (qr != null) {
      const s = await get('SELECT id FROM stays WHERE qr = ? AND checked_out_at IS NULL', text(qr, 'The card code', 64));
      if (!s) fail(401, 'That card is no longer valid. Ask the front desk for a new one.');
      return await openSession('guest', s.id, 24 * 14);
    }
    if (email != null) {
      const address = text(email, 'Email', 200).toLowerCase(), typed = text(password, 'Password', 200);
      const s = await guard(`e|${address}`, ip, async () => {
        const row = await get('SELECT id, password FROM stays WHERE email = ? AND checked_out_at IS NULL', address);
        return checkSecret(typed, row?.password ?? DUMMY) && row;
      });
      if (!s) fail(401, 'Email or password is incorrect.');
      return await openSession('guest', s.id, 24 * 14);
    }
    if (phone != null) {
      const key = phoneKey(phone) ?? fail(400, 'Enter your mobile number.'), typed = text(code, 'The code', 10);
      // Four digits are easy to guess, so only a few tries are allowed.
      const row = await guard(`p|${key}`, ip, async () => {
        const c = await get('SELECT c.stay_id, c.code FROM login_codes c JOIN stays s ON s.id = c.stay_id AND s.checked_out_at IS NULL WHERE c.phone = ? AND c.expires_at > ?', key, now());
        return checkSecret(typed, c?.code ?? DUMMY) && c;
      }, { total: 10, windowMs: 60 * MIN });
      if (!row) fail(401, 'That code is not right or has run out. Send a new one.');
      await run('DELETE FROM login_codes WHERE phone = ?', key); // each code works once
      return await openSession('guest', row.stay_id, 24 * 14);
    }
    room = text(room, 'Apartment number', 20).toUpperCase(); pin = text(pin, 'PIN', 20);
    const s = await guard(`g|${room}`, ip, async () => {
      const row = await get('SELECT * FROM stays WHERE room = ? AND checked_out_at IS NULL', room);
      return checkSecret(pin, row?.pin ?? DUMMY) && row;
    });
    if (!s) fail(401, 'Apartment number or PIN is incorrect. The front desk can give you a new PIN.');
    return await openSession('guest', s.id, 24 * 14);
  }
  // A guest makes their own email login, by showing once that the apartment is theirs.
  async function guestRegister({ email, password: secret, room, pin }, ip = '') {
    const address = emailOf(email), hashed = password(secret);
    room = text(room, 'Apartment number', 20).toUpperCase(); pin = text(pin, 'PIN', 20);
    const s = await guard(`g|${room}`, ip, async () => {
      const row = await get('SELECT * FROM stays WHERE room = ? AND checked_out_at IS NULL', room);
      return checkSecret(pin, row?.pin ?? DUMMY) && row;
    });
    if (!s) fail(401, 'Apartment number or PIN is incorrect. Both are on your welcome card.');
    if (await get('SELECT 1 FROM stays WHERE email = ? AND checked_out_at IS NULL AND id <> ?', address, s.id)) fail(409, 'This email is already used for another apartment.');
    await run('UPDATE stays SET email = ?, password = ? WHERE id = ?', address, hashed, s.id);
    return await openSession('guest', s.id, 24 * 14);
  }
  // Staff make their own account. The team code keeps strangers out, who could otherwise read guests' details.
  async function staffRegister(b, ip = '') {
    count([[`join|${ip}`, 10]], 15 * MIN);
    const stored = (await get("SELECT value FROM settings WHERE name = 'join_code'"))?.value;
    const typed = text(b.code, 'Team code', 40).toUpperCase();
    if (!stored || sha(typed) !== sha(stored)) fail(403, 'That team code is not right. Ask your manager for it.');
    const dept = await get('SELECT id, name FROM departments WHERE id = ?', Number(b.dept_id) || 0) ?? fail(400, 'Choose your department.');
    const { id } = await insertUser({ name: b.name, email: emailOf(b.email), password: b.password, role: dept.name === 'Guest Relations' ? 'gre' : 'staff', dept_id: dept.id });
    return await openSession('staff', id, 12);
  }
  const departments = async () => await all('SELECT id, name FROM departments ORDER BY id');
  const emailOf = (v) => { v = text(v, 'Email', 200).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : fail(400, 'Enter a valid email address.'); };
  // Letters and numbers that can't be mistaken for each other.
  async function newJoinCode(me) {
    need(me, 'grm');
    const value = Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(0, 31)]).join('');
    await run("DELETE FROM settings WHERE name = 'join_code'"); await run("INSERT INTO settings (name, value) VALUES ('join_code', ?)", value);
    return { code: value };
  }
  async function joinCode(me) {
    need(me, 'grm');
    const stored = (await get("SELECT value FROM settings WHERE name = 'join_code'"))?.value;
    return stored ? { code: stored } : await newJoinCode(me);
  }
  async function whoami(token) {
    if (!token) return null;
    const s = await get('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?', sha(token), now());
    if (!s) return null;
    if (s.kind === 'guest') {
      const g = await get('SELECT id, room, guest_name, vip FROM stays WHERE id = ? AND checked_out_at IS NULL', s.subject_id);
      return g ? { kind: 'guest', role: 'guest', stay_id: g.id, name: g.guest_name, room: g.room } : null;
    }
    const u = await get('SELECT u.id, u.name, u.role, u.dept_id, d.name AS dept FROM users u JOIN departments d ON d.id = u.dept_id WHERE u.id = ? AND active = 1', s.subject_id);
    return u ? { kind: 'staff', ...u } : null;
  }
  const logout = async (token) => token && await run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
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
      (SELECT e.text FROM events e WHERE e.ticket_id = t.id AND e.type = 'comment' AND e.guest_visible = 1 ORDER BY e.id DESC LIMIT 1) AS last_message,
      (SELECT e.at FROM events e WHERE e.ticket_id = t.id AND e.type = 'comment' AND e.guest_visible = 1 ORDER BY e.id DESC LIMIT 1) AS last_at FROM tickets t
    JOIN categories c ON c.id = t.category_id JOIN departments d ON d.id = t.dept_id
    LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users r ON r.id = t.requester_id LEFT JOIN stays s ON s.id = t.stay_id`;

  function view(me, t) {
    const n = now(), used = usedMs(t, n);
    const v = {
      id: t.id, code: code(t), kind: t.kind, title: t.title, details: t.details, location: t.location, category: t.category, icon: t.icon, messages: t.messages, last_from: t.last_from, last_message: t.last_message, last_at: t.last_at,
      dept: t.dept, status: t.status, entry_ok: t.entry_ok == null ? null : !!t.entry_ok, created_at: t.created_at, resolved_at: t.resolved_at, closed_at: t.closed_at, rating: t.rating,
      due_at: t.clock_since == null ? null : t.clock_since + t.resolve_ms - t.used_ms, breached: used > t.resolve_ms,
    };
    if (me.kind === 'guest') return v;
    return {
      actions: allowed(me, t),
      ...v, priority: t.priority, category_id: t.category_id, dept_id: t.dept_id, assignee_id: t.assignee_id, assignee: t.assignee, requester: t.requester, requester_id: t.requester_id, stay_id: t.stay_id,
      guest_name: t.guest_name, vip: !!t.vip, hold_reason: t.hold_reason, escalated: !!t.escalated, reopened: t.reopened,
      responded_at: t.responded_at, respond_due: t.created_at + t.respond_ms, respond_ms: t.respond_ms,
      respond_breached: (t.responded_at ?? n) > t.created_at + t.respond_ms,
      resolve_ms: t.resolve_ms, used_ms: used, running: t.clock_since != null, held_ms: t.held_ms + (t.held_since ? n - t.held_since : 0),
    };
  }
  async function load(me, id) {
    const t = await get(`${SELECT} WHERE t.id = ?`, Number(id) || 0);
    if (!t || !canSee(me, t)) fail(404, 'Ticket not found.');
    return t;
  }
  async function detail(me, id) {
    const t = await load(me, id);
    let events = await all('SELECT id, at, actor, actor_kind, type, text, guest_visible, photo IS NOT NULL AS has_photo FROM events WHERE ticket_id = ? ORDER BY id', t.id);
    events = events.map(({ id, has_photo, ...e }) => ({ ...e, photo: has_photo ? id : null }));
    if (me.kind === 'guest') events = events.filter((e) => e.guest_visible).map((e) => ({ at: e.at, type: e.type, text: e.text, photo: e.photo, actor: e.actor_kind === 'guest' ? 'You' : 'Hotel' }));
    else events = events.filter((e) => e.type !== 'guest_only'); // staff see the fuller version of the same event
    return { ...view(me, t), actions: allowed(me, t), events };
  }
  async function photo(me, id) {
    const e = await get('SELECT ticket_id, guest_visible, photo FROM events WHERE id = ? AND photo IS NOT NULL', Number(id) || 0);
    if (!e || (me.kind === 'guest' && !e.guest_visible)) fail(404, 'Photo not found.');
    await load(me, e.ticket_id); // refuses if this person may not see the ticket
    return e.photo;
  }
  // Which tickets this person may see, as SQL.
  function scope(me) {
    const where = [], args = [];
    const add = (sql, ...a) => { where.push(sql); args.push(...a); };
    if (me.kind === 'guest') add("t.kind = 'guest' AND t.stay_id = ?", me.stay_id);
    else if (me.role === 'gre') add("(t.kind = 'guest' OR t.dept_id = ? OR t.requester_id = ?)", me.dept_id, me.id);
    else if (me.role !== 'grm') add('(t.dept_id = ? OR t.requester_id = ?)', me.dept_id, me.id);
    return { where, args, add };
  }
  // For the board: what was finished since `since` (the viewer's midnight), and how fast tickets were accepted this week.
  async function summary(me, { since } = {}) {
    const from = Number(since) || now() - 86400e3, query = (sql, a) => { const s = scope(me); s.add(sql, a); return { where: s.where.join(' AND '), args: s.args }; };
    const done = query("t.status IN ('resolved','closed') AND t.resolved_at >= ?", from), seen = query('t.responded_at >= ?', now() - 7 * 86400e3);
    return {
      done: (await all(`${SELECT} WHERE ${done.where} ORDER BY t.resolved_at DESC LIMIT 100`, ...done.args)).map((t) => view(me, t)),
      responses: (await all(`SELECT t.kind, t.responded_at - t.created_at AS ms FROM tickets t WHERE ${seen.where}`, ...seen.args)).map((r) => [r.kind, Number(r.ms)]),
    };
  }
  async function list(me, { view: tab = 'open', q } = {}) {
    const { where, args, add } = scope(me);
    if (me.kind !== 'guest') {
      if (tab === 'closed') add("t.status IN ('closed','cancelled')");
      else add("t.status NOT IN ('closed','cancelled')");
      if (q) {
        const m = /^(?:vr|int)-(\d+)$/i.exec(q.trim());
        if (m) add('t.id = ?', Number(m[1]) - 1000);
        else { const like = `%${q.trim().replace(/[!%_]/g, '!$&')}%`; add("(t.title LIKE ? ESCAPE '!' OR t.location LIKE ? ESCAPE '!' OR s.guest_name LIKE ? ESCAPE '!')", like, like, like); }
      }
    }
    const rows = (await all(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT 500`, ...args)).map((t) => view(me, t));
    if (me.kind === 'staff' && tab !== 'closed')
      rows.sort((a, b) => (b.running - a.running) || (a.resolve_ms - a.used_ms) - (b.resolve_ms - b.used_ms));
    return rows;
  }
  async function meta(me) {
    const cats = await all('SELECT c.id, c.name, c.audience, c.dept_id, d.name AS dept, c.respond_min, c.resolve_min, c.icon, c.choices FROM categories c JOIN departments d ON d.id = c.dept_id WHERE c.active = 1 ORDER BY c.dept_id, c.id');
    if (me.kind === 'guest') return { categories: cats.filter((c) => c.audience !== 'internal').sort((a, b) => (a.dept === 'Guest Relations') - (b.dept === 'Guest Relations')).map(({ id, name, dept_id, resolve_min, icon, choices }) => ({ id, name, dept_id, resolve_min, icon, choices })) };
    return {
      categories: cats, departments: await all('SELECT * FROM departments ORDER BY id'), hold_reasons: HOLD_REASONS, priorities: Object.keys(PRIORITY_FACTOR),
      staff: await all('SELECT id, name, role, dept_id FROM users WHERE active = 1 ORDER BY name'),
    };
  }

  // ---- Writing -------------------------------------------------------------
  const tat = (cat, priority) => ({ respond_ms: Math.round(cat.respond_min * MIN * PRIORITY_FACTOR[priority]), resolve_ms: Math.round(cat.resolve_min * MIN * PRIORITY_FACTOR[priority]) });
  const category = async (id, kind) => {
    const c = await get('SELECT * FROM categories WHERE id = ? AND active = 1', Number(id) || 0);
    if (!c || (c.audience !== 'both' && c.audience !== kind)) fail(400, 'Choose what this is about.');
    return c;
  };
  async function create(me, b) {
    const kind = me.kind === 'guest' ? 'guest' : b.kind;
    if (!['guest', 'internal'].includes(kind)) fail(400, 'Choose guest or internal.');
    if (me.kind === 'staff' && kind === 'guest') need(me, 'gre', 'grm');
    const cat = await category(b.category_id, kind);
    let stay = null, location;
    if (kind === 'guest') {
      stay = await get('SELECT * FROM stays WHERE id = ? AND checked_out_at IS NULL', me.kind === 'guest' ? me.stay_id : Number(b.stay_id) || 0) ?? fail(400, 'Choose a guest who is checked in.');
      location = `Apt ${stay.room}`;
    } else location = text(b.location, 'Location', 80);
    let priority = (me.kind === 'staff' && b.priority) || (stay?.vip ? 'high' : 'normal');
    if (me.kind === 'guest' && b.urgency != null) {
      if (!Object.hasOwn(URGENCY, b.urgency)) fail(400, 'Choose how urgent this is.');
      priority = stay.vip && b.urgency === 'soon' ? 'high' : stay.vip && b.urgency === 'routine' ? 'normal' : URGENCY[b.urgency];
    }
    if (!Object.hasOwn(PRIORITY_FACTOR, priority)) fail(400, 'Choose a priority.');
    const { respond_ms, resolve_ms } = tat(cat, priority), n = now();
    const title = text(b.title, 'Summary', 120, me.kind === 'staff') || cat.name;
    const id = (await run(`INSERT INTO tickets (kind, title, details, location, category_id, dept_id, priority, status, stay_id, requester_id, created_at, respond_ms, resolve_ms, clock_since, entry_ok)
      VALUES (?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?)`, kind, title, text(b.details, 'Details', 2000, false), location, cat.id, cat.dept_id, priority,
      stay?.id ?? null, me.kind === 'staff' ? me.id : null, n, respond_ms, resolve_ms, n, typeof b.entry_ok === 'boolean' ? Number(b.entry_ok) : null)).id;
    const t = await get('SELECT * FROM tickets WHERE id = ?', id);
    await log(t, me, 'created', me.kind === 'guest' ? 'Request received' : kind === 'guest' ? 'Request logged for the guest' : 'Ticket created', true, photoOf(b.photo));
    if (b.assignee_id) {
      if (!allowed(me, t).includes('assign')) fail(403, 'Your role does not allow this.');
      await assign(t, me, b.assignee_id);
    }
    await notify(t, ['dept', 'desk'], `new: ${title}, ${location}`, me);
    return await detail(me, id);
  }

  async function assign(t, me, userId) {
    const u = await get('SELECT * FROM users WHERE id = ? AND active = 1', Number(userId) || 0);
    if (!u || u.dept_id !== t.dept_id) fail(400, "Choose someone from the ticket's department.");
    await patch(t, { assignee_id: u.id });
    await log(t, me, 'assign', `Assigned to ${u.name}`); await notify(t, ['assignee'], `was assigned to you: ${t.title}, ${t.location}`, me);
  }
  const stopClock = (t) => ({ used_ms: usedMs(t, now()), clock_since: null });
  const endHold = (t) => t.held_since ? { held_ms: t.held_ms + now() - t.held_since, held_since: null, hold_reason: null } : {};
  const respond = (t) => t.responded_at ? {} : { responded_at: now() };

  async function act(me, id, b) {
    await get(`SELECT id FROM tickets WHERE id = ?${q.lock}`, Number(id) || 0); // two people can't change one ticket at the same moment
    const t = await load(me, id), n = now(), a = b.action;
    if (!allowed(me, t).includes(a)) fail(409, `This can't be done while the ticket is ${t.status.replace('_', ' ')}, or your role doesn't allow it. Refresh to see its current state.`);
    const note = text(b.note, 'Note', 2000, ['comment', 'resolve', 'reopen', 'cancel', 'escalate'].includes(a) && me.kind === 'staff' && !(a === 'comment' && b.photo) || (a === 'comment' && !b.photo));
    const photo = a === 'comment' ? photoOf(b.photo) : null;
    const suffix = note ? `: ${note}` : '';
    const mineIfInDept = !t.assignee_id && inDept(me, t) ? { assignee_id: me.id } : {};
    switch (a) {
      case 'acknowledge':
        await patch(t, { status: 'acknowledged', ...respond(t), ...mineIfInDept });
        await log(t, me, a, 'Accepted', true); break;
      case 'start':
        await patch(t, { status: 'in_progress', ...respond(t), ...mineIfInDept });
        await log(t, me, a, 'Started work', true); break;
      case 'hold': {
        if (!HOLD_REASONS.includes(b.reason)) fail(400, 'Choose a reason for the hold.');
        await patch(t, { status: 'on_hold', ...stopClock(t), held_since: n, hold_reason: b.reason });
        await log(t, me, 'guest_only', 'Paused', true); await log(t, me, a, `On hold: ${b.reason}${note ? `. ${note}` : ''}`);
        await notify(t, ['desk', 'requester'], `is on hold: ${b.reason}`, me); break;
      }
      case 'resume':
        await patch(t, { status: 'in_progress', ...endHold(t), clock_since: n });
        await log(t, me, a, 'Continued work', true); break;
      case 'resolve':
        await patch(t, { status: 'resolved', ...stopClock(t), resolved_at: n });
        await log(t, me, 'guest_only', 'Marked as done', true); await log(t, me, a, `Done: ${note}`);
        await notify(t, ['desk', 'requester'], 'is done. Please confirm', me); break;
      case 'close': {
        const rating = me.kind === 'guest' && b.rating != null ? whole(b.rating, 'Rating', 1, 5) : t.rating;
        await patch(t, { status: 'closed', closed_at: n, rating });
        await log(t, me, a, `Confirmed and closed${me.kind === 'guest' && rating ? `, rated ${rating} of 5` : ''}`, true);
        if (note) await log(t, me, 'comment', note, me.kind === 'guest');
        if (me.kind === 'guest' && rating && rating <= 2) await notify(t, ['grm', 'desk'], `was rated ${rating} of 5 by the guest`); break;
      }
      case 'reopen':
        // The clock carries on from the time already used, so reopening can't reset a TAT.
        await patch(t, { status: 'open', clock_since: n, resolved_at: null, closed_at: null, rating: null, reopened: t.reopened + 1 });
        if (me.kind === 'staff') await log(t, me, 'guest_only', 'Reopened', true); await log(t, me, a, `Reopened${suffix}`, me.kind === 'guest');
        await notify(t, ['assignee', 'hod', 'desk', 'grm'], `was reopened${suffix}`, me); break;
      case 'cancel':
        await patch(t, { status: 'cancelled', ...stopClock(t), ...endHold(t), closed_at: n });
        if (me.kind === 'staff') await log(t, me, 'guest_only', 'Cancelled', true); await log(t, me, a, `Cancelled${suffix}`, me.kind === 'guest');
        await notify(t, ['assignee', 'requester'], 'was cancelled', me); break;
      case 'assign':
        if (b.user_id) await assign(t, me, b.user_id);
        else { await patch(t, { assignee_id: null }); await log(t, me, a, 'Unassigned'); }
        break;
      case 'priority': {
        if (!Object.hasOwn(PRIORITY_FACTOR, b.priority)) fail(400, 'Choose a priority.');
        await patch(t, { priority: b.priority, ...tat(await get('SELECT * FROM categories WHERE id = ?', t.category_id), b.priority) });
        await log(t, me, a, `Priority set to ${b.priority}${suffix}`); await rebase(t); break;
      }
      case 'reroute': {
        const c = await category(b.category_id, t.kind), moved = c.dept_id !== t.dept_id;
        await patch(t, { category_id: c.id, dept_id: c.dept_id, ...tat(c, t.priority), ...(moved ? { assignee_id: null } : {}) });
        await log(t, me, a, `Moved to ${c.name}${suffix}`); await rebase(t);
        if (moved) await notify(t, ['dept'], `was moved to your department: ${t.title}, ${t.location}`, me); break;
      }
      case 'escalate':
        await patch(t, { escalated: 1 });
        await log(t, me, a, `Escalated to GRM${suffix}`); await notify(t, ['grm', 'hod'], `was escalated${suffix}`, me); break;
      case 'comment': {
        const shared = me.kind === 'guest' || (t.kind === 'guest' && b.to_guest === true);
        await log(t, me, 'comment', note, shared, photo);
        await notify(t, ['assignee', 'requester', ...(me.kind === 'guest' ? ['desk', 'grm'] : [])], me.kind === 'guest' ? 'has a new message from the guest' : 'has a new note', me);
      }
    }
    return { id: t.id };
  }
  // After a TAT change, forget alert levels the ticket no longer meets so they can fire again.
  async function rebase(t) {
    const share = usedMs(t, now()) / t.resolve_ms;
    await patch(t, { tat_level: Math.min(t.tat_level, ESCALATION.filter((e) => share >= e.at).length) });
  }

  // Runs on a timer. Safe to run at any frequency: each level fires once per ticket.
  async function sweep() {
    const n = now();
    for (const t of await all(`SELECT * FROM tickets WHERE status IN ${LIVE} ORDER BY id${q.lock}`)) {
      if (!t.responded_at && !t.respond_alerted && n > t.created_at + t.respond_ms) {
        await patch(t, { respond_alerted: 1 });
        await log(t, SYSTEM, 'alert', 'Nobody has accepted this in time. The head of department was alerted'); await notify(t, ['hod', 'desk'], 'has not been accepted in time');
      }
      if (t.clock_since == null) continue;
      const share = usedMs(t, n) / t.resolve_ms;
      for (let l = t.tat_level; l < ESCALATION.length && share >= ESCALATION[l].at; l++) {
        await patch(t, { tat_level: l + 1 });
        await log(t, SYSTEM, 'alert', `Ticket ${ESCALATION[l].text}. The right people were alerted`); await notify(t, ESCALATION[l].to, ESCALATION[l].text);
      }
    }
    for (const t of await all(`SELECT * FROM tickets WHERE status = 'resolved' AND resolved_at <= ? ORDER BY id${q.lock}`, n - AUTO_CLOSE_MS)) {
      await patch(t, { status: 'closed', closed_at: n }); await log(t, SYSTEM, 'close', 'Closed automatically after 24 hours', true);
    }
  }

  // ---- Alerts --------------------------------------------------------------
  const alerts = async (me) => ({
    unread: (await get('SELECT count(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', me.id)).n,
    items: await all('SELECT id, ticket_id, at, text, is_read FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', me.id),
  });
  const readAlerts = async (me) => { await run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', me.id); return {}; };

  // ---- Reports -------------------------------------------------------------
  async function report(me, { days = 7, kind } = {}) {
    need(me, 'grm', 'gre', 'hod');
    days = whole(Number(days), 'Days', 1, 366);
    if (me.role === 'gre') kind = 'guest';
    const n = now(), args = [n - days * 86400e3];
    let sql = `${SELECT} WHERE t.created_at >= ? AND t.status != 'cancelled'`;
    if (['guest', 'internal'].includes(kind)) { sql += ' AND t.kind = ?'; args.push(kind); }
    if (me.role === 'hod') { sql += ' AND t.dept_id = ?'; args.push(me.dept_id); }
    const rows = await all(sql, ...args);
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
  async function reportCsv(me, opts) {
    const iso = (x) => x ? new Date(x).toISOString() : '', min = (x) => (x / MIN).toFixed(1);
    // A leading = + - @ would run as a formula in Excel, so it is quoted out.
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replaceAll('"', '""')}"`; };
    const head = ['Ticket', 'Type', 'Summary', 'Location', 'Guest', 'Department', 'Category', 'Priority', 'Status', 'Assignee', 'Created (UTC)', 'Acknowledged (UTC)', 'Resolved (UTC)', 'Response TAT (min)', 'Response met', 'Resolution TAT (min)', 'Time used (min)', 'On hold (min)', 'TAT breached', 'Reopened', 'Rating'];
    const body = (await report(me, opts)).rows.map((t) => [t.code, t.kind, t.title, t.location, t.guest_name, t.dept, t.category, t.priority, t.status, t.assignee, iso(t.created_at), iso(t.responded_at), iso(t.resolved_at), min(t.respond_ms), t.respond_breached ? 'No' : t.responded_at ? 'Yes' : 'Pending', min(t.resolve_ms), min(t.used_ms), min(t.held_ms), t.breached ? 'Yes' : 'No', t.reopened, t.rating]);
    return '\uFEFF' + [head, ...body].map((r) => r.map(cell).join(',')).join('\r\n');
  }

  // The database has the last word on duplicates, even when two people press the button together.
  const unique = async (work, message) => { try { return await work; } catch (e) { if (e.code === 'ER_DUP_ENTRY' || /UNIQUE constraint/.test(e.message)) fail(409, message); throw e; } };

  // ---- Stays, team and TAT policy ------------------------------------------
  const newPin = () => String(randomInt(0, 1e6)).padStart(6, '0');
  const newCard = () => randomBytes(18).toString('base64url');
  const stays = async (me) => { need(me, 'gre', 'grm'); return (await all(`SELECT s.id, s.room, s.guest_name, s.vip, s.phone, s.checked_in_at, (SELECT count(*) FROM tickets t WHERE t.stay_id = s.id AND t.status IN ${LIVE}) AS open_tickets FROM stays s WHERE checked_out_at IS NULL`)).sort((a, b) => a.room.localeCompare(b.room, 'en', { numeric: true })); };
  async function checkIn(me, b) {
    need(me, 'gre', 'grm');
    const room = text(b.room, 'Apartment number', 20).toUpperCase(), name = text(b.guest_name, 'Guest name', 100), pin = newPin(), qr = newCard();
    const phone = text(b.phone, 'Mobile number', 30, false) ? phoneKey(b.phone) ?? fail(400, 'Enter a full mobile number, or leave it empty.') : null;
    if (await get('SELECT 1 FROM stays WHERE room = ? AND checked_out_at IS NULL', room)) fail(409, `Apt ${room} is occupied. Check out the current guest first.`);
    const id = (await unique(run('INSERT INTO stays (room, guest_name, vip, pin, checked_in_at, phone, qr) VALUES (?,?,?,?,?,?,?)', room, name, b.vip ? 1 : 0, hashSecret(pin), now(), phone, qr), `Apt ${room} is occupied. Check out the current guest first.`)).id;
    return { id, room, pin, guest_name: name, qr };
  }
  async function stayAction(me, id, b) {
    need(me, 'gre', 'grm');
    const s = await get('SELECT * FROM stays WHERE id = ? AND checked_out_at IS NULL', Number(id) || 0) ?? fail(404, 'This guest is no longer checked in.');
    // Show the saved QR card again, without changing the PIN.
    if (b.action === 'card') {
      const qr = s.qr ?? newCard(); if (!s.qr) await run('UPDATE stays SET qr = ? WHERE id = ?', qr, s.id);
      return { room: s.room, guest_name: s.guest_name, qr };
    }
    if (b.action !== 'pin' && b.action !== 'checkout') fail(400, 'Unknown action.');
    await run("DELETE FROM sessions WHERE kind = 'guest' AND subject_id = ?", s.id);
    await run('DELETE FROM login_codes WHERE stay_id = ?', s.id);
    if (b.action === 'checkout') { await run('UPDATE stays SET checked_out_at = ? WHERE id = ?', now(), s.id); return {}; }
    const pin = newPin(), qr = newCard(); // a lost card: both the old PIN and the old code stop working
    await run('UPDATE stays SET pin = ?, qr = ? WHERE id = ?', hashSecret(pin), qr, s.id);
    return { room: s.room, pin, qr, guest_name: s.guest_name };
  }
  const users = async (me) => { need(me, 'grm'); return await all('SELECT u.id, u.name, u.email, u.role, u.active, d.name AS dept FROM users u JOIN departments d ON d.id = u.dept_id ORDER BY u.active DESC, d.id, u.name'); };
  const password = (v) => { v = text(v, 'Password', 200); return v.length >= 8 ? hashSecret(v) : fail(400, 'Use a password of at least 8 characters.'); };
  async function insertUser(b) {
    const email = text(b.email, 'Email', 200).toLowerCase();
    if (!/^\S+@\S+$/.test(email)) fail(400, 'Enter a valid email.');
    if (!ROLES.includes(b.role)) fail(400, 'Choose a role.');
    // GRE and GRM always sit in Guest Relations.
    const dept = ['gre', 'grm'].includes(b.role) ? await get("SELECT id FROM departments ORDER BY id LIMIT 1") : await get('SELECT id FROM departments WHERE id = ?', Number(b.dept_id) || 0);
    if (!dept) fail(400, 'Choose a department.');
    if (await get('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'Someone already uses this email.');
    return { id: (await unique(run('INSERT INTO users (name, email, password, role, dept_id) VALUES (?,?,?,?,?)', text(b.name, 'Name', 100), email, password(b.password), b.role, dept.id), 'Someone already uses this email.')).id };
  }
  const addUser = async (me, b) => { need(me, 'grm'); return await insertUser(b); };
  async function userAction(me, id, b) {
    need(me, 'grm');
    const u = await get('SELECT * FROM users WHERE id = ?', Number(id) || 0) ?? fail(404, 'Person not found.');
    if (b.action === 'password') await run('UPDATE users SET password = ? WHERE id = ?', password(b.password), u.id);
    else if (b.action === 'activate') await run('UPDATE users SET active = 1 WHERE id = ?', u.id);
    else if (b.action === 'deactivate') {
      if (u.id === me.id) fail(400, "You can't deactivate your own account.");
      await run('UPDATE users SET active = 0 WHERE id = ?', u.id);
      await run(`UPDATE tickets SET assignee_id = NULL WHERE assignee_id = ? AND status IN ${LIVE}`, u.id); // back to the unassigned queue
    } else fail(400, 'Unknown action.');
    if (b.action !== 'activate') await run("DELETE FROM sessions WHERE kind = 'staff' AND subject_id = ?", u.id);
    return {};
  }
  async function saveCategory(me, id, b) {
    need(me, 'grm');
    const name = text(b.name, 'Name', 40), a = whole(b.respond_min, 'Accept within', 1, 10080), z = whole(b.resolve_min, 'Finish within', 1, 43200);
    if (a > z) fail(400, 'The time to accept must not be longer than the time to finish.');
    if (!['guest', 'internal', 'both'].includes(b.audience)) fail(400, 'Choose who can ask for this.');
    const dept = await get('SELECT id FROM departments WHERE id = ?', Number(b.dept_id) || 0) ?? fail(400, 'Choose a department.');
    const choices = text(b.choices, 'Quick choices', 400, false).split(/[|\n]/).map((x) => x.trim()).filter(Boolean).join('|');
    if (!id) return { id: (await run('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min, choices) VALUES (?,?,?,?,?,?)', name, dept.id, b.audience, a, z, choices)).id };
    if (!(await run('UPDATE categories SET name = ?, dept_id = ?, audience = ?, respond_min = ?, resolve_min = ?, choices = ?, active = ? WHERE id = ?', name, dept.id, b.audience, a, z, choices, b.remove === true ? 0 : 1, Number(id))).changes) fail(404, 'Request type not found.');
    return {};
  }

  async function changePassword(me, b, token) {
    const u = await get('SELECT password FROM users WHERE id = ?', me.id);
    if (!checkSecret(text(b.current, 'Current password', 200), u.password)) fail(400, 'The current password is not right.');
    await run('UPDATE users SET password = ? WHERE id = ?', password(b.password), me.id);
    await run("DELETE FROM sessions WHERE kind = 'staff' AND subject_id = ? AND token_hash != ?", me.id, sha(token)); // other devices have to sign in again
    return {};
  }
  async function settings() { return { hotel: (await get("SELECT value FROM settings WHERE name = 'hotel'"))?.value ?? 'Hotel' }; }
  async function saveSettings(me, b) {
    need(me, 'grm'); const hotel = text(b.hotel, 'Hotel name', 60);
    await run("DELETE FROM settings WHERE name = 'hotel'"); await run("INSERT INTO settings (name, value) VALUES ('hotel', ?)", hotel);
    return {};
  }
  async function hasUsers() { return !!await get('SELECT 1 AS yes FROM users LIMIT 1'); }

  return { guestRegister, staffRegister, joinCode, newJoinCode, departments, staffLogin, guestLogin, guestCode, whoami, logout, list, summary, detail, photo, create, act, meta, sweep, alerts, readAlerts, report, reportCsv, stays, checkIn, stayAction, users, addUser, insertUser, userAction, changePassword, saveCategory, settings, saveSettings, hasUsers };
}
