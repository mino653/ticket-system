import qrcode from './qr.js?v=db2c55880e';
import { h, put, icon, api, toast, attempt, modal, closeModal, ask, form, sendOnEnter, control, select, menu, chips, photoPicker, photo, avatar, tile, dur, time, when, now, cap, $, $$ } from './ui.js?v=db2c55880e';

export const STATUS = { open: 'New', acknowledged: 'Accepted', in_progress: 'In progress', on_hold: 'On hold', resolved: 'Done', closed: 'Closed', cancelled: 'Cancelled' };
const ROLE = { grm: 'GRM', gre: 'GRE', hod: 'Head of department', staff: 'Staff' };
const LIVE = ['open', 'acknowledged', 'in_progress', 'on_hold'];
let ctx, me, meta, tickets = [], main, nav, bell, unread = null;
const S = { page: 'rooms', days: 7 };
const lead = () => ['grm', 'gre'].includes(me.role);
const catOptions = (kind) => meta.departments.map((d) => ({ group: d.name, items: meta.categories.filter((c) => c.dept_id === d.id && (c.audience === 'both' || c.audience === kind)).map((c) => [c.id, c.name]) })).filter((g) => g.items.length);
const people = (dept) => meta.staff.filter((u) => u.dept_id === dept).map((u) => [u.id, u.name]);

// ---- Frame
export async function staffApp(c) {
  ctx = c; me = c.me; meta = c.meta; unread = null;
  nav = h('nav', { 'aria-label': 'Main' }); main = h('main'); bell = h('button', { class: 'ghost square bell', 'aria-label': 'Alerts', onclick: attempt(showAlerts) }, icon('bell'));
  put(ctx.root, h('div', { class: 'frame' }, h('aside', { class: 'side' }, h('div', { class: 'brand' }, h('span', { class: 'logo' }, icon('concierge-bell')), h('span', {}, ctx.hotel)), nav, ctx.account()), main));
  tickets = await api('tickets');
  const query = new URLSearchParams(location.search), pages = ['rooms', 'history', 'reports', 'team', 'types'].filter((p) => ({ rooms: lead(), reports: me.role !== 'staff', team: me.role === 'grm', types: me.role === 'grm' })[p] ?? true);
  await go(pages.includes(query.get('page')) ? query.get('page') : pages[0]); await alerts();
  if (query.has('new')) await newTicket();
}
function drawNav() {
  // Phones show the short name under each icon.
  const item = (label, short, ic, on, run) => h('button', { 'aria-current': on && 'page', onclick: attempt(run) }, ic, h('span', { class: 'long' }, label), h('span', { class: 'short' }, short));
  put(nav,
    item('Ticket board', 'Board', icon('layout-grid'), false, () => { location.href = document.body.dataset.staff; }),
    h('hr'),
    ...[['rooms', 'Apartments and guests', 'Rooms', 'bed-double', lead()], ['history', 'Closed tickets', 'Closed', 'history', true], ['reports', 'Reports', 'Reports', 'chart-column', me.role !== 'staff'], ['team', 'Team', 'Team', 'users', me.role === 'grm'], ['types', 'Request types', 'Types', 'settings', me.role === 'grm']]
      .filter((x) => x[4]).map(([k, label, short, ic]) => item(label, short, icon(ic), S.page === k, () => go(k))));
}
async function go(page) {
  S.page = page; drawNav();
  await { rooms: roomsPage, history: historyPage, reports: reportsPage, team: teamPage, types: typesPage }[page]();
  main.scrollTop = 0;
}
const bar = (title, ...right) => h('header', { class: 'bar' }, h('h1', {}, title), h('div', { class: 'right' }, right, bell, h('button', { class: 'primary', onclick: attempt(() => newTicket()) }, icon('plus'), h('span', {}, 'New', h('span', { class: 'long' }, ' ticket')))));

