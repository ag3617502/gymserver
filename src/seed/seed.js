import { env } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { DEMO_LOGINS, seedDemo } from './demoData.js';

if (env.isProd) {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}

await connectDB(env.MONGO_URI);
const result = await seedDemo();
for (const r of result) {
  console.log(`Seeded ${r.tenant.name}: ${r.members} members, ${r.subscriptions} subscriptions, ${r.visits} check-ins`);
}
console.log('Demo logins:', DEMO_LOGINS);
await disconnectDB();
