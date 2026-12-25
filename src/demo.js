// Fictional hotel, rebuilt in memory on every start. Nothing here touches the real database.
import { openDb } from './db.js';
import { createService } from './service.js';
import { seedDemo } from './seed.js';
import { listen } from './server.js';

const db = openDb(':memory:');
const demo = seedDemo(db);
listen(createService(db), { demo });
