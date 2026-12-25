import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// All times are epoch milliseconds (UTC). Durations end in _ms, policy inputs in _min.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('grm','gre','hod','staff')),
  dept_id INTEGER NOT NULL REFERENCES departments(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, dept_id INTEGER NOT NULL REFERENCES departments(id),
  audience TEXT NOT NULL CHECK (audience IN ('guest','internal','both')),
  respond_min INTEGER NOT NULL, resolve_min INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stays (
  id INTEGER PRIMARY KEY, room TEXT NOT NULL, guest_name TEXT NOT NULL, vip INTEGER NOT NULL DEFAULT 0,
  pin TEXT NOT NULL, checked_in_at INTEGER NOT NULL, checked_out_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_stay_per_room ON stays(room) WHERE checked_out_at IS NULL;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('guest','internal')),
  title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', location TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id), dept_id INTEGER NOT NULL REFERENCES departments(id),
  priority TEXT NOT NULL, status TEXT NOT NULL,
  stay_id INTEGER REFERENCES stays(id), requester_id INTEGER REFERENCES users(id),
  assignee_id INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL,
  respond_ms INTEGER NOT NULL, responded_at INTEGER, respond_alerted INTEGER NOT NULL DEFAULT 0,
  resolve_ms INTEGER NOT NULL, used_ms INTEGER NOT NULL DEFAULT 0, clock_since INTEGER,
  held_ms INTEGER NOT NULL DEFAULT 0, held_since INTEGER, hold_reason TEXT,
  tat_level INTEGER NOT NULL DEFAULT 0, escalated INTEGER NOT NULL DEFAULT 0,
  reopened INTEGER NOT NULL DEFAULT 0, resolved_at INTEGER, closed_at INTEGER, rating INTEGER);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS tickets_created ON tickets(created_at);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id), at INTEGER NOT NULL,
  actor TEXT NOT NULL, actor_kind TEXT NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL,
  guest_visible INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS events_ticket ON events(ticket_id);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  at INTEGER NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read);
`;

// Starting catalogue: [category, audience, respond within (min), resolve within (min)] at Normal priority.
const CATALOGUE = {
  'Guest Relations': [['Complaint', 'guest', 5, 60], ['Special occasion setup', 'both', 15, 180], ['Something else', 'guest', 10, 60]],
  'Housekeeping': [['Towels, linen and toiletries', 'guest', 5, 20], ['Room cleaning', 'both', 10, 45], ['Laundry', 'guest', 15, 240], ['Public area cleaning', 'internal', 10, 30]],
  'Engineering': [['Air conditioning', 'both', 10, 45], ['Plumbing and hot water', 'both', 10, 60], ['Lights, power and TV', 'both', 10, 45], ['Equipment repair', 'internal', 30, 480]],
  'Food & Beverage': [['In-room dining', 'guest', 5, 40], ['Minibar', 'both', 10, 30], ['Banquet and event support', 'internal', 15, 120]],
  'Front Office': [['Bill or checkout', 'guest', 10, 30], ['Luggage and transport', 'guest', 5, 20], ['Room move or key card', 'both', 5, 20]],
  'IT': [['Wi-Fi', 'both', 10, 30], ['Systems, POS and printers', 'internal', 15, 120], ['Access and passwords', 'internal', 30, 240]],
  'Security': [['Safety or security concern', 'both', 2, 15], ['Lost and found', 'both', 15, 240]],
};

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  if (!db.prepare('SELECT 1 FROM departments').get()) {
    for (const [dept, cats] of Object.entries(CATALOGUE)) {
      const id = db.prepare('INSERT INTO departments (name) VALUES (?)').run(dept).lastInsertRowid;
      for (const [name, audience, a, b] of cats)
        db.prepare('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min) VALUES (?,?,?,?,?)').run(name, id, audience, a, b);
    }
  }
  return db;
}
