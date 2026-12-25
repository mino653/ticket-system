// Text always goes in through textContent, so nothing a guest types can run as HTML.
const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'width') el.style.width = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x != null && x !== false));
  return el;
};
const $ = (s) => document.querySelector(s);
const app = $('#app'), dialog = $('#dialog');
let me, meta, skew = 0, timer, demo;
const S = { page: 'tickets', tab: 'active', kind: '', dept: '', q: '', open: null, days: 7, rkind: '' };

async function api(path, body) {
  let res;
  try { res = await fetch(`/api/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const data = await res.json();
  if (res.status === 401 && me) { me = null; clearInterval(timer); dialog.close(); login('Your session has ended. Please sign in again.'); }
  if (!res.ok) throw new Error(data.error);
  return data;
}
const toast = (msg) => { const t = $('#toast'); t.textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => { t.textContent = ''; }, 4000); };
const attempt = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message); } };

// ---- Formatting
const now = () => Date.now() + skew;
const dur = (ms) => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} days`; };
const clock = (t) => { const d = new Date(t), same = d.toDateString() === new Date(now()).toDateString(); return d.toLocaleString([], { ...(same ? {} : { day: 'numeric', month: 'short' }), hour: 'numeric', minute: '2-digit' }); };
const pct = (x) => x == null ? 'n/a' : `${Math.round(x * 100)}%`;
const STATUS = { open: 'New', acknowledged: 'Acknowledged', in_progress: 'In progress', on_hold: 'On hold', resolved: 'Resolved', closed: 'Closed', cancelled: 'Cancelled' };
const ROLE = { grm: 'GRM', gre: 'GRE', hod: 'Head of department', staff: 'Staff' };
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---- Forms
const field = (f) => {
  const common = { name: f.name, required: f.required, value: f.value ?? '' };
  if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name: f.name }), f.label);
  const control = f.type === 'select'
    ? h('select', { name: f.name, required: f.required }, f.options.map((o) => o.group ? h('optgroup', { label: o.group }, o.items.map(([v, l]) => h('option', { value: v }, l))) : h('option', { value: o[0] }, o[1])))
    : f.type === 'textarea' ? h('textarea', { ...common, maxlength: 2000 }) : h('input', { ...common, type: f.type ?? 'text', maxlength: f.max, autocomplete: f.auto ?? 'off', inputmode: f.mode, class: f.class, placeholder: f.placeholder });
  if (f.type === 'select' && f.value != null) control.value = f.value;
  return h('label', {}, f.label, control, f.hint && h('span', { class: 'small muted' }, f.hint));
};
function form(fields, submit, onsubmit, cancel) {
  const err = h('p', { class: 'error', role: 'alert' }), btn = h('button', { class: 'primary' }, submit);
  return h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    const data = Object.fromEntries(new FormData(e.target));
    for (const f of fields) if (f.type === 'checkbox') data[f.name] = e.target.elements[f.name].checked;
    try { await onsubmit(data); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, fields.map(field), err, h('div', { class: 'row' }, btn, cancel && h('button', { type: 'button', onclick: cancel }, 'Go back')));
}
function modal(title, ...content) { dialog.setAttribute('aria-label', title); dialog.replaceChildren(h('div', { class: 'stack' }, h('h2', {}, title), ...content)); if (!dialog.open) dialog.showModal(); }
const ask = (title, fields, submit, fn, intro) => modal(title, intro && h('p', { class: 'muted' }, intro), form(fields, submit, async (d) => { await fn(d); }, () => dialog.close()));
const catOptions = (kind) => Object.entries(Object.groupBy(meta.categories.filter((c) => c.audience === 'both' || c.audience === kind), (c) => c.dept)).map(([group, cs]) => ({ group, items: cs.map((c) => [c.id, c.name]) }));