export async function refresh() {
  tickets = await api('tickets');
  drawNav(); await alerts();
  if (openId && $('#drawer').open) await fill();
}
async function alerts() {
  const a = await api('alerts');
  put(bell, icon('bell'), ...(a.unread ? [h('em', {}, a.unread > 99 ? '99+' : a.unread)] : []));
  if (unread != null && a.unread > unread && a.items[0] && !($('#drawer').open && a.items[0].ticket_id === openId)) toast(a.items[0].text, ['Open', () => openTicket(a.items[0].ticket_id)]);
  unread = a.unread; return a;
}
async function showAlerts() {
  const a = await alerts();
  menu(bell, [h('div', { class: 'alerts' }, h('b', {}, 'Alerts'), a.items.length ? a.items.map((i) => h('button', { class: !i.is_read && 'new', onclick: (e) => { e.currentTarget.closest('[popover]').hidePopover(); attempt(() => openTicket(i.ticket_id))(); } }, h('span', {}, i.text), h('time', {}, when(i.at)))) : h('p', {}, 'Nothing yet.'))]);
  if (a.unread) { await api('alerts', {}); await alerts(); }
}

const pill = (s) => h('span', { class: `pill s-${s}` }, STATUS[s]);
function due(t) {
  if (t.status === 'on_hold') return h('span', { class: 'due' }, icon('pause'), 'Paused');
  if (!LIVE.includes(t.status)) return h('span', { class: 'due' }, icon('check'), when(t.resolved_at ?? t.closed_at));
  const left = t.resolve_ms - t.used_ms;
  return left < 0 ? h('span', { class: 'due late' }, icon('clock'), `${dur(-left)} late`) : h('span', { class: `due ${left < t.resolve_ms / 4 ? 'soon' : ''}` }, icon('clock'), left < 60 * 60e3 ? `${dur(left)} left` : `Due ${when(t.due_at)}`);
}
// ---- Actions
const NOTE = (label, required = true, value) => ({ name: 'note', label, type: 'textarea', required, value });
const ACTIONS = {
  acknowledge: ['Accept', 'hand'], start: ['Start work', 'play'], resume: ['Continue work', 'play'],
  resolve: ['Mark as done', 'check', () => [NOTE('What was done?')]], close: ['Confirm and close', 'circle-check'],
  hold: ['Put on hold', 'pause', () => [{ name: 'reason', label: 'Why is it waiting?', type: 'select', options: meta.hold_reasons.map((r) => [r, r]) }, NOTE('Note (optional)', false)]],
  reopen: ['Reopen', 'rotate-ccw', () => [NOTE('What still needs doing?')]], escalate: ['Escalate to GRM', 'arrow-up-right', () => [NOTE('What does the GRM need to know?')]],
  cancel: ['Cancel ticket', 'ban', () => [NOTE('Why is it being cancelled?')]],
};
async function act(t, a) {
  const [label, , fields] = ACTIONS[a], send = async (d = {}) => { await api(`tickets/${t.id}`, { action: a, ...d }); if ($('#dialog').open) closeModal(); await refresh(); };
  if (fields) ask(label, fields(), label, send, { intro: `${t.code}, ${t.title}`, danger: a === 'cancel' }); else await send();
}

