import { describe, expect, it, vi } from "vitest";
import {
  commentaryCacheKey,
  createScriptCommentaryItems,
  isValidCommentaryLine,
  parseCommentaryBatch,
} from "../src/ai/commentary.js";
import { CommentaryCache } from "../src/ai/commentaryCache.js";
import { CommentaryWorker } from "../src/ai/commentaryWorker.js";
import type { GeminiClient, GeminiRequest } from "../src/ai/geminiClient.js";
import { createInitialMatchState } from "../src/cricket/rules.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
import type { CommentaryRepository } from "../src/repositories/commentaryRepository.js";
import type { MatchRepository, MatchRow, NextBallUpdate } from "../src/repositories/matchRepository.js";
import { BallService } from "../src/services/ballService.js";
import { DEMO_MATCH_ID, generateDemoScript } from "../src/simulator/scriptGenerator.js";

describe("AI commentary facts and validation", () => {
  const script = generateDemoScript();
  const items = createScriptCommentaryItems(script);
  const item = items[0];
  if (!item) {
    throw new Error("Expected the generated script to include commentary facts");
  }

  it("creates one stable cache key per script delivery fact set", () => {
    expect(items).toHaveLength(script.deliveries.length);
    expect(item).toBeDefined();
    expect(commentaryCacheKey(item.facts)).toBe(item.key);
    expect(commentaryCacheKey({ ...item.facts, runsOffBat: item.facts.runsOffBat + 1 })).not.toBe(item.key);
  });

  it("accepts grounded one-line output and rejects unsafe or unsupported claims", () => {
    expect(isValidCommentaryLine("The batter opens the face and threads a gap cleanly.", item.facts, script.teams)).toBe(true);
    expect(isValidCommentaryLine("The batter drives it for four.", item.facts, script.teams)).toBe(false);
    expect(isValidCommentaryLine("A crisp shot, that is 4 runs.", item.facts, script.teams)).toBe(false);

    const supportedIds = new Set([
      item.facts.batter.id,
      item.facts.bowler.id,
      ...(item.facts.wicket?.fielder ? [item.facts.wicket.fielder.id] : []),
    ]);
    const unsupportedPlayer = [...script.teams.home.players, ...script.teams.away.players]
      .find((player) => !supportedIds.has(player.id));
    if (!unsupportedPlayer) {
      throw new Error("Expected at least one unsupported roster player");
    }
    const surname = unsupportedPlayer.name.split(/\s+/).at(-1);
    expect(isValidCommentaryLine(`${surname} watches the ball sail past.`, item.facts, script.teams)).toBe(false);
  });

  it("parses only a JSON string array with the expected number of lines", () => {
    expect(parseCommentaryBatch('["First line.","Second line."]', 2)).toEqual([
      "First line.",
      "Second line.",
    ]);
    expect(parseCommentaryBatch("not json", 1)).toBeNull();
    expect(parseCommentaryBatch('["Only one line."]', 2)).toBeNull();
  });
});

describe("commentary warm-up worker", () => {
  const script = generateDemoScript();

  it("batches missing facts, persists and publishes updates, then reuses cache without another request", async () => {
    const expectedItems = createScriptCommentaryItems(script);
    const uniqueItems = new Map(expectedItems.map((item) => [item.key, item]));
    const entries = new Map<string, { key: string; body: string; model: string | null }>();
    const generate = vi.fn(async (request: GeminiRequest) => {
      expect(request.priority).toBe("commentary");
      expect(request.timeoutMs).toBe(10_000);
      const prompt = JSON.parse(request.prompt) as { deliveries: unknown[] };
      return JSON.stringify(prompt.deliveries.map(() => "The batter opens the face and threads a gap cleanly."));
    });
    const repository: CommentaryRepository = {
      async getAll() {
        return [...entries.values()];
      },
      async save(entry) {
        entries.set(entry.key, entry);
      },
      async updateExistingBalls(key) {
        return [{ matchId: "demo", seq: Number.parseInt(key.slice(0, 4), 16) + 1 }];
      },
    };
    const cache = new CommentaryCache();
    const eventBus = new InMemoryEventBus();
    const events: unknown[] = [];
    eventBus.subscribe("demo", (event) => events.push(event));
    const delay = vi.fn(async () => undefined);
    const worker = new CommentaryWorker(
      { generate } satisfies GeminiClient,
      repository,
      cache,
      eventBus,
      script,
      { enabled: true, model: "test-model", batchSize: 2, batchIntervalMs: 6_000, delay },
    );

    await worker.loadCache();
    const firstRunCount = await worker.warmCache();
    expect(firstRunCount).toBe(uniqueItems.size);
    expect(generate).toHaveBeenCalledTimes(Math.ceil(uniqueItems.size / 2));
    expect(delay).toHaveBeenCalledTimes(Math.max(0, Math.ceil(uniqueItems.size / 2) - 1));
    expect(entries.size).toBe(uniqueItems.size);
    expect(events).toHaveLength(uniqueItems.size);

    const secondRunCount = await worker.warmCache();
    expect(secondRunCount).toBe(0);
    expect(generate).toHaveBeenCalledTimes(Math.ceil(uniqueItems.size / 2));
  });

  it("keeps templates when Gemini is unavailable", async () => {
    const generate = vi.fn(async () => {
      throw new Error("provider unavailable");
    });
    const cache = new CommentaryCache();
    const repository: CommentaryRepository = {
      async getAll() { return []; },
      async save() { throw new Error("must not save a failed response"); },
      async updateExistingBalls() { return []; },
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const worker = new CommentaryWorker(
      { generate } satisfies GeminiClient,
      repository,
      cache,
      new InMemoryEventBus(),
      script,
      { enabled: true, model: "test-model", batchSize: 2, delay: async () => undefined },
    );

    await expect(worker.warmCache()).resolves.toBe(0);
    expect(generate).toHaveBeenCalledOnce();
  });

  it("uses warmed cache entries while recording balls without an AI call", async () => {
    const item = createScriptCommentaryItems(script)[0];
    if (!item) {
      throw new Error("Expected the generated script to include commentary facts");
    }
    const cache = new CommentaryCache();
    cache.set({ key: item.key, body: "The batter opens the face and threads a gap cleanly.", model: "test-model" });
    const row: MatchRow = {
      id: DEMO_MATCH_ID,
      title: "Test match",
      teams: script.teams,
      lastSeq: 0,
      cycle: 1,
      scriptPos: 0,
      state: createInitialMatchState(script.teams),
    };
    const updates: NextBallUpdate[] = [];
    const repository: MatchRepository = {
      async ensureMatch() {},
      async listMatches() { return []; },
      async findById() { return row; },
      async getBallsSince() { return []; },
      async getBallsForCycle() { return []; },
      async getRecentBalls() { return []; },
      async recordNextBall(_matchId, buildNext) {
        const update = buildNext(row);
        updates.push(update);
        return { ball: update.ball, leaderboard: null };
      },
      async deleteBallsOlderThanHours() { return 0; },
    };
    const eventBus = new InMemoryEventBus();
    const ballService = new BallService(repository, eventBus, script, cache);

    const ball = await ballService.recordNext(DEMO_MATCH_ID);

    expect(ball).toMatchObject({
      commentary: "The batter opens the face and threads a gap cleanly.",
      commentarySource: "ai",
    });
    expect(updates[0]?.commentaryKey).toBe(item.key);
  });
});
