import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../errors/appError.js";
import { AuthService } from "../services/authService.js";

const signupSchema = z.object({
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.string().min(6),
  name: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.string().min(6),
});

function invalidInput(message: string): AppError {
  return new AppError(400, "INVALID_INPUT", message);
}

export class AuthController {
  constructor(private readonly auth: AuthService) {}

  readonly signup: RequestHandler = async (request, response, next) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) {
      next(invalidInput(parsed.error.issues[0]?.message ?? "Invalid signup request"));
      return;
    }

    const result = await this.auth.signup(parsed.data);
    response.status(201).json(result);
  };

  readonly login: RequestHandler = async (request, response, next) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      next(invalidInput(parsed.error.issues[0]?.message ?? "Invalid login request"));
      return;
    }

    const result = await this.auth.login(parsed.data);
    response.status(200).json(result);
  };
}
