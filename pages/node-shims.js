// Browser stand-ins for the Node modules used by src/. FOR THE DEMO ONLY: the hashing here is not secure,
// which is fine because the demo holds fictional data in the visitor's own tab. The server uses real Node crypto.
const hex = (s) => ({ hex: s, toString: () => s });
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const mix = (s) => { let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { a = (a * 33) ^ s.charCodeAt(i); b = (b * 31) ^ s.charCodeAt(i); } return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'); };
globalThis.Buffer ??= { from: hex };
export const randomBytes = (n) => hex(random(n));
export const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min));
export const scryptSync = (s, salt) => hex(mix(salt + s));
export const timingSafeEqual = (a, b) => a.hex === b.hex;
export const createHash = () => ({ update: (s) => ({ digest: () => mix(s) }) });
export const mkdirSync = () => {};
export const dirname = () => '';

// The part of node:sqlite that src/ uses, on top of sql.js. boot.js sets globalThis.SQL first.
export class DatabaseSync {
  constructor() { this.db = new globalThis.SQL.Database(); }
  exec(sql) { this.db.exec(sql); }
  load(bytes) { this.db.close(); this.db = new globalThis.SQL.Database(bytes); this.db.exec('PRAGMA foreign_keys = ON'); }
  export() { const bytes = this.db.export(); this.db.exec('PRAGMA foreign_keys = ON'); return bytes; } // exporting resets settings
  prepare(sql) {
    const rows = (args, limit = Infinity) => {
      const st = this.db.prepare(sql), out = [];
      try { st.bind(args); while (out.length < limit && st.step()) out.push(st.getAsObject()); return out; } finally { st.free(); }
    };
    return {
      all: (...a) => rows(a), get: (...a) => rows(a, 1)[0],
      run: (...a) => { rows(a); return { changes: this.db.getRowsModified(), lastInsertRowid: this.db.exec('SELECT last_insert_rowid()')[0].values[0][0] }; },
    };
  }
}
