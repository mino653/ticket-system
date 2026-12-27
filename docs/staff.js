// The staff board: four columns, a slide-over ticket panel, and live updates.
// Check-in, closed tickets, reports, team and request types are on the manage page.
import { h, put, api, net, toast, attempt, sendOnEnter, dur, when, now, cap, $, $$ } from './ui.js?v=3b0c3b73ca';

let me = null, demo = null, meta = null, hotel, timer, tickets = [], done = [], responses = [], unread = null, drawn = '', known = null;
let tabPicked = false, openId = null, openT = null, shownId = null, shownThread = null, pending = null, sig = '', toGuest = true, onPane = 'chat', dragged = null, loadSeq = 0;
const view = { filter: 'all', q: '', internal: false };
const LIVE = ['open', 'acknowledged', 'in_progress', 'on_hold'];
const COLUMN = { open: 'new', acknowledged: 'progress', in_progress: 'progress', on_hold: 'waiting', resolved: 'resolved', closed: 'resolved' };
// What it takes to move a ticket into a column, from where it is now.
const PATH = {
  new: { resolved: ['reopen'], closed: ['reopen'] },
  progress: { open: ['start'], acknowledged: ['start'], on_hold: ['resume'], resolved: ['reopen', 'start'] },
  waiting: { open: ['start', 'hold'], acknowledged: ['hold'], in_progress: ['hold'] },
  resolved: { open: ['start', 'resolve'], acknowledged: ['resolve'], in_progress: ['resolve'], on_hold: ['resume', 'resolve'] },
};
const show = (el, on, display = 'flex') => { $(el).classList.toggle('hidden', !on); $(el).classList.toggle(display, on); };
const say = (id, msg = '') => { $(id).textContent = msg; };
const sym = (name, cls = '') => h('span', { class: `material-symbols-outlined ${cls}`, 'aria-hidden': 'true' }, name);
const waitingReply = (t) => t.last_from === 'guest' && LIVE.includes(t.status);
const said = (t) => t.last_message || 'Sent a photo';
const phone = () => matchMedia('(max-width: 767px)').matches;
const roleName = () => ({ grm: 'Duty Manager', gre: 'Guest Services', hod: `${me.dept} lead`, staff: me.dept })[me.role];

