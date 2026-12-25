import { createHash } from "node:crypto";
import { z } from "zod";
import { applyDelivery, createInitialMatchState } from "../cricket/rules.js";
import type { BallMessage, BallWicket, DeliveryOutcome, MatchTeams, PlayerRef } from "../cricket/types.js";
import type { GeneratedScript } from "../simulator/scriptGenerator.js";

const COMMENTARY_PROMPT_VERSION = "m6a-v1";
const commentaryBatchSchema = z.array(z.string().trim().min(1).max(240));

export interface CommentaryFacts {
  batter: PlayerRef;
  bowler: PlayerRef;
  runsOffBat: number;
  extraType: DeliveryOutcome["extraType"];
  extraRuns: number;
  freeHit: boolean;
  wicket: BallWicket | null;
}

export interface ScriptCommentaryItem {
  key: string;
  facts: CommentaryFacts;
}

export function commentaryFactsFromOutcome(outcome: DeliveryOutcome): CommentaryFacts {
  return {
    batter: outcome.batter,
    bowler: outcome.bowler,
    runsOffBat: outcome.runsOffBat,
    extraType: outcome.extraType,
    extraRuns: outcome.extraRuns,
    freeHit: outcome.freeHit,
    wicket: outcome.wicket,
  };
}

export function commentaryFactsFromBall(ball: BallMessage): CommentaryFacts {
  return {
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    freeHit: ball.freeHit,
    wicket: ball.wicket,
  };
}

export function commentaryCacheKey(facts: CommentaryFacts): string {
  return createHash("sha256")
    .update(JSON.stringify([COMMENTARY_PROMPT_VERSION, facts]))
    .digest("hex");
}

export function createScriptCommentaryItems(script: GeneratedScript): ScriptCommentaryItem[] {
  let state = createInitialMatchState(script.teams);
  const items: ScriptCommentaryItem[] = [];

  for (const delivery of script.deliveries) {
    const { nextState, outcome } = applyDelivery(state, script.teams, delivery);
    const facts = commentaryFactsFromOutcome(outcome);
    items.push({ key: commentaryCacheKey(facts), facts });
    state = nextState;
  }

  return items;
}

function normalizeForNameSearch(value: string): string {
  return value.toLocaleLowerCase("en-IN").replace(/[^a-z0-9]+/g, " ").trim();
}

function hasUnsupportedRosterName(
  line: string,
  facts: CommentaryFacts,
  teams: MatchTeams,
): boolean {
  const supportedIds = new Set([
    facts.batter.id,
    facts.bowler.id,
    ...(facts.wicket?.fielder ? [facts.wicket.fielder.id] : []),
  ]);
  const normalizedLine = ` ${normalizeForNameSearch(line)} `;
  const allPlayers = [...teams.home.players, ...teams.away.players];

  return allPlayers.some((player) => {
    if (supportedIds.has(player.id)) {
      return false;
    }
    const names = [player.name, player.name.split(/\s+/).at(-1) ?? ""];
    return names.some((name) => {
      const normalizedName = normalizeForNameSearch(name);
      return normalizedName.length >= 3 && normalizedLine.includes(` ${normalizedName} `);
    });
  });
}

export function isValidCommentaryLine(
  line: string,
  facts: CommentaryFacts,
  teams: MatchTeams,
): boolean {
  const trimmed = line.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > 180 ||
    /[\r\n\d]/.test(trimmed) ||
    /\b(?:four|six|wicket|out)\b/i.test(trimmed)
  ) {
    return false;
  }

  return !hasUnsupportedRosterName(trimmed, facts, teams);
}

export function parseCommentaryBatch(response: string, expectedCount: number): string[] | null {
  let value: unknown;
  try {
    value = JSON.parse(response) as unknown;
  } catch {
    return null;
  }

  const parsed = commentaryBatchSchema.safeParse(value);
  if (!parsed.success || parsed.data.length !== expectedCount) {
    return null;
  }
  return parsed.data.map((line) => line.trim());
}

export const commentarySystemInstruction = [
  "Write one concise, vivid cricket commentary line for each supplied delivery fact object.",
  "Use only the batter, bowler, runs, extras, free-hit state, and wicket facts supplied for that delivery.",
  "Do not invent players, outcomes, scores, statistics, or match context.",
  "Do not use digits or the words four, six, wicket, or out.",
  "Return only a JSON array of strings, with exactly one line per input fact object in the same order.",
].join(" ");
