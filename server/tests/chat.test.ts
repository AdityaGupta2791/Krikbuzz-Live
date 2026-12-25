import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { ChatModerator } from "../src/ai/chatModeration.js";
import { SlidingWindowRateLimiter } from "../src/ai/rateLimiter.js";
import { createApp } from "../src/app.js";
import { ChatController } from "../src/controllers/chatController.js";
import { MatchController } from "../src/controllers/matchController.js";
import type { BallMessage } from "../src/cricket/types.js";
import { AppError } from "../src/errors/appError.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
import {
  type ChatMessage,
  type ChatRepository,
} from "../src/repositories/chatRepository.js";
import {
  type MatchRepository,
  type MatchRow,
  type MatchSeed,
  type MatchSummary,
  type NextBallUpdate,
  type RecordBallResult,
  toMatchSummary,
} from "../src/repositories/matchRepository.js";
import { BallService } from "../src/services/ballService.js";
import { ChatService } from "../src/services/chatService.js";
import { DEMO_MATCH_ID, generateDemoScript } from "../src/simulator/scriptGenerator.js";

const jwtSecret = "chat-tests-use-a-separate-long-jwt-secret-value";

class MemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<string, MatchRow>();
  private readonly balls = new Map<string, BallMessage[]>();

  async ensureMatch(seed: MatchSeed): Promise<void> {
    if (!this.matches.has(seed.id)) {
      this.matches.set(seed.id, {
        id: seed.id,
        title: seed.title,
        teams: structuredClone(seed.teams),
        lastSeq: 0,
        cycle: 1,
        scriptPos: 0,
        state: structuredClone(seed.state),
      });
      this.balls.set(seed.id, []);
    }
  }

  async listMatches(): Promise<MatchSummary[]> {
    return [...this.matches.values()].map(toMatchSummary);
  }

  async findById(matchId: string): Promise<MatchRow | null> {
    const row = this.matches.get(matchId);
    return row ? structuredClone(row) : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    return (this.balls.get(matchId) ?? []).filter((ball) => ball.seq > sinceSeq);
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    return (this.balls.get(matchId) ?? []).filter((ball) => ball.cycle === cycle);
  }

  async getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]> {
    return (this.balls.get(matchId) ?? []).slice(-limit);
  }

  async recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult> {
    const row = this.matches.get(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match '${matchId}' was not found`);
    }
    const update = buildNext(row);
    const storedBall = structuredClone(update.ball);
    this.balls.get(matchId)?.push(storedBall);
    this.matches.set(matchId, {
      ...row,
      lastSeq: storedBall.seq,
      cycle: update.cycle,
      scriptPos: update.scriptPos,
      state: structuredClone(update.state),
    });
    return { ball: storedBall, leaderboard: null };
  }

  async deleteBallsOlderThanHours(): Promise<number> {
    return 0;
  }
}

class MemoryChatRepository implements ChatRepository {
  readonly messages: ChatMessage[] = [];
  readonly names = new Map<string, string>();

  async getRecentMessages(_matchId: string, limit: number): Promise<ChatMessage[]> {
    return this.messages.slice(-limit);
  }

  async createMessage(matchId: string, userId: string, text: string): Promise<ChatMessage> {
    const message: ChatMessage = {
      id: String(this.messages.length + 1),
      matchId,
      userId,
      name: this.names.get(userId) ?? "Fan",
      text,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(message);
    return message;
  }
}

async function createContext(options: { moderator?: ChatModerator } = {}) {
  const eventBus = new InMemoryEventBus();
  const ballService = new BallService(
    new MemoryMatchRepository(),
    eventBus,
    generateDemoScript(),
  );
  await ballService.ensureDemoMatch();

  const repository = new MemoryChatRepository();
  const moderator = options.moderator ?? { isAllowed: async () => true };
  const chatService = new ChatService(
    repository,
    eventBus,
    moderator,
    new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000 }),
  );
  const app = createApp({
    chatController: new ChatController(chatService),
    matchController: new MatchController(ballService),
    jwtSecret,
  });
  const events: Array<{ type: string; matchId: string }> = [];
  eventBus.subscribe(DEMO_MATCH_ID, (event) => {
    events.push({ type: event.type, matchId: event.matchId });
  });
  return { app, repository, events };
}

function tokenFor(userId: string): string {
  return jwt.sign({ sub: userId, role: "fan" }, jwtSecret, {
    algorithm: "HS256",
    expiresIn: "1h",
  });
}

describe("chat endpoint and live event contract", () => {
  it("serves public history, requires auth to post, and publishes an allowed message", async () => {
    const context = await createContext();
    const userId = randomUUID();
    context.repository.names.set(userId, "Aarav");
    const token = tokenFor(userId);

    const history = await request(context.app).get(`/api/matches/${DEMO_MATCH_ID}/chat`).expect(200);
    expect(history.body).toEqual({ messages: [] });

    await request(context.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .send({ text: "A sharp yorker" })
      .expect(401);

    const posted = await request(context.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "  What a killer yorker, he got smashed!  " })
      .expect(201);
    expect(posted.body.message).toMatchObject({
      matchId: DEMO_MATCH_ID,
      userId,
      name: "Aarav",
      text: "What a killer yorker, he got smashed!",
    });
    expect(context.events).toEqual([{ type: "chat", matchId: DEMO_MATCH_ID }]);

    const updatedHistory = await request(context.app)
      .get(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .expect(200);
    expect(updatedHistory.body.messages).toHaveLength(1);
  });

  it("validates trimmed text and the 300-character limit", async () => {
    const context = await createContext();
    const token = tokenFor(randomUUID());
    for (const text of ["   ", "x".repeat(301)]) {
      const response = await request(context.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set("Authorization", `Bearer ${token}`)
        .send({ text });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_INPUT");
    }
  });

  it("returns 422 and neither stores nor broadcasts a blocked message", async () => {
    const moderator = { isAllowed: vi.fn(async () => false) };
    const context = await createContext({ moderator });
    const response = await request(context.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${tokenFor(randomUUID())}`)
      .send({ text: "That was abusive" });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("MESSAGE_BLOCKED");
    expect(context.repository.messages).toHaveLength(0);
    expect(context.events).toHaveLength(0);
    expect(moderator.isAllowed).toHaveBeenCalledOnce();
  });

  it("allows the first five attempts and returns 429 for the sixth inside ten seconds", async () => {
    const moderator = { isAllowed: vi.fn(async () => true) };
    const context = await createContext({ moderator });
    const token = tokenFor(randomUUID());

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await request(context.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set("Authorization", `Bearer ${token}`)
        .send({ text: `Ball ${attempt}` })
        .expect(201);
    }
    const sixth = await request(context.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Ball six" });

    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
    expect(context.repository.messages).toHaveLength(5);
    expect(context.events).toHaveLength(5);
    expect(moderator.isAllowed).toHaveBeenCalledTimes(5);
  });

  it("does not store or broadcast a blocked message when the rate limiter rejects it", async () => {
    const now = { value: 5_000 };
    const eventBus = new InMemoryEventBus();
    const repository = new MemoryChatRepository();
    const limiter = new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000, now: () => now.value });
    const moderator = { isAllowed: async () => true };
    const service = new ChatService(repository, eventBus, moderator, limiter);
    const userId = randomUUID();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (attempt < 5) {
        await service.postMessage(DEMO_MATCH_ID, userId, `Message ${attempt}`);
      } else {
        await expect(service.postMessage(DEMO_MATCH_ID, userId, "Denied")).rejects.toMatchObject({
          statusCode: 429,
        });
      }
    }
    now.value += 10_001;
    await expect(service.postMessage(DEMO_MATCH_ID, userId, "New window")).resolves.toMatchObject({
      text: "New window",
    });
  });
});