// ---- Sign-in
function login(message, staff = location.hash === '#staff') {
  const enter = (path) => async (d) => { await api(path, d); await boot(); };
  const room = new URLSearchParams(location.search).get('room') ?? '';
  app.replaceChildren(h('div', { class: 'login' },
    h('h1', {}, staff ? 'Staff sign-in' : 'How can we help?'),
    message ? h('p', { role: 'status' }, message) : !staff && h('p', { class: 'muted' }, 'Sign in with your room number and the PIN from your key card folder.'),
    h('div', { class: 'card' }, staff
      ? form([{ name: 'email', label: 'Email', type: 'email', required: true, auto: 'username' }, { name: 'password', label: 'Password', type: 'password', required: true, auto: 'current-password' }], 'Sign in', enter('login'))
      : form([{ name: 'room', label: 'Room number', required: true, value: room }, { name: 'pin', label: 'PIN', required: true, mode: 'numeric', max: 6, class: 'pin' }], 'Continue', enter('guest-login'))),
    h('button', { class: 'link', onclick: () => { history.replaceState(null, '', staff ? location.pathname : '#staff'); login(null, !staff); } }, staff ? "I'm a guest" : 'Staff sign-in'),
    demo && h('div', { class: 'card stack' }, h('h3', {}, 'Demo accounts'), demo.note && h('p', { class: 'small muted' }, demo.note), demo.home && h('a', { href: demo.home, class: 'small' }, 'Back to the home page'), h('div', { class: 'row' },
      h('button', { onclick: attempt(() => enter('guest-login')(demo.guest)) }, demo.guest.label),
      demo.staff.map((a) => h('button', { onclick: attempt(() => enter('login')(a)) }, a.label))))));
}
const signOut = attempt(async () => { await api('logout', {}); me = null; clearInterval(timer); S.open = null; S.page = 'tickets'; await boot(); });

async function boot() {
  const r = await api('me'); skew = r.now - Date.now(); if (r.demo) demo = r.demo;
  clearInterval(timer); me = r.me;
  if (!me) return login();
  meta = await api('meta');
  if (me.kind === 'guest') { await guestHome(); timer = setInterval(() => !document.hidden && loadRequests().catch(() => {}), 15e3); }
  else { frame(); await go('tickets'); timer = setInterval(() => !document.hidden && refresh(true).catch(() => {}), 15e3); }
}

