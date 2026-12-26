import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import type { AuthResponse } from "../src/auth/types.js";
import type { ChatModerator } from "../src/ai/chatModeration.js";
import type { GeminiClient } from "../src/ai/geminiClient.js";
import { commentaryCacheKey, commentaryFactsFromBall } from "../src/ai/commentary.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { AuthController } from "../src/controllers/authController.js";
import { ChatController } from "../src/controllers/chatController.js";
import { InningsSummaryController } from "../src/controllers/inningsSummaryController.js";
import { MatchController } from "../src/controllers/matchController.js";
import { PredictionController } from "../src/controllers/predictionController.js";
import {
  adjacentBuckets,
  bucketForRuns,
  scorePrediction,
} from "../src/cricket/predictions.js";
import { createInitialMatchState, summarizeBalls } from "../src/cricket/rules.js";
import type { BallMessage } from "../src/cricket/types.js";
import { runMigrations } from "../src/db/migrations.js";
import { createPool } from "../src/db/pool.js";
import { AppError } from "../src/errors/appError.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
import { PostgresChatRepository } from "../src/repositories/chatRepository.js";
import { PostgresCommentaryRepository } from "../src/repositories/commentaryRepository.js";
import { PostgresInningsSummaryRepository } from "../src/repositories/inningsSummaryRepository.js";
import { PostgresMatchRepository } from "../src/repositories/matchRepository.js";
import { PostgresPredictionRepository } from "../src/repositories/predictionRepository.js";
import { PostgresUserRepository } from "../src/repositories/userRepository.js";
import { AuthService } from "../src/services/authService.js";
import { ChatService } from "../src/services/chatService.js";
import { InningsSummaryService } from "../src/services/inningsSummaryService.js";
import { BallService } from "../src/services/ballService.js";
import { PredictionService } from "../src/services/predictionService.js";
import { SlidingWindowRateLimiter } from "../src/ai/rateLimiter.js";
import { RetentionJob } from "../src/simulator/retentionJob.js";
import {
  DEMO_MATCH_ID,
  generateDemoScript,
} from "../src/simulator/scriptGenerator.js";

const jwtSecret = "postgres-integration-test-secret-with-at-least-32-chars";
const migrationsDirectory = resolve(process.cwd(), "migrations");

