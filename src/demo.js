// A fictional hotel, rebuilt in memory on every start. Needs no database.
import { setup } from './db.js';
import { openMemory } from './sqlite.js';
import { createService } from './service.js';
import { seedDemo } from './seed.js';
import { listen } from './server.js';

const db = await setup(await openMemory());
const demo = await seedDemo(db);
listen(createService(db), db, { demo });