// ---- Guest
let requests;
async function guestHome() {
  requests = h('div', { class: 'stack' });
  app.replaceChildren(h('div', { class: 'guest' },
    h('header', { class: 'row between' }, h('div', {}, h('p', { class: 'muted' }, `Room ${me.room}`), h('h1', {}, `Welcome, ${me.name}`)), h('button', { class: 'link', onclick: signOut }, 'Sign out')),
    h('section', { class: 'stack' }, h('h2', {}, 'What do you need?'), h('div', { class: 'choices' }, meta.categories.map((c) => h('button', { onclick: () => guestNew(c) }, c.name)))),
    h('section', { class: 'stack' }, h('h2', {}, 'Your requests'), requests)));
  await loadRequests();
}
const guestNew = (c) => ask(c.name, [{ name: 'details', label: 'Anything we should know? (optional)', type: 'textarea' }], 'Send request', async (d) => { await api('tickets', { ...d, category_id: c.id }); dialog.close(); toast('Request sent.'); await loadRequests(); }, `We usually finish this within ${dur(c.resolve_min * 60e3)}.`);
async function loadRequests() {
  const list = await api('tickets');
  const past = list.filter((t) => ['closed', 'cancelled'].includes(t.status)), current = list.filter((t) => !past.includes(t)), open = requests.querySelector('details')?.open;
  requests.replaceChildren(...(list.length ? [...current.map(guestCard), !current.length && h('p', { class: 'muted' }, 'Nothing open right now.'), past.length > 0 && h('details', { open }, h('summary', {}, `Past requests (${past.length})`), h('div', { class: 'stack' }, past.map(guestCard)))].filter(Boolean) : [h('p', { class: 'muted' }, 'Nothing yet. Choose what you need above and you can follow it here.')]));
}
function guestCard(t) {
  const step = { open: 1, acknowledged: 1, in_progress: 2, on_hold: 2, resolved: 3, closed: 3 }[t.status], live = ['open', 'acknowledged', 'in_progress'].includes(t.status);
  const act = (body, msg) => attempt(async () => { await api(`tickets/${t.id}`, body); dialog.close(); toast(msg); await loadRequests(); });
  return h('article', { class: 'card request' },
    h('div', { class: 'row between' }, h('h3', {}, t.title), h('span', { class: 'small muted' }, `${t.code}, ${clock(t.created_at)}`)),
    t.details && h('p', { class: 'pre muted' }, t.details),
    step ? h('div', { class: 'steps' }, ['Received', 'In progress', 'Done'].map((s, i) => h('span', { class: i < step && 'on' }, s))) : h('p', { class: 'muted' }, 'Cancelled'),
    live && h('p', {}, t.breached ? 'This is taking longer than it should. Our guest relations team has been alerted.' : `Expected by ${clock(t.due_at)}`),
    t.status === 'on_hold' && h('p', {}, 'Paused for now. Open the updates or send us a message if you want us to continue.'),
    t.status === 'resolved' && h('div', { class: 'stack' }, h('p', {}, 'Is this sorted? Rate it to confirm.'),
      h('div', { class: 'row stars', role: 'group', 'aria-label': 'Rating from 1, poor, to 5, excellent' }, [1, 2, 3, 4, 5].map((n) => h('button', { 'aria-label': `${n} out of 5`, onclick: act({ action: 'close', rating: n }, 'Thank you for your feedback.') }, n))),
      h('div', { class: 'row between small muted' }, h('span', {}, '1 is poor, 5 is excellent'), h('button', { class: 'link', onclick: () => ask('What is still wrong?', [{ name: 'note', label: 'Tell us briefly', type: 'textarea', required: true }], 'Reopen request', async (d) => { await api(`tickets/${t.id}`, { action: 'reopen', ...d }); dialog.close(); await loadRequests(); }) }, "It's not sorted"))),
    t.rating && h('p', { class: 'muted small' }, `You rated this ${t.rating} out of 5.`),
    h('div', { class: 'row' }, h('button', { onclick: attempt(() => guestDetail(t.id)) }, 'Updates and messages'),
      t.status === 'open' && h('button', { class: 'danger', onclick: () => modal('Cancel this request?', h('p', {}, t.title), h('div', { class: 'row' }, h('button', { class: 'danger', onclick: act({ action: 'cancel' }, 'Request cancelled.') }, 'Cancel request'), h('button', { onclick: () => dialog.close() }, 'Keep it'))) }, 'Cancel')));
}
async function guestDetail(id) {
  const t = await api(`tickets/${id}`);
  modal(t.title, h('ul', { class: 'log' }, t.events.map((e) => h('li', {}, h('div', { class: 'small muted' }, `${e.actor}, ${clock(e.at)}`), h('div', { class: 'pre' }, e.text)))),
    t.actions.includes('comment') && form([{ name: 'note', label: 'Message to the hotel', type: 'textarea', required: true }], 'Send message', async (d) => { await api(`tickets/${id}`, { action: 'comment', ...d }); await guestDetail(id); }),
    h('button', { onclick: () => dialog.close() }, 'Close'));
}

