// The guest page: verify the stay (QR card, phone code, or room and PIN), send a request, follow it and chat.
import { h, put, api, net, toast, attempt, sendOnEnter, when, time, now, $, $$ } from './ui.js?v=3b0c3b73ca';

let me = null, demo = null, categories = [], timer, seen = '', replies = null, chatId = null, chatSig = '', lastTicket = null;
const show = (el, on, display = 'flex') => { $(el).classList.toggle('hidden', !on); $(el).classList.toggle(display, on); };
const say = (id, msg = '') => { $(id).textContent = msg; };
const sym = (name, cls = '') => h('span', { class: `material-symbols-outlined ${cls}`, 'aria-hidden': 'true' }, name);
const LIVE = ['open', 'acknowledged', 'in_progress', 'on_hold'];
const STATUS = { open: 'Received', acknowledged: 'Someone is on it', in_progress: 'Being worked on', on_hold: 'Paused for now', resolved: 'Done. Is it fixed?', closed: 'Finished', cancelled: 'Cancelled' };
const statusLine = (t) => [STATUS[t.status], t.status === 'on_hold' || !LIVE.includes(t.status) ? '' : t.breached ? 'taking longer than usual, sorry' : `expected by ${time(t.due_at)}`].filter(Boolean).join(' · ');

// ---- Verifying the stay
function drawStay() {
  const picked = (m) => $(`#tab-${m}`).getAttribute('aria-selected') === 'true', phone = picked('phone'), mail = picked('email');
  show('#auth-tabs', !me, 'inline-flex');
  show('#panel-verified', !!me);
  show('#panel-qr', !me && !phone && !mail);
  show('#panel-email', !me && mail);
  show('#panel-phone', !me && phone);
  show('#demo-help', !me && !!demo);
  if (me) { say('#verified-title', `Verified · Apt ${me.room}, ${me.name}`); say('#verify-note'); say('#verify-error'); say('#form-error'); stopCamera(); }
}
function setTab(mode) {
  for (const [id, on] of ['qr', 'phone', 'email'].map((m) => [`#tab-${m}`, mode === m])) {
    $(id).setAttribute('aria-selected', on);
    for (const c of ['bg-light-surface-container-lowest', 'text-light-on-surface', 'shadow-sm']) $(id).classList.toggle(c, on);
    $(id).classList.toggle('text-light-on-surface-variant', !on);
  }
  say('#verify-note'); say('#verify-error'); stopCamera(); drawStay();
}
// Runs one verification step, showing any problem next to the fields.
async function step(button, work) {
  say('#verify-error'); if (button) button.disabled = true;
  try { await work(); } catch (e) { say('#verify-error', e.message); } finally { if (button) button.disabled = false; }
}
async function signIn(details) { await api('login', details); await start(); }

