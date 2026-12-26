import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors/appError.js";
import type { InningsSummaryService } from "../services/inningsSummaryService.js";

const matchIdSchema = z.string().trim().min(1).max(64);

export class InningsSummaryController {
  constructor(private readonly service: InningsSummaryService) {}

  readonly list: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(new AppError(400, "INVALID_INPUT", "Invalid match id"));
      return;
    }

    const summaries = await this.service.list(parsedId.data);
    response.status(200).json({ summaries });
  };
}
