import { ICONS } from './icons.js?v=db2c55880e';

// Text always goes in through textContent, so nothing a guest types can run as HTML.
const add = (el, kids) => el.append(...kids.flat(4).filter((x) => x != null && x !== false && x !== '')); // skips the gaps left by conditions
export const put = (el, ...kids) => { el.textContent = ''; add(el, kids); };
export const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'size') el.style.setProperty('--size', v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = '') {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: `icon ${cls}`, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  for (const [tag, attrs] of ICONS[name] ?? ICONS['concierge-bell']) { const p = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v); svg.append(p); }
  return svg;
}
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ---- Server
export const PAGE = document.body.dataset.page; // 'guest' or 'staff': each talks only to its own part of the server
export const net = { skew: 0, onSignedOut: () => {} };
export async function api(path, body) {
  let res;
  try { res = await fetch(`/api/${PAGE}/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const data = await res.json();
  if (res.status === 401 && !path.endsWith('login')) net.onSignedOut();
  if (!res.ok) throw new Error(data.error);
  return data;
}
export function toast(msg, action, ms = 4500) {
  const t = $('#toast'); if (t.matches(':popover-open')) t.hidePopover(); // reopening lifts it above any dialog
  put(t, msg, action ? h('button', { onclick: () => { t.hidePopover(); action[1](); } }, action[0]) : '');
  t.showPopover(); clearTimeout(toast.timer); toast.timer = setTimeout(() => t.matches(':popover-open') && t.hidePopover(), ms);
}
// On a computer, Enter sends and Shift+Enter starts a new line. On a phone Enter stays a new line.
export const sendOnEnter = (e) => { if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || (!e.shiftKey && matchMedia('(pointer: fine)').matches))) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } };
export const attempt = (fn) => async (e) => { try { return await fn(e); } catch (x) { toast(x.message); } };

// ---- Words
export const now = () => Date.now() + net.skew;
export const dur = (ms) => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} d`; };
export const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const when = (t) => { const d = new Date(t), today = new Date(now()); if (d.toDateString() === today.toDateString()) return time(t); return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time(t)}`; };
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const avatar = (name, cls = '') => name
  ? h('span', { class: `avatar ${cls}`, title: name, 'aria-label': name, role: 'img' }, name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())
  : h('span', { class: `avatar none ${cls}`, title: 'Nobody assigned', 'aria-label': 'Nobody assigned', role: 'img' }, icon('user'));
export const tile = (name, dept, cls = '') => h('span', { class: `tile d${((dept - 1) % 7) + 1} ${cls}` }, icon(name));

// ---- Dialogs, menus and forms
export function modal(title, content, { wide } = {}) {
  const d = $('#dialog'); d.className = wide ? 'wide' : ''; d.setAttribute('aria-label', title);
  put(d, h('header', {}, h('h2', {}, title), h('button', { class: 'ghost square', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'))), h('div', { class: 'body' }, content));
  if (!d.open) d.showModal();
}
export const closeModal = () => $('#dialog').close();
export function control(f) {
  if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name: f.name }), f.label);
  const base = { name: f.name, required: f.required, maxlength: f.max, placeholder: f.placeholder, value: f.value ?? '' };
  let el;
  if (f.type === 'select') { el = select(f.options, f.value, { name: f.name, required: f.required, onchange: f.onchange }); }
  else if (f.type === 'textarea') el = h('textarea', { ...base, maxlength: 2000, rows: f.rows ?? 3 });
  else el = h('input', { ...base, type: f.type ?? 'text', autocomplete: f.auto ?? 'off', inputmode: f.mode, min: f.min });
  return h('label', { class: f.half ? 'half' : '' }, h('span', {}, f.label), el, f.hint && h('small', {}, f.hint));
}
export function select(options, value, props) {
  const opt = ([v, l]) => h('option', { value: v }, l);
  const el = h('select', props, options.map((o) => o.group ? h('optgroup', { label: o.group }, o.items.map(opt)) : opt(o)));
  if (value != null) el.value = value;
  return el;
}
export function form(fields, submit, onsubmit, { cancel = closeModal, danger } = {}) {
  const err = h('p', { class: 'error', role: 'alert' }), go = h('button', { class: danger ? 'primary danger' : 'primary' }, submit);
  return h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; go.disabled = true;
    const data = Object.fromEntries(new FormData(e.target));
    for (const f of fields) if (f.type === 'checkbox') data[f.name] = e.target.elements[f.name].checked;
    try { await onsubmit(data); } catch (x) { err.textContent = x.message; } finally { go.disabled = false; }
  } }, fields.map((f) => f instanceof Node ? f : control(f)), err, h('footer', {}, cancel && h('button', { type: 'button', onclick: cancel }, 'Go back'), go));
}
export const ask = (title, fields, submit, fn, { intro, danger } = {}) => modal(title, [intro && h('p', { class: 'intro' }, intro), form(fields, submit, fn, { danger })]);

export function menu(button, items) {
  const pop = h('div', { popover: 'auto', class: 'menu' }, items.filter(Boolean).map((i) => i instanceof Node ? i : h('button', { class: i.danger && 'danger', 'aria-current': i.on && 'true', onclick: () => { pop.hidePopover(); i.run(); } }, i.icon && icon(i.icon), i.label)));
  (button.closest('dialog') ?? document.body).append(pop); pop.showPopover();
  const b = button.getBoundingClientRect(), p = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(b.left, innerWidth - p.width - 8))}px`;
  pop.style.top = `${b.bottom + p.height + 12 > innerHeight ? Math.max(8, b.top - p.height - 6) : b.bottom + 6}px`;
  pop.addEventListener('toggle', (e) => e.newState === 'closed' && setTimeout(() => pop.remove()));
}

// ---- Photos
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error("That file isn't a photo this browser can open."); });
  const k = Math.min(1, 900 / Math.max(img.width, img.height)), c = h('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.65);
}
export function photoPicker(label = 'Add a photo') {
  const box = h('span', { class: 'picked' }), input = h('input', { type: 'file', accept: 'image/*', class: 'sr', 'aria-label': label });
  const self = { photo: null, clear() { self.photo = null; input.value = ''; put(box); } };
  input.addEventListener('change', attempt(async () => { if (!input.files[0]) return; self.photo = await shrink(input.files[0]); put(box, h('img', { src: self.photo, alt: 'Chosen photo' }), h('button', { type: 'button', class: 'ghost square', 'aria-label': 'Remove photo', onclick: self.clear }, icon('x'))); }));
  self.el = h('div', { class: 'picker' }, h('label', { class: 'pick' }, input, icon('camera'), h('span', {}, label)), box);
  return self;
}
const photos = new Map(); // each photo is downloaded once
export function photo(id) {
  const img = h('img', { alt: 'Photo on this ticket' });
  if (!photos.has(id)) photos.set(id, fetch(`/api/${PAGE}/photos/${id}`).then(async (r) => { if (!r.ok) throw new Error(); return URL.createObjectURL(await r.blob()); }));
  photos.get(id).then((src) => { img.src = src; }, () => { photos.delete(id); img.alt = 'This photo could not be loaded'; });
  return h('button', { class: 'photo', 'aria-label': 'Open photo', onclick: () => modal('Photo', h('img', { src: img.src, alt: 'Photo on this ticket' }), { wide: true }) }, img);
}

// Quick choices as tappable chips. Returns the element and a reader.
export function chips(list, onchange) {
  const on = new Set();
  const el = h('div', { class: 'chips', role: 'group', 'aria-label': 'Quick choices' }, list.map((c) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => { const add = !on.has(c); add ? on.add(c) : on.delete(c); e.currentTarget.setAttribute('aria-pressed', add); onchange?.([...on]); } }, c)));
  return { el, get: () => [...on].join(', ').slice(0, 120) };
}
