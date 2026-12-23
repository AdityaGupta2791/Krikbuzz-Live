import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { AuthController } from "./controllers/authController.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrations.js";
import { PostgresUserRepository } from "./repositories/userRepository.js";
import { AuthService } from "./services/authService.js";

async function startServer(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);
  const authService = new AuthService(new PostgresUserRepository(pool), config.JWT_SECRET);

  try {
    await runMigrations(pool);
    await authService.seedAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
  } catch (error: unknown) {
    await pool.end();
    throw error;
  }

  const app = createApp({ authController: new AuthController(authService) });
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
