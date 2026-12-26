import { describe, expect, it } from "vitest";
import {
  fallbackInningsSummary,
  generateInningsSummary,
  isValidInningsSummary,
} from "../src/ai/inningsSummary.js";
import type { GeminiClient, GeminiRequest } from "../src/ai/geminiClient.js";
import { calculateInningsSummaryFacts, type InningsSummaryRecord } from "../src/cricket/inningsSummary.js";
import { createInitialMatchState } from "../src/cricket/rules.js";
import type { BallMessage, MatchTeams, PlayerRef } from "../src/cricket/types.js";
import { InMemoryEventBus, type MatchEvent } from "../src/realtime/eventBus.js";
import type { InningsSummaryRepository } from "../src/repositories/inningsSummaryRepository.js";
import type { MatchRow } from "../src/repositories/matchRepository.js";
import { InningsSummaryService } from "../src/services/inningsSummaryService.js";

const teams: MatchTeams = {
  home: {
    id: "home",
    name: "Harbour Hawks",
    shortName: "HH",
    players: [
      { id: "h1", name: "Asha Rao", role: "batter" },
      { id: "h2", name: "Mira Das", role: "allrounder" },
    ],
  },
  away: {
    id: "away",
    name: "Valley Vipers",
    shortName: "VV",
    players: [
      { id: "v1", name: "Kavi Sen", role: "bowler" },
      { id: "v2", name: "Leena Roy", role: "bowler" },
    ],
  },
};

function player(id: string, name: string): PlayerRef {
  return { id, name };
}

function ball(options: {
  seq: number;
  over: number;
  batterId: "h1" | "h2";
  bowlerId: "v1" | "v2";
  runsOffBat?: number;
  totalRuns?: number;
  extraType?: BallMessage["extraType"];
  extraRuns?: number;
  legal?: boolean;
  wicket?: boolean;
}): BallMessage {
  const runsOffBat = options.runsOffBat ?? 0;
  const extraRuns = options.extraRuns ?? 0;
  const batter = teams.home.players.find((entry) => entry.id === options.batterId);
  const bowler = teams.away.players.find((entry) => entry.id === options.bowlerId);
  if (!batter || !bowler) throw new Error("Test player is missing");

  return {
    type: "ball",
    seq: options.seq,
    matchId: "summary-test",
    cycle: 1,
    innings: 1,
    over: options.over,
    ball: options.seq,
    legal: options.legal ?? true,
    batter: player(batter.id, batter.name),
    nonStriker: player("h2", "Mira Das"),
    bowler: player(bowler.id, bowler.name),
    runsOffBat,
    extraType: options.extraType ?? null,
    extraRuns,
    totalRuns: options.totalRuns ?? runsOffBat + extraRuns,
    freeHit: false,
    wicket: options.wicket
      ? {
          kind: "caught",
          batter: player(batter.id, batter.name),
          bowlerCredited: true,
        }
      : null,
    score: {
      runs: 0,
      wickets: 0,
      overs: "0.0",
      legalBalls: 0,
      runRate: 0,
      target: null,
    },
    commentary: "Delivery recorded.",
    commentarySource: "template",
    ts: new Date(0).toISOString(),
  };
}

function makeDeliveries(): BallMessage[] {
  return [
    ball({ seq: 1, over: 1, batterId: "h1", bowlerId: "v1", runsOffBat: 4 }),
    ball({ seq: 2, over: 1, batterId: "h1", bowlerId: "v1", runsOffBat: 1 }),
    ball({ seq: 3, over: 1, batterId: "h2", bowlerId: "v1", runsOffBat: 6 }),
    ball({ seq: 4, over: 1, batterId: "h2", bowlerId: "v1", wicket: true }),
    ball({ seq: 5, over: 2, batterId: "h1", bowlerId: "v2", runsOffBat: 2 }),
    ball({ seq: 6, over: 2, batterId: "h1", bowlerId: "v2", extraType: "bye", extraRuns: 1, totalRuns: 1 }),
    ball({ seq: 7, over: 2, batterId: "h1", bowlerId: "v2", extraType: "wide", extraRuns: 1, totalRuns: 1, legal: false }),
  ];
}

function makeFacts() {
  return calculateInningsSummaryFacts(makeDeliveries(), 1, "home", teams);
}

