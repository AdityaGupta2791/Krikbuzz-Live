import { z } from "zod";

const playerRefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

const teamSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
});

const scoreSchema = z.object({
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().nonnegative(),
  overs: z.string(),
  legalBalls: z.number().int().nonnegative(),
  runRate: z.number().finite().nonnegative(),
  target: z.number().int().positive().nullable(),
});

const wicketSchema = z.object({
  kind: z.enum(["bowled", "caught", "lbw", "run_out", "stumped"]),
  batter: playerRefSchema,
  bowlerCredited: z.boolean(),
  fielder: playerRefSchema.optional(),
});

export const ballMessageSchema = z.object({
  type: z.literal("ball"),
  seq: z.number().int().positive(),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().positive(),
  ball: z.number().int().positive(),
  legal: z.boolean(),
  batter: playerRefSchema,
  nonStriker: playerRefSchema,
  bowler: playerRefSchema,
  runsOffBat: z.number().int().nonnegative(),
  extraType: z.enum(["wide", "noball", "bye", "legbye"]).nullable(),
  extraRuns: z.number().int().nonnegative(),
  totalRuns: z.number().int().nonnegative(),
  freeHit: z.boolean(),
  wicket: wicketSchema.nullable(),
  score: scoreSchema,
  commentary: z.string(),
  commentarySource: z.enum(["ai", "template"]),
  ts: z.string().datetime(),
});

export const commentaryMessageSchema = z.object({
  type: z.literal("commentary"),
  matchId: z.string().min(1),
  ballSeq: z.number().int().positive(),
  text: z.string().min(1),
  source: z.literal("ai"),
});

const batterStatsSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  runs: z.number().int().nonnegative(),
  balls: z.number().int().nonnegative(),
  fours: z.number().int().nonnegative(),
  sixes: z.number().int().nonnegative(),
  out: z.boolean(),
  dismissal: z.string().nullable(),
});

const bowlerStatsSchema = z.object({
  playerId: z.string().min(1),
  name: z.string().min(1),
  legalBalls: z.number().int().nonnegative(),
  overs: z.string(),
  maidens: z.number().int().nonnegative(),
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().nonnegative(),
  wides: z.number().int().nonnegative(),
  noBalls: z.number().int().nonnegative(),
  economy: z.number().finite().nonnegative(),
});

const extrasSchema = z.object({
  wides: z.number().int().nonnegative(),
  noBalls: z.number().int().nonnegative(),
  byes: z.number().int().nonnegative(),
  legByes: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

const fallOfWicketSchema = z.object({
  wicket: z.number().int().positive(),
  runs: z.number().int().nonnegative(),
  overs: z.string(),
  batter: playerRefSchema,
});

const scorecardInningsSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  battingTeam: teamSummarySchema,
  bowlingTeam: teamSummarySchema,
  total: scoreSchema,
  extras: extrasSchema,
  batting: z.array(batterStatsSchema),
  bowling: z.array(bowlerStatsSchema),
  fallOfWickets: z.array(fallOfWicketSchema),
  strikerId: z.string().nullable(),
  nonStrikerId: z.string().nullable(),
  bowlerId: z.string().nullable(),
});

const matchSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  teams: z.object({ home: teamSummarySchema, away: teamSummarySchema }),
  status: z.enum(["live", "innings_break", "completed"]),
  innings: z.union([z.literal(1), z.literal(2)]),
  cycle: z.number().int().positive(),
  lastSeq: z.number().int().nonnegative(),
  score: scoreSchema,
});

export const matchDetailSchema = z.object({
  match: matchSummarySchema,
  score: scoreSchema,
  scorecard: z.object({
    innings: z.array(scorecardInningsSchema),
    result: z.string().nullable(),
  }),
  recentBalls: z.array(ballMessageSchema),
  lastSeq: z.number().int().nonnegative(),
});

export const ballsResponseSchema = z.object({
  balls: z.array(ballMessageSchema),
});

export type BallMessage = z.infer<typeof ballMessageSchema>;
export type CommentaryMessage = z.infer<typeof commentaryMessageSchema>;
export type MatchDetail = z.infer<typeof matchDetailSchema>;
export type ScorecardInnings = z.infer<typeof scorecardInningsSchema>;

function errorMessage(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("error" in value)) {
    return null;
  }
  const error = value.error;
  if (typeof error !== "object" || error === null || !("message" in error)) {
    return null;
  }
  return typeof error.message === "string" ? error.message : null;
}

async function requestJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(path, signal ? { signal } : {});
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(errorMessage(payload) ?? "The match service could not complete the request.");
  }
  return payload;
}

export async function getMatchDetail(
  matchId: string,
  signal?: AbortSignal,
): Promise<MatchDetail> {
  const payload = await requestJson(`/api/matches/${encodeURIComponent(matchId)}`, signal);
  const parsed = matchDetailSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The match service returned an invalid match response.");
  }
  return parsed.data;
}

export async function getBallsSince(
  matchId: string,
  since: number,
  signal?: AbortSignal,
): Promise<BallMessage[]> {
  const query = new URLSearchParams({ since: String(since) });
  const payload = await requestJson(
    `/api/matches/${encodeURIComponent(matchId)}/balls?${query.toString()}`,
    signal,
  );
  const parsed = ballsResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The match service returned an invalid delivery history.");
  }
  return parsed.data.balls;
}
