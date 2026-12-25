import { z } from "zod";

const askResponseSchema = z.object({ answer: z.string().min(1) }).strict();

export class AskApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "AskApiError";
  }
}

export async function askMatch(
  matchId: string,
  token: string,
  question: string,
): Promise<string> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question }),
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message =
      typeof payload === "object" && payload !== null && "error" in payload &&
      typeof payload.error === "object" && payload.error !== null &&
      "message" in payload.error && typeof payload.error.message === "string"
        ? payload.error.message
        : "The match assistant could not answer right now.";
    throw new AskApiError(response.status, message);
  }
  const parsed = askResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error("The server returned an invalid answer.");
  return parsed.data.answer;
}
