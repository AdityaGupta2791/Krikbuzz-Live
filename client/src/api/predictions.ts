import { z } from "zod";

export const predictionBucketSchema = z.enum(["0-5", "6-10", "11+"]);

export const leaderboardEntrySchema = z.object({
  rank: z.number().int().positive(),
  userId: z.string().min(1),
  name: z.string().min(1),
  points: z.number().int().nonnegative(),
  predictions: z.number().int().nonnegative(),
});

export const leaderboardResponseSchema = z.object({
  leaderboard: z.array(leaderboardEntrySchema),
});

export const leaderboardMessageSchema = z.object({
  type: z.literal("leaderboard"),
  leaderboard: z.array(leaderboardEntrySchema),
});

export const predictionRecordSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: predictionBucketSchema,
  points: z.number().int().nullable(),
  createdAt: z.string(),
});

export const nextOverSchema = z.object({
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
});

export const myPredictionsResponseSchema = z.object({
  predictions: z.array(predictionRecordSchema),
  nextOver: nextOverSchema,
});

export const submitPredictionResponseSchema = z.object({
  prediction: predictionRecordSchema,
});

export type PredictionBucket = z.infer<typeof predictionBucketSchema>;
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;
export type PredictionRecord = z.infer<typeof predictionRecordSchema>;
export type NextOver = z.infer<typeof nextOverSchema>;
export type MyPredictionsResponse = z.infer<typeof myPredictionsResponseSchema>;

export class PredictionApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PredictionApiError";
  }
}

function parseErrorBody(payload: unknown): { code: string; message: string } | null {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return null;
  }
  const error = payload.error;
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const code = "code" in error && typeof error.code === "string" ? error.code : "REQUEST_FAILED";
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : "The prediction service could not complete the request.";
  return { code, message };
}

async function requestJson(
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const response = await fetch(path, init);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const parsedError = parseErrorBody(payload);
    throw new PredictionApiError(
      response.status,
      parsedError?.code ?? "REQUEST_FAILED",
      parsedError?.message ?? "The prediction service could not complete the request.",
    );
  }
  return payload;
}

export async function getLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardEntry[]> {
  const payload = await requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    signal ? { signal } : {},
  );
  const parsed = leaderboardResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The server returned an invalid leaderboard.");
  }
  return parsed.data.leaderboard;
}

export async function getMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<MyPredictionsResponse> {
  const payload = await requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    {
      headers: { Authorization: `Bearer ${token}` },
      ...(signal ? { signal } : {}),
    },
  );
  const parsed = myPredictionsResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The server returned invalid predictions data.");
  }
  return parsed.data;
}

export async function submitPrediction(
  matchId: string,
  token: string,
  input: { innings: 1 | 2; over: number; bucket: PredictionBucket },
): Promise<PredictionRecord> {
  const payload = await requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    },
  );
  const parsed = submitPredictionResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The server returned an invalid prediction response.");
  }
  return parsed.data.prediction;
}
