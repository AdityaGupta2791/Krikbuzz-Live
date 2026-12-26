import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { CommentaryCache } from "../src/ai/commentaryCache.js";
import { MatchController } from "../src/controllers/matchController.js";
import { summarizeBalls } from "../src/cricket/rules.js";
import type { BallMessage } from "../src/cricket/types.js";
import { AppError } from "../src/errors/appError.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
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
import {
  DEMO_MATCH_ID,
  generateDemoScript,
} from "../src/simulator/scriptGenerator.js";
import { SimulatorTicker } from "../src/simulator/ticker.js";

const jwtSecret = "module-two-test-secret-with-at-least-thirty-two-characters";

function makeToken(role: "fan" | "admin"): string {
  return jwt.sign({ sub: randomUUID(), role }, jwtSecret, {
    algorithm: "HS256",
    expiresIn: "1h",
  });
}

class MemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<string, MatchRow>();
  private readonly ballsByMatch = new Map<string, BallMessage[]>();

  async ensureMatch(seed: MatchSeed): Promise<void> {
    if (this.matches.has(seed.id)) {
      return;
    }
    this.matches.set(seed.id, {
      id: seed.id,
      title: seed.title,
      teams: structuredClone(seed.teams),
      lastSeq: 0,
      cycle: 1,
      scriptPos: 0,
      state: structuredClone(seed.state),
    });
    this.ballsByMatch.set(seed.id, []);
  }

  async listMatches(): Promise<MatchSummary[]> {
    return [...this.matches.values()].map((row) => toMatchSummary(row));
  }

  async findById(matchId: string): Promise<MatchRow | null> {
    const row = this.matches.get(matchId);
    return row ? structuredClone(row) : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    const balls = this.ballsByMatch.get(matchId) ?? [];
    return balls.filter((ball) => ball.seq > sinceSeq).map((ball) => structuredClone(ball));
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    return (this.ballsByMatch.get(matchId) ?? [])
      .filter((ball) => ball.cycle === cycle)
      .map((ball) => structuredClone(ball));
  }

  async getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]> {
    const balls = this.ballsByMatch.get(matchId) ?? [];
    return balls.slice(-limit).map((ball) => structuredClone(ball));
  }

  async recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult> {
    const row = this.matches.get(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const update = buildNext(structuredClone(row));
    const storedBall = structuredClone(update.ball);
    const list = this.ballsByMatch.get(matchId) ?? [];
    list.push(storedBall);
    this.ballsByMatch.set(matchId, list);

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

async function createMatchTestContext(repository = new MemoryMatchRepository()) {
  const eventBus = new InMemoryEventBus();
  const script = generateDemoScript();
  const ballService = new BallService(repository, eventBus, script);
  await ballService.ensureDemoMatch();
  const app = createApp({
    matchController: new MatchController(ballService),
    jwtSecret,
  });

  return { app, ballService, eventBus, repository, script };
}

describe("matches API contract and simulator", () => {
  it("lists matches, returns match detail, and returns 404 for unknown matches", async () => {
    const { app } = await createMatchTestContext();

    const listResponse = await request(app).get("/api/matches");
    expect(listResponse.status).toBe(200);
    expect(listResponse.body.matches).toHaveLength(1);
    expect(listResponse.body.matches[0]).toMatchObject({
      id: DEMO_MATCH_ID,
      cycle: 1,
      lastSeq: 0,
      score: {
        runs: 0,
        wickets: 0,
        overs: "0.0",
        legalBalls: 0,
        runRate: 0,
        target: null,
      },
    });

    const detailResponse = await request(app).get(`/api/matches/${DEMO_MATCH_ID}`);
    expect(detailResponse.status).toBe(200);
    expect(detailResponse.body).toMatchObject({
      match: { id: DEMO_MATCH_ID },
      score: { runs: 0, wickets: 0, overs: "0.0" },
      scorecard: { innings: [expect.objectContaining({ innings: 1 })], result: null },
      recentBalls: [],
      lastSeq: 0,
    });

    const missing = await request(app).get("/api/matches/does-not-exist");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("MATCH_NOT_FOUND");
  });

  it("enforces auth and admin role on POST /api/matches/:id/simulate", async () => {
    const { app } = await createMatchTestContext();
    const fanToken = makeToken("fan");
    const adminToken = makeToken("admin");

    await request(app).post(`/api/matches/${DEMO_MATCH_ID}/simulate`).expect(401);
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", "Bearer invalid-token")
      .expect(401);
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${fanToken}`)
      .expect(403);

    const single = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(single.status).toBe(200);
    expect(single.body.balls).toHaveLength(1);
    expect(single.body.balls[0]).toMatchObject({
      type: "ball",
      seq: 1,
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      commentarySource: "template",
    });

    const batch = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ balls: 4 });
    expect(batch.status).toBe(200);
    expect(batch.body.balls.map((ball: BallMessage) => ball.seq)).toEqual([2, 3, 4, 5]);

    const invalid = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ balls: 7 });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("INVALID_INPUT");

    const unknown = await request(app)
      .post("/api/matches/missing/simulate")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(unknown.status).toBe(404);
  });

  it("returns balls strictly after since in ascending seq order and validates since", async () => {
    const { app, ballService } = await createMatchTestContext();
    await ballService.simulate(DEMO_MATCH_ID, 6);

    const all = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls`);
    expect(all.status).toBe(200);
    expect(all.body.balls.map((ball: BallMessage) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6]);

    const since3 = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=3`);
    expect(since3.status).toBe(200);
    expect(since3.body.balls.map((ball: BallMessage) => ball.seq)).toEqual([4, 5, 6]);

    const since6 = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=6`);
    expect(since6.status).toBe(200);
    expect(since6.body.balls).toEqual([]);

    const badSince = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=-1`);
    expect(badSince.status).toBe(400);
    expect(badSince.body.error.code).toBe("INVALID_INPUT");

    const nanSince = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=abc`);
    expect(nanSince.status).toBe(400);
    expect(nanSince.body.error.code).toBe("INVALID_INPUT");

    const missing = await request(app).get("/api/matches/unknown/balls?since=0");
    expect(missing.status).toBe(404);
  });

  it("serializes concurrent balls, keeps seq contiguous across restarts, and wraps loops", async () => {
    const repository = new MemoryMatchRepository();
    const { ballService, eventBus, script } = await createMatchTestContext(repository);

    const publishedSeqs: number[] = [];
    const unsubscribe = eventBus.subscribe(DEMO_MATCH_ID, (event) => {
      if (event.type === "ball") {
        publishedSeqs.push(event.seq);
      }
    });

    await Promise.all([
      ballService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
      ballService.recordNext(DEMO_MATCH_ID),
    ]);
    expect(publishedSeqs).toEqual([1, 2, 3, 4, 5]);
    unsubscribe();

    // Simulate a server restart with a fresh BallService reading the same repository.
    const restarted = await createMatchTestContext(repository);
    const totalDeliveries = script.deliveries.length;
    const remaining = totalDeliveries - 5;
    for (let i = 0; i < remaining; i += 1) {
      await restarted.ballService.recordNext(DEMO_MATCH_ID);
    }

    const cycle2Ball1 = await restarted.ballService.recordNext(DEMO_MATCH_ID);
    expect(cycle2Ball1.cycle).toBe(2);
    expect(cycle2Ball1.innings).toBe(1);
    expect(cycle2Ball1.over).toBe(1);
    expect(cycle2Ball1.ball).toBe(1);
    expect(cycle2Ball1.seq).toBe(totalDeliveries + 1);

    const storedAll = await restarted.ballService.getBallsSince(DEMO_MATCH_ID, 0);
    expect(storedAll.map((ball) => ball.seq)).toEqual(
      Array.from({ length: totalDeliveries + 1 }, (_, index) => index + 1),
    );

    const cycle1Innings1 = storedAll.filter((ball) => ball.cycle === 1 && ball.innings === 1);
    const detail = await restarted.ballService.getMatchDetail(DEMO_MATCH_ID);
    expect(detail.lastSeq).toBe(totalDeliveries + 1);
    expect(cycle1Innings1.length).toBeGreaterThan(0);
    const lastCycle1Inn1 = cycle1Innings1[cycle1Innings1.length - 1];
    expect(lastCycle1Inn1?.score).toMatchObject(summarizeBalls(cycle1Innings1));
  });

  it("advances balls on the simulator ticker and stops cleanly", async () => {
    const { ballService } = await createMatchTestContext();
    const ticker = new SimulatorTicker(ballService, DEMO_MATCH_ID, 100);

    ticker.start();
    await new Promise((resolve) => setTimeout(resolve, 260));
    await ticker.stop();

    const balls = await ballService.getBallsSince(DEMO_MATCH_ID, 0);
    expect(balls.length).toBeGreaterThanOrEqual(2);
    expect(balls.map((ball) => ball.seq)).toEqual(
      Array.from({ length: balls.length }, (_, index) => index + 1),
    );
  });

  it("schedules completed-innings work without waiting on it in the ball path", async () => {
    const repository = new MemoryMatchRepository();
    const eventBus = new InMemoryEventBus();
    const generatedScript = generateDemoScript();
    const script = {
      ...generatedScript,
      deliveries: Array.from({ length: 120 }, () => ({
        runsOffBat: 0,
        extraType: null,
        extraRuns: 0,
        wicket: null,
      })),
    };
    let completedInnings: { matchId: string; cycle: number; innings: 1 | 2 } | null = null;
    const ballService = new BallService(
      repository,
      eventBus,
      script,
      new CommentaryCache(),
      (event) => {
        completedInnings = event;
        return new Promise<void>(() => {});
      },
    );
    await ballService.ensureDemoMatch();

    const recorded = await ballService.simulate(DEMO_MATCH_ID, 120);

    expect(recorded).toHaveLength(120);
    expect(completedInnings).toEqual({ matchId: DEMO_MATCH_ID, cycle: 1, innings: 1 });
  });
});
