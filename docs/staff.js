import qrcode from './qr.js';
import { h, put, icon, api, toast, attempt, modal, closeModal, ask, form, sendOnEnter, control, select, menu, chips, photoPicker, photo, avatar, tile, dur, time, when, now, cap, $, $$ } from './ui.js';

export const STATUS = { open: 'New', acknowledged: 'Accepted', in_progress: 'In progress', on_hold: 'On hold', resolved: 'Done', closed: 'Closed', cancelled: 'Cancelled' };
const COLUMNS = ['open', 'acknowledged', 'in_progress', 'on_hold', 'resolved'];
const ROLE = { grm: 'GRM', gre: 'GRE', hod: 'Head of department', staff: 'Staff' };
const LIVE = ['open', 'acknowledged', 'in_progress', 'on_hold'];
let ctx, me, meta, tickets = [], main, nav, bell, unread = null, drawn = '';
const S = { page: 'board', view: 'all', dept: 0, kind: '', q: '', layout: 'board', col: '', days: 7 };
const lead = () => ['grm', 'gre'].includes(me.role);
const late = (t) => t.breached && LIVE.includes(t.status);
const waiting = (t) => t.last_from === 'guest' && LIVE.includes(t.status);
const catOptions = (kind) => meta.departments.map((d) => ({ group: d.name, items: meta.categories.filter((c) => c.dept_id === d.id && (c.audience === 'both' || c.audience === kind)).map((c) => [c.id, c.name]) })).filter((g) => g.items.length);
const people = (dept) => meta.staff.filter((u) => u.dept_id === dept).map((u) => [u.id, u.name]);

const VIEWS = {
  all: ['All tickets', 'inbox', () => true], mine: ['Assigned to me', 'user', (t) => t.assignee_id === me.id], free: ['Unassigned', 'circle-dashed', (t) => !t.assignee_id && LIVE.includes(t.status)],
  reply: ['Waiting for reply', 'message-circle', waiting], late: ['Late', 'clock', late], raised: ['Created by me', 'pencil', (t) => t.requester_id === me.id],
};
const inView = (t) => VIEWS[S.view][2](t) && (!S.dept || t.dept_id === S.dept);

// ---- Frame
export async function staffApp(c) {
  ctx = c; me = c.me; meta = c.meta; unread = null; drawn = ''; Object.assign(S, { page: 'board', view: 'all', dept: 0, kind: '', q: '', col: '' });
  nav = h('nav', { 'aria-label': 'Main' }); main = h('main'); bell = h('button', { class: 'ghost square bell', 'aria-label': 'Alerts', onclick: attempt(showAlerts) }, icon('bell'));
  put(ctx.root, h('div', { class: 'frame' }, h('aside', { class: 'side' }, h('div', { class: 'brand' }, h('span', { class: 'logo' }, icon('concierge-bell')), h('span', {}, ctx.hotel)), nav, ctx.account()), main));
  tickets = await api('tickets'); await go('board'); await alerts();
}
function drawNav() {
  const item = (label, ic, on, run, n, hot) => h('button', { 'aria-current': on && 'page', onclick: attempt(run) }, ic, h('span', {}, label), n > 0 && h('em', { class: hot && 'hot' }, n));
  const views = Object.entries(VIEWS).filter(([k]) => !(k === 'reply' && !lead()) && !(k === 'raised' && lead()));
  put(nav, 
    ...views.map(([k, v]) => item(v[0], icon(v[1]), S.page === 'board' && S.view === k, () => { S.view = k; return go('board'); }, tickets.filter(v[2]).length, k === 'late')),
    h('hr'),
    ...[['rooms', 'Rooms and guests', 'bed-double', lead()], ['history', 'Closed tickets', 'history', true], ['reports', 'Reports', 'chart-column', me.role !== 'staff'], ['team', 'Team', 'users', me.role === 'grm'], ['types', 'Request types', 'settings', me.role === 'grm']]
      .filter((x) => x[3]).map(([k, l, ic]) => item(l, icon(ic), S.page === k, () => go(k))));
}
async function go(page) {
  S.page = page; drawn = ''; drawNav();
  await { board: boardPage, rooms: roomsPage, history: historyPage, reports: reportsPage, team: teamPage, types: typesPage }[page]();
  main.scrollTop = 0;
}
const bar = (title, ...right) => h('header', { class: 'bar' }, h('h1', {}, title), h('div', { class: 'right' }, right, bell, h('button', { class: 'primary', onclick: attempt(() => newTicket()) }, icon('plus'), h('span', {}, 'New ticket'))));

