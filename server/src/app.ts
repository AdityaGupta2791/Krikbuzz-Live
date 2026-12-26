import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { AuthController } from "./controllers/authController.js";
import { AskController } from "./controllers/askController.js";
import { ChatController } from "./controllers/chatController.js";
import { MatchController } from "./controllers/matchController.js";
import { PredictionController } from "./controllers/predictionController.js";
import { InningsSummaryController } from "./controllers/inningsSummaryController.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createAuthRoutes } from "./routes/authRoutes.js";
import { createMatchRoutes } from "./routes/matchRoutes.js";

export interface AppOptions {
  clientDistPath?: string;
  authController?: AuthController;
  askController?: AskController;
  chatController?: ChatController;
  matchController?: MatchController;
  predictionController?: PredictionController;
  inningsSummaryController?: InningsSummaryController;
  jwtSecret?: string;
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

  if (options.matchController) {
    if (!options.jwtSecret) {
      throw new Error("jwtSecret is required when matchController is provided");
    }
    app.use(
      "/api/matches",
      createMatchRoutes(
        options.matchController,
        options.jwtSecret,
        options.predictionController,
        options.chatController,
        options.askController,
        options.inningsSummaryController,
      ),
    );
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