// ---- Ticket
let openId, E = {}, last;
async function openTicket(id) {
  openId = id; last = ''; const d = $('#drawer');
  E = { head: h('header', { class: 'thead' }), thread: h('div', { class: 'thread', tabindex: 0, 'aria-label': 'Conversation' }), compose: h('div'), side: h('div', { class: 'props' }) };
  d.className = 'drawer ticketview'; d.setAttribute('aria-label', 'Ticket'); put(d, E.head, h('div', { class: 'cols' }, h('div', { class: 'talk' }, E.thread, E.compose), E.side));
  d.onclose = () => { openId = null; };
  await fill(); if (!d.open) d.showModal(); E.thread.scrollTop = E.thread.scrollHeight;
}
async function fill() {
  const id = openId, t = await api(`tickets/${id}`); if (id !== openId) return;
  const { used_ms, held_ms, ...rest } = t, sig = JSON.stringify(rest) + Math.floor(now() / 60e3); if (sig === last) return; last = sig;
  const can = (a) => t.actions.includes(a), next = ['resolve', 'resume', 'close', 'start', 'acknowledge'].filter(can);
  const main = t.status === 'open' ? 'acknowledge' : next[0], others = [...next.filter((a) => a !== main), ...['hold', 'reopen', 'escalate', 'cancel'].filter(can)];
  const btn = (a, cls) => h('button', { class: cls, onclick: attempt(() => act(t, a)) }, icon(ACTIONS[a][1]), h('span', {}, ACTIONS[a][0]));
  put(E.head, h('button', { class: 'ghost square', 'aria-label': 'Close ticket', onclick: () => $('#drawer').close() }, icon('x')), tile(t.icon, t.dept_id), h('div', { class: 'names' }, h('h2', {}, t.title), h('p', {}, `${t.code}, ${t.location}${t.guest_name ? `, ${t.guest_name}` : ''}`)),
    h('div', { class: 'acts' }, can('hold') && btn('hold', 'wideonly'), next.includes(main) && btn(main, 'primary'), others.length > 0 && h('button', { class: 'square', 'aria-label': 'More actions', onclick: (e) => menu(e.currentTarget, others.map((a) => ({ label: ACTIONS[a][0], icon: ACTIONS[a][1], danger: a === 'cancel', run: attempt(() => act(t, a)) }))) }, icon('ellipsis'))));

  const atEnd = E.thread.scrollHeight - E.thread.scrollTop - E.thread.clientHeight < 60, first = t.events[0];
  const mineSide = (e) => e.actor_kind === 'staff';
  put(E.thread, h('div', { class: `bubble ${first.actor_kind === 'staff' ? 'me' : ''}` }, h('b', {}, first.actor), h('p', {}, h('strong', {}, t.title), t.details && `\n${t.details}`), first.photo && photo(first.photo), h('time', {}, when(t.created_at))),
    ...t.events.slice(1).map((e) => e.type === 'comment'
      ? h('div', { class: `bubble ${mineSide(e) ? 'me' : ''} ${!e.guest_visible ? 'internal' : ''}` }, h('b', {}, e.actor, !e.guest_visible && h('span', {}, icon('lock-keyhole'), 'Internal')), e.text && h('p', {}, e.text), e.photo && photo(e.photo), h('time', {}, when(e.at), t.kind === 'guest' && e.guest_visible && mineSide(e) && ' · Sent to guest'))
      : h('div', { class: `moment ${e.type === 'alert' ? 'alert' : ''}` }, e.actor_kind === 'system' ? e.text : [h('b', {}, e.actor), ` ${/^(Accepted|Assigned|Unassigned|Started|Continued|Done|Reopened|Cancelled|Confirmed|Escalated|Priority|Moved|On hold)/.test(e.text) ? e.text[0].toLowerCase() + e.text.slice(1) : e.text}`], h('time', {}, when(e.at)))));
  if (atEnd) E.thread.scrollTop = E.thread.scrollHeight;
  if (!can('comment')) put(E.compose); else if (!E.compose.firstChild) E.compose.append(composer(t));
  if (E.side.contains(document.activeElement) && document.activeElement.matches('select')) return;

  const save = (body) => attempt(async () => { try { await api(`tickets/${t.id}`, body); } finally { last = ''; document.activeElement?.blur(); await refresh(); } })();
  const prop = (label, value) => h('div', { class: 'prop' }, h('span', {}, label), value);
  const edit = (name, label, options, value, body) => prop(label, can(name) ? select(options, value, { 'aria-label': label, onchange: (e) => save(body(e.target.value)) }) : h('b', {}, options.flatMap((o) => o.items ?? [o]).find((o) => String(o[0]) === String(value ?? ''))?.[1] ?? 'Nobody'));
  put(E.side, 
    prop('Status', pill(t.status)), prop('Due', due(t)),
    edit('assign', 'Assigned to', [['', 'Nobody'], ...people(t.dept_id)], t.assignee_id ?? '', (v) => ({ action: 'assign', user_id: v ? Number(v) : null })),
    edit('priority', 'Priority', meta.priorities.map((p) => [p, cap(p)]), t.priority, (v) => ({ action: 'priority', priority: v })),
    edit('reroute', 'Request type', catOptions(t.kind), t.category_id, (v) => ({ action: 'reroute', category_id: Number(v) })), prop('Department', h('b', {}, t.dept)),
    t.hold_reason && prop('Waiting for', h('b', {}, t.hold_reason)), t.entry_ok != null && prop('If guest is out', h('b', {}, t.entry_ok ? 'Staff may enter' : 'Knock or call first')), t.rating && prop('Guest rating', h('b', { class: 'rating' }, icon('star'), `${t.rating} out of 5`)),
    t.guest_name && h('section', {}, h('h3', {}, 'Guest'), h('div', { class: 'who' }, avatar(t.guest_name), h('div', {}, h('b', {}, t.guest_name), h('small', {}, t.location, t.vip && ', VIP'))),
      demoGuest(t) && h('button', { onclick: () => window.open(`${document.body.dataset.guest}?view=${demoGuest(t).room}&t=${t.id}`, '_blank', 'noopener') }, icon('arrow-up-right'), "Open this guest's screen"),
      tickets.filter((x) => x.stay_id === t.stay_id && x.id !== t.id).slice(0, 4).map((x) => h('button', { class: 'other', onclick: attempt(() => openTicket(x.id)) }, h('span', {}, x.title), pill(x.status)))),
    h('section', {}, h('h3', {}, 'Times'), [['Created', when(t.created_at)], ['Accepted', t.responded_at ? `after ${dur(t.responded_at - t.created_at)}` : 'Not yet'], ['Working time', `${dur(used_ms)} of ${dur(t.resolve_ms)}`], held_ms > 0 && ['On hold', dur(held_ms)], t.requester && ['Created by', t.requester]].filter(Boolean).map(([k, v]) => h('div', { class: 'line' }, h('span', {}, k), h('b', {}, v)))));
}
// Demo only: each made-up guest's own page can be opened to check what reaches them.
const demoGuest = (t) => ctx.demo?.guests?.find((g) => g.stay_id === t.stay_id);
function composer(t) {
  const guest = t.kind === 'guest'; let toGuest = guest;
  const box = h('textarea', { rows: 2, 'aria-label': 'Message', maxlength: 2000, onkeydown: sendOnEnter }), cam = photoPicker('Photo');
  const send = h('button', { class: 'primary' }), quick = h('div', { class: 'chips' }, ['On our way', 'What time suits you?', '15 more minutes'].map((x) => h('button', { type: 'button', onclick: () => { box.value = x; box.focus(); } }, x)));
  const mode = () => { box.placeholder = toGuest ? `Write to ${t.guest_name}` : guest ? 'Only staff can see this' : 'Write an update'; put(send, icon(toGuest ? 'send' : guest ? 'lock-keyhole' : 'send'), toGuest ? 'Send to guest' : guest ? 'Save note' : 'Send'); f.classList.toggle('internal', guest && !toGuest); quick.hidden = !toGuest; $$('.seg button', f).forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === toGuest))); };
  const f = h('form', { class: 'composer staff', onsubmit: attempt(async (e) => { e.preventDefault(); if (send.disabled) return; if (!box.value.trim() && !cam.photo) return box.focus(); send.disabled = true; try { await api(`tickets/${t.id}`, { action: 'comment', note: box.value, to_guest: toGuest, photo: cam.photo }); box.value = ''; cam.clear(); await refresh(); E.thread.scrollTop = E.thread.scrollHeight; } finally { send.disabled = false; } }) },
    guest && h('div', { class: 'row' }, h('div', { class: 'seg' }, h('button', { type: 'button', onclick: () => { toGuest = true; mode(); } }, 'Reply to guest'), h('button', { type: 'button', onclick: () => { toGuest = false; mode(); } }, 'Internal note'))), h('div', { class: 'box' }, box, h('div', { class: 'row' }, cam.el, quick, h('span', { class: 'fill' }), send)));
  mode(); return f;
}

