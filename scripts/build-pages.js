// Builds docs/ for GitHub Pages: the real screens and rules, with browser stand-ins for the Node modules.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = `${root}docs/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}src`, { recursive: true });
cpSync(`${root}public`, out, { recursive: true });
for (const f of ['db.js', 'sqlite.js', 'service.js', 'routes.js', 'seed.js']) cpSync(`${root}src/${f}`, `${out}src/${f}`);
cpSync(`${root}pages`, `${out}pages`, { recursive: true });

for (const name of ['guest', 'staff', 'manage']) {
  const source = readFileSync(`${root}public/${name}.html`, 'utf8'), script = /<script type="module" src="(app|guest|staff)\.js"><\/script>/.exec(source);
  const page = source
    .replace(script?.[0], `<script type="importmap">{"imports":{"node:crypto":"./pages/node-shims.js"}}</script>\n<script src="pages/vendor/sql-wasm-browser.js"></script>\n<script type="module" src="pages/boot.js"></script>`)
    .replace('<div id="app"></div>', '<div id="app"><p class="loading">Opening…</p></div>')
    .replace('data-guest="guest" data-staff="staff" data-manage="manage"', `data-script="${script?.[1]}.js" data-guest="guest.html" data-staff="staff.html" data-manage="manage.html"`);
  if (!['pages/boot.js', 'data-staff="staff.html"'].every((x) => page.includes(x))) throw new Error(`public/${name}.html no longer has the expected markup`);
  writeFileSync(`${out}${name}.html`, page);
}
writeFileSync(`${out}index.html`, '<!doctype html><meta charset="utf-8"><title>Hotel tickets</title><meta http-equiv="refresh" content="0; url=staff.html"><p><a href="guest.html">Guest page</a> <a href="staff.html">Staff page</a></p>\n');
writeFileSync(`${out}.nojekyll`, '');

// GitHub Pages lets a browser keep a file for 10 minutes, so right after an update it could run an old
// script on a new page. Every script and stylesheet address carries the version of this build instead.
const files = readdirSync(out, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => !f.startsWith('pages/vendor') && statSync(out + f).isFile()).sort();
const version = files.reduce((hash, f) => hash.update(f).update(readFileSync(out + f)), createHash('sha256')).digest('hex').slice(0, 10);
const LOCAL = [
  /((?:from|import)\s*\(?\s*['"`]\.{1,2}\/[^'"`]+\.js)(?=['"`])/g, // import … from './x.js'
  /(import\(`\.\.\/\$\{[^}]+\})(?=`)/g, // the page's own script, in boot.js
  /((?:src|href)="(?!pages\/vendor)[^":]+\.(?:js|css))(?=")/g, // <script> and <link>
  /("node:crypto":"[^"]+\.js)(?=")/g, // import map
  /(src: 'jsqr\.js)(?=')/g,
];
for (const f of files.filter((f) => /\.(js|html)$/.test(f) && !['jsqr.js', 'qr.js'].includes(f))) {
  writeFileSync(out + f, LOCAL.reduce((text, pattern) => text.replace(pattern, `$1?v=${version}`), readFileSync(out + f, 'utf8')));
}
console.log(`Built docs/ (version ${version})`);