let stream = null, frame;
function stopCamera() {
  clearTimeout(frame); stream?.getTracks().forEach((t) => t.stop()); stream = null;
  $('#camera').classList.add('hidden'); say('#scan-label', 'Scan QR');
}
// The QR reader is only downloaded when someone scans.
const reader = () => globalThis.jsQR ? Promise.resolve() : new Promise((ok, fail) => document.body.append(h('script', { src: 'jsqr.js?v=3b0c3b73ca', onload: ok, onerror: () => fail(new Error('The scanner could not be loaded. Check your connection.')) })));
function readCode(source, width, height) {
  const k = Math.min(1, 1000 / Math.max(width, height)), c = h('canvas'); c.width = Math.round(width * k); c.height = Math.round(height * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(source, 0, 0, c.width, c.height);
  return globalThis.jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data;
}
// A welcome card's code is this page's address with the card's secret after the #.
function cardDetails(text) {
  try { const p = new URLSearchParams(new URL(text).hash.slice(1)); return p.get('qr') ? { qr: p.get('qr') } : p.get('room') && p.get('pin') ? { room: p.get('room'), pin: p.get('pin') } : null; } catch { return null; }
}
async function useCode(text) {
  const card = cardDetails(text);
  if (!card) throw new Error('That is not a welcome card code. Ask the front desk for a new card.');
  await signIn(card);
}
async function scan() {
  if (stream) return stopCamera();
  await reader();
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { throw new Error('No camera could be opened. Use a picture of the card, or type the apartment number and PIN.'); }
  const video = $('#camera'); video.srcObject = stream; video.classList.remove('hidden'); await video.play(); say('#scan-label', 'Stop camera');
  const look = () => {
    if (!stream) return;
    const text = video.videoWidth && readCode(video, video.videoWidth, video.videoHeight);
    if (text && cardDetails(text)) { stopCamera(); step(null, () => useCode(text)); } else frame = setTimeout(look, 200);
  };
  look();
}
async function readPicture(file) {
  await reader();
  const img = await createImageBitmap(file).catch(() => { throw new Error("That file isn't a picture this browser can open."); });
  const text = readCode(img, img.width, img.height);
  if (!text) throw new Error('No QR code was found in that picture. Try a closer, sharper one.');
  await useCode(text);
}

// ---- The request form
function pick(buttons, chosen) {
  for (const b of buttons) {
    const on = b === chosen; b.setAttribute('aria-pressed', on);
    for (const c of ['border-light-primary', 'bg-light-surface-container-low']) b.classList.toggle(c, on);
    for (const c of ['border-light-outline-variant', 'bg-light-surface-container-lowest']) b.classList.toggle(c, !on);
    const icon = $('.material-symbols-outlined', b);
    if (icon) { icon.classList.toggle('text-light-primary', on); icon.classList.toggle('text-light-on-surface-variant', !on); }
  }
}
const chosen = (grid) => $(`${grid} [aria-pressed="true"]`);
async function send(e) {
  e.preventDefault(); say('#form-error');
  const box = $('#issue-description'), text = box.value.trim(), button = $('#submit-btn');
  if (button.disabled) return;
  if (!me) { say('#verify-error', 'Verify your stay first, then send your request.'); $('#verify').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (!text) { say('#form-error', 'Tell us what happened.'); return box.focus(); }
  const type = chosen('#category-grid'), urgency = chosen('#urgency-grid'), entry = $('#entry-permission').checked;
  const category = categories.find((c) => c.name === type.dataset.category);
  if (!category) return say('#form-error', 'That kind of request is not available right now. Please call the front desk.');
  button.disabled = true;
  try {
    // A short description is the ticket's summary. A longer one keeps its start as the summary and is stored in full.
    const long = text.length > 60 || text.includes('\n');
    const t = await api('tickets', { category_id: category.id, title: long ? `${text.split('\n')[0].slice(0, 57)}…` : text, details: long ? text : '', urgency: urgency.dataset.urgency, entry_ok: entry });
    lastTicket = t.id;
    say('#confirm-ticket-id', t.code); say('#confirm-unit', `Apt ${me.room}`);
    say('#confirm-category', type.textContent.replace($('.material-symbols-outlined', type).textContent, '').trim());
    say('#confirm-urgency', urgency.firstElementChild.textContent); say('#confirm-entry', entry ? 'Permission granted' : 'Knock / call first');
    show('#ticket-form-card', false, 'block'); show('#confirmation-card', true); $('#confirm-title').focus();
    await refresh();
  } catch (x) { say('#form-error', x.message); } finally { button.disabled = false; }
}
function another() {
  $('#guest-ticket-form').reset(); say('#form-error');
  pick($$('.category-btn'), $('.category-btn')); pick($$('.urgency-btn'), $('[data-urgency="soon"]'));
  show('#confirmation-card', false); show('#ticket-form-card', true, 'block');
}

// ---- Your requests
async function refresh() {
  if (!me) return;
  const all = await api('tickets');
  const mine = all.filter((t) => LIVE.includes(t.status) || t.status === 'resolved'), sig = JSON.stringify(mine) + Math.floor(now() / 60e3);
  if (sig !== seen) {
    seen = sig;
    show('#requests-card', mine.length > 0);
    put($('#request-list'), mine.map((t) => h('li', {}, h('button', { type: 'button', class: 'request w-full flex items-center gap-md text-left px-lg py-md rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low cursor-pointer', onclick: attempt(() => openChat(t.id)) },
      h('span', { class: 'flex-1 min-w-0 flex flex-col gap-xs' },
        h('span', { class: 'font-body text-title-md truncate' }, t.title),
        t.last_from === 'staff' ? h('span', { class: 'font-body text-body-md text-light-primary truncate' }, `Team: ${t.last_message || 'Sent a photo'}`) : '',
        h('span', { class: 'font-body text-label-sm text-light-on-surface-variant' }, `${t.code} · ${statusLine(t)}`)),
      sym('chevron_right', 'text-[20px] text-light-on-surface-variant shrink-0')))));
  }
  const latest = new Map(all.filter((t) => t.last_from === 'staff').map((t) => [t.id, t.last_at]));
  const fresh = replies && all.find((t) => latest.has(t.id) && replies.get(t.id) !== t.last_at && !($('#chat').open && chatId === t.id));
  replies = latest;
  if (fresh) toast(`New message: ${fresh.last_message || 'a photo'}`, ['Open', attempt(() => openChat(fresh.id))], 12e3);
  if ($('#chat').open) await fillChat();
}

// ---- One request and its messages
async function openChat(id) {
  if ($('#toast').matches(':popover-open')) $('#toast').hidePopover(); // the message it announced is about to be on screen
  chatId = id; chatSig = ''; put($('#chat-thread')); put($('#chat-foot'));
  await fillChat();
  if (!$('#chat').open) $('#chat').showModal();
  $('#chat-thread').scrollTop = $('#chat-thread').scrollHeight;
}
const photos = new Map();
function photo(id) {
  const img = h('img', { alt: 'Photo from the team', class: 'rounded-sm max-h-64' });
  if (!photos.has(id)) photos.set(id, fetch(`/api/guest/photos/${id}`).then(async (r) => { if (!r.ok) throw new Error(); return URL.createObjectURL(await r.blob()); }));
  photos.get(id).then((src) => { img.src = src; }, () => { photos.delete(id); img.alt = 'This photo could not be loaded'; });
  return img;
}
const bubble = (mine, who, at, text, pic) => h('div', { class: `bubble max-w-[85%] rounded-md px-lg py-sm flex flex-col gap-xs ${mine ? 'self-end bg-light-primary text-light-on-primary' : 'self-start bg-light-surface-container-lowest border border-light-outline-variant'}` },
  text ? h('p', { class: 'font-body text-body-md whitespace-pre-wrap break-words' }, text) : '', pic ? photo(pic) : '',
  h('span', { class: 'font-body text-label-sm opacity-70' }, who ? `${who} · ${when(at)}` : when(at)));
async function fillChat() {
  const id = chatId, t = await api(`tickets/${id}`); if (id !== chatId) return;
  const sig = JSON.stringify(t); if (sig === chatSig) return; chatSig = sig;
  const thread = $('#chat-thread'), atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60, first = t.events[0];
  say('#chat-code', t.code); say('#chat-title', t.title); say('#chat-status', statusLine(t));
  put(thread, bubble(true, '', t.created_at, t.details || t.title, first?.photo),
    t.events.slice(1).map((e) => e.type === 'comment' ? bubble(e.actor === 'You', e.actor === 'You' ? '' : 'Team', e.at, e.text, e.photo)
      : h('p', { class: 'moment self-center text-center font-body text-label-sm text-light-on-surface-variant py-xs' }, `${e.text} · ${when(e.at)}`)));
  if (atEnd) thread.scrollTop = thread.scrollHeight;
  drawFoot(t);
}
const act = async (t, body) => { await api(`tickets/${t.id}`, body); chatSig = ''; await refresh(); };
const plain = 'px-lg py-sm rounded-md border border-light-outline-variant hover:bg-light-surface-container-low font-body text-label-lg cursor-pointer';
const solid = 'px-lg py-sm rounded-md bg-light-primary text-light-on-primary hover:bg-light-tertiary font-body text-label-lg cursor-pointer disabled:opacity-60';
const field = 'w-full px-lg py-sm rounded-md border border-light-outline-variant font-body text-body-md focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none';
function drawFoot(t) {
  const foot = $('#chat-foot'), kind = t.status === 'resolved' ? 'confirm' : t.actions.includes('comment') ? `chat-${t.actions.includes('cancel')}` : 'done';
  if (foot.dataset.kind === `${t.id}-${kind}` && foot.firstChild) return; // keep what is being typed
  foot.dataset.kind = `${t.id}-${kind}`;
  if (kind === 'confirm') return put(foot, confirmForm(t));
  if (kind === 'done') return put(foot, h('p', { class: 'font-body text-body-md text-light-on-surface-variant text-center' }, t.rating ? `You rated this ${t.rating} out of 5. Thank you.` : STATUS[t.status]));
  const box = h('textarea', { rows: 1, maxlength: 2000, 'aria-label': 'Message to the team', placeholder: 'Message the team', class: `${field} resize-none`, onkeydown: sendOnEnter });
  let busy = false;
  put(foot, h('form', { class: 'composer flex items-end gap-sm', onsubmit: attempt(async (e) => { e.preventDefault(); if (busy || !box.value.trim()) return box.focus(); busy = true; try { await act(t, { action: 'comment', note: box.value }); box.value = ''; $('#chat-thread').scrollTop = $('#chat-thread').scrollHeight; } finally { busy = false; } }) },
    box, h('button', { class: `${solid} shrink-0 inline-flex items-center`, 'aria-label': 'Send message' }, sym('send', 'text-[20px]'))),
    t.actions.includes('cancel') ? h('button', { type: 'button', class: 'self-start font-body text-label-md text-light-error hover:underline cursor-pointer', onclick: attempt(async (e) => {
      const b = e.currentTarget; if (b.dataset.sure !== 'yes') { b.dataset.sure = 'yes'; b.textContent = 'Press again to cancel this request'; return; }
      await act(t, { action: 'cancel' }); $('#chat').close(); toast('Request cancelled.'); }) }, 'Cancel this request') : '');
}
function confirmForm(t) {
  let rating = 0;
  const stars = [1, 2, 3, 4, 5].map((i) => h('button', { type: 'button', class: 'star p-xs text-light-outline cursor-pointer', 'aria-label': `${i} out of 5`, 'aria-pressed': 'false', onclick: () => { rating = i; stars.forEach((s, j) => { const on = j < i; s.setAttribute('aria-pressed', on); s.classList.toggle('filled', on); s.classList.toggle('text-warning', on); s.classList.toggle('text-light-outline', !on); }); } }, sym('star', 'text-[28px]')));
  const wrong = h('textarea', { rows: 2, maxlength: 2000, 'aria-label': 'What is still wrong?', placeholder: 'Still not right? Tell us what is wrong', class: `${field} resize-none` });
  return h('div', { class: 'confirm flex flex-col gap-md' },
    h('div', { class: 'flex flex-wrap items-center justify-between gap-md' }, h('div', { class: 'flex', role: 'group', 'aria-label': 'Rate our help (optional)' }, stars),
      h('button', { type: 'button', class: solid, onclick: attempt(async () => { await act(t, { action: 'close', rating: rating || null }); toast('Thank you.'); }) }, 'Yes, it’s fixed')),
    wrong,
    h('button', { type: 'button', class: `${plain} self-start`, onclick: attempt(async () => { if (!wrong.value.trim()) return wrong.focus(); await act(t, { action: 'reopen', note: wrong.value }); toast('Sent back to the team.'); }) }, 'Not fixed yet'));
}

// ---- Start
function signedOut(message) {
  me = null; clearInterval(timer); seen = ''; replies = null; chatId = null;
  if ($('#chat').open) $('#chat').close();
  put($('#request-list')); show('#requests-card', false); another(); drawStay();
  if (message) say('#verify-error', message);
}
net.onSignedOut = () => me && signedOut('Your stay needs to be verified again.');
async function start() {
  const r = await api('me'); net.skew = r.now - Date.now(); demo = r.demo && { ...r.demo, ...globalThis.demoExtras }; me = r.me;
  if (r.hotel !== 'Hotel') { say('#hotel-name', r.hotel); document.title = `Report an Issue — ${r.hotel}`; }
  clearInterval(timer); seen = ''; replies = null; drawStay();
  if (!me) return;
  categories = (await api('meta')).categories;
  // Only offer what the hotel still takes.
  for (const b of $$('.category-btn')) b.classList.toggle('hidden', !categories.some((c) => c.name === b.dataset.category));
  if (chosen('#category-grid').classList.contains('hidden')) pick($$('.category-btn'), $('.category-btn:not(.hidden)'));
  await refresh();
  timer = setInterval(() => !document.hidden && refresh().catch(() => {}), 5e3);
}

$('#tab-qr').onclick = () => setTab('qr');
$('#tab-phone').onclick = () => setTab('phone');
$('#tab-email').onclick = () => setTab('email');
let registering = false;
$('#register-toggle').onclick = (e) => {
  registering = !registering; say('#verify-error'); show('#register-row', registering, 'grid');
  e.currentTarget.setAttribute('aria-expanded', registering);
  say('#register-toggle', registering ? 'I already have a login' : 'First time? Create your login');
  say('#email-btn', registering ? 'Create login' : 'Sign in');
};
$('#email-btn').onclick = (e) => step(e.currentTarget, async () => {
  const details = { email: $('#email-input').value, password: $('#password-input').value };
  if (registering) { await api('register', { ...details, room: $('#reg-room').value, pin: $('#reg-pin').value }); await start(); } else await signIn(details);
  $('#password-input').value = '';
});
for (const id of ['#email-input', '#password-input', '#reg-room', '#reg-pin']) $(id).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#email-btn').click(); } };
$('#scan-qr-btn').onclick = (e) => step(e.currentTarget, scan);
$('#qr-file').onchange = (e) => { const file = e.target.files[0]; e.target.value = ''; if (file) step(null, () => readPicture(file)); };
$('#pin-toggle').onclick = (e) => { const open = $('#pin-row').classList.contains('hidden'); show('#pin-row', open, 'grid'); e.currentTarget.setAttribute('aria-expanded', open); if (open) $('#room-input').focus(); };
$('#pin-btn').onclick = (e) => step(e.currentTarget, () => signIn({ room: $('#room-input').value, pin: $('#pin-input').value }));
$('#send-otp-btn').onclick = (e) => step(e.currentTarget, async () => {
  say('#verify-note');
  const r = await api('code', { phone: $('#phone-input').value });
  show('#otp-row', true, 'grid'); say('#send-otp-btn', 'Resend'); $('#otp-input').value = ''; $('#otp-input').focus();
  say('#verify-note', r.demoCode ? `Demo: no text message is sent. Your code is ${r.demoCode}.` : 'If that number is on your booking, a code is on its way.');
});
$('#verify-otp-btn').onclick = (e) => step(e.currentTarget, () => signIn({ phone: $('#phone-input').value, code: $('#otp-input').value }));
// Enter inside these fields verifies, and doesn't send the request.
for (const [input, button] of [['#room-input', '#pin-btn'], ['#pin-input', '#pin-btn'], ['#phone-input', '#send-otp-btn'], ['#otp-input', '#verify-otp-btn']])
  $(input).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $(button).click(); } };