// ---- New ticket
async function newTicket(kind = lead() ? 'guest' : 'internal', stayId) {
  const stays = kind === 'guest' ? await api('stays') : [], cam = photoPicker(); let quick = null;
  const slot = h('div', { class: 'full' }), who = h('div', { class: 'half' }), title = control({ name: 'title', label: 'What is needed?', required: true, max: 120 }), input = $('input', title);
  const onType = (id) => {
    const c = meta.categories.find((x) => x.id === Number(id)); quick = c?.choices ? chips(c.choices.split('|'), (on) => { input.value = on.join(', ').slice(0, 120); }) : null; put(slot, quick ? quick.el : '');
    const mayAssign = c && (me.role === 'grm' || (me.role === 'gre' && (kind === 'guest')) || (me.role === 'hod' && c.dept_id === me.dept_id));
    who.hidden = !mayAssign; put(who, mayAssign ? control({ name: 'assignee_id', label: 'Assign to', type: 'select', value: '', options: [['', `Anyone in ${c.dept}`], ...people(c.dept_id)] }) : '');
  };
  who.hidden = true;
  const place = kind === 'guest' ? control({ name: 'stay_id', label: 'Guest', type: 'select', required: true, value: stayId ?? '', options: [['', 'Choose apartment and guest'], ...stays.map((s) => [s.id, `${s.room}, ${s.guest_name}${s.vip ? ' (VIP)' : ''}`])] }) : control({ name: 'location', label: 'Where?', required: true, max: 80, placeholder: 'Floor 3 pantry' });
  modal('New ticket', [lead() && h('div', { class: 'seg' }, [['guest', 'For a guest'], ['internal', 'Internal']].map(([k, l]) => h('button', { 'aria-pressed': String(k === kind), onclick: attempt(() => newTicket(k)) }, l))),
    kind === 'guest' && !stays.length ? h('p', { class: 'intro' }, 'No guests are checked in yet. Check one in under Apartments and guests.') : form([place,
      control({ name: 'category_id', label: 'Request type', type: 'select', required: true, value: '', options: [['', 'Choose a type'], ...catOptions(kind)], onchange: (e) => onType(e.target.value) }), slot, title,
      { name: 'details', label: 'Details (optional)', type: 'textarea' }, h('div', { class: 'two' }, control({ name: 'priority', label: 'Priority', type: 'select', half: true, value: '', options: [['', kind === 'guest' ? 'Automatic' : 'Normal'], ...meta.priorities.filter((p) => kind === 'guest' || p !== 'normal').map((p) => [p, cap(p)])] }), who), cam.el], 'Create ticket', async (d) => {
      const t = await api('tickets', { ...d, kind, photo: cam.photo }); closeModal(); toast(`${t.code} created.`, ['Open', () => openTicket(t.id)]); await refresh(); })]);
}