function readDotEnvValue(key: string): string | undefined {
  try {
    const content = readFileSync(resolve(process.cwd(), "../.env"), "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      const prefix = `${key}=`;
      if (line.startsWith(prefix)) {
        return line
          .slice(prefix.length)
          .trim()
          .replace(/^(['"])(.*)\1$/, "$2");
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function resolveTestDatabaseUrl(): string | null {
  const testUrl = process.env.TEST_DATABASE_URL ?? readDotEnvValue("TEST_DATABASE_URL");
  if (!testUrl || testUrl.includes("replace-me")) {
    return null;
  }

  const prodUrl = process.env.DATABASE_URL ?? readDotEnvValue("DATABASE_URL");
  if (prodUrl && testUrl === prodUrl) {
    throw new Error("Refusing to run integration tests: TEST_DATABASE_URL equals DATABASE_URL");
  }

  if (prodUrl && /^postgres(ql)?:\/\//.test(prodUrl) && /^postgres(ql)?:\/\//.test(testUrl)) {
    const prodParsed = new URL(prodUrl);
    const testParsed = new URL(testUrl);
    if (
      prodParsed.host === testParsed.host &&
      prodParsed.port === testParsed.port &&
      prodParsed.pathname === testParsed.pathname
    ) {
      throw new Error(
        "Refusing to run integration tests: TEST_DATABASE_URL points to the same database as DATABASE_URL",
      );
    }
  }

  return testUrl;
}

const testDatabaseUrl = resolveTestDatabaseUrl();

describe.skipIf(!testDatabaseUrl)("PostgreSQL integration tests", () => {
  let pool: Pool;
  let userRepository: PostgresUserRepository;
  let matchRepository: PostgresMatchRepository;
  let authService: AuthService;
  let ballService: BallService;
  const script = generateDemoScript();

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl ?? "",
      JWT_SECRET: jwtSecret,
      ADMIN_EMAIL: "admin@test.local",
      ADMIN_PASSWORD: "admin-password-123",
    });
    pool = createPool(config);

    // Reset only application tables so fresh migrations and RLS are verified cleanly.
    await pool.query(
      "DROP TABLE IF EXISTS innings_summaries, commentary_cache, chat_messages, predictions, balls, matches, users, schema_migrations CASCADE",
    );

    userRepository = new PostgresUserRepository(pool);
    matchRepository = new PostgresMatchRepository(pool);
    authService = new AuthService(userRepository, jwtSecret);
    ballService = new BallService(matchRepository, new InMemoryEventBus(), script);
  }, 60_000);

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM predictions").catch(() => undefined);
      await pool.query("DELETE FROM chat_messages").catch(() => undefined);
      await pool.query("DELETE FROM innings_summaries").catch(() => undefined);
      await pool.query("DELETE FROM commentary_cache").catch(() => undefined);
      await pool.query("DELETE FROM balls").catch(() => undefined);
      await pool.query("DELETE FROM matches").catch(() => undefined);
      await pool.query("DELETE FROM users").catch(() => undefined);
      await pool.end();
    }
  }, 30_000);

  it("applies migrations idempotently and enables RLS with no policies on every table", async () => {
    await runMigrations(pool, migrationsDirectory);
    await runMigrations(pool, migrationsDirectory);

    const expectedTables = [
      "schema_migrations",
      "users",
      "matches",
      "balls",
      "predictions",
      "chat_messages",
      "commentary_cache",
      "innings_summaries",
    ];
    const rlsResult = await pool.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
       ORDER BY c.relname ASC`,
      [expectedTables],
    );
    expect(rlsResult.rows).toHaveLength(expectedTables.length);
    for (const row of rlsResult.rows) {
      expect(row.relrowsecurity).toBe(true);
    }

    const policiesResult = await pool.query<{ tablename: string; policyname: string }>(
      `SELECT tablename, policyname
       FROM pg_policies
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [expectedTables],
    );
    expect(policiesResult.rows).toEqual([]);

    const applied = await pool.query<{ version: string }>(
      "SELECT version FROM schema_migrations ORDER BY version ASC",
    );
    expect(applied.rows.map((row) => row.version)).toEqual([
      "001_users.sql",
      "002_matches_and_balls.sql",
      "003_predictions.sql",
      "004_chat_messages.sql",
      "005_commentary_cache.sql",
      "006_innings_summaries.sql",
    ]);
  }, 60_000);

  it("persists and serves completed innings summaries", async () => {
    const matchId = "z-innings-summary-integration";
    await matchRepository.ensureMatch({
      id: matchId,
      title: "Innings summary integration match",
      teams: script.teams,
      state: createInitialMatchState(script.teams),
    });
    const summaryRepository = new PostgresInningsSummaryRepository(pool);
    const saved = await summaryRepository.save({
      matchId,
      cycle: 1,
      innings: 1,
      factsHash: "integration-facts-hash",
      summary: "Harbour Hawks finished on 42/1 in 6.0 overs.",
      highlights: ["Asha Rao made 24.", "Kavi Sen took 1 wicket.", "The innings had 4 fours and 2 sixes."],
      source: "template",
      createdAt: new Date().toISOString(),
    });
    const gemini: GeminiClient = { generate: async () => "{}" };
    const summaryService = new InningsSummaryService(
      matchRepository,
      summaryRepository,
      gemini,
      new InMemoryEventBus(),
    );
    const app = createApp({
      inningsSummaryController: new InningsSummaryController(summaryService),
      matchController: new MatchController(ballService),
      jwtSecret,
    });

    const response = await request(app).get(`/api/matches/${matchId}/summaries`);
    expect(response.status).toBe(200);
    expect(response.body.summaries).toEqual([
      {
        matchId,
        cycle: 1,
        innings: 1,
        battingTeam: script.teams.home.name,
        summary: saved.summary,
        highlights: saved.highlights,
        source: "template",
        createdAt: saved.createdAt,
      },
    ]);
    expect(await summaryRepository.get(matchId, 1, 1)).toMatchObject({ factsHash: "integration-facts-hash" });

    const missing = await request(app).get("/api/matches/missing-summary-match/summaries");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("MATCH_NOT_FOUND");
  }, 30_000);

  it("persists commentary cache entries and updates stored ball payloads", async () => {
    const matchId = "z-commentary-integration";
    await matchRepository.ensureMatch({
      id: matchId,
      title: "Commentary integration match",
      teams: script.teams,
      state: createInitialMatchState(script.teams),
    });
    const isolatedBallService = new BallService(matchRepository, new InMemoryEventBus(), script);
    const ball = await isolatedBallService.recordNext(matchId);
    const key = commentaryCacheKey(commentaryFactsFromBall(ball));
    const commentaryRepository = new PostgresCommentaryRepository(pool);

    await commentaryRepository.save({ key, body: "A crisp stroke beats the ring of fielders.", model: "test-model" });
    const updated = await commentaryRepository.updateExistingBalls(key, "A crisp stroke beats the ring of fielders.");
    const savedBall = (await matchRepository.getBallsSince(matchId, ball.seq - 1))[0];

    expect(updated).toEqual([{ matchId, seq: ball.seq }]);
    expect(savedBall).toMatchObject({
      seq: ball.seq,
      commentary: "A crisp stroke beats the ring of fielders.",
      commentarySource: "ai",
    });
    expect((await commentaryRepository.getAll()).find((entry) => entry.key === key)).toMatchObject({
      key,
      body: "A crisp stroke beats the ring of fielders.",
      model: "test-model",
    });
  }, 30_000);

  it("exercises PostgresUserRepository CRUD, duplicate 409, and admin upsert", async () => {
    const fan = await userRepository.createFan({
      email: "pg-fan@example.com",
      name: "PG Fan",
      passwordHash: "hash-fan-1",
    });
    expect(fan).toMatchObject({ email: "pg-fan@example.com", name: "PG Fan", role: "fan" });
    expect(fan).not.toHaveProperty("passwordHash");

    const found = await userRepository.findByEmail("pg-fan@example.com");
    expect(found).toMatchObject({
      id: fan.id,
      email: "pg-fan@example.com",
      name: "PG Fan",
      role: "fan",
      passwordHash: "hash-fan-1",
    });

    await expect(
      userRepository.createFan({
        email: "pg-fan@example.com",
        name: "Duplicate Fan",
        passwordHash: "hash-fan-2",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({
      statusCode: 409,
      code: "EMAIL_EXISTS",
    });

    expect(await userRepository.findByEmail("missing@example.com")).toBeNull();

    await userRepository.upsertAdmin({
      email: "pg-admin@example.com",
      name: "Initial Admin",
      passwordHash: "hash-admin-1",
    });
    await userRepository.upsertAdmin({
      email: "pg-admin@example.com",
      name: "Updated Admin",
      passwordHash: "hash-admin-2",
    });

    const admin = await userRepository.findByEmail("pg-admin@example.com");
    expect(admin).toMatchObject({
      email: "pg-admin@example.com",
      name: "Updated Admin",
      role: "admin",
      passwordHash: "hash-admin-2",
    });
  }, 30_000);

  it("serializes concurrent FOR UPDATE ball writes with gap-free seq across two BallService instances", async () => {
    await ballService.ensureDemoMatch();
    // Ensure repeated ensureDemoMatch is idempotent.
    await ballService.ensureDemoMatch();

    const secondService = new BallService(matchRepository, new InMemoryEventBus(), script);
    const writes = await Promise.all([
      ballService.recordNext(DEMO_MATCH_ID),
      secondService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      secondService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      secondService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      secondService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      secondService.recordNext(DEMO_MATCH_ID),
    ]);

    const seqs = writes.map((ball) => ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const matchRow = await matchRepository.findById(DEMO_MATCH_ID);
    expect(matchRow?.lastSeq).toBe(10);

    const storedBalls = await matchRepository.getBallsSince(DEMO_MATCH_ID, 0);
    expect(storedBalls.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const summed = summarizeBalls(storedBalls);
    expect(storedBalls[storedBalls.length - 1]?.score).toMatchObject(summed);

    // Calling ensureDemoMatch after balls exist must not reset last_seq.
    await ballService.ensureDemoMatch();
    const afterEnsure = await matchRepository.findById(DEMO_MATCH_ID);
    expect(afterEnsure?.lastSeq).toBe(10);
  }, 60_000);

  it("serves balls?since and enforces auth/roles end-to-end against Postgres", async () => {
    await authService.seedAdmin("admin@test.local", "admin-password-123");
    const app = createApp({
      authController: new AuthController(authService),
      matchController: new MatchController(ballService),
      jwtSecret,
    });

    const fanSignup = await request(app).post("/api/auth/signup").send({
      email: "api-fan@example.com",
      password: "secret-password",
      name: "API Fan",
      role: "admin",
    });
    expect(fanSignup.status).toBe(201);
    const fanSession = fanSignup.body as AuthResponse;
    expect(fanSession.user.role).toBe("fan");

    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@test.local",
      password: "admin-password-123",
    });
    expect(adminLogin.status).toBe(200);
    const adminSession = adminLogin.body as AuthResponse;
    expect(adminSession.user.role).toBe("admin");

    await request(app).post(`/api/matches/${DEMO_MATCH_ID}/simulate`).expect(401);
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${fanSession.token}`)
      .expect(403);

    const simulated = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminSession.token}`)
      .send({ balls: 3 });
    expect(simulated.status).toBe(200);
    expect((simulated.body.balls as BallMessage[]).map((ball) => ball.seq)).toEqual([11, 12, 13]);

    const since8 = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=8`);
    expect(since8.status).toBe(200);
    expect((since8.body.balls as BallMessage[]).map((ball) => ball.seq)).toEqual([
      9, 10, 11, 12, 13,
    ]);

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches[0]).toMatchObject({ id: DEMO_MATCH_ID, lastSeq: 13 });
  }, 60_000);

  it("wraps to cycle 2 without resetting seq when reaching the end of the script", async () => {
    const endPos = script.deliveries.length;
    await pool.query(
      "UPDATE matches SET script_pos = $2 WHERE id = $1",
      [DEMO_MATCH_ID, endPos],
    );

    const wrappedBall = await ballService.recordNext(DEMO_MATCH_ID);
    expect(wrappedBall.cycle).toBe(2);
    expect(wrappedBall.innings).toBe(1);
    expect(wrappedBall.over).toBe(1);
    expect(wrappedBall.ball).toBe(1);
    expect(wrappedBall.seq).toBe(14);

    const row = await matchRepository.findById(DEMO_MATCH_ID);
    expect(row?.cycle).toBe(2);
    expect(row?.scriptPos).toBe(1);
    expect(row?.lastSeq).toBe(14);

    const allBalls = await matchRepository.getBallsSince(DEMO_MATCH_ID, 0);
    expect(allBalls.map((ball) => ball.seq)).toEqual(
      Array.from({ length: 14 }, (_, index) => index + 1),
    );
  }, 30_000);

  it("deletes only expired balls during the retention job", async () => {
    await pool.query(
      `UPDATE balls
       SET created_at = now() - interval '3 hours'
       WHERE match_id = $1 AND seq <= 5`,
      [DEMO_MATCH_ID],
    );

    const retentionJob = new RetentionJob(ballService, 2);
    await retentionJob.runOnce();

    const remaining = await matchRepository.getBallsSince(DEMO_MATCH_ID, 0);
    expect(remaining.map((ball) => ball.seq)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14]);
  }, 30_000);

  it("enforces prediction locks, unique constraint, atomic scoring, leaderboard, and next-cycle target in Postgres", async () => {
    const predictionEventBus = new InMemoryEventBus();
    const predictionBallService = new BallService(matchRepository, predictionEventBus, script);
    const predictionRepo = new PostgresPredictionRepository(pool);
    const predictionService = new PredictionService(predictionRepo, script.finalOver);
    const app = createApp({
      authController: new AuthController(authService),
      matchController: new MatchController(predictionBallService),
      predictionController: new PredictionController(predictionService),
      jwtSecret,
    });

    const fanA = (
      await request(app).post("/api/auth/signup").send({
        email: "pred-a@example.com",
        password: "password123",
        name: "Alpha Fan",
      })
    ).body as AuthResponse;
    const fanB = (
      await request(app).post("/api/auth/signup").send({
        email: "pred-b@example.com",
        password: "password123",
        name: "Beta Fan",
      })
    ).body as AuthResponse;

    // Cycle 2 is currently at innings 1, over 1, ball 1 (last ball seq 14).
    const locked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("OVER_LOCKED");

    const pickA = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 2, bucket: "6-10" });
    expect(pickA.status).toBe(201);

    const dupA = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 2, bucket: "0-5" });
    expect(dupA.status).toBe(409);
    expect(dupA.body.error.code).toBe("ALREADY_PREDICTED");

    const pickB = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanB.token}`)
      .send({ innings: 1, over: 2, bucket: "0-5" });
    expect(pickB.status).toBe(201);

    const leaderboardEvents: Array<{ type: string; leaderboard: unknown[] }> = [];
    predictionEventBus.subscribe(DEMO_MATCH_ID, (event) => {
      if (event.type === "leaderboard") {
        leaderboardEvents.push(event);
      }
    });

    // Advance until cycle 2 innings 1 over 2 finishes.
    let over2Runs = 0;
    while (true) {
      const ball = await predictionBallService.recordNext(DEMO_MATCH_ID);
      if (ball.cycle === 2 && ball.innings === 1 && ball.over === 2) {
        over2Runs += ball.totalRuns;
      }
      if (ball.cycle === 2 && ball.innings === 1 && ball.over === 2 && ball.legal && ball.ball === 6) {
        break;
      }
    }

    const expectedA = scorePrediction("6-10", over2Runs);
    const expectedB = scorePrediction("0-5", over2Runs);
    expect(bucketForRuns(over2Runs)).toBeTruthy();
    expect(adjacentBuckets("6-10")).toEqual(["0-5", "11+"]);

    expect(leaderboardEvents).toHaveLength(1);
    expect(leaderboardEvents[0]).not.toHaveProperty("seq");

    const board = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
    expect(board.status).toBe(200);
    const entries = board.body.leaderboard as Array<{
      userId: string;
      points: number;
      predictions: number;
    }>;
    expect(entries.find((e) => e.userId === fanA.user.id)?.points).toBe(expectedA);
    expect(entries.find((e) => e.userId === fanB.user.id)?.points).toBe(expectedB);

    // Record another ball in over 3 and verify over 2 predictions remain unchanged.
    await predictionBallService.recordNext(DEMO_MATCH_ID);
    const mineA = await request(app)
      .get(`/api/matches/${DEMO_MATCH_ID}/predictions/me`)
      .set("Authorization", `Bearer ${fanA.token}`);
    expect(mineA.status).toBe(200);
    expect(mineA.body.predictions[0].points).toBe(expectedA);
    expect(mineA.body.nextOver).toEqual({ cycle: 2, innings: 1, over: 4 });
  }, 60_000);

  it("stores and broadcasts allowed chat while rejecting blocked messages before persistence", async () => {
    const eventBus = new InMemoryEventBus();
    const chatRepository = new PostgresChatRepository(pool);
    const allowModerator: ChatModerator = { isAllowed: async () => true };
    const app = createApp({
      authController: new AuthController(authService),
      chatController: new ChatController(
        new ChatService(
          chatRepository,
          eventBus,
          allowModerator,
          new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000 }),
        ),
      ),
      matchController: new MatchController(ballService),
      jwtSecret,
    });
    const fan = (
      await request(app).post("/api/auth/signup").send({
        email: "chat-fan@example.com",
        password: "password123",
        name: "Chat Fan",
      })
    ).body as AuthResponse;
    const events: Array<{ type: string; matchId: string }> = [];
    eventBus.subscribe(DEMO_MATCH_ID, (event) => {
      events.push({ type: event.type, matchId: event.matchId });
    });

    const sent = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "What a killer yorker" });
    expect(sent.status).toBe(201);
    expect(sent.body.message).toMatchObject({
      matchId: DEMO_MATCH_ID,
      userId: fan.user.id,
      name: "Chat Fan",
      text: "What a killer yorker",
    });
    expect(events).toEqual([{ type: "chat", matchId: DEMO_MATCH_ID }]);

    const blockedEventBus = new InMemoryEventBus();
    const blockedEvents: string[] = [];
    blockedEventBus.subscribe(DEMO_MATCH_ID, (event) => blockedEvents.push(event.type));
    const blockModerator: ChatModerator = { isAllowed: async () => false };
    const blockedApp = createApp({
      authController: new AuthController(authService),
      chatController: new ChatController(
        new ChatService(
          chatRepository,
          blockedEventBus,
          blockModerator,
          new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000 }),
        ),
      ),
      matchController: new MatchController(ballService),
      jwtSecret,
    });
    const blocked = await request(blockedApp)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Blocked before insert" });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe("MESSAGE_BLOCKED");
    expect(blockedEvents).toEqual([]);

    const history = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/chat`);
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(1);
  }, 30_000);
});
