import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrations.js";

async function startServer(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);

  try {
    await runMigrations(pool);
  } catch (error: unknown) {
    await pool.end();
    throw error;
  }

  const app = createApp();
  const server = createServer(app);
  server.listen(config.PORT, "0.0.0.0", () => {
    console.info(`Krikbuzz Live server listening on port ${config.PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      void pool.end();
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

startServer().catch((error: unknown) => {
  console.error("Krikbuzz Live failed to start", error);
  process.exitCode = 1;
});
