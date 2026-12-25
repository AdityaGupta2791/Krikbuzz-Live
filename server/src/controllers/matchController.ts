import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors/appError.js";
import type { BallService } from "../services/ballService.js";

const matchIdSchema = z.string().trim().min(1).max(64);

const sinceSchema = z
  .string()
  .regex(/^\d+$/, "since must be a non-negative integer")
  .transform((value) => Number(value))
  .refine((value) => Number.isSafeInteger(value) && value <= 2_147_483_647, {
    message: "since must be a valid 32-bit non-negative integer",
  });

const simulateBodySchema = z.object({
  balls: z.number().int().min(1).max(6).default(1),
});

function invalidInput(message: string): AppError {
  return new AppError(400, "INVALID_INPUT", message);
}

export class MatchController {
  constructor(private readonly ballService: BallService) {}

  readonly listMatches: RequestHandler = async (_request, response) => {
    const matches = await this.ballService.listMatches();
    response.status(200).json({ matches });
  };

  readonly getMatch: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const detail = await this.ballService.getMatchDetail(parsedId.data);
    response.status(200).json(detail);
  };

  readonly getBalls: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const rawSince = request.query.since;
    let sinceSeq = 0;
    if (rawSince !== undefined) {
      const parsedSince = sinceSchema.safeParse(rawSince);
      if (!parsedSince.success) {
        next(
          invalidInput(
            parsedSince.error.issues[0]?.message ?? "since must be a non-negative integer",
          ),
        );
        return;
      }
      sinceSeq = parsedSince.data;
    }

    const balls = await this.ballService.getBallsSince(parsedId.data, sinceSeq);
    response.status(200).json({ balls });
  };

  readonly simulate: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const parsedBody = simulateBodySchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      next(
        invalidInput(
          parsedBody.error.issues[0]?.message ?? "Invalid simulate request body",
        ),
      );
      return;
    }

    const balls = await this.ballService.simulate(parsedId.data, parsedBody.data.balls);
    response.status(200).json({ balls });
  };
}
