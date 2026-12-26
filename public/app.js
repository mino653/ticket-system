// Starts the page: guest.html is for guests only, staff.html for the hotel team.
import { h, put, icon, api, net, attempt, ask, form, menu, avatar, toast, closeModal, PAGE, $ } from './ui.js';

const { startApp, refresh } = await (PAGE === 'guest' ? import('./guest.js').then((m) => ({ startApp: m.guestApp, refresh: m.refresh })) : import('./staff.js').then((m) => ({ startApp: m.staffApp, refresh: m.refresh })));
const root = $('#app'), query = new URLSearchParams(location.search);
let me, hotel, demo, timer;

function stop() { clearInterval(timer); for (const id of ['#drawer', '#dialog']) if ($(id).open) $(id).close(); }
net.onSignedOut = () => { if (!me) return; me = null; stop(); login('You have been signed out. Please sign in again.'); };
async function enter(details) { await api('login', details); await start(); }
const signOut = attempt(async () => { me = null; stop(); await api('logout', {}); login(); });
const switchTo = (a) => attempt(async () => { stop(); me = null; await enter(a); toast(`Now viewing as ${a.label}.`); })();
const roleName = () => PAGE === 'guest' ? `Room ${me.room}` : ['grm', 'gre'].includes(me.role) ? me.role.toUpperCase() : me.dept;

const account = () => h('button', { class: 'account', 'aria-label': `Account: ${me.name}`, onclick: (e) => menu(e.currentTarget, [
  ...(demo ? [h('p', {}, 'Demo: see it as'), ...(PAGE === 'staff' ? demo.staff.map((a) => ({ label: a.label, icon: 'user', run: () => switchTo(a) })) : []),
    { label: PAGE === 'staff' ? 'Guest page (new tab)' : 'Staff page (new tab)', icon: 'arrow-up-right', run: () => window.open(document.body.dataset[PAGE === 'staff' ? 'guest' : 'staff'], '_blank', 'noopener') },
    demo.reset && { label: 'Start the demo again', icon: 'rotate-ccw', run: () => demo.reset() }, h('hr')] : []),
  me.role === 'grm' && { label: 'Hotel name', icon: 'building-2', run: () => ask('Hotel name', [{ name: 'hotel', label: 'Shown to guests and staff', required: true, max: 60, value: hotel }], 'Save', async (d) => { await api('settings', d); closeModal(); stop(); await start(); toast('Saved.'); }) },
  PAGE === 'staff' && { label: 'Change my password', icon: 'lock-keyhole', run: () => ask('Change my password', [{ name: 'current', label: 'Current password', type: 'password', required: true, auto: 'current-password' }, { name: 'password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters.' }], 'Change password', async (d) => { await api('password', d); closeModal(); toast('Password changed.'); }) },
  { label: 'Sign out', icon: 'log-out', run: signOut }]) },
avatar(me.name), h('span', {}, h('b', {}, me.name), h('small', {}, demo ? `${roleName()}, switch role` : roleName())), icon('chevron-down'));

function login(message) {
  const guest = PAGE === 'guest', room = query.get('room') ?? '';
  put(root, h('div', { class: `login ${PAGE}` }, h('div', { class: 'panel' }, h('span', { class: 'logo' }, icon('concierge-bell')), h('div', {}, h('p', {}, hotel), h('h1', {}, guest ? 'Guest services' : 'Staff sign-in')),
    h('p', { role: message && 'status' }, message ?? (guest ? 'Use the room number and PIN on your welcome card.' : 'Use your work email and password.')),
    guest ? form([{ name: 'room', label: 'Room number', required: true, value: room, max: 20 }, { name: 'pin', label: 'PIN', required: true, mode: 'numeric', max: 6, auto: 'one-time-code' }], 'Continue', enter, { cancel: null })
      : form([{ name: 'email', label: 'Email', type: 'email', required: true, auto: 'username' }, { name: 'password', label: 'Password', type: 'password', required: true, auto: 'current-password' }], 'Sign in', enter, { cancel: null }),
    h('small', {}, guest ? "Can't find your PIN? The front desk can give you a new one." : 'Forgotten it? Your manager can set a new one.'),
    demo && h('div', { class: 'try' }, h('p', {}, 'Demo sign-in'), h('div', { class: 'chips' }, (guest ? [demo.guest] : demo.staff).map((a) => h('button', { onclick: () => switchTo(a) }, a.label)))))));
  if (guest && room) $('[name=pin]').focus();
}

async function start() {
  const r = await api('me'); net.skew = r.now - Date.now(); demo = r.demo && { ...r.demo, ...globalThis.demoExtras }; me = r.me; hotel = r.hotel; clearInterval(timer);
  document.title = `${hotel}: ${PAGE === 'guest' ? 'guest services' : 'staff tickets'}`;
  if (!me) return false;
  await startApp({ root, me, hotel, demo, meta: await api('meta'), account });
  timer = setInterval(() => !document.hidden && refresh().catch(() => {}), 5e3);
  return true;
}
addEventListener('data-changed', () => me && refresh().catch(() => {})); // demo: another tab saved something
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh().catch(() => {}); }); // catch up as soon as the phone wakes
try {
  const signedIn = await start(), view = demo && PAGE === 'guest' && demo.guests?.find((g) => g.room === query.get('view'));
  if (view && me?.room !== view.room) { stop(); me = null; await enter(view); }
  else if (!signedIn) {
    // The demo signs in by itself. The live system always asks.
    const a = demo && !query.has('room') && (PAGE === 'guest' ? demo.guest : demo.staff.find((x) => x.as === (query.get('as') ?? 'gre')));
    if (a) await enter(a); else login();
  }
} catch (e) { put(root, h('div', { class: 'login' }, h('div', { class: 'panel' }, h('p', {}, e.message), h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again')))); }