// ---- Rooms
async function roomsPage() {
  const rows = await api('stays'); main.className = 'plainpage';
  // A card the desk can print: scanning the code opens the guest page with the room filled in.
  const pin = (s) => {
    const link = new URL(document.body.dataset.guest, location.href); link.search = ''; link.hash = '';
    const printed = link.href; // what people can type
    link.hash = new URLSearchParams({ room: s.room, pin: s.pin }).toString(); // scanning signs the guest in; the part after # is never sent to a server
    const qr = qrcode(0, 'M'); qr.addData(link.href); qr.make();
    const n = qr.getModuleCount(), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code for the guest page'); path.setAttribute('d', d); svg.append(path);
    modal(`Apt ${s.room} is ready`, [h('div', { class: 'welcome' }, h('b', {}, ctx.hotel), h('p', {}, `Welcome, ${s.guest_name}`), h('p', {}, 'Scan to report an issue'), svg, h('div', { class: 'codes' }, h('div', {}, 'Apartment', h('b', {}, s.room)), h('div', {}, 'PIN', h('b', { class: 'bigpin' }, s.pin))), h('small', {}, printed)),
      h('p', { class: 'intro' }, 'The PIN is shown only now. You can make a new one at any time.'), h('footer', {}, h('button', { onclick: () => print() }, icon('printer'), 'Print card'), h('button', { class: 'primary', onclick: closeModal }, 'Done'))]);
  };
  const checkIn = () => ask('Check in a guest', [{ name: 'room', label: 'Apartment number', required: true, max: 20 }, { name: 'guest_name', label: 'Guest name', required: true, max: 100 }, { name: 'phone', label: 'Mobile number (optional)', type: 'tel', max: 30, hint: 'Lets the guest sign in with a code.' }, { name: 'vip', label: 'VIP guest', type: 'checkbox' }], 'Check in', async (d) => { const s = await api('stays', d); await roomsPage(); pin(s); });
  put(main, bar('Apartments', h('button', { onclick: checkIn }, icon('key-round'), h('span', {}, 'Check in'))), h('div', { class: 'page' }, rows.length ? h('div', { class: 'rooms' }, rows.map((s) => {
    const mine = tickets.filter((t) => t.stay_id === s.id);
    return h('article', { class: 'roomcard' }, h('header', {}, h('b', { class: 'no' }, s.room), s.vip === 1 && h('span', { class: 'flag vip' }, icon('crown'), 'VIP'), h('button', { class: 'ghost square', 'aria-label': `Options for apartment ${s.room}`, onclick: (e) => menu(e.currentTarget, [
      { label: 'Make a new PIN', icon: 'key-round', run: () => ask('Make a new PIN?', [], 'Make new PIN', async () => pin(await api(`stays/${s.id}`, { action: 'pin' })), { intro: 'The old PIN stops working and the guest has to sign in again.' }) },
      { label: 'Check out', icon: 'log-out', danger: true, run: () => ask(`Check out ${s.guest_name}?`, [], 'Check out', async () => { await api(`stays/${s.id}`, { action: 'checkout' }); closeModal(); await roomsPage(); }, { intro: s.open_tickets ? `They have ${s.open_tickets} open ticket${s.open_tickets > 1 ? 's' : ''}, which will stay with the departments.` : 'Their access ends straight away.' }) }]) }, icon('ellipsis'))),
    h('p', {}, s.guest_name, s.phone && h('small', {}, ` · phone ends ${s.phone.slice(-4)}`)), h('div', { class: 'list' }, mine.slice(0, 3).map((t) => h('button', { class: 'other', onclick: attempt(() => openTicket(t.id)) }, h('span', {}, t.title), pill(t.status))), !mine.length && h('small', {}, 'No open tickets')), h('button', { class: 'ghost add', onclick: attempt(() => newTicket('guest', s.id)) }, icon('plus'), 'New ticket'));
  })) : h('div', { class: 'empty' }, icon('bed-double'), h('b', {}, 'No guests checked in'), h('button', { class: 'primary', onclick: checkIn }, 'Check in a guest'))));
}