// ---- Staff frame
const PAGES = { tickets: ['Tickets', ['grm', 'gre', 'hod', 'staff']], stays: ['Guests', ['grm', 'gre']], report: ['TAT report', ['grm', 'gre', 'hod']], policy: ['TAT targets', ['grm']], team: ['Team', ['grm']], alerts: ['Alerts', ['grm', 'gre', 'hod', 'staff']] };
let main, badge;
function frame() {
  main = h('main'); badge = h('span', { class: 'badge', hidden: true });
  app.replaceChildren(h('div', { class: 'frame' }, h('nav', { class: 'rail', 'aria-label': 'Main' },
    h('div', { class: 'who' }, h('div', {}, me.name), h('span', { class: 'small' }, `${ROLE[me.role]}, ${me.dept}`)),
    Object.entries(PAGES).filter(([, p]) => p[1].includes(me.role)).map(([k, p]) => h('button', { 'data-page': k, onclick: attempt(() => { S.open = null; return go(k); }) }, p[0], k === 'alerts' && badge)),
    h('button', { class: 'end', onclick: signOut }, 'Sign out')), main));
}
async function go(page) {
  S.page = page;
  document.querySelectorAll('.rail [data-page]').forEach((b) => b.dataset.page === page ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  await ({ tickets: deskPage, stays: staysPage, report: reportPage, policy: policyPage, team: teamPage, alerts: alertsPage })[page]();
  await refreshBadge();
}
async function refreshBadge() { const { unread } = await api('alerts'); badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : unread; }
async function refresh(quiet) {
  await refreshBadge();
  if (S.page !== 'tickets') return;
  await loadQueue();
  // Don't redraw the open ticket under someone who is typing in it.
  const typing = quiet && [...document.querySelectorAll('.detail textarea')].some((x) => x.value || x === document.activeElement);
  if (S.open && !typing && !(quiet && dialog.open)) await loadDetail();
}

// ---- Tickets
let listEl, detailEl, desk;
const TABS = [['active', 'Active'], ['mine', 'Assigned to me'], ['unassigned', 'Unassigned'], ['breached', 'Over TAT'], ['hold', 'On hold'], ['resolved', 'To confirm'], ['closed', 'Closed'], ['raised', 'Raised by me']];
async function deskPage() {
  listEl = h('div', { class: 'list' }); detailEl = h('aside', { class: 'detail', 'aria-label': 'Ticket' });
  const reload = attempt(loadQueue); let wait;
  const tabs = h('div', { class: 'tabs' }, TABS.map(([k, l]) => h('button', { 'aria-current': S.tab === k && 'true', onclick: (e) => { S.tab = k; [...tabs.children].forEach((b) => b.removeAttribute('aria-current')); e.currentTarget.setAttribute('aria-current', 'true'); reload(); } }, l)));
  const pick = (key, label, opts) => h('select', { 'aria-label': label, onchange: (e) => { S[key] = e.target.value; reload(); }, value: S[key] }, opts.map(([v, l]) => h('option', { value: v, selected: S[key] === String(v) }, l)));
  desk = h('div', { class: 'desk' }, h('section', { class: 'queue' },
    h('div', { class: 'row between' }, h('h1', {}, 'Tickets'), h('button', { class: 'primary', onclick: () => newTicket() }, 'New ticket')), tabs,
    h('div', { class: 'filters' }, h('input', { type: 'search', placeholder: 'Room, guest, summary or number', 'aria-label': 'Search tickets', value: S.q, oninput: (e) => { S.q = e.target.value; clearTimeout(wait); wait = setTimeout(reload, 250); } }),
      pick('kind', 'Type', [['', 'All types'], ['guest', 'Guest'], ['internal', 'Internal']]), pick('dept', 'Department', [['', 'All departments'], ...meta.departments.map((d) => [d.id, d.name])])), listEl));
  main.replaceChildren(desk);
  await loadQueue(); if (S.open) await loadDetail();
}
let seq = 0;
async function loadQueue() {
  const my = ++seq, rows = await api(`tickets?${new URLSearchParams({ view: S.tab, kind: S.kind, dept: S.dept, q: S.q })}`);
  if (my !== seq) return; // a newer search has started
  listEl.replaceChildren(...(rows.length ? rows.map((t) => h('button', { class: 'ticket', 'data-id': t.id, 'aria-current': t.id === S.open && 'true', onclick: attempt(() => openTicket(t.id)) },
    h('div', { class: 'grow' }, h('strong', {}, t.title),
      h('div', { class: 'row small muted' }, h('span', { class: 'num' }, t.code), h('span', {}, t.location + (t.guest_name ? `, ${t.guest_name}` : '')), t.vip && h('span', { class: 'mark' }, 'VIP'), t.escalated && h('span', { class: 'mark bad' }, 'Escalated')),
      h('div', { class: 'small muted' }, `${t.dept}, ${t.assignee ?? 'unassigned'}`)), tatBar(t))) : [h('p', { class: 'empty' }, S.q || S.kind || S.dept ? 'No tickets match these filters.' : 'No tickets here right now.')]));
}
function tatBar(t) {
  const share = t.used_ms / t.resolve_ms, left = t.resolve_ms - t.used_ms, done = ['resolved', 'closed', 'cancelled'].includes(t.status);
  const tone = share > 1 ? 'bad' : done ? 'good' : share >= 0.75 ? 'warn' : 'good';
  const words = done ? (t.status === 'cancelled' ? 'Cancelled' : left < 0 ? `Done ${dur(-left)} late` : `Done in ${dur(t.used_ms)}`) : left < 0 ? `${dur(-left)} over` : `${dur(left)} left`;
  return h('div', { class: 'tat' }, h('div', { class: 'row between' }, h('span', {}, STATUS[t.status]), h('span', { class: `num ${tone}` }, words)), h('div', { class: `bar notch ${tone}` }, h('i', { width: `${Math.min(100, share * 100)}%` })));
}
async function openTicket(id) { S.open = id; await loadDetail(); listEl.querySelectorAll('.ticket').forEach((b) => Number(b.dataset.id) === id ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')); }
function closeDetail() { S.open = null; detailEl.remove(); desk.classList.remove('has-detail'); listEl.querySelector('[aria-current]')?.removeAttribute('aria-current'); }

const NOTE = (label, required = true) => ({ name: 'note', label, type: 'textarea', required });
const ACTIONS = {
  acknowledge: ['Acknowledge'], start: ['Start work'], resume: ['Resume work'],
  resolve: ['Resolve', () => [NOTE('What was done?')]], close: ['Confirm and close', () => [NOTE('Note (optional)', false)]],
  hold: ['Put on hold', () => [{ name: 'reason', label: 'Reason', type: 'select', options: meta.hold_reasons.map((r) => [r, r]) }, NOTE('Note (optional)', false)], 'The TAT clock stops until work resumes.'],
  assign: ['Assign', (t) => [{ name: 'user_id', label: `Person in ${t.dept}`, type: 'select', required: true, value: t.assignee_id ?? undefined, options: meta.staff.filter((u) => u.dept_id === t.dept_id).map((u) => [u.id, u.name]) }]],
  priority: ['Change priority', (t) => [{ name: 'priority', label: 'Priority', type: 'select', value: t.priority, options: meta.priorities.map((p) => [p, cap(p)]) }, NOTE('Why? (optional)', false)], 'Urgent halves the TAT, High cuts it by a quarter, Low doubles it.'],
  reroute: ['Move to another team', (t) => [{ name: 'category_id', label: 'Category', type: 'select', value: t.category_id, options: catOptions(t.kind) }, NOTE('Why? (optional)', false)], "The new category's TAT applies. Time already used still counts."],
  escalate: ['Escalate to GRM', () => [NOTE('What does the GRM need to know?')]],
  reopen: ['Reopen', () => [NOTE('What is still wrong?')], 'The TAT clock continues from the time already used.'],
  cancel: ['Cancel ticket', () => [NOTE('Why is it being cancelled?')]],
};
async function loadDetail() {
  const id = S.open, t = await api(`tickets/${id}`);
  if (S.open !== id || S.page !== 'tickets') return;
  const send = async (body) => { await api(`tickets/${t.id}`, body); dialog.close(); await refresh(); };
  const button = (a, cls) => { const [label, fields, intro] = ACTIONS[a]; return h('button', { class: cls, onclick: fields ? () => ask(label, fields(t), label, (d) => send({ action: a, ...d }), intro) : attempt(() => send({ action: a })) }, label); };
  const has = (xs) => xs.filter((a) => t.actions.includes(a));
  const next = has(['resolve', 'resume', 'close', 'start', 'acknowledge']), first = t.status === 'open' ? 'acknowledge' : next[0];
  const top = detailEl.scrollTop;
  detailEl.replaceChildren(
    h('div', { class: 'stack' }, h('div', { class: 'row between' }, h('span', { class: 'muted num' }, `${t.code}, ${t.kind} ticket`), h('button', { onclick: closeDetail }, 'Close panel')), h('h1', {}, t.title), t.details && h('p', { class: 'pre' }, t.details), tatBar(t)),
    h('div', { class: 'row' }, next.sort((a) => a === first ? -1 : 0).map((a) => button(a, a === first && 'primary')), has(['hold', 'assign', 'priority', 'reroute', 'escalate', 'reopen']).map((a) => button(a)), has(['cancel']).map((a) => button(a, 'danger'))),
    h('dl', {}, [
      ['Location', t.location], t.guest_name && ['Guest', t.guest_name + (t.vip ? ' (VIP)' : '')], ['Category', `${t.category}, ${t.dept}`], ['Assigned to', t.assignee ?? 'Nobody yet'], ['Raised by', t.requester ?? 'Guest'], ['Priority', cap(t.priority)],
      ['Response TAT', h('span', { class: t.respond_breached ? 'bad' : '' }, t.responded_at ? `${dur(t.responded_at - t.created_at)} of ${dur(t.respond_ms)}` : `${t.respond_breached ? 'Was due' : 'Due'} ${clock(t.respond_due)}`)],
      ['Resolution TAT', `${dur(t.used_ms)} of ${dur(t.resolve_ms)}${t.due_at && !t.breached ? `, due ${clock(t.due_at)}` : ''}`],
      t.hold_reason && ['On hold', t.hold_reason], t.held_ms > 0 && ['Time on hold', dur(t.held_ms)], t.reopened > 0 && ['Reopened', `${t.reopened} time${t.reopened > 1 ? 's' : ''}`], t.rating && ['Guest rating', `${t.rating} of 5`],
    ].filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    t.actions.includes('comment') && form([NOTE('Add a note'), ...(t.kind === 'guest' ? [{ name: 'to_guest', label: 'Show this to the guest', type: 'checkbox' }] : [])], 'Add note', async (d) => { await send({ action: 'comment', ...d }); }),
    h('section', { class: 'stack' }, h('h2', {}, 'History'), h('ul', { class: 'log' }, t.events.toReversed().map((e) => h('li', { class: e.type === 'comment' && e.guest_visible && 'shared' }, h('div', { class: 'small muted' }, `${e.actor}, ${clock(e.at)}${e.type === 'comment' && e.guest_visible ? (e.actor_kind === 'guest' ? ', from the guest' : ', shown to the guest') : ''}`), h('div', { class: `pre ${e.type === 'alert' ? 'bad' : ''}` }, e.text))))));
  if (!detailEl.isConnected) { desk.append(detailEl); desk.classList.add('has-detail'); detailEl.scrollTop = 0; } else detailEl.scrollTop = detailEl.dataset.id === String(t.id) ? top : 0;
  detailEl.dataset.id = t.id;
}
async function newTicket(kind = ['gre', 'grm'].includes(me.role) ? 'guest' : 'internal', stayId) {
  const canGuest = ['gre', 'grm'].includes(me.role), stays = kind === 'guest' ? await api('stays') : [];
  const fields = [
    kind === 'guest' ? { name: 'stay_id', label: 'Guest', type: 'select', required: true, value: stayId ?? '', options: [['', 'Choose a guest'], ...stays.map((s) => [s.id, `${s.room}, ${s.guest_name}${s.vip ? ' (VIP)' : ''}`])] } : { name: 'location', label: 'Location', required: true, max: 80, placeholder: 'Floor 3 pantry' },
    { name: 'category_id', label: 'Category', type: 'select', required: true, value: '', options: [['', 'Choose a category'], ...catOptions(kind)] }, { name: 'title', label: 'Summary', required: true, max: 120 }, { name: 'details', label: 'Details (optional)', type: 'textarea' },
    { name: 'priority', label: 'Priority', type: 'select', value: '', options: [['', kind === 'guest' ? 'Automatic (High for VIP guests)' : 'Normal'], ...meta.priorities.filter((p) => kind === 'guest' || p !== 'normal').map((p) => [p, cap(p)])] }];
  modal('New ticket', canGuest && h('div', { class: 'tabs' }, [['guest', 'For a guest'], ['internal', 'Internal']].map(([k, l]) => h('button', { 'aria-current': k === kind && 'true', onclick: attempt(() => newTicket(k)) }, l))),
    kind === 'guest' && !stays.length ? h('p', {}, 'No guests are checked in. Check a guest in from the Guests page first.') : form(fields, 'Create ticket', async (d) => { const t = await api('tickets', { ...d, kind }); dialog.close(); toast(`${t.code} created.`); S.open = t.id; S.tab = 'active'; await go('tickets'); }, () => dialog.close()));
}

// ---- Other staff pages
const page = (title, action, ...content) => main.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'row between' }, h('h1', {}, title), action), ...content));
const table = (heads, rows, empty) => h('div', { class: 'scroll' }, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', { class: x.startsWith('>') && 'r' }, x.replace('>', ''))))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: heads[i].startsWith('>') && 'r' }, c)))))) : h('p', { class: 'empty' }, empty));

async function staysPage() {
  const rows = await api('stays');
  const showPin = (s) => modal(`PIN for room ${s.room}`, h('p', { class: 'bigpin' }, s.pin), h('p', {}, 'Give this to the guest now. For safety it is not shown again, but you can create a new one at any time.'), h('p', { class: 'small muted' }, 'Guest link for a QR code: ', `${location.origin}${location.pathname}?room=${encodeURIComponent(s.room)}`), h('button', { class: 'primary', onclick: () => { dialog.close(); } }, 'Done'));
  page('Guests', h('button', { class: 'primary', onclick: () => ask('Check in a guest', [{ name: 'room', label: 'Room number', required: true, max: 20 }, { name: 'guest_name', label: 'Guest name', required: true, max: 100 }, { name: 'vip', label: 'VIP guest', type: 'checkbox' }], 'Check in', async (d) => { const s = await api('stays', d); await staysPage(); showPin(s); }) }, 'Check in guest'),
    table(['Room', 'Guest', 'Checked in', '>Open tickets', ''], rows.map((s) => [s.room, h('span', {}, s.guest_name, s.vip ? ' (VIP)' : ''), clock(s.checked_in_at), s.open_tickets, h('div', { class: 'row' },
      h('button', { onclick: attempt(() => newTicket('guest', s.id)) }, 'New ticket'),
      h('button', { onclick: () => ask('Create a new PIN?', [], 'Create PIN', async () => showPin(await api(`stays/${s.id}`, { action: 'pin' })), `The current PIN for room ${s.room} stops working and signed-in devices are signed out.`) }, 'New PIN'),
      h('button', { onclick: () => ask(`Check out ${s.guest_name}?`, [], 'Check out', async () => { await api(`stays/${s.id}`, { action: 'checkout' }); dialog.close(); await staysPage(); }, s.open_tickets ? `${s.open_tickets} open ticket${s.open_tickets > 1 ? 's' : ''} will stay with the departments. The guest loses access.` : 'The guest loses access to the request page.') }, 'Check out'))]), 'No guests are checked in.'));
}
async function reportPage() {
  const q = new URLSearchParams({ days: S.days, kind: S.rkind }), r = await api(`report?${q}`), o = r.overall;
  const pick = (key, label, opts) => h('select', { 'aria-label': label, onchange: attempt(async () => { await reportPage(); }), oninput: (e) => { S[key] = e.target.value; } }, opts.map(([v, l]) => h('option', { value: v, selected: String(S[key]) === String(v) }, l)));
  const stat = (label, value, sub) => h('div', {}, h('span', { class: 'small muted' }, label), h('b', {}, value), h('span', { class: 'small muted' }, sub));
  const tat = (x) => x.tat_pct == null ? h('span', { class: 'muted' }, 'None due yet') : h('span', { title: `${x.met} of ${x.judged} within TAT` }, h('span', { class: 'bar' }, h('i', { width: pct(x.tat_pct) })), h('span', { class: 'num' }, pct(x.tat_pct)));
  const heads = (n) => [n, 'Within TAT', '>Tickets', '>Open', '>Over TAT', '>Avg response', '>Avg resolution', '>Reopened', '>Rating'];
  const row = (x) => [x.name, tat(x), x.total, x.open, x.breached, x.avg_respond_ms == null ? 'n/a' : dur(x.avg_respond_ms), x.avg_resolve_ms == null ? 'n/a' : dur(x.avg_resolve_ms), x.reopened, x.rating ? x.rating.toFixed(1) : 'n/a'];
  const downloadCsv = async () => {
    const res = await fetch(`/api/report.csv?${q}`);
    if (!res.ok) throw new Error((await res.json()).error);
    const url = URL.createObjectURL(await res.blob());
    h('a', { href: url, download: 'tickets.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 1e3);
  };
  const none = 'No tickets in this period.';
  page('TAT report', h('button', { onclick: attempt(downloadCsv) }, 'Download CSV'),
    h('div', { class: 'row period' }, pick('days', 'Period', [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']]), me.role !== 'gre' && pick('rkind', 'Type', [['', 'All tickets'], ['guest', 'Guest'], ['internal', 'Internal']])),
    h('div', { class: 'stats' }, stat('Resolved within TAT', pct(o.tat_pct), `${o.met} of ${o.judged} tickets`), stat('Acknowledged in time', pct(o.respond_pct), `Average ${o.avg_respond_ms == null ? 'n/a' : dur(o.avg_respond_ms)}`), stat('Average resolution', o.avg_resolve_ms == null ? 'n/a' : dur(o.avg_resolve_ms), 'Hold time not counted'), stat('Time on hold', dur(o.held_ms), 'All tickets together'), stat('Guest rating', o.rating ? o.rating.toFixed(1) : 'n/a', `${o.ratings} ratings, out of 5`)),
    h('p', { class: 'small muted' }, 'Covers tickets created in the period. Open tickets count against TAT once they go over; until then they are left out.'),
    h('h2', {}, 'By department'), table(heads('Department'), r.departments.map(row), none), h('h2', {}, 'By category'), table(heads('Category'), r.categories.map(row), none), h('h2', {}, 'By person'), table(heads('Assigned to'), r.people.map(row), none));
}
async function policyPage() {
  meta = await api('meta');
  page('TAT targets', null, h('p', { class: 'muted' }, 'Minutes at Normal priority. Urgent is half, High is three quarters, Low is double. Changes apply to new tickets; open tickets keep the target they started with.'),
    table(['Department', 'Category', 'Used for', 'Respond within', 'Resolve within', ''], meta.categories.map((c) => {
      const a = h('input', { type: 'number', min: 1, max: 10080, value: c.respond_min, 'aria-label': `Response minutes for ${c.name}` }), b = h('input', { type: 'number', min: 1, max: 43200, value: c.resolve_min, 'aria-label': `Resolution minutes for ${c.name}` });
      const save = h('button', { disabled: true, onclick: attempt(async () => { await api(`policies/${c.id}`, { respond_min: a.valueAsNumber, resolve_min: b.valueAsNumber }); save.disabled = true; meta = await api('meta'); toast(`Saved ${c.name}.`); }) }, 'Save');
      for (const x of [a, b]) x.addEventListener('input', () => { save.disabled = false; });
      return [c.dept, c.name, { guest: 'Guests', internal: 'Internal', both: 'Both' }[c.audience], a, b, save];
    }), ''));
}
async function teamPage() {
  const rows = await api('users'); meta = await api('meta');
  const act = (u, body) => async () => { await api(`users/${u.id}`, body); dialog.close(); await teamPage(); };
  page('Team', h('button', { class: 'primary', onclick: () => ask('Add a person', [{ name: 'name', label: 'Name', required: true, max: 100 }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', value: 'staff', options: Object.entries(ROLE), hint: 'GRE and GRM are always in Guest Relations.' }, { name: 'dept_id', label: 'Department', type: 'select', options: meta.departments.map((d) => [d.id, d.name]) }, { name: 'password', label: 'First password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters.' }], 'Add person', async (d) => { await api('users', d); dialog.close(); await teamPage(); }) }, 'Add person'),
    table(['Name', 'Role', 'Department', 'Email', ''], rows.map((u) => [h('span', { class: !u.active && 'muted' }, u.name, u.active ? '' : ' (inactive)'), ROLE[u.role], u.dept, u.email, h('div', { class: 'row' },
      h('button', { onclick: () => ask(`New password for ${u.name}`, [{ name: 'password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters. They will be signed out.' }], 'Set password', async (d) => { await act(u, { action: 'password', ...d })(); }) }, 'Set password'),
      u.id !== me.id && (u.active ? h('button', { onclick: () => ask(`Deactivate ${u.name}?`, [], 'Deactivate', act(u, { action: 'deactivate' }), 'They are signed out and their open tickets become unassigned.') }, 'Deactivate') : h('button', { onclick: attempt(act(u, { action: 'activate' })) }, 'Activate')))]), ''));
}
async function alertsPage() {
  const { items, unread } = await api('alerts');
  page('Alerts', unread > 0 && h('button', { onclick: attempt(async () => { await api('alerts', {}); await go('alerts'); }) }, 'Mark all as read'),
    h('div', { class: 'list' }, items.length ? items.map((a) => h('button', { class: 'ticket', onclick: attempt(async () => { S.open = a.ticket_id; await go('tickets'); }) }, a.read ? h('span', { class: 'muted' }, a.text) : h('strong', {}, a.text), h('span', { class: 'small muted' }, clock(a.at)))) : h('p', { class: 'empty' }, 'No alerts yet. New tickets, TAT warnings and escalations appear here.')));
}

boot().catch((e) => { app.replaceChildren(h('div', { class: 'login' }, h('p', {}, e.message), h('button', { onclick: () => location.reload() }, 'Try again'))); });
