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
  respond_min INTEGER NOT NULL, resolve_min INTEGER NOT NULL,
  icon TEXT NOT NULL DEFAULT '', choices TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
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
  guest_visible INTEGER NOT NULL DEFAULT 0, photo TEXT);
CREATE INDEX IF NOT EXISTS events_ticket ON events(ticket_id);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  at INTEGER NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read);
`;

// Starting catalogue: [request type, who can raise it, accept within (min), finish within (min), icon, quick choices].
const CATALOGUE = {
  'Guest Relations': [
    ['Complaint', 'guest', 5, 60, 'message-square-warning', 'Noise|Cleanliness|Service|Food quality|Billing'],
    ['Celebration', 'both', 15, 180, 'party-popper', 'Birthday|Anniversary|Flowers|Cake'],
    ['Something else', 'guest', 10, 60, 'circle-help', '']],
  'Housekeeping': [
    ['Towels & toiletries', 'guest', 5, 20, 'bath', 'Bath towels|Hand towels|Pillows|Blanket|Toothbrush|Shampoo|Slippers|Drinking water'],
    ['Room cleaning', 'both', 10, 45, 'spray-can', 'Full clean|Make the bed|Empty the bins|Bathroom only|Change bed linen'],
    ['Laundry', 'guest', 15, 240, 'shirt', 'Wash|Iron|Dry clean|Same day'],
    ['Public area cleaning', 'internal', 10, 30, 'spray-can', 'Spill|Washroom|Lobby|Corridor']],
  'Engineering': [
    ['Air conditioning', 'both', 10, 45, 'air-vent', 'Not cooling|Too cold|Noisy|Leaking water|Remote not working'],
    ['Plumbing', 'both', 10, 60, 'droplets', 'No hot water|Blocked drain|Leaking tap|Toilet problem|Low pressure'],
    ['Lights & TV', 'both', 10, 45, 'lamp', 'Light not working|TV not working|No power|Socket problem'],
    ['Equipment repair', 'internal', 30, 480, 'wrench', 'Lift|Kitchen equipment|Furniture|Door']],
  'Food & Beverage': [
    ['Room service', 'guest', 5, 40, 'utensils', 'Breakfast|Lunch or dinner|Tea or coffee|Cutlery|Collect the tray'],
    ['Minibar', 'both', 10, 30, 'refrigerator', 'Refill|Question about a charge'],
    ['Event support', 'internal', 15, 120, 'calendar-days', 'Table setup|Extra chairs|Staff needed']],
  'Front Office': [
    ['Bill & checkout', 'guest', 10, 30, 'receipt', 'Late checkout|Copy of my bill|Question about a charge|Extend my stay'],
    ['Luggage & taxi', 'guest', 5, 20, 'luggage', 'Collect my bags|Store my bags|Book a taxi|Airport transfer'],
    ['Key card & room', 'both', 5, 20, 'key-round', 'Key not working|Extra key|Move room']],
  'IT': [
    ['Wi-Fi', 'both', 10, 30, 'wifi', 'Cannot connect|Slow|Keeps dropping'],
    ['Systems & printers', 'internal', 15, 120, 'printer', 'Printer|POS|Booking system|Phone'],
    ['Access & passwords', 'internal', 30, 240, 'lock-keyhole', 'Password reset|New account|Access card']],
  'Security': [
    ['Safety & security', 'both', 2, 15, 'shield-alert', 'Door not locking|Suspicious person|Safe is locked|Smoke smell'],
    ['Lost & found', 'both', 15, 240, 'search', 'Lost in my room|Lost in the hotel|Found an item']],
};

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  // Columns added after the first release.
  const add = (table, column, type) => { if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); };
  add('categories', 'icon', "TEXT NOT NULL DEFAULT ''"); add('categories', 'choices', "TEXT NOT NULL DEFAULT ''"); add('events', 'photo', 'TEXT');
  if (!db.prepare('SELECT 1 FROM departments').get()) {
    for (const [dept, cats] of Object.entries(CATALOGUE)) {
      const id = db.prepare('INSERT INTO departments (name) VALUES (?)').run(dept).lastInsertRowid;
      for (const [name, audience, a, b, icon, choices] of cats)
        db.prepare('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min, icon, choices) VALUES (?,?,?,?,?,?,?)').run(name, id, audience, a, b, icon, choices);
    }
  }
  return db;
}
