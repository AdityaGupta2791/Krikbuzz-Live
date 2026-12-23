import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { AuthController } from "./controllers/authController.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createAuthRoutes } from "./routes/authRoutes.js";

export interface AppOptions {
  clientDistPath?: string;
  authController?: AuthController;
}

export function createApp(options: AppOptions = {}) {
  const clientDistPath = options.clientDistPath ?? resolve(process.cwd(), "../client/dist");
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  if (options.authController) {
    app.use("/api/auth", createAuthRoutes(options.authController));
  }

  const clientIndexPath = resolve(clientDistPath, "index.html");
  if (existsSync(clientIndexPath)) {
    app.use(express.static(clientDistPath));
    app.use((request, response, next) => {
      if (
        request.path === "/api" ||
        request.path.startsWith("/api/") ||
        request.path === "/ws"
      ) {
        next();
        return;
      }

      response.sendFile(clientIndexPath);
    });
  }

  app.use((request, response) => {
    if (request.path === "/api" || request.path.startsWith("/api/")) {
      response.status(404).json({
        error: { code: "NOT_FOUND", message: "API route not found" },
      });
      return;
    }

    response.sendStatus(404);
  });

  app.use(errorHandler);

  return app;
}
