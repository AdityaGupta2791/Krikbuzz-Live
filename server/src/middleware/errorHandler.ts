import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/appError.js";

function isBodyParserError(error: unknown, type: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === type
  );
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  void next;
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  if (isBodyParserError(error, "entity.parse.failed")) {
    response.status(400).json({
      error: { code: "INVALID_JSON", message: "Request body must be valid JSON" },
    });
    return;
  }

  if (isBodyParserError(error, "entity.too.large")) {
    response.status(413).json({
      error: { code: "REQUEST_TOO_LARGE", message: "Request body exceeds the 16kb limit" },
    });
    return;
  }

  console.error("Unhandled request error", error);
  response.status(500).json({
    error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" },
  });
};
