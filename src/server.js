import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';

/** Connects to MongoDB and starts the HTTP server. */
export async function start(mongoUri = env.MONGO_URI, { onShutdown } = {}) {
  await connectDB(mongoUri);
  const app = createApp();
  const server = app.listen(env.PORT, () => console.log(`API listening on http://localhost:${env.PORT}`));

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(async () => {
      await disconnectDB();
      await onShutdown?.();
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return server;
}