// ---- Closed tickets
async function historyPage() {
  main.className = 'plainpage'; const out = h('div', { class: 'table' }); let wait, seq = 0;
  const load = attempt(async () => {
    const my = ++seq, rows = await api(`tickets?${new URLSearchParams({ view: 'closed', q: S.hq ?? '' })}`); if (my !== seq) return;
    out.className = 'table stack closed';
    put(out, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Ticket', 'Where', 'Done by', 'Closed', 'Rating'].map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((t) => h('tr', { onclick: attempt(() => openTicket(t.id)) }, h('td', {}, h('div', { class: 'cell' }, tile(t.icon, t.dept_id), h('div', {}, h('button', { class: 'plain' }, t.title), h('small', {}, t.code)))), h('td', {}, t.location, t.guest_name && h('small', {}, t.guest_name)), h('td', {}, t.assignee ?? t.dept), h('td', {}, t.status === 'cancelled' ? 'Cancelled ' : '', when(t.closed_at)), h('td', {}, t.rating ? h('span', { class: 'rating' }, icon('star'), t.rating) : ''))))) : h('div', { class: 'empty' }, icon('history'), h('b', {}, 'No closed tickets found')));
  });
  put(main, bar('Closed tickets'), h('div', { class: 'tools' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: 'Search apartment, guest or ticket', 'aria-label': 'Search closed tickets', value: S.hq ?? '', oninput: (e) => { S.hq = e.target.value; clearTimeout(wait); wait = setTimeout(load, 200); } }))), h('div', { class: 'page flush' }, out));
  await load();
}

