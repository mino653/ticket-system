import { h, put, icon, api, toast, attempt, modal, closeModal, form, sendOnEnter, chips, photoPicker, photo, tile, dur, time, when, now, $ } from './ui.js';

let ctx, listEl, asideEl, seen = '', replies = null;
const full = (t) => t.title === t.category ? t.title : `${t.category}: ${t.title}`;
const LIVE = ['open', 'acknowledged', 'in_progress', 'on_hold'];
const STEP = { open: 0, acknowledged: 1, in_progress: 2, on_hold: 2, resolved: 3, closed: 3 };
const headline = (t) => ({
  open: 'We have your request', acknowledged: 'Someone is on it', in_progress: 'Being taken care of', on_hold: 'Paused for now', resolved: 'Done. All good?', closed: 'Finished', cancelled: 'Cancelled' })[t.status];
const eta = (t) => t.status === 'on_hold' ? 'We will continue as soon as we can' : !LIVE.includes(t.status) ? '' : t.breached ? 'Taking longer than usual, sorry. Our team knows.' : `Expected by ${time(t.due_at)}`;
const steps = (t) => h('div', { class: 'steps', role: 'img', 'aria-label': `Step ${STEP[t.status] + 1} of 4: ${headline(t)}` }, [0, 1, 2, 3].map((i) => h('i', { class: i <= STEP[t.status] && 'on' })));

// Departments in the order guests need them: room, food, front desk, repairs, then the rest.
const ORDER = [2, 4, 5, 3, 6, 1, 7];

export async function guestApp(c) {
  ctx = c; seen = ''; replies = null;
  const hour = new Date(now()).getHours(), hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  listEl = h('div', { class: 'requests' }); asideEl = h('section', { class: 'mine', hidden: true }, h('h2', {}, 'Your requests'), listEl);
  put(ctx.root, h('div', { class: 'guest' },
    h('header', {}, h('div', { class: 'in' }, h('div', { class: 'top' }, h('b', {}, ctx.hotel), ctx.account()), h('h1', {}, `${hello}, ${ctx.me.name.split(' ')[0]}`), h('p', {}, `Room ${ctx.me.room}. What can we do for you?`))),
    h('main', { class: 'in' }, asideEl,
      h('section', { class: 'services' }, h('h2', {}, 'What do you need?'), h('div', { class: 'grid' }, ORDER.flatMap((d) => ctx.meta.categories.filter((k) => k.dept_id === d)).map((k) => h('button', { onclick: () => request(k) }, tile(k.icon, k.dept_id), h('span', {}, k.name))))))));
  await refresh();
  const wanted = Number(new URLSearchParams(location.search).get('t'));
  if (wanted) await open(wanted).catch((e) => toast(e.message));
}
export async function refresh() {
  const all = await api('tickets'), sig = JSON.stringify(all) + Math.floor(now() / 60e3);
  if (sig !== seen) { seen = sig; draw(all); }
  const latest = new Map(all.filter((t) => t.last_from === 'staff').map((t) => [t.id, t.last_message]));
  const fresh = replies && [...latest].find(([id, text]) => replies.get(id) !== text && !($('#drawer').open && id === openId));
  replies = latest;
  if (fresh) toast('New message from the hotel', ['Open', () => open(fresh[0])]);
  if (openId && $('#drawer').open) await fill();
}
function draw(all) {
  const active = all.filter((t) => LIVE.includes(t.status) || t.status === 'resolved'), past = all.filter((t) => !active.includes(t));
  const wasOpen = $('details', listEl)?.open;
  asideEl.hidden = !all.length;
  put(listEl, ...active.map((t) => h('button', { class: `req ${t.status === 'resolved' ? 'ready' : ''}`, onclick: attempt(() => open(t.id)) },
    tile(t.icon, ctx.meta.categories.find((k) => k.name === t.category)?.dept_id ?? 1, 'plain'),
    h('span', { class: 'what' }, h('b', {}, full(t)), h('span', {}, t.last_from === 'staff' && t.status !== 'resolved' ? `Hotel: ${t.last_message || 'Sent a photo'}` : [headline(t), eta(t)].filter(Boolean).join('. '))), icon('chevron-right'), steps(t))),
  ...(past.length ? [h('details', { open: wasOpen }, h('summary', {}, `Earlier requests (${past.length})`), past.map((t) => h('button', { class: 'req old', onclick: attempt(() => open(t.id)) }, h('span', { class: 'what' }, h('b', {}, full(t)), h('span', {}, `${headline(t)}, ${when(t.closed_at ?? t.created_at)}`)), icon('chevron-right'))))] : []));
}
function request(k) {
  const pick = k.choices ? chips(k.choices.split('|')) : null, cam = photoPicker();
  modal(k.name, [h('p', { class: 'intro' }, k.icon === 'shield-alert' ? 'If anyone is in danger, call reception now instead of using this form.' : `Usually done within ${dur(k.resolve_min * 60e3)}.`),
    form([pick ? pick.el : h('span'), { name: 'details', label: pick ? 'Anything to add? (optional)' : 'How can we help?', type: 'textarea', required: !pick, placeholder: pick ? 'How many, what time, where it is' : '' }, cam.el], 'Send request', async (d) => {
      const t = await api('tickets', { category_id: k.id, details: d.details, title: pick?.get() ?? '', photo: cam.photo });
      closeModal(); toast('Sent. We are on it.'); await refresh(); await open(t.id);
    })]);
}

