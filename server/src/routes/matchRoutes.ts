import { Router } from "express";
import type { MatchController } from "../controllers/matchController.js";
import type { PredictionController } from "../controllers/predictionController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export function createMatchRoutes(
  controller: MatchController,
  jwtSecret: string,
  predictionController?: PredictionController,
): Router {
  const router = Router();
  router.get("/", controller.listMatches);
  router.get("/:id", controller.getMatch);
  router.get("/:id/balls", controller.getBalls);
  router.post(
    "/:id/simulate",
    requireAuth(jwtSecret),
    requireRole("admin"),
    controller.simulate,
  );
  if (predictionController) {
    router.get("/:id/leaderboard", predictionController.getLeaderboard);
    router.post("/:id/predictions", requireAuth(jwtSecret), predictionController.submit);
    router.get("/:id/predictions/me", requireAuth(jwtSecret), predictionController.getMine);
  }
  return router;
}