export async function refresh() {
  tickets = await api('tickets');
  if (S.page === 'board' && !dragging) drawBoard();
  drawNav(); await alerts();
  if (openId && $('#drawer').open) await fill();
}
async function alerts() {
  const a = await api('alerts');
  put(bell, icon('bell'), ...(a.unread ? [h('em', {}, a.unread > 99 ? '99+' : a.unread)] : []));
  if (unread != null && a.unread > unread && a.items[0] && !($('#drawer').open && a.items[0].ticket_id === openId)) {
    const n = a.items[0], t = /new message from the guest/.test(n.text) && tickets.find((x) => x.id === n.ticket_id && waiting(x));
    toast(t ? `${t.location}: ${said(t)}` : n.text, ['Open', () => openTicket(n.ticket_id)], t ? 12e3 : undefined);
  }
  unread = a.unread; return a;
}
async function showAlerts() {
  const a = await alerts();
  menu(bell, [h('div', { class: 'alerts' }, h('b', {}, 'Alerts'), a.items.length ? a.items.map((i) => h('button', { class: !i.is_read && 'new', onclick: (e) => { e.currentTarget.closest('[popover]').hidePopover(); attempt(() => openTicket(i.ticket_id))(); } }, h('span', {}, i.text), h('time', {}, when(i.at)))) : h('p', {}, 'Nothing yet.'))]);
  if (a.unread) { await api('alerts', {}); await alerts(); }
}