// ---- One request: progress, chat, rating
let openId, thread, top, foot, last;
async function open(id) {
  openId = id; last = ''; const d = $('#drawer');
  top = h('div', { class: 'gtop' }); thread = h('div', { class: 'thread', tabindex: 0, 'aria-label': 'Messages' }); foot = h('div', { class: 'gfoot' });
  d.className = 'drawer guestview'; put(d, top, thread, foot); d.setAttribute('aria-label', 'Your request'); d.onclose = () => { openId = null; };
  await fill(); if (!d.open) d.showModal(); thread.scrollTop = thread.scrollHeight;
}
async function fill() {
  const t = await api(`tickets/${openId}`), sig = JSON.stringify(t); if (sig === last) return; last = sig;
  const act = async (body) => { await api(`tickets/${t.id}`, body); await refresh(); };
  put(top, h('header', {}, h('button', { class: 'ghost square', 'aria-label': 'Back', onclick: () => $('#drawer').close() }, icon('chevron-left')), h('div', {}, h('h2', {}, full(t)), h('span', {}, t.code)),
    t.actions.includes('cancel') && h('button', { class: 'ghost danger', onclick: () => modal('Cancel this request?', form([], 'Cancel request', async () => { await act({ action: 'cancel' }); closeModal(); $('#drawer').close(); toast('Request cancelled.'); }, { danger: true })) }, 'Cancel')),
    h('div', { class: 'state' }, h('b', {}, headline(t)), h('span', {}, eta(t)), t.status !== 'cancelled' && steps(t)));
  const started = t.events[0];
  put(thread, h('div', { class: 'bubble me' }, h('p', {}, h('strong', {}, t.title), t.details && `\n${t.details}`), started?.photo && photo(started.photo), h('time', {}, when(t.created_at))),
    t.events.slice(1).map((e) => e.type === 'comment' ? h('div', { class: `bubble ${e.actor === 'You' ? 'me' : ''}` }, e.text && h('p', {}, e.text), e.photo && photo(e.photo), h('time', {}, `${e.actor === 'You' ? '' : 'Hotel, '}${when(e.at)}`)) : h('div', { class: 'moment' }, `${e.text}, ${when(e.at)}`)));
  thread.scrollTop = thread.scrollHeight;
  if (t.status === 'resolved') { if (!$('.rate', foot)) put(foot, rate(act)); }
  else if (t.actions.includes('comment')) { if (!$('.composer', foot)) put(foot, composer(act)); }
  else put(foot, t.rating ? h('p', { class: 'thanks' }, `You rated this ${t.rating} out of 5. Thank you.`) : '');
}
function composer(act) {
  const cam = photoPicker('Photo'), box = h('textarea', { rows: 1, 'aria-label': 'Message to the hotel', placeholder: 'Message the hotel', maxlength: 2000, onkeydown: sendOnEnter });
  let busy = false;
  return h('form', { class: 'composer', onsubmit: attempt(async (e) => { e.preventDefault(); if (busy) return; if (!box.value.trim() && !cam.photo) return box.focus(); busy = true; try { await act({ action: 'comment', note: box.value, photo: cam.photo }); box.value = ''; cam.clear(); } finally { busy = false; } }) },
    cam.el, box, h('button', { class: 'primary square', 'aria-label': 'Send message' }, icon('send')));
}
function rate(act) {
  let n = 0; const send = h('button', { class: 'primary', disabled: true }, 'Send rating');
  const stars = [1, 2, 3, 4, 5].map((i) => h('button', { type: 'button', class: 'star', 'aria-label': `${i} out of 5`, onclick: () => { n = i; send.disabled = false; stars.forEach((s, j) => s.classList.toggle('on', j < n)); } }, icon('star')));
  return h('form', { class: 'rate', onsubmit: attempt(async (e) => { e.preventDefault(); await act({ action: 'close', rating: n, note: e.target.elements.note.value }); toast('Thank you.'); }) },
    h('b', {}, 'How did we do?'), h('div', { class: 'stars' }, stars), h('input', { name: 'note', 'aria-label': 'Comment (optional)', placeholder: 'Add a comment (optional)', maxlength: 500 }),
    h('footer', {}, h('button', { type: 'button', onclick: () => modal('What still needs fixing?', form([{ name: 'note', label: 'Tell us what is wrong', type: 'textarea', required: true }], 'Send it back', async (d) => { await act({ action: 'reopen', ...d }); closeModal(); })) }, 'Not fixed yet'), send));
}
