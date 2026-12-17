/**
 * Development only: starts an in-memory MongoDB, loads demo data and runs
 * the API. Nothing is persisted — use `npm run dev` with a real MONGO_URI
 * for persistent data.
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import { start } from './server.js';
import { DEMO_LOGINS, seedDemo } from './seed/demoData.js';

const mongod = await MongoMemoryServer.create();
const uri = mongod.getUri('gym_saas');
await start(uri, { onShutdown: () => mongod.stop() });

const result = await seedDemo();
for (const r of result) console.log(`Seeded ${r.tenant.name}: ${r.members} members, ${r.subscriptions} subscriptions, ${r.visits} check-ins`);
console.log('\nDemo logins (password Demo@1234):');
for (const [role, { email }] of Object.entries(DEMO_LOGINS)) console.log(`  ${role.padEnd(15)} ${email}`);
