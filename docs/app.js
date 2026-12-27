// Starts the manage page (check-in, history, reports, team). The board and the guest page have their own scripts.
import { h, put, icon, api, net, attempt, ask, form, menu, avatar, toast, closeModal, $ } from './ui.js?v=db2c55880e';

import { staffApp, refresh } from './manage.js?v=db2c55880e';

const root = $('#app'), query = new URLSearchParams(location.search);
let me, hotel, demo, timer;

function stop() { clearInterval(timer); for (const id of ['#drawer', '#dialog']) if ($(id).open) $(id).close(); }
net.onSignedOut = () => { if (!me) return; me = null; stop(); login('You have been signed out. Please sign in again.'); };
async function enter(details) { await api('login', details); await start(); }
const signOut = attempt(async () => { me = null; stop(); await api('logout', {}); login(); });
const switchTo = (a) => attempt(async () => { stop(); me = null; await enter(a); toast(`Now viewing as ${a.label}.`); })();
const roleName = () => ['grm', 'gre'].includes(me.role) ? me.role.toUpperCase() : me.dept;

const account = () => h('button', { class: 'account', 'aria-label': `Account: ${me.name}`, onclick: (e) => menu(e.currentTarget, [
  ...(demo ? [h('p', {}, 'Demo: see it as'), ...demo.staff.map((a) => ({ label: a.label, icon: 'user', run: () => switchTo(a) })),
    { label: 'Guest page (new tab)', icon: 'arrow-up-right', run: () => window.open(document.body.dataset.guest, '_blank', 'noopener') },
    demo.reset && { label: 'Start the demo again', icon: 'rotate-ccw', run: () => demo.reset() }, h('hr')] : []),
  me.role === 'grm' && { label: 'Hotel name', icon: 'building-2', run: () => ask('Hotel name', [{ name: 'hotel', label: 'Shown to guests and staff', required: true, max: 60, value: hotel }], 'Save', async (d) => { await api('settings', d); closeModal(); stop(); await start(); toast('Saved.'); }) },
  { label: 'Change my password', icon: 'lock-keyhole', run: () => ask('Change my password', [{ name: 'current', label: 'Current password', type: 'password', required: true, auto: 'current-password' }, { name: 'password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 8 characters.' }], 'Change password', async (d) => { await api('password', d); closeModal(); toast('Password changed.'); }) },
  { label: 'Sign out', icon: 'log-out', run: signOut }]) },
avatar(me.name), h('span', {}, h('b', {}, me.name), h('small', {}, demo ? `${roleName()}, switch role` : roleName())), icon('chevron-down'));

function login(message) {
  put(root, h('div', { class: 'login staff' }, h('div', { class: 'panel' }, h('span', { class: 'logo' }, icon('concierge-bell')), h('div', {}, h('p', {}, hotel), h('h1', {}, 'Staff sign-in')),
    h('p', { role: message && 'status' }, message ?? 'Use your work email and password.'),
    form([{ name: 'email', label: 'Email', type: 'email', required: true, auto: 'username' }, { name: 'password', label: 'Password', type: 'password', required: true, auto: 'current-password' }], 'Sign in', enter, { cancel: null }),
    h('small', {}, 'Forgotten it? Your manager can set a new one.'),
    demo && h('div', { class: 'try' }, h('p', {}, 'Demo sign-in'), h('div', { class: 'chips' }, demo.staff.map((a) => h('button', { onclick: () => switchTo(a) }, a.label)))))));
}

async function start() {
  const r = await api('me'); net.skew = r.now - Date.now(); demo = r.demo && { ...r.demo, ...globalThis.demoExtras }; me = r.me; hotel = r.hotel; clearInterval(timer);
  document.title = `${hotel}: staff tickets`;
  if (!me) return false;
  await staffApp({ root, me, hotel, demo, meta: await api('meta'), account });
  timer = setInterval(() => !document.hidden && refresh().catch(() => {}), 5e3);
  return true;
}
addEventListener('data-changed', () => me && refresh().catch(() => {})); // demo: another tab saved something
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh().catch(() => {}); }); // catch up as soon as the phone wakes
try {
  // The demo signs in by itself. The live system always asks.
  if (!await start()) {
    const a = demo?.staff.find((x) => x.as === (query.get('as') ?? 'grm'));
    if (a) await enter(a); else login();
  }
} catch (e) { put(root, h('div', { class: 'login' }, h('div', { class: 'panel' }, h('p', {}, e.message), h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again')))); }