$('#sign-out-btn').onclick = attempt(async () => { await api('logout', {}); signedOut(); });
$('#demo-btn').onclick = (e) => step(e.currentTarget, () => signIn(demo.guest));
for (const b of $$('.category-btn')) b.onclick = () => pick($$('.category-btn'), b);
for (const b of $$('.urgency-btn')) b.onclick = () => pick($$('.urgency-btn'), b);
$('#guest-ticket-form').onsubmit = send;
$('#new-request-btn').onclick = another;
$('#chat-btn').onclick = attempt(() => openChat(lastTicket));
$('#chat-close').onclick = () => $('#chat').close();
addEventListener('data-changed', () => refresh().catch(() => {})); // demo: another tab saved something
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });

try {
  // A scanned welcome card arrives with the room and PIN after the #. They are removed from the address bar at once.
  const card = cardDetails(location.href), query = new URLSearchParams(location.search);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (query.get('room')) { $('#room-input').value = query.get('room'); $('#pin-toggle').click(); }
  await start();
  const view = demo?.guests?.find((g) => g.room === query.get('view')); // demo: staff opening a guest's screen
  if (card) await step(null, () => signIn(card));
  else if (view && me?.room !== view.room) await step(null, () => signIn(view));
  const wanted = Number(query.get('t'));
  if (wanted && me) await openChat(wanted).catch((e) => toast(e.message));
} catch (e) { say('#verify-error', e.message); }
