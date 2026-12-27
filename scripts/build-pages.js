// Builds docs/ for GitHub Pages: the real screens and rules, with browser stand-ins for the Node modules.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = `${root}docs/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}src`, { recursive: true });
cpSync(`${root}public`, out, { recursive: true });
for (const f of ['db.js', 'sqlite.js', 'service.js', 'routes.js', 'seed.js']) cpSync(`${root}src/${f}`, `${out}src/${f}`);
cpSync(`${root}pages`, `${out}pages`, { recursive: true });

for (const name of ['guest', 'staff']) {
  const page = readFileSync(`${root}public/${name}.html`, 'utf8')
    .replace(/<script type="module" src="(app|guest)\.js"><\/script>/, `<script type="importmap">{"imports":{"node:crypto":"./pages/node-shims.js"}}</script>\n<script src="pages/vendor/sql-wasm-browser.js"></script>\n<script type="module" src="pages/boot.js"></script>`)
    .replace('<div id="app"></div>', '<div id="app"><p class="loading">Opening…</p></div>')
    .replace('data-guest="guest" data-staff="staff"', 'data-guest="guest.html" data-staff="staff.html"');
  if (!['pages/boot.js', 'data-staff="staff.html"'].every((x) => page.includes(x))) throw new Error(`public/${name}.html no longer has the expected markup`);
  writeFileSync(`${out}${name}.html`, page);
}
writeFileSync(`${out}index.html`, '<!doctype html><meta charset="utf-8"><title>Hotel tickets</title><meta http-equiv="refresh" content="0; url=staff.html"><p><a href="guest.html">Guest page</a> <a href="staff.html">Staff page</a></p>\n');
writeFileSync(`${out}.nojekyll`, '');
console.log('Built docs/');