// ---- Reports
async function reportsPage() {
  main.className = 'plainpage'; const r = await api(`report?days=${S.days}`), o = r.overall, pct = (x) => x == null ? 'n/a' : `${Math.round(x * 100)}%`;
  const DAY = 86400e3, n = Math.min(S.days, 30), today = new Date(now()); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: n }, (_, i) => { const a = new Date(today); a.setDate(a.getDate() - (n - 1 - i)); const b = new Date(a); b.setDate(b.getDate() + 1); return { a, count: r.created.filter((t) => t >= a && t < b).length }; }), max = Math.max(1, ...days.map((d) => d.count));
  const stat = (l, v, s) => h('div', {}, h('span', {}, l), h('b', {}, v), h('small', {}, s));
  const top = [...r.categories].sort((a, b) => b.total - a.total).slice(0, 7), most = Math.max(1, ...top.map((x) => x.total));
  const csv = attempt(async () => { const res = await fetch(`/api/staff/report.csv?days=${S.days}`); if (!res.ok) throw new Error((await res.json()).error); const url = URL.createObjectURL(await res.blob()); h('a', { href: url, download: 'tickets.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 1e3); });
  const table = (name, rows) => h('div', { class: 'table' }, h('table', {}, h('thead', {}, h('tr', {}, [name, 'Tickets', 'Still open', 'Average time', 'Done on time', 'Rating'].map((x, i) => h('th', { class: i && 'num' }, x)))), h('tbody', {}, rows.map((x) => h('tr', { class: 'still' }, h('td', {}, x.name), [x.total, x.open, x.avg_resolve_ms == null ? 'n/a' : dur(x.avg_resolve_ms), pct(x.tat_pct), x.rating ? x.rating.toFixed(1) : 'n/a'].map((v) => h('td', { class: 'num' }, v)))))));
  put(main, bar('Reports', select([[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']], S.days, { 'aria-label': 'Period', onchange: attempt((e) => { S.days = Number(e.target.value); return reportsPage(); }) }), h('button', { onclick: csv }, icon('download'), h('span', {}, 'Export'))),
    h('div', { class: 'page' }, o.total ? [h('div', { class: 'stats' }, stat('Tickets', o.total, `${o.open} still open`), stat('Average time to finish', o.avg_resolve_ms == null ? 'n/a' : dur(o.avg_resolve_ms), 'Not counting time on hold'), stat('Done on time', pct(o.tat_pct), `${o.met} of ${o.judged}`), stat('Guest rating', o.rating ? o.rating.toFixed(1) : 'n/a', `${o.ratings} ratings, out of 5`)),
      h('div', { class: 'charts' }, h('section', { class: 'panel' }, h('h2', {}, S.days > 30 ? 'New tickets, last 30 days' : 'New tickets each day'), h('div', { class: 'daybars' }, days.map((d, i) => h('div', { tabindex: 0, 'data-tip': `${d.a.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.count}` }, h('i', { size: d.count / max }), h('span', {}, n <= 7 ? d.a.toLocaleDateString([], { weekday: 'short' }) : i % 5 === 0 ? d.a.getDate() : ''))))),
        h('section', { class: 'panel' }, h('h2', {}, 'What people ask for most'), h('div', { class: 'hbars' }, top.map((x) => h('div', {}, h('span', {}, x.name), h('i', { size: x.total / most }), h('b', {}, x.total)))))),
      h('h2', {}, 'Departments'), table('Department', r.departments), h('h2', {}, 'People'), table('Name', r.people)] : h('div', { class: 'empty' }, icon('chart-column'), h('b', {}, 'No tickets in this period'))));
}

// ---- Team and request types (GRM)
async function teamPage() {
  main.className = 'plainpage'; const rows = await api('users'); meta = ctx.meta = await api('meta');
  const send = (u, body) => async () => { await api(`users/${u.id}`, body); if ($('#dialog').open) closeModal(); await teamPage(); };
  const add = () => ask('Add a person', [{ name: 'name', label: 'Name', required: true, max: 100 }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', value: 'staff', options: Object.entries(ROLE) }, { name: 'dept_id', label: 'Department', type: 'select', options: meta.departments.map((d) => [d.id, d.name]), hint: 'GRE and GRM always join Guest Relations.' }, { name: 'password', label: 'First password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters.' }], 'Add person', async (d) => { await api('users', d); closeModal(); await teamPage(); });
  put(main, bar('Team', h('button', { onclick: add }, icon('plus'), h('span', {}, 'Add person'))), h('div', { class: 'page' }, h('div', { class: 'table stack team' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Role', 'Department', 'Open tickets', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((u) => h('tr', { class: `still ${u.active ? '' : 'off'}` },
    h('td', {}, h('div', { class: 'cell' }, avatar(u.name), h('div', {}, h('b', {}, u.name, u.active ? '' : ' (inactive)'), h('small', {}, u.email)))), h('td', {}, ROLE[u.role]), h('td', {}, u.dept), h('td', {}, tickets.filter((t) => t.assignee_id === u.id && LIVE.includes(t.status)).length || ''),
    h('td', { class: 'num' }, h('button', { class: 'ghost square', 'aria-label': `Options for ${u.name}`, onclick: (e) => menu(e.currentTarget, [{ label: 'Set a new password', icon: 'lock-keyhole', run: () => ask(`New password for ${u.name}`, [{ name: 'password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters.' }], 'Save password', (d) => send(u, { action: 'password', ...d })()) },
      u.id !== me.id && (u.active ? { label: 'Deactivate', icon: 'ban', danger: true, run: () => ask(`Deactivate ${u.name}?`, [], 'Deactivate', send(u, { action: 'deactivate' }), { danger: true, intro: 'They are signed out, and their open tickets become unassigned.' }) } : { label: 'Activate', icon: 'check', run: attempt(send(u, { action: 'activate' })) })]) }, icon('ellipsis'))))))))));
}
async function typesPage() {
  main.className = 'plainpage'; meta = ctx.meta = await api('meta');
  const edit = (c) => {
    const num = (d) => ({ ...d, respond_min: Number(d.respond_min), resolve_min: Number(d.resolve_min) }), save = async (d) => { await api(c ? `categories/${c.id}` : 'categories', num(d)); closeModal(); await typesPage(); toast('Saved.'); };
    modal(c ? c.name : 'New request type', form([{ name: 'name', label: 'Name', required: true, max: 40, value: c?.name }, { name: 'dept_id', label: 'Who handles it', type: 'select', value: c?.dept_id, options: meta.departments.map((d) => [d.id, d.name]) }, { name: 'audience', label: 'Who can ask', type: 'select', value: c?.audience ?? 'both', options: [['both', 'Guests and staff'], ['guest', 'Guests only'], ['internal', 'Staff only']] },
      { name: 'choices', label: 'Quick choices, one per line', type: 'textarea', rows: 5, value: c?.choices.replaceAll('|', '\n') }, h('div', { class: 'two' }, control({ name: 'respond_min', label: 'Accept within (min)', type: 'number', min: 1, required: true, half: true, value: c?.respond_min ?? 10 }), control({ name: 'resolve_min', label: 'Finish within (min)', type: 'number', min: 1, required: true, half: true, value: c?.resolve_min ?? 60 })),
      c && h('button', { type: 'button', class: 'ghost danger', onclick: () => ask(`Remove ${c.name}?`, [], 'Remove', async () => { await api(`categories/${c.id}`, { ...c, remove: true }); closeModal(); await typesPage(); }, { danger: true, intro: 'Nobody can choose it for new tickets. Existing tickets keep it.' }) }, 'Remove this type')].filter(Boolean), 'Save', save));
  };
  put(main, bar('Request types', h('button', { onclick: () => edit() }, icon('plus'), h('span', {}, 'Add type'))), h('div', { class: 'page' }, meta.departments.map((d) => h('section', { class: 'types' }, h('h2', {}, d.name), h('div', { class: 'typegrid' }, meta.categories.filter((c) => c.dept_id === d.id).map((c) => h('button', { onclick: () => edit(c) }, tile(c.icon, c.dept_id), h('span', {}, h('b', {}, c.name), h('small', {}, `${{ both: 'Guests and staff', guest: 'Guests', internal: 'Staff' }[c.audience]}, ${dur(c.resolve_min * 60e3)}`)), icon('pencil'))))))));
}