// ---- Board and list
let boardEl, dragging = null;
function boardPage() {
  let wait; boardEl = h('div', { class: 'boardwrap' });
  const redraw = () => { drawn = ''; drawBoard(); };
  const seg = (key, opts, cls = '') => { const el = h('div', { class: `seg ${cls}` }, opts.map(([v, l, ic]) => h('button', { 'aria-pressed': String(S[key] === v), 'aria-label': l, title: ic ? l : null, onclick: (e) => { S[key] = v; $$('button', el).forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); redraw(); } }, ic ? icon(ic) : l))); return el; };
  main.className = 'boardpage';
  put(main, bar(VIEWS[S.view][0]),
    h('div', { class: 'tools' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: 'Search room, guest or ticket', 'aria-label': 'Search tickets', value: S.q, oninput: (e) => { S.q = e.target.value; clearTimeout(wait); wait = setTimeout(redraw, 120); } })),
      seg('kind', [['', 'All'], ['guest', 'Guest'], ['internal', 'Internal']]), lead() && select([[0, 'All departments'], ...meta.departments.map((d) => [d.id, d.name])], S.dept, { 'aria-label': 'Department', onchange: (e) => { S.dept = Number(e.target.value); redraw(); } }), h('span', { class: 'fill' }), seg('layout', [['board', 'Board', 'layout-grid'], ['list', 'List', 'list']], 'icons')), boardEl);
  drawBoard();
}
function drawBoard() {
  const q = S.q.trim().toLowerCase();
  const rows = tickets.filter((t) => inView(t) && (!S.kind || t.kind === S.kind) && (!q || [t.code, t.title, t.location, t.guest_name, t.assignee, t.category].some((x) => x?.toLowerCase().includes(q))));
  const sig = JSON.stringify([rows.map(({ used_ms, held_ms, ...t }) => t), S.layout, S.col, Math.floor(now() / 60e3)]);
  if (sig === drawn) return; drawn = sig;
  const focus = document.activeElement?.dataset?.id, scroll = $('.columns', boardEl)?.scrollLeft;
  const fresh = (t) => waiting(t) ? t.last_at : 0;
  const by = Object.groupBy(rows.toSorted((a, b) => fresh(b) - fresh(a)), (t) => t.status);
  const empty = !rows.length && h('div', { class: 'empty' }, icon(q || S.kind || S.dept ? 'search' : 'circle-check'), h('b', {}, q || S.kind || S.dept ? 'No tickets match' : 'All clear'), h('p', {}, q || S.kind || S.dept ? 'Try another search or filter.' : 'New tickets will appear here.'), !tickets.length && lead() && h('div', { class: 'chips' }, h('button', { onclick: () => go('rooms') }, icon('bed-double'), 'Check in guests'), me.role === 'grm' && h('button', { onclick: () => go('team') }, icon('users'), 'Add your team')));
  const tabs = h('div', { class: 'coltabs' }, [['', 'All', rows.length], ...COLUMNS.map((c) => [c, STATUS[c], by[c]?.length ?? 0])].map(([k, l, n]) => h('button', { 'aria-pressed': String(S.col === k), onclick: () => { S.col = k; drawBoard(); } }, l, h('em', {}, n))));
  boardEl.className = `boardwrap ${S.layout}`;
  put(boardEl, tickets.length ? tabs : '', !tickets.length ? empty : S.layout === 'board'
    ? h('div', { class: `columns ${S.col ? 'one' : ''}` }, COLUMNS.map((c) => column(c, by[c] ?? [])), empty && h('div', { class: 'only-small' }, empty))
    : empty || h('div', { class: 'table' }, h('table', {}, h('thead', {}, h('tr', {}, ['Ticket', 'Where', 'Department', 'Assigned to', 'Status', 'Due'].map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.filter((t) => !S.col || t.status === S.col).map((t) => h('tr', { onclick: attempt(() => openTicket(t.id)) }, h('td', {}, h('div', { class: 'cell' }, tile(t.icon, t.dept_id), h('div', {}, h('button', { class: 'plain', 'data-id': t.id }, t.title), h('small', {}, `${t.code}, ${t.category}`, flags(t)), preview(t)))), h('td', {}, t.location, t.guest_name && h('small', {}, t.guest_name)), h('td', {}, t.dept), h('td', {}, h('div', { class: 'cell' }, avatar(t.assignee, 'sm'), t.assignee ?? h('span', { class: 'muted' }, 'Nobody'))), h('td', {}, pill(t.status)), h('td', {}, due(t))))))));
  if (scroll) $('.columns', boardEl).scrollLeft = scroll;
  if (focus) $(`[data-id="${focus}"]`, boardEl)?.focus();
}
const pill = (s) => h('span', { class: `pill s-${s}` }, STATUS[s]);
const flags = (t) => [t.vip && h('span', { class: 'flag vip' }, icon('crown'), 'VIP'), t.priority === 'urgent' && h('span', { class: 'flag urgent' }, icon('flag'), 'Urgent'), t.priority === 'high' && !t.vip && h('span', { class: 'flag high' }, icon('flag'), 'High'), t.escalated && h('span', { class: 'flag urgent' }, icon('arrow-up-right'), 'Escalated')];
function due(t) {
  if (t.status === 'on_hold') return h('span', { class: 'due' }, icon('pause'), 'Paused');
  if (!LIVE.includes(t.status)) return h('span', { class: 'due' }, icon('check'), when(t.resolved_at ?? t.closed_at));
  const left = t.resolve_ms - t.used_ms;
  return left < 0 ? h('span', { class: 'due late' }, icon('clock'), `${dur(-left)} late`) : h('span', { class: `due ${left < t.resolve_ms / 4 ? 'soon' : ''}` }, icon('clock'), left < 60 * 60e3 ? `${dur(left)} left` : `Due ${when(t.due_at)}`);
}
// A card shows one mark at most: whatever needs attention first.
const said = (t) => t.last_message || 'Sent a photo';
const preview = (t) => waiting(t) && h('span', { class: 'said', title: 'New message from the guest' }, icon('message-circle'), h('span', {}, said(t)));
const mark = (t) => { const m = t.escalated ? ['urgent', 'arrow-up-right', 'Escalated'] : t.priority === 'urgent' ? ['urgent', 'flag', 'Urgent'] : t.priority === 'high' && !t.vip ? ['high', 'flag', 'High'] : null; return m && h('span', { class: `flag ${m[0]}` }, icon(m[1]), m[2]); };
const card = (t) => h('button', { class: `card ${waiting(t) ? 'waiting' : ''}`, draggable: 'true', 'data-id': t.id, onclick: attempt(() => openTicket(t.id)),
  ondragstart: (e) => { dragging = t; e.dataTransfer.setData('text/plain', t.code); e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('drag'); $$('.column').forEach((c) => c.classList.toggle('can', !!move(t, c.dataset.status))); },
  ondragend: (e) => { dragging = null; e.currentTarget.classList.remove('drag'); $$('.column').forEach((c) => c.classList.remove('can', 'over')); } },
h('span', { class: 'head' }, h('b', {}, t.location), t.vip && h('span', { class: 'flag vip', title: 'VIP guest' }, icon('crown')), h('span', { class: 'fill' }), avatar(t.assignee, 'sm')),
h('span', { class: 'title', title: `${t.category}: ${t.title}` }, t.title),
preview(t),
h('span', { class: 'foot' }, due(t), h('span', { class: 'fill' }), mark(t)));
// Which action does dropping a ticket on a column mean?
function move(t, to) {
  const step = { open: { resolved: 'reopen' }, acknowledged: { open: 'acknowledge' }, in_progress: { open: 'start', acknowledged: 'start', on_hold: 'resume' }, on_hold: { acknowledged: 'hold', in_progress: 'hold' }, resolved: { acknowledged: 'resolve', in_progress: 'resolve' } }[to]?.[t.status];
  return step;
}
const column = (status, rows) => h('section', { class: `column ${S.col === status ? 'show' : ''}`, 'data-status': status, 'aria-label': STATUS[status],
  ondragover: (e) => { if (dragging && move(dragging, status)) { e.preventDefault(); e.currentTarget.classList.add('over'); } }, ondragleave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('over'); },
  ondrop: attempt(async (e) => { e.preventDefault(); const t = dragging, a = move(t, status); dragging = null; await act(t, a); }) },
h('header', {}, h('i', { class: `dot s-${status}` }), h('h2', {}, STATUS[status]), h('em', {}, rows.length)), h('div', { class: 'cards' }, rows.map(card), !rows.length && h('p', { class: 'none' }, 'Nothing here')));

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
  const place = kind === 'guest' ? control({ name: 'stay_id', label: 'Guest', type: 'select', required: true, value: stayId ?? '', options: [['', 'Choose room and guest'], ...stays.map((s) => [s.id, `${s.room}, ${s.guest_name}${s.vip ? ' (VIP)' : ''}`])] }) : control({ name: 'location', label: 'Where?', required: true, max: 80, placeholder: 'Floor 3 pantry' });
  modal('New ticket', [lead() && h('div', { class: 'seg' }, [['guest', 'For a guest'], ['internal', 'Internal']].map(([k, l]) => h('button', { 'aria-pressed': String(k === kind), onclick: attempt(() => newTicket(k)) }, l))),
    kind === 'guest' && !stays.length ? h('p', { class: 'intro' }, 'No guests are checked in yet. Check one in under Rooms and guests.') : form([place,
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
    modal(`Room ${s.room} is ready`, [h('div', { class: 'welcome' }, h('b', {}, ctx.hotel), h('p', {}, `Welcome, ${s.guest_name}`), h('p', {}, 'Scan to report an issue'), svg, h('div', { class: 'codes' }, h('div', {}, 'Room', h('b', {}, s.room)), h('div', {}, 'PIN', h('b', { class: 'bigpin' }, s.pin))), h('small', {}, printed)),
      h('p', { class: 'intro' }, 'The PIN is shown only now. You can make a new one at any time.'), h('footer', {}, h('button', { onclick: () => print() }, icon('printer'), 'Print card'), h('button', { class: 'primary', onclick: closeModal }, 'Done'))]);
  };
  const checkIn = () => ask('Check in a guest', [{ name: 'room', label: 'Room number', required: true, max: 20 }, { name: 'guest_name', label: 'Guest name', required: true, max: 100 }, { name: 'phone', label: 'Mobile number (optional)', type: 'tel', max: 30, hint: 'Lets the guest sign in with a code.' }, { name: 'vip', label: 'VIP guest', type: 'checkbox' }], 'Check in', async (d) => { const s = await api('stays', d); await roomsPage(); pin(s); });
  put(main, bar('Rooms and guests', h('button', { onclick: checkIn }, icon('key-round'), h('span', {}, 'Check in'))), h('div', { class: 'page' }, rows.length ? h('div', { class: 'rooms' }, rows.map((s) => {
    const mine = tickets.filter((t) => t.stay_id === s.id);
    return h('article', { class: 'roomcard' }, h('header', {}, h('b', { class: 'no' }, s.room), s.vip === 1 && h('span', { class: 'flag vip' }, icon('crown'), 'VIP'), h('button', { class: 'ghost square', 'aria-label': `Options for room ${s.room}`, onclick: (e) => menu(e.currentTarget, [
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
    put(out, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Ticket', 'Where', 'Done by', 'Closed', 'Rating'].map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((t) => h('tr', { onclick: attempt(() => openTicket(t.id)) }, h('td', {}, h('div', { class: 'cell' }, tile(t.icon, t.dept_id), h('div', {}, h('button', { class: 'plain' }, t.title), h('small', {}, t.code)))), h('td', {}, t.location, t.guest_name && h('small', {}, t.guest_name)), h('td', {}, t.assignee ?? t.dept), h('td', {}, t.status === 'cancelled' ? 'Cancelled ' : '', when(t.closed_at)), h('td', {}, t.rating ? h('span', { class: 'rating' }, icon('star'), t.rating) : ''))))) : h('div', { class: 'empty' }, icon('history'), h('b', {}, 'No closed tickets found')));
  });
  put(main, bar('Closed tickets'), h('div', { class: 'tools' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: 'Search room, guest or ticket', 'aria-label': 'Search closed tickets', value: S.hq ?? '', oninput: (e) => { S.hq = e.target.value; clearTimeout(wait); wait = setTimeout(load, 200); } }))), h('div', { class: 'page flush' }, out));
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
  put(main, bar('Team', h('button', { onclick: add }, icon('plus'), h('span', {}, 'Add person'))), h('div', { class: 'page' }, h('div', { class: 'table' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Role', 'Department', 'Open tickets', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((u) => h('tr', { class: `still ${u.active ? '' : 'off'}` },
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
