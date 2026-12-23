import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";

export function createApp(clientDistPath = resolve(process.cwd(), "../client/dist")) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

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

  return app;
}
