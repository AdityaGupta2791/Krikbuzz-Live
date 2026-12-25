import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors/appError.js";
import type { AskService } from "../services/askService.js";

const matchIdSchema = z.string().trim().min(1).max(64);
const askBodySchema = z.object({
  question: z.string().trim().min(1).max(500),
}).strict();

export class AskController {
  constructor(private readonly askService: AskService) {}

  readonly ask: RequestHandler = async (request, response, next) => {
    const user = request.authUser;
    if (!user) {
      next(new AppError(401, "UNAUTHORIZED", "A valid Bearer token is required"));
      return;
    }

    const parsedMatchId = matchIdSchema.safeParse(request.params.id);
    if (!parsedMatchId.success) {
      next(new AppError(400, "INVALID_INPUT", "Invalid match id"));
      return;
    }

    const parsedBody = askBodySchema.safeParse(request.body);
    if (!parsedBody.success) {
      next(new AppError(400, "INVALID_INPUT", parsedBody.error.issues[0]?.message ?? "Invalid question"));
      return;
    }

    const answer = await this.askService.ask(parsedMatchId.data, user.id, parsedBody.data.question);
    response.status(200).json({ answer });
  };
}
