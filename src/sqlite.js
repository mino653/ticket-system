// The same interface as mysql.js on top of an SQLite driver. Used by the demo and the quick tests, not by the live system.
export function sqliteAdapter(driver) {
  const q = { lock: '', all: async (sql, ...a) => driver.all(sql, a), get: async (sql, ...a) => driver.all(sql, a)[0], run: async (sql, ...a) => driver.run(sql, a) };
  let queue = Promise.resolve(); // one connection, so one transaction at a time
  const tx = (fn) => {
    const job = queue.then(async () => { driver.exec('BEGIN'); try { const r = await fn(q); driver.exec('COMMIT'); return r; } catch (e) { driver.exec('ROLLBACK'); throw e; } });
    queue = job.catch(() => {});
    return job;
  };
  driver.exec('PRAGMA foreign_keys = ON');
  return { ...q, dialect: 'sqlite', exec: async (sql) => driver.exec(sql), tx, close: async () => {} };
}
export async function openMemory() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  return sqliteAdapter({ exec: (sql) => db.exec(sql), all: (sql, a) => db.prepare(sql).all(...a), run: (sql, a) => { const r = db.prepare(sql).run(...a); return { id: Number(r.lastInsertRowid), changes: Number(r.changes) }; } });
}
