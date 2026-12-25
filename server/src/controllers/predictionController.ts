import type { RequestHandler } from "express";
import { z } from "zod";
import { PREDICTION_BUCKETS } from "../cricket/predictions.js";
import { AppError } from "../errors/appError.js";
import type { PredictionService } from "../services/predictionService.js";

const matchIdSchema = z.string().trim().min(1).max(64);

const submitPredictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(PREDICTION_BUCKETS),
});

function invalidInput(message: string): AppError {
  return new AppError(400, "INVALID_INPUT", message);
}

function unauthorized(): AppError {
  return new AppError(401, "UNAUTHORIZED", "A valid Bearer token is required");
}

export class PredictionController {
  constructor(private readonly predictionService: PredictionService) {}

  readonly submit: RequestHandler = async (request, response, next) => {
    const authUser = request.authUser;
    if (!authUser) {
      next(unauthorized());
      return;
    }

    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const parsedBody = submitPredictionSchema.safeParse(request.body);
    if (!parsedBody.success) {
      next(
        invalidInput(
          parsedBody.error.issues[0]?.message ?? "Invalid prediction request",
        ),
      );
      return;
    }

    const prediction = await this.predictionService.submit({
      userId: authUser.id,
      matchId: parsedId.data,
      innings: parsedBody.data.innings,
      over: parsedBody.data.over,
      bucket: parsedBody.data.bucket,
    });
    response.status(201).json({ prediction });
  };

  readonly getMine: RequestHandler = async (request, response, next) => {
    const authUser = request.authUser;
    if (!authUser) {
      next(unauthorized());
      return;
    }

    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const result = await this.predictionService.getMine(parsedId.data, authUser.id);
    response.status(200).json(result);
  };

  readonly getLeaderboard: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const leaderboard = await this.predictionService.getLeaderboard(parsedId.data);
    response.status(200).json({ leaderboard });
  };
}
