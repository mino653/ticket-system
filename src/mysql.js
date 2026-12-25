// MySQL 8 connection, with the small interface the rest of the app uses: get, all, run, exec and tx.
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

const queries = (c) => ({
  lock: ' FOR UPDATE',
  all: async (sql, ...a) => (await c.execute(sql, a))[0],
  get: async (sql, ...a) => (await c.execute(sql, a))[0][0],
  run: async (sql, ...a) => { const [r] = await c.execute(sql, a); return { id: r.insertId, changes: r.affectedRows }; },
});

// How the password is protected on its way to MySQL:
//   DB_SSL=1      encrypted, and the server's certificate is checked. Use this for a database reached over the internet.
//                 DB_SSL_CA can point to the provider's certificate file.
//   DB_PRIVATE=1  the database is on a private network nobody else can listen on, such as the bundled Docker setup.
// A database on this same machine, or on Railway's private network, needs neither.
function security(url) {
  const { DB_SSL, DB_SSL_CA, DB_PRIVATE } = process.env;
  if (DB_SSL === '1') return { ssl: { minVersion: 'TLSv1.2', ...(DB_SSL_CA ? { ca: readFileSync(DB_SSL_CA) } : {}) } };
  const { hostname } = new URL(url);
  return { allowPublicKeyRetrieval: DB_PRIVATE === '1' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.railway.internal') };
}
const STARTING = ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST'];

export async function openMysql(url, { tries = 30 } = {}) {
  const pool = mysql.createPool({ uri: url, connectionLimit: Number(process.env.DB_CONNECTIONS ?? 10), charset: 'utf8mb4_0900_ai_ci', enableKeepAlive: true, maxPreparedStatements: 500, ...security(url) });
  // Each statement sees the latest saved data, including right after waiting for a locked ticket.
  pool.pool.on('connection', (c) => c.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED'));
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); break; } catch (e) {
      // The database may still be starting. Anything else, such as a wrong password, won't fix itself.
      if (i >= tries || !STARTING.includes(e.code)) {
        await pool.end();
        if (e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') throw new Error('The link to MySQL is not protected. Set DB_SSL=1 to encrypt it, or DB_PRIVATE=1 if the database is on a private network.');
        throw e;
      }
      console.log(`Waiting for MySQL (${e.code ?? e.message})`); await new Promise((r) => setTimeout(r, 2000));
    }
  }
  async function tx(fn) {
    for (let i = 1; ; i++) {
      const c = await pool.getConnection();
      try { await c.beginTransaction(); const r = await fn(queries(c)); await c.commit(); return r; } catch (e) {
        await c.rollback().catch(() => {});
        if (i < 4 && ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(e.code)) continue; // nothing was saved, so try again
        throw e;
      } finally { c.release(); }
    }
  }
  return { ...queries(pool), dialect: 'mysql', exec: (sql) => pool.query(sql), tx, close: () => pool.end() };
}
