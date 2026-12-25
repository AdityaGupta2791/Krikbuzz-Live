import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors/appError.js";
import type { ChatService } from "../services/chatService.js";

const matchIdSchema = z.string().trim().min(1).max(64);
const chatBodySchema = z.object({
  text: z.string().trim().min(1).max(300),
});

function invalidInput(message: string): AppError {
  return new AppError(400, "INVALID_INPUT", message);
}

function unauthorized(): AppError {
  return new AppError(401, "UNAUTHORIZED", "A valid Bearer token is required");
}

export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  readonly getRecent: RequestHandler = async (request, response, next) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      next(invalidInput("Invalid match id"));
      return;
    }

    const messages = await this.chatService.getRecentMessages(parsedId.data);
    response.status(200).json({ messages });
  };

  readonly post: RequestHandler = async (request, response, next) => {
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

    const parsedBody = chatBodySchema.safeParse(request.body);
    if (!parsedBody.success) {
      next(invalidInput(parsedBody.error.issues[0]?.message ?? "Invalid chat message"));
      return;
    }

    const message = await this.chatService.postMessage(
      parsedId.data,
      authUser.id,
      parsedBody.data.text,
    );
    response.status(201).json({ message });
  };
}