function fakeGemini(response: string | Error, requests?: GeminiRequest[]): GeminiClient {
  return {
    async generate(request) {
      requests?.push(request);
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

describe("innings summary facts and AI output", () => {
  it("computes totals and ranks batters and bowlers from recorded deliveries", () => {
    const facts = makeFacts();

    expect(facts).toMatchObject({
      battingTeam: "Harbour Hawks",
      bowlingTeam: "Valley Vipers",
      runs: 15,
      wickets: 1,
      legalBalls: 6,
      overs: "1.0",
      fours: 1,
      sixes: 1,
      boundaries: 2,
      biggestOver: { overs: [1], runs: 11 },
      topBatters: [
        { name: "Asha Rao", runs: 7, balls: 4 },
        { name: "Mira Das", runs: 6, balls: 2 },
      ],
      bestBowler: {
        name: "Kavi Sen",
        wickets: 1,
        runs: 11,
        legalBalls: 4,
        overs: "0.4",
        economy: 16.5,
      },
    });
  });

  it("uses the fewest runs conceded after wickets, then alphabetical name", () => {
    const deliveries = [
      ball({ seq: 1, over: 1, batterId: "h1", bowlerId: "v1", runsOffBat: 1, wicket: true }),
      ball({ seq: 2, over: 1, batterId: "h1", bowlerId: "v2", runsOffBat: 0, wicket: true }),
      ball({ seq: 3, over: 1, batterId: "h1", bowlerId: "v2", runsOffBat: 0 }),
    ];
    const facts = calculateInningsSummaryFacts(deliveries, 1, "home", teams);

    expect(facts.bestBowler?.name).toBe("Leena Roy");

    const tiedDeliveries = [
      ball({ seq: 1, over: 1, batterId: "h1", bowlerId: "v1", wicket: true }),
      ball({ seq: 2, over: 1, batterId: "h1", bowlerId: "v2", wicket: true }),
    ];
    const tiedFacts = calculateInningsSummaryFacts(tiedDeliveries, 1, "home", teams);
    expect(tiedFacts.bestBowler?.name).toBe("Kavi Sen");
  });

  it("accepts only three highlights with numeric values present in computed facts", () => {
    const facts = makeFacts();
    const valid = {
      summary: "Harbour Hawks finished on 15/1 in 1.0 overs.",
      highlights: [
        "Asha Rao made 7 runs.",
        "Kavi Sen took 1 wicket.",
        "The innings included 1 four and 1 six.",
      ],
    };

    expect(isValidInningsSummary(valid, facts)).toBe(true);
    expect(isValidInningsSummary({ ...valid, highlights: valid.highlights.slice(0, 2) }, facts)).toBe(false);
    expect(isValidInningsSummary({ ...valid, summary: "Harbour Hawks made 999 runs." }, facts)).toBe(false);
  });

  it("asks Gemini for JSON and returns a valid three-highlight response", async () => {
    const facts = makeFacts();
    const requestLog: GeminiRequest[] = [];
    const result = await generateInningsSummary(
      facts,
      fakeGemini(JSON.stringify({
        summary: "Harbour Hawks finished on 15/1 in 1.0 overs.",
        highlights: ["Asha Rao made 7 runs.", "Kavi Sen took 1 wicket.", "The innings included 1 four and 1 six."],
      }), requestLog),
    );

    expect(result.source).toBe("ai");
    expect(result.highlights).toHaveLength(3);
    expect(requestLog[0]).toMatchObject({ priority: "summary", timeoutMs: 10_000, responseMimeType: "application/json" });
  });

  it("falls back to three fact-based highlights when Gemini fails or returns unsupported numbers", async () => {
    const facts = makeFacts();
    const invalidResponse = JSON.stringify({
      summary: "Harbour Hawks scored 999 runs.",
      highlights: ["Asha Rao made 7 runs.", "Kavi Sen took 1 wicket.", "The innings included 1 four."],
    });

    const invalid = await generateInningsSummary(facts, fakeGemini(invalidResponse));
    const failed = await generateInningsSummary(facts, fakeGemini(new Error("provider unavailable")));
    const fallback = fallbackInningsSummary(facts);

    expect(invalid).toEqual(fallback);
    expect(failed).toEqual(fallback);
    expect(invalid.source).toBe("template");
    expect(invalid.highlights).toHaveLength(3);
  });

  it("publishes the template immediately and publishes Gemini's summary when it is ready", async () => {
    const match: MatchRow = {
      id: "summary-test",
      title: "Summary test match",
      teams,
      lastSeq: 7,
      cycle: 1,
      scriptPos: 7,
      state: createInitialMatchState(teams),
    };
    const summaries: InningsSummaryRecord[] = [];
    const repository: InningsSummaryRepository = {
      async get(matchId, cycle, innings) {
        return summaries.find((item) => item.matchId === matchId && item.cycle === cycle && item.innings === innings) ?? null;
      },
      async listForMatch(matchId) {
        return summaries.filter((item) => item.matchId === matchId);
      },
      async save(record) {
        const index = summaries.findIndex((item) => item.matchId === record.matchId && item.cycle === record.cycle && item.innings === record.innings);
        if (index === -1) summaries.push(record);
        else summaries[index] = record;
        return record;
      },
    };
    const matches = {
      async findById() {
        return match;
      },
      async getBallsForCycle() {
        return makeDeliveries();
      },
    };
    let resolveGemini: ((value: string) => void) | undefined;
    const gemini: GeminiClient = {
      generate: async () => new Promise<string>((resolve) => {
        resolveGemini = resolve;
      }),
    };
    const eventBus = new InMemoryEventBus();
    const events: MatchEvent[] = [];
    let resolveAiEvent: (() => void) | undefined;
    const aiEventPublished = new Promise<void>((resolve) => {
      resolveAiEvent = resolve;
    });
    eventBus.subscribe(match.id, (event) => {
      events.push(event);
      if (event.type === "innings_summary" && event.source === "ai") resolveAiEvent?.();
    });
    const service = new InningsSummaryService(matches, repository, gemini, eventBus);

    const initial = await service.generateForCompletedInnings(match.id, 1, 1);
    expect(initial?.source).toBe("template");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "innings_summary", source: "template", innings: 1 });

    const completeGemini = resolveGemini;
    if (!completeGemini) throw new Error("Gemini enhancement was not started");
    completeGemini(JSON.stringify({
      summary: "Harbour Hawks finished on 15/1 in 1.0 overs.",
      highlights: [
        "Asha Rao made 7 runs.",
        "Kavi Sen took 1 wicket.",
        "The innings included 1 four and 1 six.",
      ],
    }));
    await aiEventPublished;

    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ type: "innings_summary", source: "ai", innings: 1 });
    expect(summaries[0]?.source).toBe("ai");
  });
});
