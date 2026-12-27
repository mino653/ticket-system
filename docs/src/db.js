// Tables and starting data. The live system runs on MySQL 8. The same tables also work on SQLite,
// which the online demo uses inside the browser.
// Times are epoch milliseconds (UTC). Durations end in _ms, limits set by the GRM in _min.
const TABLES = [
  ['departments', `id ID, name VARCHAR(60) NOT NULL UNIQUE`],
  ['users', `id ID, name VARCHAR(100) NOT NULL, email VARCHAR(200) NOT NULL UNIQUE, password VARCHAR(200) NOT NULL,
    role VARCHAR(10) NOT NULL CHECK (role IN ('grm','gre','hod','staff')), dept_id INT NOT NULL, active TINYINT NOT NULL DEFAULT 1,
    FOREIGN KEY (dept_id) REFERENCES departments(id)`],
  ['categories', `id ID, name VARCHAR(40) NOT NULL, dept_id INT NOT NULL,
    audience VARCHAR(10) NOT NULL CHECK (audience IN ('guest','internal','both')), respond_min INT NOT NULL, resolve_min INT NOT NULL,
    icon VARCHAR(40) NOT NULL DEFAULT '', choices VARCHAR(500) NOT NULL DEFAULT '', active TINYINT NOT NULL DEFAULT 1,
    FOREIGN KEY (dept_id) REFERENCES departments(id)`],
  // active_room is only filled while the guest is in house, so the database itself refuses two guests in one room.
  ['stays', `id ID, room VARCHAR(20) NOT NULL, guest_name VARCHAR(100) NOT NULL, vip TINYINT NOT NULL DEFAULT 0, pin VARCHAR(200) NOT NULL,
    checked_in_at BIGINT NOT NULL, checked_out_at BIGINT, phone VARCHAR(20),
    active_room VARCHAR(20) GENERATED ALWAYS AS (CASE WHEN checked_out_at IS NULL THEN room END) STORED UNIQUE`],
  // A code sent to a guest's phone, to sign in without a PIN.
  ['login_codes', `phone VARCHAR(20) PRIMARY KEY, stay_id INT NOT NULL, code VARCHAR(200) NOT NULL, expires_at BIGINT NOT NULL`],
  ['sessions', `token_hash CHAR(64) PRIMARY KEY, kind VARCHAR(10) NOT NULL, subject_id INT NOT NULL, expires_at BIGINT NOT NULL`, ['expires_at', 'subject_id']],
  ['tickets', `id ID, kind VARCHAR(10) NOT NULL CHECK (kind IN ('guest','internal')), title VARCHAR(120) NOT NULL, details TEXT NOT NULL,
    location VARCHAR(80) NOT NULL, category_id INT NOT NULL, dept_id INT NOT NULL, priority VARCHAR(10) NOT NULL, status VARCHAR(20) NOT NULL,
    stay_id INT, requester_id INT, assignee_id INT, created_at BIGINT NOT NULL,
    respond_ms BIGINT NOT NULL, responded_at BIGINT, respond_alerted TINYINT NOT NULL DEFAULT 0,
    resolve_ms BIGINT NOT NULL, used_ms BIGINT NOT NULL DEFAULT 0, clock_since BIGINT,
    held_ms BIGINT NOT NULL DEFAULT 0, held_since BIGINT, hold_reason VARCHAR(80),
    tat_level TINYINT NOT NULL DEFAULT 0, escalated TINYINT NOT NULL DEFAULT 0, reopened INT NOT NULL DEFAULT 0,
    resolved_at BIGINT, closed_at BIGINT, rating TINYINT, entry_ok TINYINT,
    FOREIGN KEY (category_id) REFERENCES categories(id), FOREIGN KEY (dept_id) REFERENCES departments(id), FOREIGN KEY (stay_id) REFERENCES stays(id),
    FOREIGN KEY (requester_id) REFERENCES users(id), FOREIGN KEY (assignee_id) REFERENCES users(id)`, ['status', 'created_at']],
  ['events', `id ID, ticket_id INT NOT NULL, at BIGINT NOT NULL, actor VARCHAR(100) NOT NULL, actor_kind VARCHAR(10) NOT NULL, type VARCHAR(20) NOT NULL,
    text TEXT NOT NULL, guest_visible TINYINT NOT NULL DEFAULT 0, photo MEDIUMTEXT, FOREIGN KEY (ticket_id) REFERENCES tickets(id)`],
  ['notifications', `id ID, user_id INT NOT NULL, ticket_id INT NOT NULL, at BIGINT NOT NULL, text VARCHAR(500) NOT NULL, is_read TINYINT NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (ticket_id) REFERENCES tickets(id)`],
  ['settings', `name VARCHAR(40) PRIMARY KEY, value VARCHAR(500) NOT NULL`],
];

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
    ['Equipment repair', 'internal', 30, 480, 'wrench', 'Lift|Kitchen equipment|Furniture|Door'],
    ['Appliances', 'both', 15, 90, 'wrench', 'Fridge|Kettle|Coffee maker|Microwave|Washing machine']],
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

// Columns that were added later, for databases made by an earlier version.
const ADDED = [['stays', 'phone', 'VARCHAR(20)'], ['stays', 'qr', 'VARCHAR(64)'], ['stays', 'email', 'VARCHAR(200)'], ['stays', 'password', 'VARCHAR(200)'], ['tickets', 'entry_ok', 'TINYINT']];

// Creates whatever is missing. Safe to run on every start.
export async function setup(db) {
  const my = db.dialect === 'mysql';
  for (const [name, columns, indexes = []] of TABLES) {
    const id = my ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY';
    const inline = my ? indexes.map((c) => `, INDEX (${c})`).join('') : '';
    await db.exec(`CREATE TABLE IF NOT EXISTS ${name} (${columns.replace('id ID', `id ${id}`)}${inline})${my ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci' : ''}`);
  }
  for (const [table, column, type] of ADDED) {
    try { await db.all(`SELECT ${column} FROM ${table} LIMIT 0`); } catch { await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); }
  }
  if (!my) for (const [table, column] of [['tickets', 'status'], ['tickets', 'created_at'], ['events', 'ticket_id'], ['notifications', 'user_id']]) await db.exec(`CREATE INDEX IF NOT EXISTS ${table}_${column} ON ${table}(${column})`);
  await db.tx(async (q) => {
    if (await q.get('SELECT 1 AS yes FROM departments LIMIT 1')) {
      // "Appliances" is on the guest page, so an older database gets it too.
      const dept = await q.get("SELECT id FROM departments WHERE name = 'Engineering'");
      if (dept && !await q.get("SELECT 1 AS yes FROM categories WHERE name = 'Appliances'")) {
        const [name, audience, a, b, icon, choices] = CATALOGUE.Engineering.find((c) => c[0] === 'Appliances');
        await q.run('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min, icon, choices) VALUES (?,?,?,?,?,?,?)', name, dept.id, audience, a, b, icon, choices);
      }
      return;
    }
    for (const [dept, cats] of Object.entries(CATALOGUE)) {
      const { id } = await q.run('INSERT INTO departments (name) VALUES (?)', dept);
      for (const [name, audience, a, b, icon, choices] of cats)
        await q.run('INSERT INTO categories (name, dept_id, audience, respond_min, resolve_min, icon, choices) VALUES (?,?,?,?,?,?,?)', name, id, audience, a, b, icon, choices);
    }
  });
  return db;
}
