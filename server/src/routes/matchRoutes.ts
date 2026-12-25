import { Router } from "express";
import type { MatchController } from "../controllers/matchController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export function createMatchRoutes(
  controller: MatchController,
  jwtSecret: string,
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
  return router;
}
