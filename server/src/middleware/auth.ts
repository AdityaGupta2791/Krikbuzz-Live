import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { AuthenticatedUser, UserRole } from "../auth/types.js";
import { AppError } from "../errors/appError.js";

declare module "express-serve-static-core" {
  interface Request {
    authUser?: AuthenticatedUser;
  }
}

const authClaimsSchema = z.object({
  sub: z.string().uuid(),
  role: z.enum(["fan", "admin"]),
});

function unauthorized(): AppError {
  return new AppError(401, "UNAUTHORIZED", "A valid Bearer token is required");
}

export function requireAuth(jwtSecret: string): RequestHandler {
  return (request, _response, next) => {
    const authorization = request.get("authorization");
    const tokenMatch = authorization?.match(/^Bearer\s+(.+)$/i);
    const token = tokenMatch?.[1];
    if (!token) {
      next(unauthorized());
      return;
    }

    try {
      const decoded = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
      const parsed = authClaimsSchema.safeParse(decoded);
      if (!parsed.success) {
        next(unauthorized());
        return;
      }

      request.authUser = { id: parsed.data.sub, role: parsed.data.role };
      next();
    } catch {
      next(unauthorized());
    }
  };
}

export function requireRole(role: UserRole): RequestHandler {
  return (request, _response, next) => {
    if (!request.authUser) {
      next(unauthorized());
      return;
    }
    if (request.authUser.role !== role) {
      next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action"));
      return;
    }
    next();
  };
}
