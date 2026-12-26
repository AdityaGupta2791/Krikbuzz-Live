import { createHash } from "node:crypto";
import { z } from "zod";
import type { GeminiClient } from "./geminiClient.js";
import type { InningsSummaryContent, InningsSummaryFacts } from "../cricket/inningsSummary.js";

const candidateSchema = z.object({
  summary: z.string().trim().min(1).max(400),
  highlights: z.array(z.string().trim().min(1).max(180)).length(3),
}).strict();

const systemInstruction = [
  "Write a concise, factual summary of one completed cricket innings from the supplied computed facts only.",
  "Return JSON with one summary string and exactly three short highlight strings.",
  "Use only the supplied team and player names and numeric facts. Do not invent a detail, number, player, result, or cause.",
  "Write every numeric fact using digits so it can be checked. Do not predict or add opinions.",
].join(" ");

export function inningsSummaryFactsHash(facts: InningsSummaryFacts): string {
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex");
}

function numericFacts(facts: InningsSummaryFacts): Set<number> {
  const values = new Set<number>();
  const visit = (value: unknown): void => {
    if (typeof value === "number" && Number.isFinite(value)) {
      values.add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(visit);
      return;
    }
    if (typeof value === "string" && /^\d+\.\d+$/.test(value)) {
      values.add(Number(value));
    }
  };
  visit(facts);
  return values;
}

export function isValidInningsSummary(
  value: unknown,
  facts: InningsSummaryFacts,
): value is z.infer<typeof candidateSchema> {
  const parsed = candidateSchema.safeParse(value);
  if (!parsed.success) return false;

  const allowedNumbers = numericFacts(facts);
  return [parsed.data.summary, ...parsed.data.highlights].every((text) => {
    const numbers = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    return numbers.every((number) => allowedNumbers.has(Number(number)));
  });
}

export function fallbackInningsSummary(facts: InningsSummaryFacts): InningsSummaryContent {
  const topScorer = facts.topBatters[0];
  const runnerUp = facts.topBatters[1];
  const bestBowler = facts.bestBowler;
  const biggestOver = facts.biggestOver;
  const battingLine = topScorer
    ? `${topScorer.name} top-scored with ${topScorer.runs} runs${runnerUp ? `, followed by ${runnerUp.name} with ${runnerUp.runs}` : ""}.`
    : "No batter runs were recorded.";
  const bowlingLine = bestBowler
    ? `${bestBowler.name} led the bowling with ${bestBowler.wickets}/${bestBowler.runs}.`
    : "No bowling figures were recorded.";
  const biggestOverLabel = biggestOver
    ? `Over${biggestOver.overs.length === 1 ? "" : "s"} ${biggestOver.overs.join(" and ")} went for ${biggestOver.runs}.`
    : "No completed over was recorded.";

  return {
    source: "template",
    summary: `${facts.battingTeam} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs. ${battingLine} ${bowlingLine}`,
    highlights: [
      topScorer
        ? `Top scorer: ${topScorer.name} with ${topScorer.runs} runs from ${topScorer.balls} balls.`
        : "No batter runs were recorded.",
      bestBowler
        ? `Best bowling: ${bestBowler.name} with ${bestBowler.wickets}/${bestBowler.runs}.`
        : "No bowling figures were recorded.",
      `${facts.fours} fours and ${facts.sixes} sixes. ${biggestOverLabel}`,
    ],
  };
}

export async function generateInningsSummary(
  facts: InningsSummaryFacts,
  gemini: GeminiClient,
): Promise<InningsSummaryContent> {
  try {
    const response = await gemini.generate({
      systemInstruction,
      prompt: JSON.stringify({ facts }),
      priority: "summary",
      timeoutMs: 10_000,
      responseMimeType: "application/json",
      maxOutputTokens: 320,
    });
    const parsed = candidateSchema.safeParse(JSON.parse(response) as unknown);
    if (parsed.success && isValidInningsSummary(parsed.data, facts)) {
      return { ...parsed.data, source: "ai" };
    }
  } catch {
    // Missing AI configuration, provider failures, and malformed JSON use computed facts below.
  }

  return fallbackInningsSummary(facts);
}