// ---- Cards
// The design's four words for priority, from what the system records.
function priority(t) {
  if (t.priority === 'urgent') return ['Safety & security', 'Key card & room'].includes(t.category) ? ['Emergency', 'bg-light-error-container text-light-on-error-container'] : ['Urgent', 'bg-warning-container text-on-warning-container'];
  if (t.priority === 'low') return ['Routine', 'bg-light-surface-container-highest text-light-on-surface-variant'];
  return [t.priority === 'high' && t.kind === 'internal' ? 'High' : 'Soon', 'bg-light-secondary-container text-light-on-secondary-container'];
}
const isUrgent = (t) => t.priority === 'urgent';
const badge = ([label, tone]) => h('span', { class: `inline-flex items-center px-sm py-xs rounded-full font-body text-label-sm ${tone}` }, label);
const ago = (at) => { const m = Math.max(0, Math.round((now() - at) / 60e3)); return m < 1 ? 'now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`; };
// The one thing most likely to be done next with this ticket.
function nextStep(t) {
  const can = (a) => t.actions.includes(a);
  if (waitingReply(t) && can('comment')) return ['Reply', () => replyTo(t.id)];
  if ((t.status === 'open' || t.status === 'acknowledged') && can('start')) return ['Start work', () => quick(t, 'start')];
  if (t.status === 'in_progress' && can('resolve')) return ['Resolve', async () => { await openTicket(t.id); await moveTo('resolved'); }];
  if (t.status === 'on_hold' && can('resume')) return ['Resume', () => quick(t, 'resume')];
  return null;
}
async function quick(t, action) {
  try { await api(`tickets/${t.id}`, { action }); } finally { await refresh(); }
  toast(`${t.location} is now In Progress.`, phone() ? ['Show', () => showColumn('progress')] : null);
}
async function replyTo(id) {
  await openTicket(id); audience(true); $('#drawer-note-input').focus();
}
function card(t) {
  const text = t.details || (t.title === t.category ? '' : t.category), reply = waitingReply(t), next = nextStep(t);
  const late = t.breached && LIVE.includes(t.status);
  return h('article', { 'data-id': t.id, draggable: matchMedia('(pointer: fine)').matches ? 'true' : null, class: `card ticket ${reply ? 'ticket-reply' : ''}`,
    onclick: attempt(() => openTicket(t.id)), ondragstart: (e) => { dragged = t; e.dataTransfer.setData('text/plain', t.code); }, ondragend: () => { dragged = null; } },
  h('div', { class: 'flex items-center justify-between gap-sm' }, h('span', { class: 'font-mono text-mono-sm text-light-on-surface-variant tabular-nums truncate' }, `${t.code} · ${t.location}`),
    h('span', { class: 'flex items-center gap-xs shrink-0' }, t.vip ? badge(['VIP', 'bg-warning-container text-on-warning-container']) : '', badge(priority(t)))),
  h('h3', { class: 'font-body text-title-md break-words' }, h('button', { type: 'button', class: 'open text-left cursor-pointer' }, t.title)),
  text ? h('p', { class: 'font-body text-body-md text-light-on-surface-variant line-clamp-2 break-words' }, text) : '',
  reply ? h('p', { class: 'said flex items-start gap-xs rounded-sm bg-success-container text-on-success-container px-sm py-xs font-body text-body-md' }, sym('chat_bubble', 'text-[16px] mt-0.5 shrink-0'), h('span', { class: 'line-clamp-1 break-all' }, said(t))) : '',
  h('div', { class: 'flex flex-wrap gap-xs empty:hidden' },
    t.status === 'on_hold' && t.hold_reason ? badge([t.hold_reason, 'bg-warning-container text-on-warning-container']) : '',
    t.escalated && LIVE.includes(t.status) ? badge(['Escalated', 'bg-light-error-container text-light-on-error-container']) : ''),
  h('div', { class: 'mt-auto pt-sm border-t border-light-outline-variant flex items-center justify-between gap-sm' },
    h('div', { class: 'flex flex-col min-w-0' },
      h('span', { class: 'font-body text-label-sm truncate' }, t.assignee ?? 'Unassigned'),
      h('span', { class: `font-mono text-mono-sm tabular-nums ${late ? 'text-light-error' : 'text-light-on-surface-variant'}` }, t.status === 'resolved' ? 'Guest to confirm' : late ? `Late · ${ago(t.created_at)}` : ago(t.created_at))),
    next ? h('button', { type: 'button', class: `quick btn shrink-0 ${next[0] === 'Reply' ? 'btn-primary' : ''}`, onclick: attempt(async (e) => {
      e.stopPropagation(); const button = e.currentTarget; button.disabled = true;
      try { await next[1](); } finally { button.disabled = false; }
    }) }, next[0]) : ''));
}
// Live tickets, plus what was finished today even after the guest confirmed it.
const everything = () => [...tickets, ...done.filter((d) => !tickets.some((t) => t.id === d.id))];
function draw() {
  const kind = view.internal ? 'internal' : 'guest', all = everything().filter((t) => t.kind === kind);
  const shown = all.filter((t) => (!view.q || [t.location, t.code, t.title, t.category, t.guest_name, t.assignee].some((x) => x?.toLowerCase().includes(view.q)))
    && (view.filter === 'all' || (view.filter === 'urgent' ? isUrgent(t) : view.filter === 'mine' ? t.assignee_id === me.id : t.category === view.filter)));
  const midnight = new Date(now()).setHours(0, 0, 0, 0), times = responses.filter((r) => r[0] === kind).map((r) => r[1]);
  say('#kpi-active', all.filter((t) => LIVE.includes(t.status)).length);
  say('#kpi-urgent', all.filter((t) => LIVE.includes(t.status) && isUrgent(t)).length);
  say('#kpi-response', times.length ? dur(times.reduce((a, b) => a + b, 0) / times.length).replace(' min', 'm').replace(' h', 'h') : '–');
  say('#kpi-resolved', all.filter((t) => t.resolved_at >= midnight && t.status !== 'cancelled').length);
  const next = JSON.stringify([shown.map(({ used_ms, held_ms, ...t }) => t), Math.floor(now() / 60e3)]);
  if (next === drawn) return; drawn = next;
  const focused = document.activeElement?.closest?.('.card')?.dataset.id;
  const counts = {};
  // A guest waiting for an answer comes first, newest message on top; then the newest tickets.
  const sorted = shown.toSorted((a, b) => (waitingReply(b) ? b.last_at : 0) - (waitingReply(a) ? a.last_at : 0) || b.created_at - a.created_at);
  for (const key of ['new', 'progress', 'waiting', 'resolved']) {
    const mine = sorted.filter((t) => COLUMN[t.status] === key);
    say(`#count-${key}`, mine.length); say(`#tab-count-${key}`, mine.length); counts[key] = mine.length;
    put($(`#col-${key}`), mine.length ? mine.map(card) : h('p', { class: 'py-xl text-center font-body text-body-md text-light-on-surface-variant' }, 'Nothing here'));
  }
  if (focused) $(`.card[data-id="${focused}"] .open`)?.focus();
  // The first time, a phone opens on the first column that has something in it.
  if (!tabPicked) { tabPicked = true; showColumn(Object.keys(counts).find((k) => counts[k]) ?? 'new'); }
}
function showColumn(key) {
  $('#kanban-board').dataset.show = key;
  for (const tab of $$('.tab')) tab.setAttribute('aria-selected', tab.dataset.tab === key);
}

// ---- Loading
export async function refresh() {
  if (!me) return;
  const [live, sum] = await Promise.all([api('tickets'), api(`summary?since=${new Date(now()).setHours(0, 0, 0, 0)}`)]);
  if (!me) return;
  tickets = live; done = sum.done; responses = sum.responses;
  draw(); await alerts(announce());
  if (openId && $('#ticket-drawer').open) await fill();
}
// A popup for what has just arrived from a guest: a new request, or what they wrote.
function announce() {
  const before = known; known = new Map([...(before ?? []), ...done.map((t) => [t.id, 0]), ...tickets.map((t) => [t.id, waitingReply(t) ? t.last_at : 0])]);
  if (!before) return false;
  const t = tickets.filter((x) => (before.has(x.id) ? waitingReply(x) && x.last_at > before.get(x.id) : x.kind === 'guest' && x.status === 'open')).sort((a, b) => (b.last_at ?? b.created_at) - (a.last_at ?? a.created_at))[0];
  if (!t || ($('#ticket-drawer').open && t.id === openId)) return false;
  toast(waitingReply(t) ? `${t.location}: ${said(t)}` : `${t.location}: new request, ${t.title}`, ['Open', attempt(() => openTicket(t.id))], 12e3);
  return true;
}
async function alerts(announced) {
  const a = await api('alerts'), n = a.items[0];
  show('#bell-count', a.unread > 0); say('#bell-count', a.unread > 99 ? '99+' : a.unread);
  put($('#alerts-menu'), a.items.length ? a.items.slice(0, 25).map((i) => h('button', { type: 'button', class: `w-full text-left px-md py-sm rounded-sm hover:bg-light-surface-container-low flex flex-col gap-xs cursor-pointer ${i.is_read ? '' : 'bg-success-container/40'}`, onclick: attempt(async () => { $('#alerts-menu').hidePopover(); await openTicket(i.ticket_id); }) },
    h('span', { class: 'font-body text-body-md' }, i.text), h('span', { class: 'font-body text-label-sm text-light-on-surface-variant' }, when(i.at)))) : h('p', { class: 'px-md py-sm font-body text-body-md text-light-on-surface-variant' }, 'No alerts yet.'));
  if (!announced && unread != null && a.unread > unread && n && !($('#ticket-drawer').open && n.ticket_id === openId)) toast(n.text, ['Open', attempt(() => openTicket(n.ticket_id))], 12e3);
  unread = a.unread;
}

// ---- Ticket panel
const photos = new Map();
function photo(id) {
  const img = h('img', { alt: 'Photo on this ticket', class: 'rounded-sm max-h-64' });
  if (!photos.has(id)) photos.set(id, fetch(`/api/staff/photos/${id}`).then(async (r) => { if (!r.ok) throw new Error(); return URL.createObjectURL(await r.blob()); }));
  photos.get(id).then((src) => { img.src = src; }, () => { photos.delete(id); img.alt = 'This photo could not be loaded'; });
  return img;
}
async function openTicket(id) {
  openId = id; sig = '';
  if ($('#toast').matches(':popover-open')) $('#toast').hidePopover();
  if (shownId !== id) { shownId = id; $('#drawer-note-input').value = ''; audience(true); }
  cancelMove(); pane('chat');
  if (!await fill()) return;
  if (!$('#ticket-drawer').open) $('#ticket-drawer').showModal();
  toLatest();
}
const toLatest = () => { const body = $('#drawer-body'); body.scrollTop = body.scrollHeight; };
function pane(name) {
  onPane = name;
  show('#pane-chat', name === 'chat'); show('#pane-details', name === 'details');
  for (const tab of $$('.ptab')) tab.setAttribute('aria-selected', tab.dataset.pane === name);
  composer();
}
// The message box is there on the chat, unless a status change is being written.
function composer() { show('#drawer-note-form', onPane === 'chat' && !pending && !!openT?.actions.includes('comment')); }
function options(select, list, value) {
  const sigOf = JSON.stringify([list, value]);
  if (select.dataset.sig === sigOf) return; select.dataset.sig = sigOf;
  put(select, list.map(([v, l]) => h('option', { value: v }, l))); select.value = value ?? '';
}
const movable = (t, to) => { const path = PATH[to][t.status]; return path && t.actions.includes(path[0]); };
async function fill() {
  const id = openId, seq = ++loadSeq, t = await api(`tickets/${id}`);
  if (id !== openId || seq !== loadSeq) return false;
  openT = t;
  const { used_ms, held_ms, ...rest } = t, next = JSON.stringify(rest) + Math.floor(now() / 60e3); if (next === sig) return true; sig = next;
  const can = (a) => t.actions.includes(a), guest = t.kind === 'guest', first = t.events[0];
  say('#drawer-id', t.code); say('#drawer-title', t.title);
  const state = t.status === 'cancelled' ? 'Cancelled' : t.status === 'closed' ? 'Closed' : t.status === 'resolved' ? 'Done, waiting for confirmation' : t.status === 'on_hold' ? `Waiting: ${t.hold_reason}` : t.breached ? `Late by ${dur(t.used_ms - t.resolve_ms)}` : `${dur(t.resolve_ms - t.used_ms)} left to finish`;
  say('#drawer-state', state); $('#drawer-state').classList.toggle('text-light-error', LIVE.includes(t.status) && t.breached);
  say('#drawer-unit', t.location);
  say('#drawer-guest', guest ? `${t.guest_name}${t.vip ? ' (VIP)' : ''}` : `Raised by ${t.requester ?? 'staff'}`);
  say('#drawer-category', t.category); say('#drawer-entry', t.entry_ok == null ? 'Not stated' : t.entry_ok ? 'Permission granted' : 'Knock / call first');
  $('#entry-line').classList.toggle('hidden', !guest);
  say('#drawer-desc', t.details || t.title);
  say('#drawer-desc-by', `${first?.actor ?? t.requester ?? t.guest_name} · ${when(t.created_at)}`);
  put($('#drawer-photo'), first?.photo ? photo(first.photo) : '');

  for (const b of $$('.step')) {
    const current = COLUMN[t.status] === b.dataset.status;
    b.setAttribute('aria-current', current); b.disabled = !movable(t, b.dataset.status) && !current;
  }
  const team = meta.staff.filter((u) => u.dept_id === t.dept_id);
  options($('#drawer-assignee'), [['', 'Unassigned'], ...team.map((u) => [u.id, `${u.name} (${t.dept})`]), ...(t.assignee_id && !team.some((u) => u.id === t.assignee_id) ? [[t.assignee_id, t.assignee]] : [])], t.assignee_id ?? '');
  options($('#drawer-priority'), meta.priorities.map((p) => [p, cap(p)]), t.priority);
  const types = meta.categories.filter((c) => c.audience === 'both' || c.audience === t.kind).map((c) => [c.id, c.name]);
  options($('#drawer-type'), types.some(([v]) => v === t.category_id) ? types : [...types, [t.category_id, t.category]], t.category_id);
  $('#drawer-assignee').disabled = !can('assign'); $('#drawer-priority').disabled = !can('priority'); $('#drawer-type').disabled = !can('reroute');

  const thread = $('#drawer-notes'), later = t.events.slice(1);
  // The guest on the left, the hotel on the right. Notes the guest can't see are amber.
  const updates = later.filter((e) => e.type === 'comment').map((e) => {
    const fromGuest = e.actor_kind === 'guest', team = !fromGuest && guest && !e.guest_visible;
    const tag = !guest || fromGuest ? '' : team ? 'Team only' : 'Sent to guest';
    return h('div', { class: `note msg ${fromGuest ? 'msg-them' : team ? 'msg-team' : 'msg-us'}` },
      e.text ? h('p', { class: 'whitespace-pre-wrap' }, e.text) : '', e.photo ? photo(e.photo) : '',
      h('span', { class: 'meta' }, [e.actor, when(e.at), tag].filter(Boolean).join(' · ')));
  });
  const history = later.filter((e) => e.type !== 'comment').map((e) => h('p', { class: `font-body text-label-sm ${e.type === 'alert' ? 'text-light-error' : 'text-light-on-surface-variant'}` }, `${e.actor_kind === 'system' ? e.text : `${e.actor}: ${e.text}`} · ${when(e.at)}`));
  const count = thread.querySelectorAll('.note').length;
  put(thread, updates);
  // Follow a message that has just arrived, but don't move for a change of status.
  if (updates.length > count && shownThread === t.id && onPane === 'chat' && $('#ticket-drawer').open) toLatest();
  shownThread = t.id;
  show('#drawer-history-box', history.length > 0);
  put($('#drawer-history'), history);
  composer();
  show('#note-audience', guest, 'inline-flex'); noteLabels();

  const link = (label, run, tone = '') => h('button', { type: 'button', class: `btn ${tone}`, onclick: attempt(run) }, label);
  put($('#drawer-links'),
    can('close') ? link('Confirm and close', () => act({ action: 'close' })) : '',
    can('escalate') ? link('Escalate to manager', () => askMove({ actions: ['escalate'], label: 'What does the manager need to know?' })) : '',
    can('cancel') ? link('Cancel ticket', () => askMove({ actions: ['cancel'], label: 'Why is it being cancelled?' }), 'text-light-error') : '');
  return true;
}
async function act(body) {
  await api(`tickets/${openId}`, body); sig = ''; await refresh();
}
// Some steps need a few words first: what was done, why it is waiting.
function askMove(move) {
  pending = move;
  const hold = move.actions.includes('hold');
  show('#move-reason-row', hold);
  if (hold) options($('#move-reason'), meta.hold_reasons.map((r) => [r, r]), meta.hold_reasons[0]);
  say('#move-note-label', move.label ?? (hold ? 'Note (optional)' : move.actions.includes('resolve') ? 'What was done?' : 'What still needs doing?'));
  $('#move-note').value = ''; $('#move-note').required = !hold; show('#move-form', true);
  composer(); $('#drawer-body').scrollTop = 0; $(hold ? '#move-reason' : '#move-note').focus();
}
function cancelMove() { pending = null; show('#move-form', false); composer(); }
async function run(actions, extra = {}) {
  try { for (const action of actions) await api(`tickets/${openId}`, { action, ...extra }); } finally { sig = ''; await refresh(); }
}
async function moveTo(to) {
  const t = openT, actions = PATH[to][t.status];
  if (!actions || !t.actions.includes(actions[0])) return;
  if (actions.some((a) => ['hold', 'resolve', 'reopen'].includes(a))) return askMove({ actions });
  cancelMove(); await run(actions);
}
function audience(value) {
  toGuest = value;
  for (const b of $$('.audience')) b.setAttribute('aria-pressed', (b.dataset.guest === 'true') === value);
  noteLabels();
}
function noteLabels() {
  const guest = openT?.kind === 'guest' && toGuest;
  $('#drawer-note-form').dataset.team = openT?.kind === 'guest' && !toGuest;
  say('#note-btn', guest ? 'Send' : 'Add Note');
  $('#drawer-note-input').placeholder = guest ? `Write to ${openT.guest_name}...` : openT?.kind === 'guest' ? 'Only staff can see this...' : 'Add an update for the team...';
}

// ---- Header menus
function accountMenu() {
  const item = (label, run) => h('button', { type: 'button', class: 'w-full text-left px-md py-sm rounded-sm font-body text-label-lg hover:bg-light-surface-container-low cursor-pointer', onclick: attempt(async () => { $('#account-menu').hidePopover(); await run(); }) }, label);
  const go = (query) => () => { location.href = `${document.body.dataset.manage}?${query}`; };
  const lead = ['grm', 'gre'].includes(me.role), line = () => h('hr', { class: 'my-xs border-light-outline-variant' });
  put($('#account-menu'),
    h('p', { class: 'px-md py-sm font-body text-label-lg' }, `${me.name} · ${roleName()}`), line(),
    lead ? item('Apartments and guests', go('page=rooms')) : '',
    item('Closed tickets', go('page=history')),
    me.role !== 'staff' ? item('Reports', go('page=reports')) : '',
    me.role === 'grm' ? [item('Team', go('page=team')), item('Request types', go('page=types')), item('Hotel name', async () => { const name = prompt('Hotel name, shown to guests and staff', hotel); if (name?.trim()) { await api('settings', { hotel: name }); await start(); } })] : '',
    item('Change my password', () => { $('#password-form').reset(); say('#password-error'); $('#password-dialog').showModal(); }),
    demo ? [line(), h('p', { class: 'px-md py-xs font-body text-label-sm text-light-on-surface-variant' }, 'Demo: see it as'), demo.staff.map((a) => item(a.label, async () => { await signIn(a); toast(`Now viewing as ${a.label}.`); })), demo.reset ? item('Start the demo again', () => demo.reset()) : ''] : '',
    line(), item('Sign out', async () => { await api('logout', {}); signedOut(); }));
}

// ---- Start
function signedOut(message) {
  me = null; clearInterval(timer); unread = null; known = null; drawn = ''; openId = openT = shownId = null;
  for (const id of ['#ticket-drawer', '#password-dialog']) if ($(id).open) $(id).close();
  show('#board', false); show('#header-actions', false); show('#bottom-nav', false); show('#signin', true);
  say('#signin-note', message ?? 'Use your work email and password.');
  signUp(false); show('#demo-signin', !!demo); if (demo) say('#demo-code', demo.join);
}
net.onSignedOut = () => me && signedOut('You have been signed out. Please sign in again.');
async function signIn(details) { await api('login', details); await start(); }
async function signUp(on) {
  show('#signup-form', on); show('#signin-form', !on);
  say('#signup-toggle', on ? 'I already have an account' : 'New here? Create your account');
  if (on) put($('#signup-dept'), (await api('departments')).map((d) => h('option', { value: d.id }, d.name)));
}
async function start() {
  const r = await api('me'); net.skew = r.now - Date.now(); demo = r.demo && { ...r.demo, ...globalThis.demoExtras }; me = r.me; hotel = r.hotel;
  if (hotel !== 'Hotel') { say('#hotel-name', hotel); document.title = `Staff Ticket Board — ${hotel}`; }
  clearInterval(timer); unread = null; known = null; drawn = '';
  if (!me) return false;
  if ($('#ticket-drawer').open) $('#ticket-drawer').close();
  meta = await api('meta'); tabPicked = false;
  show('#signin', false); show('#board', true); show('#header-actions', true); show('#bottom-nav', true);
  say('#who', `${me.name} · ${roleName()}`); say('#initials', me.name.split(' ').map((w) => w[0]).slice(0, 2).join(''));
  for (const id of ['#rooms-link', '#nav-rooms']) $(id).classList.toggle('!hidden', !['grm', 'gre'].includes(me.role));
  accountMenu(); await refresh();
  timer = setInterval(() => !document.hidden && refresh().catch(() => {}), 5e3);
  return true;
}

const page = document.body.dataset;
for (const [ids, href] of [[['#rooms-link', '#nav-rooms'], `${page.manage}?page=rooms`], [['#new-link', '#nav-new'], `${page.manage}?page=rooms&new=1`]]) for (const id of ids) $(id).href = href;
$('#nav-board').onclick = (e) => { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }); };
for (const tab of $$('.tab')) tab.onclick = () => { showColumn(tab.dataset.tab); scrollTo({ top: 0 }); };
$('#signin-form').onsubmit = async (e) => { e.preventDefault(); say('#signin-error'); try { await signIn({ email: $('#signin-email').value, password: $('#signin-password').value }); $('#signin-password').value = ''; } catch (x) { say('#signin-error', x.message); } };
$('#signup-toggle').onclick = attempt(() => signUp($('#signup-form').classList.contains('hidden')));
$('#signup-form').onsubmit = async (e) => {
  e.preventDefault(); say('#signup-error');
  const value = (id) => $(`#signup-${id}`).value;
  try {
    await api('register', { name: value('name'), email: value('email'), password: value('password'), dept_id: Number(value('dept')), code: value('code') });
    $('#signup-form').reset(); await start();
  } catch (x) { say('#signup-error', x.message); }
};
$('#demo-enter').onclick = attempt(() => signIn(demo.staff.find((x) => x.as === 'grm')));
$('#password-form').onsubmit = async (e) => { e.preventDefault(); say('#password-error'); try { await api('password', { current: $('#password-current').value, password: $('#password-new').value }); $('#password-dialog').close(); toast('Password changed.'); } catch (x) { say('#password-error', x.message); } };
$('#password-cancel').onclick = () => $('#password-dialog').close();
$('#board-search').oninput = (e) => { view.q = e.target.value.trim().toLowerCase(); draw(); };
const choose = (buttons, chosen) => { for (const b of buttons) b.setAttribute('aria-pressed', b === chosen); };
for (const c of $$('.chip')) c.onclick = () => { view.filter = c.dataset.filter; choose($$('.chip'), c); draw(); };
for (const b of $$('.kind')) b.onclick = () => {
  view.internal = b.dataset.kind === 'internal'; choose($$('.kind'), b);
  say('#board-title', view.internal ? 'Internal Ticket Board' : 'Guest Ticket Board'); draw();
};
for (const column of $$('.column')) {
  column.ondragover = (e) => { if (dragged && PATH[column.dataset.column][dragged.status]) e.preventDefault(); };
  column.ondrop = attempt(async (e) => {
    e.preventDefault(); const t = dragged; dragged = null; if (!t) return;
    openId = t.id; sig = ''; cancelMove(); await fill();
    if (!movable(openT, column.dataset.column)) return toast('Your role does not allow that move.');
    await moveTo(column.dataset.column);
    if (pending) { shownId = t.id; audience(true); $('#ticket-drawer').showModal(); $('#move-note').focus(); }
  });
}
for (const tab of $$('.ptab')) tab.onclick = () => { pane(tab.dataset.pane); if (tab.dataset.pane === 'chat') toLatest(); else $('#drawer-body').scrollTop = 0; };
$('#close-drawer-btn').onclick = () => $('#ticket-drawer').close();
$('#ticket-drawer').onclick = (e) => { if (e.target === $('#ticket-drawer')) $('#ticket-drawer').close(); }; // a click beside the panel
$('#ticket-drawer').onclose = () => { openId = null; cancelMove(); };
for (const b of $$('.step')) b.onclick = attempt(() => moveTo(b.dataset.status));
$('#move-cancel').onclick = cancelMove;
$('#move-form').onsubmit = attempt(async (e) => {
  e.preventDefault(); if (!pending || $('#move-confirm').disabled) return;
  const note = $('#move-note').value.trim(), { actions } = pending;
  if ($('#move-note').required && !note) return $('#move-note').focus();
  $('#move-confirm').disabled = true;
  try {
    for (const action of actions) await api(`tickets/${openId}`, { action, note, reason: $('#move-reason').value });
    cancelMove();
  } finally { $('#move-confirm').disabled = false; sig = ''; await refresh(); }
});
$('#drawer-assignee').onchange = attempt((e) => act({ action: 'assign', user_id: e.target.value ? Number(e.target.value) : null }));
$('#drawer-priority').onchange = attempt((e) => act({ action: 'priority', priority: e.target.value }));
$('#drawer-type').onchange = attempt((e) => act({ action: 'reroute', category_id: Number(e.target.value) }));
for (const b of $$('.audience')) b.onclick = () => { audience(b.dataset.guest === 'true'); $('#drawer-note-input').focus(); };
$('#drawer-note-input').onkeydown = sendOnEnter;
$('#drawer-note-form').onsubmit = attempt(async (e) => {
  e.preventDefault(); const input = $('#drawer-note-input'), note = input.value.trim();
  if (!note || $('#note-btn').disabled) return input.focus();
  $('#note-btn').disabled = true;
  try { await act({ action: 'comment', note, to_guest: toGuest }); input.value = ''; } finally { $('#note-btn').disabled = false; }
});
addEventListener('data-changed', () => refresh().catch(() => {})); // demo: another tab saved something
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });

try {
  // Sign-in is always asked for. A demo link ending ?as=grm goes straight in, for testing.
  if (!await start()) {
    const a = demo?.staff.find((x) => x.as === new URLSearchParams(location.search).get('as'));
    if (a) await signIn(a); else signedOut();
  }
} catch (e) { signedOut(); say('#signin-error', e.message); }
