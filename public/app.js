import { h, put, icon, api, net, attempt, form, menu, avatar, toast, $ } from './ui.js';
import { guestApp, refresh as refreshGuest } from './guest.js';
import { staffApp, refresh as refreshStaff } from './staff.js';

const root = $('#app');
export const ROLE = { grm: 'Guest relations manager', gre: 'Guest relations executive', hod: 'Head of department', staff: 'Staff' };
let me, demo, timer;

function stop() { clearInterval(timer); for (const id of ['#drawer', '#dialog']) if ($(id).open) $(id).close(); }
net.onSignedOut = () => { if (!me) return; me = null; stop(); login('You have been signed out. Please sign in again.'); };

async function enter(path, details) { await api(path, details); await start(); }
const signOut = attempt(async () => { me = null; stop(); await api('logout', {}); login(); });
const switchTo = (a) => attempt(async () => { stop(); me = null; await enter(a.room ? 'guest-login' : 'login', a); toast(`Now viewing as ${a.label}.`); })();

// The account button: sign out, and in the demo also a role switcher.
const account = () => h('button', { class: 'account', onclick: (e) => menu(e.currentTarget, [
  demo && h('p', {}, 'See the system as'),
  ...(demo ? [...demo.staff, demo.guest].map((a) => ({ label: a.label, icon: a.room ? 'smartphone' : 'user', run: () => switchTo(a) })) : []),
  demo?.tabs && { label: 'Guest phone in a new tab', icon: 'arrow-up-right', run: () => window.open('?as=guest', '_blank', 'noopener') },
  demo?.reset && { label: 'Start the demo again', icon: 'rotate-ccw', run: () => demo.reset() },
  demo && h('hr'), { label: 'Sign out', icon: 'log-out', run: signOut }]) },
  avatar(me.name), h('span', {}, h('b', {}, demo && me.kind === 'staff' ? `${me.name}, ${me.role === 'grm' || me.role === 'gre' ? me.role.toUpperCase() : me.dept}` : me.name), h('small', {}, demo ? 'Switch role' : me.kind === 'guest' ? `Room ${me.room}` : me.role === 'grm' || me.role === 'gre' ? me.role.toUpperCase() : me.dept)), icon('chevron-down'));

function login(message, staff = location.hash === '#staff') {
  const room = new URLSearchParams(location.search).get('room') ?? '';
  const swap = (to) => () => { history.replaceState(null, '', to ? '#staff' : location.pathname + location.search); login(null, to); };
  put(root, h('div', { class: 'login' }, h('div', { class: 'panel' },
    h('span', { class: 'logo' }, icon('concierge-bell')), h('h1', {}, staff ? 'Staff sign-in' : 'Welcome'),
    h('p', {}, message ?? (staff ? 'Use your work email.' : 'Sign in with your room number and the PIN we gave you at check-in.')),
    h('div', { class: 'seg' }, h('button', { 'aria-pressed': String(!staff), onclick: swap(false) }, 'Guest'), h('button', { 'aria-pressed': String(staff), onclick: swap(true) }, 'Staff')),
    staff ? form([{ name: 'email', label: 'Email', type: 'email', required: true, auto: 'username' }, { name: 'password', label: 'Password', type: 'password', required: true, auto: 'current-password' }], 'Sign in', (d) => enter('login', d), { cancel: null })
      : form([{ name: 'room', label: 'Room number', required: true, value: room }, { name: 'pin', label: 'PIN', required: true, mode: 'numeric', max: 6 }], 'Continue', (d) => enter('guest-login', d), { cancel: null }),
    demo && h('div', { class: 'try' }, h('p', {}, 'Or try the demo as'), h('div', { class: 'chips' }, [...demo.staff, demo.guest].map((a) => h('button', { onclick: () => switchTo(a) }, a.label)))))));
}

async function start() {
  const r = await api('me'); net.skew = r.now - Date.now(); demo = r.demo && { ...r.demo, ...globalThis.demoExtras }; me = r.me; clearInterval(timer);
  if (!me) return false;
  const ctx = { root, me, meta: await api('meta'), account, switchTo };
  await (me.kind === 'guest' ? guestApp : staffApp)(ctx);
  const tick = me.kind === 'guest' ? refreshGuest : refreshStaff;
  timer = setInterval(() => !document.hidden && tick().catch(() => {}), 5e3);
  return true;
}
try {
  const as = new URLSearchParams(location.search).get('as');
  if (!(await start()) || (as && demo)) {
    // The demo opens straight on the ticket board instead of a sign-in form.
    const a = demo && !location.hash.startsWith('#staff') && ({ guest: demo.guest }[as] ?? demo.staff.find((x) => x.as === (as ?? 'gre')));
    if (a) await enter(a.room ? 'guest-login' : 'login', a); else login();
  }
} catch (e) { put(root, h('div', { class: 'login' }, h('div', { class: 'panel' }, h('p', {}, e.message), h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again')))); }
