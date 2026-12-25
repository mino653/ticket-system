// Builds docs/ for GitHub Pages: a home page, plus the real screens and rules in app.html, with browser stand-ins for the Node modules.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = `${root}docs/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}src`, { recursive: true });
for (const f of ['app.js', 'style.css']) cpSync(`${root}public/${f}`, out + f);
for (const f of ['db.js', 'service.js', 'routes.js', 'seed.js']) cpSync(`${root}src/${f}`, `${out}src/${f}`);
cpSync(`${root}pages`, `${out}pages`, { recursive: true });

const shim = Object.fromEntries(['crypto', 'sqlite', 'fs', 'path'].map((m) => [`node:${m}`, './pages/node-shims.js']));
const page = readFileSync(`${root}public/index.html`, 'utf8').replace('<script type="module" src="app.js"></script>',
  `<script type="importmap">${JSON.stringify({ imports: shim })}</script>\n<script src="pages/vendor/sql-wasm-browser.js"></script>\n<script type="module" src="pages/boot.js"></script>`)
  .replace('<div id="app"></div>', '<div id="app"><p class="login">Loading the demo…</p></div>');
if (!page.includes('pages/boot.js') || !page.includes('Loading the demo')) throw new Error('public/index.html no longer has the expected markup');
writeFileSync(`${out}app.html`, page);
cpSync(`${root}pages/home.html`, `${out}index.html`);
rmSync(`${out}pages/home.html`);
writeFileSync(`${out}.nojekyll`, '');
console.log('Built docs/');
