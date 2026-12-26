import { z } from "zod";

const inningsSummarySchema = z.object({
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  battingTeam: z.string().min(1),
  summary: z.string().min(1),
  highlights: z.array(z.string().min(1)).length(3),
  source: z.enum(["ai", "template"]),
  createdAt: z.string().datetime(),
});

export const inningsSummaryEventSchema = inningsSummarySchema.extend({
  type: z.literal("innings_summary"),
});

const inningsSummariesResponseSchema = z.object({
  summaries: z.array(inningsSummarySchema),
});

export type InningsSummary = z.infer<typeof inningsSummarySchema>;

export async function getInningsSummaries(
  matchId: string,
  signal?: AbortSignal,
): Promise<InningsSummary[]> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/summaries`, signal ? { signal } : {});
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error("Innings summaries could not be loaded.");
  }

  const parsed = inningsSummariesResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The match service returned invalid innings summaries.");
  }
  return parsed.data.summaries;
}
